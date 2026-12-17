#!/usr/bin/env python3
"""Shop visitor counter for UniFi Protect.

Runs on the shop's always-on box (the Raspberry Pi). UniFi Protect's Alarm
Manager sends it a webhook for every inward line crossing at the front door
("entry") and for every recognised staff face at that door ("staff"). The
counter stores only the event type and time, and works out each day's
visitors as:

    visitors = entries - entries matched to a staff face within WINDOW seconds

It serves the daily totals as JSON for the camera wall dashboard, and the
per-hour history for every day for the visitor history page.

Python 3.9+ standard library only. Settings come from a JSON file (see
config.example.json); pass its path as the first argument.
"""

import hmac
import json
import os
import sqlite3
import sys
import threading
import time
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

KINDS = ("entry", "staff")
MAX_BODY = 1_000_000
MAX_HISTORY_DAYS = 400  # webhook bodies can carry a thumbnail; we read and drop it

DEFAULTS = {
    "listen": "0.0.0.0",
    "port": 8095,
    "database": "visitors.db",
    "timezone": "Pacific/Auckland",
    "shops": {"akl": "Auckland"},
    "token": "",
    "match_window_seconds": 30,
    # UniFi Protect 7 line crossing fires both ways (in and out). With 2, each
    # visit counts once: (crossings - staff crossings) / 2.
    "crossings_per_visit": 1,
    "keep_raw_events_days": 30,
    "allowed_origins": ["https://jasontwd.github.io"],
    "path_prefix": "/visitors",
}


def load_config(path):
    cfg = dict(DEFAULTS)
    if path:
        with open(path, encoding="utf-8") as f:
            cfg.update(json.load(f))
    if not cfg["token"] or len(cfg["token"]) < 16:
        sys.exit("Set a 'token' of at least 16 characters in the config file.")
    cfg["tz"] = ZoneInfo(cfg["timezone"])
    return cfg


# ---------- storage ----------

