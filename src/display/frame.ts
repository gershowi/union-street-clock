export type RGB = readonly [number, number, number];

export const WIDTH = 64;
export const HEIGHT = 32;

/** Packed RGB888 framebuffer, row-major. Shared format for simulator and hardware. */
export class Frame {
  readonly pixels: Uint8Array;

  constructor(readonly width = WIDTH, readonly height = HEIGHT) {
    this.pixels = new Uint8Array(width * height * 3);
  }

  set(x: number, y: number, [r, g, b]: RGB): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 3;
    this.pixels[i] = r;
    this.pixels[i + 1] = g;
    this.pixels[i + 2] = b;
  }

  get(x: number, y: number): RGB {
    const i = (y * this.width + x) * 3;
    return [this.pixels[i]!, this.pixels[i + 1]!, this.pixels[i + 2]!];
  }

  fillRect(x: number, y: number, w: number, h: number, color: RGB): void {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, color);
  }

  isBlank(): boolean {
    return this.pixels.every((v) => v === 0);
  }
}
