#!/usr/bin/env bash
# Install the newest code from GitHub and restart the overlays. The saved title, ticker,
# logo and settings are kept (a copy of them is put in /var/lib/lgu-overlays/backups first).
#
#   sudo bash /opt/lgu-overlays/deploy/update.sh
set -euo pipefail

NAME=lgu-overlays
APP=/opt/$NAME
DATA=/var/lib/$NAME

if [ "$(id -u)" -ne 0 ]; then
  echo "Run it with sudo:  sudo bash $0"
  exit 1
fi

NODE="$(systemctl show -p ExecStart --value "$NAME" | sed -n 's/.*path=\([^ ;]*\).*/\1/p')"
[ -x "$NODE" ] || NODE="$(command -v node)"
NPM="$(dirname "$NODE")/npm"
[ -x "$NPM" ] || NPM="$(command -v npm)"

stamp="$(date +%Y-%m-%d-%H%M%S)"
mkdir -p "$DATA/backups/$stamp"
cp -a "$DATA"/*.json "$DATA"/logo* "$DATA/backups/$stamp/" 2>/dev/null || true
chown -R "$NAME:$NAME" "$DATA/backups"
ls -1dt "$DATA"/backups/*/ | tail -n +13 | xargs -r rm -rf   # keep the newest 12

git -C "$APP" pull --ff-only
(cd "$APP" && PATH="$(dirname "$NODE"):$PATH" "$NPM" ci --omit=dev --no-audit --no-fund --loglevel=error)
"$NODE" --check "$APP/server.js"
systemctl restart "$NAME"
sleep 3
systemctl is-active --quiet "$NAME" && echo "Updated and running." || { echo "Did not start: sudo journalctl -u $NAME -n 50"; exit 1; }