class Store:
    def __init__(self, path, tz):
        self.tz = tz
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY,
                shop TEXT NOT NULL,
                kind TEXT NOT NULL,
                ts_ms INTEGER NOT NULL,
                event_id TEXT,
                received_ms INTEGER NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS events_dedupe
                ON events (shop, kind, event_id) WHERE event_id IS NOT NULL;
            CREATE INDEX IF NOT EXISTS events_time ON events (shop, ts_ms);
            -- Totals for days whose raw events have been pruned.
            CREATE TABLE IF NOT EXISTS daily (
                shop TEXT NOT NULL,
                day TEXT NOT NULL,
                entries INTEGER NOT NULL,
                staff INTEGER NOT NULL,
                PRIMARY KEY (shop, day)
            );
            -- Per-hour totals for days whose raw events have been pruned.
            CREATE TABLE IF NOT EXISTS hourly (
                shop TEXT NOT NULL,
                day TEXT NOT NULL,
                hour INTEGER NOT NULL,
                entries INTEGER NOT NULL,
                staff INTEGER NOT NULL,
                PRIMARY KEY (shop, day, hour)
            );
        """)
        self.db.commit()

    def add(self, shop, kind, events):
        now = int(time.time() * 1000)
        added = 0
        with self.lock:
            for ts_ms, event_id in events:
                cur = self.db.execute(
                    "INSERT OR IGNORE INTO events (shop, kind, ts_ms, event_id, received_ms)"
                    " VALUES (?, ?, ?, ?, ?)", (shop, kind, ts_ms, event_id, now))
                added += cur.rowcount
            self.db.commit()
        return added

    def _day_bounds(self, day):
        start = datetime.combine(day, datetime.min.time(), self.tz)
        end = datetime.combine(day + timedelta(days=1), datetime.min.time(), self.tz)
        return int(start.timestamp() * 1000), int(end.timestamp() * 1000)

    def _raw_day(self, shop, day, window_ms):
        entries, staff_idx = self._raw_events(shop, day, window_ms)
        return entries, len(staff_idx)

    def _raw_events(self, shop, day, window_ms):
        """The day's entry times, and the indexes of those matched to staff."""
        lo, hi = self._day_bounds(day)
        entries, faces = self._load(shop, lo, hi, window_ms)
        return entries, set(matched_entries(entries, faces, window_ms))

    def _load(self, shop, lo, hi, window_ms):
        """Entry times in [lo, hi) and staff-face sightings as (start, end) spans."""
        rows = self.db.execute(
            "SELECT kind, ts_ms, event_id FROM events WHERE shop = ? AND ts_ms >= ? AND ts_ms < ?",
            (shop, lo - window_ms - MAX_FACE_SPAN_MS, hi + window_ms)).fetchall()
        entries = sorted(t for k, t, e in rows
                         if k == "entry" and lo <= t < hi and not is_test_event(e))
        faces = sorted(face_span(t, e) for k, t, e in rows
                       if k == "staff" and not is_test_event(e))
        return entries, faces

    def _raw_hours(self, shop, day, window_ms):
        """Entries and staff entries per hour (0-23) for one day, from raw events."""
        entries, staff_idx = self._raw_events(shop, day, window_ms)
        ent, stf = [0] * 24, [0] * 24
        for i, t in enumerate(entries):
            h = datetime.fromtimestamp(t / 1000, self.tz).hour
            ent[h] += 1
            if i in staff_idx:
                stf[h] += 1
        return ent, stf

    def day_detail(self, shop, day, window_ms):
        """(entries, staff, entries_by_hour, staff_by_hour) for one day.

        The hour lists are None for days pruned before hourly totals were kept.
        """
        key = day.isoformat()
        with self.lock:
            row = self.db.execute(
                "SELECT entries, staff FROM daily WHERE shop = ? AND day = ?",
                (shop, key)).fetchone()
            if row:
                hrs = self.db.execute(
                    "SELECT hour, entries, staff FROM hourly WHERE shop = ? AND day = ?",
                    (shop, key)).fetchall()
                if not hrs and row[0]:
                    return row[0], row[1], None, None
                ent, stf = [0] * 24, [0] * 24
                for h, e, s in hrs:
                    ent[h], stf[h] = e, s
                return row[0], row[1], ent, stf
            ent, stf = self._raw_hours(shop, day, window_ms)
            return sum(ent), sum(stf), ent, stf

    def day_totals(self, shop, day, window_ms):
        with self.lock:
            row = self.db.execute(
                "SELECT entries, staff FROM daily WHERE shop = ? AND day = ?",
                (shop, day.isoformat())).fetchone()
            if row:
                return row[0], row[1]
            entries, staff = self._raw_day(shop, day, window_ms)
            return len(entries), staff

    def hourly(self, shop, day, window_ms):
        """Visitors per hour (0-23) for one day, from raw events."""
        with self.lock:
            lo, hi = self._day_bounds(day)
            entries, faces = self._load(shop, lo, hi, window_ms)
        staff_set = set(matched_entries(entries, faces, window_ms))
        hours = [0] * 24
        for i, t in enumerate(entries):
            if i not in staff_set:
                hours[datetime.fromtimestamp(t / 1000, self.tz).hour] += 1
        return hours

    def prune(self, shops, keep_days, window_ms):
        """Freeze totals for old days, then delete their raw events."""
        cutoff = datetime.now(self.tz).date() - timedelta(days=keep_days)
        with self.lock:
            first = self.db.execute("SELECT MIN(ts_ms) FROM events").fetchone()[0]
            if first is None:
                return
            day = datetime.fromtimestamp(first / 1000, self.tz).date()
            while day < cutoff:
                for shop in shops:
                    ent, stf = self._raw_hours(shop, day, window_ms)
                    if sum(ent):
                        self.db.execute(
                            "INSERT OR REPLACE INTO daily (shop, day, entries, staff) VALUES (?, ?, ?, ?)",
                            (shop, day.isoformat(), sum(ent), sum(stf)))
                        for h in range(24):
                            if ent[h]:
                                self.db.execute(
                                    "INSERT OR REPLACE INTO hourly (shop, day, hour, entries, staff)"
                                    " VALUES (?, ?, ?, ?, ?)",
                                    (shop, day.isoformat(), h, ent[h], stf[h]))
                day += timedelta(days=1)
            lo, _ = self._day_bounds(cutoff)
            self.db.execute("DELETE FROM events WHERE ts_ms < ?",
                            (lo - window_ms - MAX_FACE_SPAN_MS,))
            self.db.commit()


