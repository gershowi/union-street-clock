#!/usr/bin/env python3
"""Offline speech recognition for the Union St clock (Vosk, restricted grammar).

Reads a microphone (or a WAV file with --wav) and prints one JSON object per line:
    {"event": "ready", "device": "...", "rate": 48000}
    {"text": "hey subway manhattan"}
Only final results with some recognized text are printed; command parsing, the wake
phrase and the listening window all live in the Node app (src/input/voice.ts), which also
passes the grammar with --grammar. The process exits when stdin closes (parent gone).

Nothing leaves the device: audio is decoded locally and never stored.
"""

import argparse
import json
import os
import queue
import sys
import threading

DEFAULT_MODEL = "/usr/local/lib/union-street/vosk-model-small-en-us-0.15"


def parse_args(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--model", default=DEFAULT_MODEL, help="unpacked Vosk model directory")
    p.add_argument("--grammar", help="JSON list of phrases (plus \"[unk]\"); omit for free dictation")
    p.add_argument("--device", help="input device index or name substring (see --list-devices)")
    p.add_argument("--wav", help="decode this 16-bit mono WAV instead of the microphone, then exit")
    p.add_argument("--list-devices", action="store_true")
    return p.parse_args(argv)


def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def make_recognizer(args, rate):
    from vosk import KaldiRecognizer, Model, SetLogLevel

    SetLogLevel(-1)
    if not os.path.isdir(args.model):
        sys.exit(f"voice_bridge: model not found at {args.model}")
    model = Model(args.model)
    if args.grammar:
        return KaldiRecognizer(model, rate, args.grammar)
    return KaldiRecognizer(model, rate)


def final_text(result_json):
    text = json.loads(result_json).get("text", "").strip()
    if text:
        emit({"text": text})


def run_wav(args):
    import wave

    with wave.open(args.wav, "rb") as w:
        if w.getnchannels() != 1 or w.getsampwidth() != 2:
            sys.exit("voice_bridge: WAV must be 16-bit mono")
        rec = make_recognizer(args, w.getframerate())
        emit({"event": "ready", "device": args.wav, "rate": w.getframerate()})
        while True:
            data = w.readframes(4000)
            if not data:
                break
            if rec.AcceptWaveform(data):
                final_text(rec.Result())
        final_text(rec.FinalResult())


def pick_device(sd, wanted):
    """Explicit --device, else the default input, else the first device with an input.
    On a Pi the ALSA default is often HDMI (output only), so the fallback matters."""
    devices = sd.query_devices()
    if wanted is not None:
        if wanted.isdigit():
            return int(wanted)
        for i, d in enumerate(devices):
            if wanted.lower() in d["name"].lower() and d["max_input_channels"] > 0:
                return i
        sys.exit(f"voice_bridge: no input device matching {wanted!r}")
    try:
        default = sd.default.device[0]
        if default is not None and default >= 0 and devices[default]["max_input_channels"] > 0:
            return default
    except Exception:
        pass
    for i, d in enumerate(devices):
        if d["max_input_channels"] > 0:
            return i
    sys.exit("voice_bridge: no microphone found")


def run_mic(args):
    import sounddevice as sd

    device = pick_device(sd, args.device)
    info = sd.query_devices(device)
    # Use the device's native rate (USB mics often can't do 16 kHz); Vosk resamples.
    rate = int(info["default_samplerate"])
    rec = make_recognizer(args, rate)
    audio = queue.Queue(maxsize=50)

    def on_audio(data, frames, time, status):
        try:
            audio.put_nowait(bytes(data))
        except queue.Full:
            pass  # decoder fell behind; drop audio rather than grow memory

    with sd.RawInputStream(device=device, samplerate=rate, channels=1, dtype="int16",
                           blocksize=rate // 4, callback=on_audio):
        emit({"event": "ready", "device": info["name"], "rate": rate})
        while True:
            if rec.AcceptWaveform(audio.get()):
                final_text(rec.Result())


def exit_when_parent_goes():
    """The Node app keeps our stdin open; EOF means it exited (even uncleanly)."""
    def watch():
        try:
            while sys.stdin.buffer.read(4096):
                pass
        finally:
            os._exit(0)
    threading.Thread(target=watch, daemon=True).start()


def main(argv=None):
    args = parse_args(argv)
    if args.list_devices:
        import sounddevice as sd
        print(sd.query_devices())
        return
    if args.wav:
        run_wav(args)
        return
    exit_when_parent_goes()
    run_mic(args)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
