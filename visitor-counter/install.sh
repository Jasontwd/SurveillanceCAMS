#!/usr/bin/env bash
# Install the visitor counter on a Raspberry Pi (or any Debian/Ubuntu box).
# Run from this folder:  sudo ./install.sh akl Auckland
# For Christchurch's box: sudo ./install.sh chc Christchurch
set -euo pipefail

SHOP_ID="${1:-akl}"
SHOP_NAME="${2:-Auckland}"

if [ "$(id -u)" -ne 0 ]; then echo "Run with sudo." >&2; exit 1; fi
python3 -c 'import zoneinfo, sqlite3' || { echo "Needs Python 3.9+." >&2; exit 1; }

id visitor-counter >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin visitor-counter
install -d /opt/visitor-counter /etc/visitor-counter
install -m 0644 visitor_counter.py /opt/visitor-counter/

if [ ! -f /etc/visitor-counter/config.json ]; then
  TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
  cat > /etc/visitor-counter/config.json <<JSON
{
  "port": 8095,
  "database": "/var/lib/visitor-counter/visitors.db",
  "timezone": "Pacific/Auckland",
  "shops": { "$SHOP_ID": "$SHOP_NAME" },
  "token": "$TOKEN",
  "match_window_seconds": 30,
  "crossings_per_visit": 1,
  "keep_raw_events_days": 30,
  "allowed_origins": ["https://jasontwd.github.io"],
  "path_prefix": "/visitors"
}
JSON
  chown root:visitor-counter /etc/visitor-counter/config.json
  chmod 0640 /etc/visitor-counter/config.json
fi

install -m 0644 visitor-counter.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now visitor-counter
sleep 1
curl -fsS http://127.0.0.1:8095/health && echo

# Let the camera wall reach the counts over Tailscale (HTTPS, tailnet only).
if command -v tailscale >/dev/null 2>&1; then
  tailscale serve --bg --set-path /visitors http://127.0.0.1:8095 || \
    echo "tailscale serve failed; run it by hand (see README)." >&2
fi

LAN_IP="$(hostname -I | awk '{print $1}')"
TOKEN="$(python3 -c 'import json; print(json.load(open("/etc/visitor-counter/config.json"))["token"])')"
cat <<MSG

Done. Webhook URLs for UniFi Alarm Manager (keep them private):
  Door entries: http://$LAN_IP:8095/hook/$SHOP_ID/entry?token=$TOKEN
  Staff faces:  http://$LAN_IP:8095/hook/$SHOP_ID/staff?token=$TOKEN

Counter address for the camera wall Setup form:
  https://$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null || echo "<this-box>.<tailnet>.ts.net")/visitors
MSG