# Protect sends a staff-face alarm when the person leaves view, but the event
# id (a UUIDv7) carries the time the face was first seen. A staff member who
# lingers in view, like someone unloading a delivery, can cross the door line
# long before the alarm arrives, so we match against the whole sighting.
MAX_FACE_SPAN_MS = 15 * 60 * 1000
TEST_EVENT_IDS = {"testEventId"}


def is_test_event(event_id):
    """Protect's "Test" button sends this fixed id; it is never a real person."""
    return event_id in TEST_EVENT_IDS


def uuid7_ms(event_id):
    """Milliseconds encoded at the start of a UUIDv7, or None."""
    if not event_id:
        return None
    h = str(event_id).replace("-", "")
    if len(h) != 32 or h[12] != "7":
        return None
    try:
        return int(h[:12], 16)
    except ValueError:
        return None


def face_span(ts_ms, event_id):
    """(start, end) of a staff-face sighting reported at ts_ms."""
    start = uuid7_ms(event_id)
    if start is None or not (ts_ms - MAX_FACE_SPAN_MS <= start <= ts_ms):
        start = ts_ms
    return (start, ts_ms)


def matched_entries(entries, faces, window_ms):
    """Indexes of entries that pair with a staff face seen within the window.

    A face is a sighting time or a (start, end) span; an entry matches when it
    falls inside the span widened by the window. Each sighting can excuse at
    most one entry, and each entry takes the closest unused sighting, so two
    staff walking in together need two faces.
    """
    spans = sorted(f if isinstance(f, tuple) else (f, f) for f in faces)
    used = [False] * len(spans)
    matched = []
    for i, t in enumerate(entries):
        best, best_gap = None, None
        for j, (a, b) in enumerate(spans):
            if a - window_ms > t:
                break
            if used[j] or t > b + window_ms:
                continue
            gap = 0 if a <= t <= b else min(abs(a - t), abs(b - t))
            if best_gap is None or gap < best_gap:
                best, best_gap = j, gap
        if best is not None:
            used[best] = True
            matched.append(i)
    return matched


def match_staff(entries, faces, window_ms):
    return len(matched_entries(entries, faces, window_ms))


# ---------- webhook parsing ----------

def to_ms(value):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v <= 0:
        return None
    return int(v if v > 1e12 else v * 1000)


def parse_events(body):
    """Pull (timestamp_ms, event_id) pairs out of a UniFi Alarm Manager webhook.

    The documented payload puts one item per detection under alarm.triggers,
    each with an eventId and a timestamp. Anything we can't read still counts
    once, at the time it arrived, so a format change never loses a visitor.
    Names, thumbnails and every other field are ignored and never stored.
    """
    now = int(time.time() * 1000)
    try:
        data = json.loads(body) if body else {}
    except ValueError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    alarm = data.get("alarm") if isinstance(data.get("alarm"), dict) else {}
    triggers = alarm.get("triggers") if isinstance(alarm.get("triggers"), list) else []
    top_ts = to_ms(data.get("timestamp")) or now
    events = []
    for trig in triggers:
        if not isinstance(trig, dict):
            continue
        ts = to_ms(trig.get("timestamp")) or top_ts
        eid = trig.get("eventId") or trig.get("event_id") or trig.get("id")
        events.append((ts, str(eid) if eid else None))
    if not events:
        events.append((top_ts, None))
    # A clock far in the future would park counts on the wrong day.
    return [(min(ts, now + 60_000), eid) for ts, eid in events]


# ---------- HTTP ----------

