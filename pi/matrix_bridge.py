#!/usr/bin/env python3
"""Drive a HUB75 panel (hzeller/rpi-rgb-led-matrix) from frames streamed on stdin.

Protocol (one message per frame, no framing beyond fixed size):
    1 byte      brightness, 0-100 (values above 100 are clamped)
    W*H*3 bytes RGB888 pixels, row-major (same layout as src/display/frame.ts)

The Node app (src/hardware/hzellerMatrix.ts) spawns this process and writes frames.
EOF on stdin clears the panel and exits 0. A truncated frame exits 2.

`--backend null` needs no hardware or rgbmatrix module: it prints one summary line per
frame to stdout, so the protocol can be tested on a Mac.
"""

import argparse
import os
import signal
import sys


def parse_args(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--backend", choices=["hzeller", "null"], default="hzeller")
    p.add_argument("--width", type=int, default=64)
    p.add_argument("--height", type=int, default=32)
    p.add_argument("--gpio-mapping", default="adafruit-hat",
                   help="'adafruit-hat', or 'adafruit-hat-pwm' with the GPIO4-GPIO18 quality jumper")
    p.add_argument("--slowdown", type=int, default=2,
                   help="--led-slowdown-gpio; raise to 3-4 if a Pi 4 shows garbage or flicker")
    p.add_argument("--pwm-bits", type=int, default=11)
    p.add_argument("--pwm-lsb-ns", type=int, default=0, help="0 = library default")
    p.add_argument("--limit-refresh-hz", type=int, default=0, help="0 = unlimited")
    p.add_argument("--no-hardware-pulse", action="store_true",
                   help="use if onboard audio cannot be disabled (lower quality)")
    p.add_argument("--rgb-sequence", default="RGB", help="fix swapped colours, e.g. RBG")
    return p.parse_args(argv)


class NullBackend:
    def __init__(self, args):
        self.out = sys.stdout

    def show(self, brightness, pixels):
        lit = sum(1 for i in range(0, len(pixels), 3) if pixels[i] or pixels[i + 1] or pixels[i + 2])
        self.out.write("frame brightness=%d lit=%d\n" % (brightness, lit))
        self.out.flush()

    def clear(self):
        pass


class HzellerBackend:
    def __init__(self, args):
        from rgbmatrix import RGBMatrix, RGBMatrixOptions  # only available on the Pi

        o = RGBMatrixOptions()
        o.rows = args.height
        o.cols = args.width
        o.chain_length = 1
        o.parallel = 1
        o.hardware_mapping = args.gpio_mapping
        o.gpio_slowdown = args.slowdown
        o.pwm_bits = args.pwm_bits
        if args.pwm_lsb_ns:
            o.pwm_lsb_nanoseconds = args.pwm_lsb_ns
        o.limit_refresh_rate_hz = args.limit_refresh_hz
        o.disable_hardware_pulsing = args.no_hardware_pulse
        o.led_rgb_sequence = args.rgb_sequence
        o.brightness = 30
        # Started via sudo for GPIO access; the library then drops to the 'daemon' user.
        # stdin is already open, so frames keep flowing after the drop.
        o.drop_privileges = True
        self.width = args.width
        self.height = args.height
        self.matrix = RGBMatrix(options=o)
        self.canvas = self.matrix.CreateFrameCanvas()

    def show(self, brightness, pixels):
        c = self.canvas
        c.Clear()
        c.brightness = max(1, brightness)  # library range is 1-100; blanking is a black frame
        set_pixel = c.SetPixel
        w = self.width
        # Frames are mostly black; only touch lit pixels.
        for i in range(0, len(pixels), 3):
            r, g, b = pixels[i], pixels[i + 1], pixels[i + 2]
            if r or g or b:
                p = i // 3
                set_pixel(p % w, p // w, r, g, b)
        self.canvas = self.matrix.SwapOnVSync(c)

    def clear(self):
        self.matrix.Clear()


def read_exact(fd, n):
    """Returns n bytes, None on clean EOF at a frame boundary; raises EOFError mid-frame."""
    buf = bytearray()
    while len(buf) < n:
        chunk = os.read(fd, n - len(buf))
        if not chunk:
            if not buf:
                return None
            raise EOFError("truncated frame: got %d of %d bytes" % (len(buf), n))
        buf.extend(chunk)
    return bytes(buf)


def main(argv=None):
    args = parse_args(argv)
    frame_size = 1 + args.width * args.height * 3
    backend = NullBackend(args) if args.backend == "null" else HzellerBackend(args)

    def on_term(signum, _frame):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, on_term)
    frames = 0
    code = 0
    try:
        while True:
            msg = read_exact(0, frame_size)
            if msg is None:
                break
            backend.show(min(msg[0], 100), msg[1:])
            frames += 1
    except EOFError as e:
        sys.stderr.write("matrix-bridge: %s\n" % e)
        code = 2
    except KeyboardInterrupt:
        pass
    finally:
        backend.clear()
        sys.stderr.write("matrix-bridge: exiting after %d frames\n" % frames)
    return code


if __name__ == "__main__":
    sys.exit(main())
