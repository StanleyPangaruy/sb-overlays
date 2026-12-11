#!/usr/bin/env bash
# Set up LGU Overlays on the cPanel/WHM server (AlmaLinux 9, GoDaddy VPS) that also hosts
# livelopez.gov.ph and other sites. Same approach as monitor.livelopez.gov.ph. Guide: README,
# "Hosting on the VPS".
#
#   sudo bash setup-cpanel.sh CPANEL_USER [ADDRESS]
#
#   CPANEL_USER  the cPanel account that owns the subdomain (WHM → List Accounts)
#   ADDRESS      the subdomain, created first in that cPanel account
#                (default: overlay.livelopez.gov.ph)
#
# The overlays run as the "lgu-overlays" service on 127.0.0.1 only; cPanel's Apache forwards
# just that subdomain to it, including the live connection (/ws). Nothing else on the server
# is changed: no system upgrade, no change to other sites, and if Apache rejects the new
# settings they are removed again before Apache restarts.
#
# Safe to run again: it keeps the saved title/ticker/logo, the settings file and the port.
set -euo pipefail

REPO="${OVERLAYS_REPO:-https://github.com/StanleyPangaruy/sb-overlays.git}"
NAME=lgu-overlays
APP=/opt/$NAME
DATA=/var/lib/$NAME
ENV_DIR=/etc/$NAME
ENV_FILE=$ENV_DIR/env
CPUSER="${1:-}"
ADDRESS="${2:-overlay.livelopez.gov.ph}"

fail() { echo; echo "Stopped: $*"; exit 1; }
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>20||(a===20&&b>=12)?0:1)' 2>/dev/null; }

if [ "$(id -u)" -ne 0 ]; then
  echo "Run it as root:  sudo bash $0 CPANEL_USER [ADDRESS]"
  exit 1
fi

echo "== 1/7 Checking this server"
[ -n "$CPUSER" ] || fail "give the cPanel account name:  sudo bash $0 CPANEL_USER [ADDRESS]"
[ -d /usr/local/cpanel ] || fail "this is not a cPanel server."
command -v dnf >/dev/null || fail "dnf not found; this script is for AlmaLinux/RHEL 9."
[ -f "/var/cpanel/users/$CPUSER" ] || fail "no cPanel account named \"$CPUSER\" (WHM → List Accounts shows the names)."
[ -f "/var/cpanel/userdata/$CPUSER/$ADDRESS" ] || fail "$ADDRESS is not a domain of \"$CPUSER\" yet.
  In cPanel (as $CPUSER) → Domains → Create A New Domain → $ADDRESS, then run this again."
MODULES="$(/usr/sbin/httpd -M 2>/dev/null || true)"
for module in proxy_module proxy_http_module proxy_wstunnel_module headers_module rewrite_module; do
  grep -qw "$module" <<<"$MODULES" \
    || fail "Apache module $module is off. Turn it on in WHM → EasyApache 4 → Customize → Apache Modules (mod_${module%_module}), then run this again."
done
/usr/sbin/httpd -t >/dev/null 2>&1 \
  || fail "Apache's current settings already have a problem (httpd -t). Fix that first; nothing was changed."
[ -f "/var/cpanel/userdata/$CPUSER/${ADDRESS}_SSL" ] \
  || fail "$ADDRESS has no HTTPS certificate in cPanel yet. Install the Cloudflare origin
  certificate first (cPanel → SSL/TLS → Manage SSL sites), then run this again."
if command -v getenforce >/dev/null && [ "$(getenforce)" = "Enforcing" ]; then
  echo "SELinux is enforcing: allowing Apache to forward to the overlays."
  setsebool -P httpd_can_network_connect 1
fi
echo "OK: cPanel account $CPUSER, address $ADDRESS"

echo "== 2/7 Node.js (20.12 or newer)"
NODE=""
for candidate in "$(command -v node 2>/dev/null || true)" /opt/cpanel/ea-nodejs22/bin/node /opt/cpanel/ea-nodejs20/bin/node; do
  if [ -n "$candidate" ] && [ -x "$candidate" ] && node_ok "$candidate"; then NODE="$candidate"; break; fi
