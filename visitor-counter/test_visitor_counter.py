import json
import os
import tempfile
import threading
import time
import unittest
import urllib.request
from datetime import datetime, timedelta
from http.server import ThreadingHTTPServer
from zoneinfo import ZoneInfo

import visitor_counter as vc

TZ = ZoneInfo("Pacific/Auckland")


class MatchTests(unittest.TestCase):
    def test_face_near_entry_counts_as_staff(self):
        self.assertEqual(vc.match_staff([100_000], [110_000], 30_000), 1)

    def test_face_outside_window_is_ignored(self):
        self.assertEqual(vc.match_staff([100_000], [200_000], 30_000), 0)

    def test_one_face_excuses_one_entry(self):
        self.assertEqual(vc.match_staff([100_000, 101_000], [100_500], 30_000), 1)

    def test_two_faces_two_entries(self):
        self.assertEqual(vc.match_staff([100_000, 101_000], [99_000, 102_000], 30_000), 2)


class ParseTests(unittest.TestCase):
    def test_triggers(self):
        body = json.dumps({"alarm": {"triggers": [
            {"key": "line", "eventId": "a", "timestamp": 1_700_000_000_000},
            {"key": "line", "eventId": "b", "timestamp": 1_700_000_001_000}]},
            "timestamp": 1_700_000_002_000}).encode()
        self.assertEqual(vc.parse_events(body),
                         [(1_700_000_000_000, "a"), (1_700_000_001_000, "b")])

    def test_unknown_body_counts_once(self):
        ev = vc.parse_events(b"not json")
        self.assertEqual(len(ev), 1)
        self.assertIsNone(ev[0][1])


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.cfg = dict(vc.DEFAULTS, token="x" * 20, database=os.path.join(self.dir.name, "v.db"))
        self.cfg["tz"] = TZ
        self.store = vc.Store(self.cfg["database"], TZ)
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), vc.make_handler(self.cfg, self.store))
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.srv.server_address[1]

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.store.db.close()
        self.dir.cleanup()

    def post(self, path, payload):
        req = urllib.request.Request(self.base + path, data=json.dumps(payload).encode(), method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code

    def get(self, path, origin=None):
        req = urllib.request.Request(self.base + path)
        if origin:
            req.add_header("Origin", origin)
        with urllib.request.urlopen(req) as r:
            return json.load(r), r.headers

    def hook(self, kind, ts, eid):
        return self.post("/visitors/hook/akl/%s?token=%s" % (kind, "x" * 20),
                         {"alarm": {"triggers": [{"eventId": eid, "timestamp": ts}]}})

    def test_counts(self):
        now = int(time.time() * 1000) - 60_000
        self.assertEqual(self.hook("entry", now, "e1"), 200)
        self.assertEqual(self.hook("entry", now, "e1"), 200)  # duplicate
        self.hook("entry", now + 5_000, "e2")
        self.hook("entry", now + 9_000, "e3")
        self.hook("staff", now + 4_000, "f1")
        data, headers = self.get("/visitors/api/counts?days=2", origin="https://jasontwd.github.io")
        today = data["shops"][0]["days"][-1]
        self.assertEqual((today["entries"], today["staff"], today["visitors"]), (3, 1, 2))
        self.assertEqual(sum(data["shops"][0]["today_by_hour"]), 2)
        self.assertEqual(headers["Access-Control-Allow-Origin"], "https://jasontwd.github.io")

    def test_crossings_per_visit(self):
        self.srv.shutdown(); self.srv.server_close()
        self.cfg["crossings_per_visit"] = 2
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), vc.make_handler(self.cfg, self.store))
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.srv.server_address[1]
        now = int(time.time() * 1000) - 60_000
        for i in range(4):
            self.hook("entry", now + i * 60_000 // 4, "c%d" % i)
        data, _ = self.get("/visitors/api/counts?days=1")
        self.assertEqual(data["shops"][0]["days"][-1]["visitors"], 2)

    def test_bad_token(self):
        self.assertEqual(self.post("/hook/akl/entry?token=nope", {}), 401)

    def test_unknown_shop(self):
        self.assertEqual(self.post("/hook/xyz/entry?token=" + "x" * 20, {}), 404)

    def test_prune_keeps_totals(self):
        old = datetime.now(TZ) - timedelta(days=40)
        ts = int(old.timestamp() * 1000)
        self.store.add("akl", "entry", [(ts, "o1"), (ts + 1000, "o2")])
        self.store.add("akl", "staff", [(ts, "of1")])
        self.store.prune(["akl"], 30, 30_000)
        self.assertEqual(self.store.db.execute("SELECT COUNT(*) FROM events").fetchone()[0], 0)
        self.assertEqual(self.store.day_totals("akl", old.date(), 30_000), (2, 1))

    def test_prune_keeps_hours(self):
        old = (datetime.now(TZ) - timedelta(days=40)).replace(hour=12, minute=10)
        ts = int(old.timestamp() * 1000)
        self.store.add("akl", "entry", [(ts, "h1"), (ts + 60_000, "h2"), (ts + 3_600_000, "h3")])
        self.store.add("akl", "staff", [(ts, "hf1")])
        self.store.prune(["akl"], 30, 30_000)
        e, s, ent, stf = self.store.day_detail("akl", old.date(), 30_000)
        self.assertEqual((e, s), (3, 1))
        self.assertEqual((ent[12], stf[12], ent[13], stf[13]), (2, 1, 1, 0))

    def test_history(self):
        now = datetime.now(TZ)
        ts = int(now.timestamp() * 1000) - 60_000
        self.hook("entry", ts, "x1")
        self.hook("entry", ts + 1000, "x2")
        self.hook("staff", ts, "xf")
        frm = (now.date() - timedelta(days=6)).isoformat()
        data, headers = self.get("/visitors/api/history?from=%s&to=2999-01-01" % frm,
                                 origin="https://jasontwd.github.io")
        days = data["shops"][0]["days"]
        self.assertEqual(len(days), 7)
        self.assertEqual(data["to"], now.date().isoformat())
        self.assertEqual(days[-1]["visitors"], 1)
        self.assertEqual(sum(days[-1]["hours"]), 1)
        self.assertEqual(days[0]["hours"], [0] * 24)
        self.assertEqual(headers["Access-Control-Allow-Origin"], "https://jasontwd.github.io")

    def test_history_old_daily_has_no_hours(self):
        self.store.db.execute("INSERT INTO daily VALUES ('akl', '2026-01-05', 7, 2)")
        data, _ = self.get("/visitors/api/history?from=2026-01-05&to=2026-01-05")
        row = data["shops"][0]["days"][0]
        self.assertEqual((row["visitors"], row["hours"]), (5, None))


if __name__ == "__main__":
    unittest.main()


class FaceSpanTests(unittest.TestCase):
    def test_uuid7_start_is_used(self):
        # Face first seen 60 s before Protect sent the alarm.
        end = 1_797_480_000_000
        start = end - 60_000
        eid = "%08x-%04x-7000-8000-000000000000" % (start >> 16, start & 0xFFFF)
        self.assertEqual(vc.face_span(end, eid), (start, end))

    def test_bad_or_far_ids_fall_back(self):
        self.assertEqual(vc.face_span(5_000_000, "not-a-uuid"), (5_000_000, 5_000_000))
        self.assertEqual(vc.face_span(5_000_000, None), (5_000_000, 5_000_000))

    def test_entry_inside_span_matches(self):
        # Entry 50 s into a 70 s sighting: outside a 30 s window of either
        # end-point alone, but inside the span.
        faces = [(1_000_000, 1_070_000)]
        self.assertEqual(vc.matched_entries([1_050_000], faces, 30_000), [0])
        self.assertEqual(vc.matched_entries([1_050_000], [1_070_000], 10_000), [])

    def test_one_face_excuses_one_entry(self):
        faces = [(1_000_000, 1_200_000)]
        self.assertEqual(vc.matched_entries([1_050_000, 1_100_000], faces, 30_000), [0])

    def test_test_event_ignored(self):
        self.assertTrue(vc.is_test_event("testEventId"))
        self.assertFalse(vc.is_test_event("01a2812e-5873-73d0-b060-5e225aee22ee"))
