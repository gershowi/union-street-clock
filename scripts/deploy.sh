#!/usr/bin/env bash
# Deploy the clock to the Pi over SSH.
#   npm run pi:setup   one-time provisioning (runs pi/setup.sh with sudo on the Pi)
#   npm run deploy     build simulator, rsync the app, npm ci, restart the service
#
# PI_HOST defaults to pi@unionst.local (set the hostname/user in Raspberry Pi Imager).
set -euo pipefail

PI_HOST="${PI_HOST:-pi@unionst.local}"
APP_DIR=/opt/union-street
LIB_DIR=/usr/local/lib/union-street
cd "$(dirname "$0")/.."

if [[ "${1:-}" == "--setup" ]]; then
  # mktemp -d gives a fresh 0700 directory, so nobody else on the Pi can swap the script.
  STAGE="$(ssh "$PI_HOST" 'mktemp -d /tmp/union-street-setup.XXXXXX')"
  [[ "$STAGE" == /tmp/union-street-setup.* ]] || { echo "could not create staging dir on Pi" >&2; exit 1; }
  trap 'ssh "$PI_HOST" "rm -rf $STAGE"' EXIT
  scp -q pi/setup.sh pi/union-street.service pi/matrix_bridge.py pi/voice_bridge.py "$PI_HOST:$STAGE/"
  ssh -t "$PI_HOST" "sudo bash $STAGE/setup.sh"
  exit 0
fi

echo "==> building simulator (served by the Pi at http://<pi>:8787)"
npm run -s build:sim

echo "==> syncing to $PI_HOST:$APP_DIR"
# The service runs as a separate read-only account, so make sure everything is world-readable.
rsync -az --delete --chmod=Dgo+rx,Fgo+r \
  --exclude node_modules --exclude .git --exclude .DS_Store --exclude '*.log' --exclude .playwright-mcp --exclude .voice \
  ./ "$PI_HOST:$APP_DIR/"

echo "==> installing dependencies and restarting"
ssh "$PI_HOST" bash -s <<EOF
set -euo pipefail
cd $APP_DIR
npm ci --omit=dev --no-audit --no-fund --loglevel=error
sudo install -o root -g root -m 0755 pi/matrix_bridge.py $LIB_DIR/matrix_bridge.py
sudo install -o root -g root -m 0755 pi/voice_bridge.py $LIB_DIR/voice_bridge.py
sudo systemctl restart union-street
sleep 4
systemctl is-active union-street
journalctl -u union-street -n 8 --no-pager -o cat
EOF