done
if [ -z "$NODE" ]; then
  # cPanel's own Node.js package installs in /opt/cpanel/ea-nodejs22 next to anything already
  # on the server, so the system's Node.js (and whatever uses it) is left exactly as it is.
  echo "Installing cPanel's Node.js package (ea-nodejs22) in /opt/cpanel; the system's Node.js is not touched."
  if dnf install -y -q ea-nodejs22 >/dev/null 2>&1; then NODE=/opt/cpanel/ea-nodejs22/bin/node
  elif dnf install -y -q ea-nodejs20 >/dev/null 2>&1; then NODE=/opt/cpanel/ea-nodejs20/bin/node
  else fail "could not install ea-nodejs22 or ea-nodejs20. Install one in WHM → EasyApache 4 → Customize → Additional Packages, then run this again."
  fi
  node_ok "$NODE" || fail "Node.js $("$NODE" -v) is too old; 20.12 or newer is needed."
fi
NPM="$(dirname "$NODE")/npm"
[ -x "$NPM" ] || NPM="$(command -v npm)"
dnf install -y -q git >/dev/null
echo "OK: $NODE ($("$NODE" -v))"

echo "== 3/7 Overlay code"
id "$NAME" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /sbin/nologin "$NAME"
mkdir -p "$DATA/backups" "$ENV_DIR"
chown -R "$NAME:$NAME" "$DATA"
chmod 750 "$DATA"
if [ -d "$APP/.git" ]; then
  git -C "$APP" pull -q --ff-only
else
  git clone -q "$REPO" "$APP"
fi
(cd "$APP" && PATH="$(dirname "$NODE"):$PATH" "$NPM" ci --omit=dev --no-audit --no-fund --loglevel=error)
"$NODE" --check "$APP/server.js"

echo "== 4/7 Settings"
if [ ! -f "$ENV_FILE" ]; then
  PORT=8780
  while [ -n "$(ss -Hltn "sport = :$PORT")" ]; do PORT=$((PORT + 1)); done
  echo "Choose the control panel password (it is not shown; at least 8 characters,"
  echo "no quotes or backslashes)."
  while true; do
    read -r -s -p "Password: " PASS1 < /dev/tty; echo
    read -r -s -p "Again:    " PASS2 < /dev/tty; echo
    if [ "$PASS1" != "$PASS2" ]; then echo "They don't match. Try again."; continue; fi
    if [ "${#PASS1}" -lt 8 ]; then echo "Use at least 8 characters."; continue; fi
    case "$PASS1" in *\'*|*\"*|*\\*) echo "Leave out quotes and backslashes."; continue;; esac
    break
  done
  echo
  echo "Optional, press Enter to skip (you can add it later in $ENV_FILE):"
  read -r -s -p "Anthropic API key, for the AI ticker rewrite (not shown): " AIKEY < /dev/tty || AIKEY=""; echo
  umask 077
  cat > "$ENV_FILE" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=$PORT
DATA_DIR=$DATA
CONTROL_PASSWORD='$PASS1'
SESSION_SECRET=$(openssl rand -hex 32)
ANTHROPIC_API_KEY=$AIKEY
EOF
  umask 022
  chown "root:$NAME" "$ENV_FILE"
  chmod 640 "$ENV_FILE"
  unset PASS1 PASS2 AIKEY
fi
PORT="$(grep '^PORT=' "$ENV_FILE" | cut -d= -f2)"
[ -n "$PORT" ] || fail "PORT is missing from $ENV_FILE."

echo "== 5/7 Overlay service (127.0.0.1:$PORT)"
cat > "/etc/systemd/system/$NAME.service" <<EOF
[Unit]
Description=LGU Overlays (lower third, ticker, corner badge)
After=network-online.target
Wants=network-online.target

[Service]
User=$NAME
Group=$NAME
EnvironmentFile=$ENV_FILE
WorkingDirectory=$APP
ExecStart=$NODE $APP/server.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable "$NAME" >/dev/null
systemctl restart "$NAME"
sleep 3
systemctl is-active --quiet "$NAME" || fail "the overlays did not start. See:  journalctl -u $NAME -n 50"

