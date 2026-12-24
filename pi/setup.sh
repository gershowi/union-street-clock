#!/usr/bin/env bash
# One-time Raspberry Pi setup for the Union St clock. Idempotent; safe to re-run.
# Run from the Mac with `npm run pi:setup` (copies this file to the Pi and runs it with sudo).
#
# Installs: Node.js, hzeller/rpi-rgb-led-matrix (pinned) + Python bindings in a venv,
# Vosk offline speech recognition + its English model (checksum-verified),
# the root-owned matrix/voice bridge location, a dedicated `unionst` service account whose only
# sudo right is starting the bridge, and the systemd service.
# APP_USER (the SSH/deploy login) owns /opt/union-street; the service only reads it.
# Also disables onboard audio (required by the matrix library) and reserves CPU core 3
# for panel refresh to reduce flicker. Reboot afterwards.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "run with sudo" >&2; exit 1; }
APP_USER="${APP_USER:-${SUDO_USER:-}}"
[[ -n "$APP_USER" && "$APP_USER" != root ]] || { echo "set APP_USER to the login user" >&2; exit 1; }

HERE="$(cd "$(dirname "$0")" && pwd)"
APP_DIR=/opt/union-street
LIB_DIR=/usr/local/lib/union-street
MATRIX_SRC=/usr/local/src/rpi-rgb-led-matrix
MATRIX_REPO=https://github.com/hzeller/rpi-rgb-led-matrix
MATRIX_SHA=fed7fad18e333d4914f9e68d7e1fe88cf55397da # master, Dec 2026
NODE_MAJOR=24
VOSK_VERSION=0.3.44
SOUNDDEVICE_VERSION=0.5.6
VOSK_MODEL=vosk-model-small-en-us-0.15
VOSK_MODEL_SHA256=30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498
SERVICE_USER=unionst
BOOT=/boot/firmware
[[ -d $BOOT ]] || BOOT=/boot

step() { printf '\n==> %s\n' "$*"; }

step "apt packages"
apt-get update -q
apt-get install -y -q git rsync curl ca-certificates build-essential cmake \
  python3-dev python3-venv cython3 gpiod libportaudio2 unzip

step "Node.js $NODE_MAJOR"
if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt $NODE_MAJOR ]]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y -q nodejs
fi
node --version

step "rpi-rgb-led-matrix @ ${MATRIX_SHA:0:7}"
if [[ ! -d $MATRIX_SRC/.git ]]; then
  git clone -q "$MATRIX_REPO" "$MATRIX_SRC"
fi
git -C "$MATRIX_SRC" fetch -q origin
git -C "$MATRIX_SRC" checkout -q "$MATRIX_SHA"
make -s -C "$MATRIX_SRC/examples-api-use" # builds the `demo` used for the first hardware test

step "Python bindings (venv at $LIB_DIR/venv)"
mkdir -p "$LIB_DIR"
[[ -x $LIB_DIR/venv/bin/python ]] || python3 -m venv "$LIB_DIR/venv"
"$LIB_DIR/venv/bin/pip" install -q --upgrade pip
"$LIB_DIR/venv/bin/pip" install -q "$MATRIX_SRC"
"$LIB_DIR/venv/bin/python" -c 'import rgbmatrix; print("rgbmatrix import OK")'
# The bridge is copied here (root-owned) on every deploy; the sudoers rule points only here.
if [[ -f $HERE/matrix_bridge.py ]]; then
  install -o root -g root -m 0755 "$HERE/matrix_bridge.py" "$LIB_DIR/matrix_bridge.py"
fi

step "offline voice: Vosk $VOSK_VERSION + $VOSK_MODEL"
"$LIB_DIR/venv/bin/pip" install -q "vosk==$VOSK_VERSION" "sounddevice==$SOUNDDEVICE_VERSION"
if [[ ! -d $LIB_DIR/$VOSK_MODEL ]]; then
  MODEL_ZIP="$(mktemp --suffix=.zip)"
  curl -fsSL -o "$MODEL_ZIP" "https://alphacephei.com/vosk/models/$VOSK_MODEL.zip"
  echo "$VOSK_MODEL_SHA256  $MODEL_ZIP" | sha256sum -c --quiet -
  unzip -q "$MODEL_ZIP" -d "$LIB_DIR"
  rm -f "$MODEL_ZIP"
  chmod -R a+rX "$LIB_DIR/$VOSK_MODEL"
fi
if [[ -f $HERE/voice_bridge.py ]]; then
  install -o root -g root -m 0755 "$HERE/voice_bridge.py" "$LIB_DIR/voice_bridge.py"
fi

