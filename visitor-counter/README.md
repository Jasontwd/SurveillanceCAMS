# Visitor counter

Counts customer visits at each shop's front door and serves daily totals to the camera wall.

UniFi Protect does the detecting. Its Alarm Manager sends this small service a webhook every time
someone crosses the door line inward, and every time it recognises an enrolled staff face at the door.
The service stores only the event type and time (no names, photos or face data) and works out:

```
visitors = door entries - entries matched to a staff face within 30 seconds
```

Each staff face sighting can excuse one entry, so two staff walking in together need two sightings.
A staff member whose face isn't recognised (looking down, hood up) gets counted as a visitor, so treat
the numbers as a good estimate, not an exact count.

Before turning face recognition on, work through the privacy pack (assessment, staff consent,
door sign): https://claude.ai/artifact/TYvkL46X5BVFamJJYrojfH. Door counting on its own can start first.

## Hardware

| Shop | Door camera | Line counting | Staff face recognition |
| --- | --- | --- | --- |
| Auckland | FRONT DOOR G6, G6 Turret (installed Dec 2026) | Built in, one-way | Built in |
| Christchurch | Not bought yet | Buy a G6/AI-series camera: both are built in | |

The Auckland Front DESK CAM sees the door from a high corner at the far edge of its view. That's fine
for a line count, but faces there are small and steep, so recognition may miss a lot of staff. A
G6/AI-series camera at about head height, looking at people as they come in, will recognise staff far
more reliably than adding an AI Port to the existing camera.

## Install on the shop box

On the Raspberry Pi (or any always-on Debian/Ubuntu box on the shop network), copy this folder over and run:

```
sudo ./install.sh akl Auckland          # Christchurch box: sudo ./install.sh chc Christchurch
```

It installs a `visitor-counter` systemd service on port 8095, writes `/etc/visitor-counter/config.json`
with a random token, publishes the counts over Tailscale at `https://<box>.<tailnet>.ts.net/visitors`
(tailnet only), and prints the two webhook URLs for UniFi. Keep those URLs private: the token in them
lets anyone on the shop network add counts.

Check it: `curl http://127.0.0.1:8095/visitors/api/counts?days=2`

If `tailscale serve` was already set up for the camera relay, the counter is added at `/visitors` next
to it. To add it by hand: `sudo tailscale serve --bg --set-path /visitors http://127.0.0.1:8095`.

## Running it away from the shop (Tailscale Funnel)

The counter doesn't have to sit in the shop. Formtech runs it on the HQ NAS in Christchurch
(`formtech-nas`), and the Auckland console reaches it over the internet through Tailscale Funnel:

```
sudo tailscale funnel --bg --set-path /visitors http://127.0.0.1:8095
```

UniFi then posts to `https://formtech-nas.<tailnet>.ts.net/visitors/hook/akl/entry?token=...`. Funnel
needs HTTPS certificates turned on for the tailnet and the `funnel` node attribute in the tailnet policy.
The webhook token is what keeps strangers from adding counts, and the counts page becomes readable from
anywhere (daily totals only, no names or images). On a NAS without systemd, use `docker-compose.yml`.

## Set up UniFi Protect

1. **Door line.** Open the door camera > Settings > Spatial Intelligence > Create New > **Line Crossing**.
   Drag the line across the floor just inside the door, tick **Person** only, and set **Direction** so only
   walking in counts (A→B with A on the door side). Auckland's G6 "Front door entry" line was set up this
   way on 12 Dec 2026, with Count Detections on and a daily reset. Older G5 lines have no direction
   setting and fire both ways; for those set `crossings_per_visit` to 2.
2. **Webhook for entries.** Alarm Manager > Create Automation. Trigger: Cameras > **Line Crossing** (leave
   *Count* unticked), applied to the "Front door entry" line. Action: **Webhook > Custom Webhook**, POST,
   URL = the *Door entries* URL from the install script. Save, then
   use **Test** and check that `curl .../api/counts` shows one entry.
3. **Known staff faces** (only after the privacy checklist is done). In Protect's Faces page, name the
   enrolled staff and put them in a group such as "Staff". Enrol only people who signed the consent form.
4. **Webhook for staff.** Create a second automation. Trigger: Cameras > **Person > Known Face**, applied
   to the door camera only. Action: **Webhook > Custom Webhook**, POST, URL = the *Staff faces* URL.
5. **Dashboard.** On each screen, open the camera wall's **Setup** and paste the counter address
   (`https://<box>.<tailnet>.ts.net/visitors`) into *Visitor counter addresses*. Add one line per shop box.

The menu names above follow Protect 6. If they differ on your console, the trigger to look for is the
line crossing or face event on the door camera, and the action is a POST webhook.

## Settings (`/etc/visitor-counter/config.json`)

| Key | Default | Meaning |
| --- | --- | --- |
| `shops` | `{"akl": "Auckland"}` | Shop ids used in webhook URLs, and their names on the dashboard |
| `token` | random | Required on every webhook (`?token=` or `Authorization: Bearer`) |
| `match_window_seconds` | `30` | How close a staff face must be to an entry to cancel it |
| `crossings_per_visit` | `1` | 1 for a one-way line (G6), 2 when the line fires both in and out |
| `keep_raw_events_days` | `30` | Raw events older than this are reduced to daily totals and deleted |
| `allowed_origins` | GitHub Pages site | Web pages allowed to read the counts |
| `timezone` | `Pacific/Auckland` | Where a day starts and ends |

Restart after changes: `sudo systemctl restart visitor-counter`.

## API

- `POST /visitors/hook/<shop>/entry` and `/staff`: UniFi webhooks. Reads the event times and ids from
  `alarm.triggers`; duplicates (same event id) are ignored.
- `GET /visitors/api/counts?days=14`: per shop, a row per day (`entries`, `staff`, `visitors`) and
  `today_by_hour`.
- `GET /visitors/api/history?from=YYYY-MM-DD&to=YYYY-MM-DD`: per shop, a row per day with `hours`
  (24 visitor counts, midnight first). Up to 400 days; `hours` is `null` for days pruned before
  hourly totals were kept. Used by the history page (`camera-wall/history.html`).
- `GET /visitors/health`

Run the tests with `python3 -m unittest` in this folder.

## Viewing from the website

The camera wall is served from GitHub Pages but reads the counts from the box over Tailscale, so the
screen showing it must be on the same tailnet as the box. Chrome may ask once to allow the page to reach
devices on the local network; allow it.