echo "== 6/7 Apache: forward $ADDRESS to the overlays"
SSL_DIR="/etc/apache2/conf.d/userdata/ssl/2_4/$CPUSER/$ADDRESS"
STD_DIR="/etc/apache2/conf.d/userdata/std/2_4/$CPUSER/$ADDRESS"
mkdir -p "$SSL_DIR" "$STD_DIR"
cat > "$SSL_DIR/$NAME.conf" <<EOF
# LGU Overlays (written by deploy/setup-cpanel.sh): this subdomain only.
ProxyPreserveHost On
ProxyTimeout 120
ProxyPass "/.well-known/" "!"
ProxyPass "/ws" "ws://127.0.0.1:$PORT/ws"
ProxyPass "/" "http://127.0.0.1:$PORT/"
ProxyPassReverse "/" "http://127.0.0.1:$PORT/"
RequestHeader set X-Forwarded-Proto "https"
EOF
cat > "$STD_DIR/$NAME.conf" <<EOF
# LGU Overlays (written by deploy/setup-cpanel.sh): plain http goes to https.
RewriteEngine On
RewriteCond %{REQUEST_URI} !^/\.well-known/
RewriteRule ^/?(.*)$ https://$ADDRESS/\$1 [R=301,L]
EOF
/usr/local/cpanel/scripts/rebuildhttpdconf >/dev/null
if ! /usr/sbin/httpd -t >/dev/null 2>&1; then
  /usr/sbin/httpd -t || true
  rm -f "$SSL_DIR/$NAME.conf" "$STD_DIR/$NAME.conf"
  /usr/local/cpanel/scripts/rebuildhttpdconf >/dev/null
  fail "Apache rejected the new settings (above). They were removed again; Apache was not restarted and the other sites are unchanged."
fi
/usr/local/cpanel/scripts/restartsrv_httpd >/dev/null

# cPanel's NGINX (ea-nginx) sits in front of Apache on this server and drops the WebSocket
# upgrade, so send /ws for this subdomain straight from NGINX to the overlays.
NGINX_DIR="/etc/nginx/conf.d/users/$CPUSER/$ADDRESS"
if [ -d /etc/nginx/conf.d/users ] && command -v nginx >/dev/null; then
  mkdir -p "$NGINX_DIR"
  cat > "$NGINX_DIR/$NAME-ws.conf" <<EOF
# LGU Overlays (written by deploy/setup-cpanel.sh): live connection for this subdomain only.
location /ws {
    proxy_pass http://127.0.0.1:$PORT;
    proxy_http_version 1.1;
    proxy_set_header Upgrade \$http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 1h;
    proxy_send_timeout 1h;
}
EOF
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx
  else
    nginx -t || true
    rm -f "$NGINX_DIR/$NAME-ws.conf"
    fail "NGINX rejected the live-connection settings (above). They were removed again; NGINX was not reloaded."
  fi
fi

echo "== 7/7 Checking it on this server"
sleep 2
at() { curl -sk --http1.1 --resolve "$ADDRESS:443:127.0.0.1" "$@"; }
overlay="$(at -o /dev/null -w '%{http_code}' "https://$ADDRESS/overlay" || true)"
panel="$(at -o /dev/null -w '%{http_code}' "https://$ADDRESS/control" || true)"
live="$(at -o /dev/null -w '%{http_code}' --max-time 3 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' "https://$ADDRESS/ws" || true)"
echo
echo "  overlay page:     HTTP $overlay  (200 = OK)"
echo "  control panel:    HTTP $panel  (302 = sends you to the login page, as it should)"
echo "  live connection:  HTTP $live  (101 = OK)"
echo
if [ "$overlay" = "200" ] && [ "$live" = "101" ]; then
  echo "Done. https://$ADDRESS works on this server."
else
  echo "Something is not answering yet. Check:"
  echo "  journalctl -u $NAME -n 50"
  echo "  tail -n 50 /etc/apache2/logs/error_log"
fi
echo
echo "Next (README, Hosting on the VPS): Cloudflare DNS record (Proxied), SSL rule, cache rule."
echo "Updates later:  sudo bash $APP/deploy/update.sh"