def make_handler(cfg, store):
    window_ms = int(cfg["match_window_seconds"] * 1000)
    per_visit = max(1, int(cfg.get("crossings_per_visit", 1)))
    shops = cfg["shops"]
    prefix = cfg["path_prefix"].rstrip("/")
    origins = set(cfg["allowed_origins"])

    class Handler(BaseHTTPRequestHandler):
        server_version = "VisitorCounter/1"

        def log_message(self, fmt, *args):  # quiet, no client details
            pass

        def _path(self):
            url = urlparse(self.path)
            path = url.path
            if prefix and (path == prefix or path.startswith(prefix + "/")):
                path = path[len(prefix):] or "/"
            return path, parse_qs(url.query)

        def _cors(self):
            origin = self.headers.get("Origin")
            if origin and origin in origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Private-Network", "true")

        def _json(self, code, obj):
            body = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET")
            self.send_header("Access-Control-Max-Age", "600")
            self.end_headers()

        def do_GET(self):
            path, query = self._path()
            if path == "/health":
                return self._json(200, {"ok": True})
            if path == "/api/counts":
                try:
                    days = max(1, min(400, int(query.get("days", ["14"])[0])))
                except ValueError:
                    days = 14
                today = datetime.now(cfg["tz"]).date()
                out = []
                for shop_id, name in shops.items():
                    rows = []
                    for n in range(days - 1, -1, -1):
                        d = today - timedelta(days=n)
                        entries, staff = store.day_totals(shop_id, d, window_ms)
                        rows.append({"date": d.isoformat(), "entries": entries,
                                     "staff": staff,
                                     "visitors": round((entries - staff) / per_visit)})
                    out.append({"id": shop_id, "name": name, "days": rows,
                                "today_by_hour": [round(h / per_visit) for h in
                                                  store.hourly(shop_id, today, window_ms)]})
                return self._json(200, {
                    "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "timezone": cfg["timezone"],
                    "shops": out,
                })
            if path == "/api/history":
                return self._history(query)
            self._json(404, {"error": "not found"})

        def _history(self, query):
            today = datetime.now(cfg["tz"]).date()

            def day_arg(name, default):
                try:
                    return date.fromisoformat(query.get(name, [""])[0])
                except ValueError:
                    return default

            end = min(day_arg("to", today), today)
            start = day_arg("from", end - timedelta(days=29))
            if start > end:
                start, end = end, start
            start = max(start, end - timedelta(days=MAX_HISTORY_DAYS - 1))

            def visits(e, s):
                return max(0, round((e - s) / per_visit))

            out = []
            for shop_id, name in shops.items():
                rows = []
                d = start
                while d <= end:
                    e, s, ent, stf = store.day_detail(shop_id, d, window_ms)
                    rows.append({
                        "date": d.isoformat(), "entries": e, "staff": s,
                        "visitors": visits(e, s),
                        "hours": None if ent is None else
                        [visits(ent[h], stf[h]) for h in range(24)],
                    })
                    d += timedelta(days=1)
                out.append({"id": shop_id, "name": name, "days": rows})
            return self._json(200, {
                "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "timezone": cfg["timezone"],
                "from": start.isoformat(), "to": end.isoformat(),
                "shops": out,
            })

        def do_POST(self):
            path, query = self._path()
            parts = path.strip("/").split("/")
            if len(parts) != 3 or parts[0] != "hook":
                return self._json(404, {"error": "not found"})
            _, shop, kind = parts
            token = (query.get("token") or [""])[0]
            auth = self.headers.get("Authorization", "")
            if auth.startswith("Bearer "):
                token = auth[7:]
            if not hmac.compare_digest(token.encode(), cfg["token"].encode()):
                return self._json(401, {"error": "bad token"})
            if shop not in shops or kind not in KINDS:
                return self._json(404, {"error": "unknown shop or kind"})
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                return self._json(413, {"error": "too large"})
            body = self.rfile.read(length) if length else b""
            added = store.add(shop, kind, parse_events(body))
            self._json(200, {"ok": True, "added": added})

    return Handler


def main():
    cfg = load_config(sys.argv[1] if len(sys.argv) > 1 else os.environ.get("VISITOR_COUNTER_CONFIG"))
    store = Store(cfg["database"], cfg["tz"])
    window_ms = int(cfg["match_window_seconds"] * 1000)

    def prune_loop():
        while True:
            try:
                store.prune(cfg["shops"], int(cfg["keep_raw_events_days"]), window_ms)
            except Exception as e:  # keep serving even if pruning fails
                print("prune failed:", e, file=sys.stderr)
            time.sleep(6 * 3600)

    threading.Thread(target=prune_loop, daemon=True).start()
    server = ThreadingHTTPServer((cfg["listen"], int(cfg["port"])), make_handler(cfg, store))
    print("Visitor counter on %s:%s for %s" % (cfg["listen"], cfg["port"], ", ".join(cfg["shops"].values())))
    server.serve_forever()


if __name__ == "__main__":
    main()
