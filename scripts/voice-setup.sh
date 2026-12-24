#!/usr/bin/env bash
# Local (Mac) setup for offline voice: Python venv with Vosk + the small English model,
# all inside .voice/ (gitignored). The Pi gets the same pieces from pi/setup.sh.
# Then: npm run dev:voice   (macOS will ask to allow microphone access for your terminal)
set -euo pipefail
cd "$(dirname "$0")/.."

VOSK_VERSION=0.3.44
SOUNDDEVICE_VERSION=0.5.6
MODEL=vosk-model-small-en-us-0.15
MODEL_SHA256=30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498

mkdir -p .voice
[[ -x .voice/venv/bin/python ]] || python3 -m venv .voice/venv
.voice/venv/bin/pip install -q --upgrade pip
.voice/venv/bin/pip install -q "vosk==$VOSK_VERSION" "sounddevice==$SOUNDDEVICE_VERSION"

if [[ ! -d .voice/$MODEL ]]; then
  curl -fL --progress-bar -o ".voice/$MODEL.zip" "https://alphacephei.com/vosk/models/$MODEL.zip"
  echo "$MODEL_SHA256  .voice/$MODEL.zip" | shasum -a 256 -c -
  unzip -q ".voice/$MODEL.zip" -d .voice
  rm ".voice/$MODEL.zip"
fi
echo "voice ready: .voice/$MODEL"