step "service account '$SERVICE_USER'"
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$SERVICE_USER"
fi
# /dev/gpiochip* for the button (gpiomon) and /dev/snd/* for the USB mic; no root needed.
usermod -aG gpio,audio "$SERVICE_USER"

step "sudoers rule for the bridge"
SUDOERS=/etc/sudoers.d/union-street
cat >"$SUDOERS.tmp" <<EOF
# Lets the clock service start the LED bridge as root (GPIO access); the library then
# drops to the 'daemon' user. Both paths are root-owned.
$SERVICE_USER ALL=(root) NOPASSWD: $LIB_DIR/venv/bin/python $LIB_DIR/matrix_bridge.py, $LIB_DIR/venv/bin/python $LIB_DIR/matrix_bridge.py *
EOF
visudo -cf "$SUDOERS.tmp" >/dev/null
install -o root -g root -m 0440 "$SUDOERS.tmp" "$SUDOERS"
rm -f "$SUDOERS.tmp"

step "disable onboard audio (conflicts with the matrix's PWM timing)"
CONFIG_TXT=$BOOT/config.txt
if grep -q '^dtparam=audio=on' "$CONFIG_TXT"; then
  sed -i 's/^dtparam=audio=on/dtparam=audio=off/' "$CONFIG_TXT"
elif ! grep -q '^dtparam=audio=off' "$CONFIG_TXT"; then
  echo 'dtparam=audio=off' >>"$CONFIG_TXT"
fi
echo 'blacklist snd_bcm2835' >/etc/modprobe.d/blacklist-rgb-matrix.conf

step "reserve CPU core 3 for panel refresh"
CMDLINE=$BOOT/cmdline.txt
if ! grep -q 'isolcpus=' "$CMDLINE"; then
  sed -i '1 s/$/ isolcpus=domain,managed_irq,3 nohz_full=3 rcu_nocbs=3 irqaffinity=0,1,2/' "$CMDLINE"
fi

step "app directory $APP_DIR"
install -d -o "$APP_USER" -g "$APP_USER" -m 0755 "$APP_DIR"

step "environment overrides /etc/default/union-street"
if [[ ! -f /etc/default/union-street ]]; then
  cat >/etc/default/union-street <<'EOF'
# Overrides for union-street.service. Apply with: sudo systemctl restart union-street
#
# Upper bound for panel brightness (1-100). Start low; raise once the enclosure is done.
MATRIX_MAX_BRIGHTNESS=50
# Extra bridge flags (see /usr/local/lib/union-street/matrix_bridge.py --help), e.g.
#   --slowdown 4                 if a Pi 4 shows garbage/flicker
#   --gpio-mapping adafruit-hat-pwm  after soldering the Bonnet's GPIO4-GPIO18 quality jumper
#   --rgb-sequence RBG           if colours are swapped
MATRIX_ARGS=
#
# Physical button: normally-open switch between this BCM GPIO and GND (internal pull-up).
# GPIO 25 (header pin 22, next to GND on pin 20) is unused by both Bonnet mappings.
# Uncomment once wired: tap = N/S, double-tap = both directions, hold 2 s = blank.
#BUTTON_GPIO=25
# Set to 0 to drop double-tap and make single taps instant (no 300 ms wait).
#BUTTON_DOUBLE_PRESS=1
#
# Offline voice commands ("hey subway manhattan") from the USB mic. Uncomment once the mic
# is plugged in. List devices with:
#   sudo -u unionst /usr/local/lib/union-street/venv/bin/python /usr/local/lib/union-street/voice_bridge.py --list-devices
# and pin one if the wrong input is picked, e.g. VOICE_ARGS=--device USB
#VOICE=vosk
#VOICE_ARGS=
#
# PORT=8787
EOF
fi

step "systemd service"
install -o root -g root -m 0644 "$HERE/union-street.service" /etc/systemd/system/union-street.service
systemctl daemon-reload
systemctl enable union-street >/dev/null
echo "enabled (starts after the first deploy and on every boot)"

cat <<EOF

Done. Reboot to apply the audio/CPU changes:  sudo reboot

Mic check (speak "hey subway manhattan"; Ctrl-C to stop):
  sudo -u $SERVICE_USER $LIB_DIR/venv/bin/python $LIB_DIR/voice_bridge.py

First hardware test (stop the clock service first if it is running):
  sudo systemctl stop union-street
  sudo $MATRIX_SRC/examples-api-use/demo -D0 --led-rows=32 --led-cols=64 \\
       --led-gpio-mapping=adafruit-hat --led-slowdown-gpio=2 --led-brightness=30
EOF
