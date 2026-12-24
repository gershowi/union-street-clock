import type { Frame } from '../display/frame';
import type { Action } from '../state';

/**
 * A physical or virtual display. The Pi implementation will wrap hzeller/rpi-rgb-led-matrix
 * (likely a small Python process fed frames over stdin), configured for the Adafruit Bonnet.
 */
export interface MatrixOutput {
  /** `brightness` is 0-100; the device applies it (frames are always full-intensity). */
  show(frame: Frame, brightness: number): void | Promise<void>;
  close(): void | Promise<void>;
}

/** Anything that produces user intents: GPIO button, voice recognizer, simulator. */
export interface InputSource {
  readonly name: string;
  start(dispatch: (action: Action) => void): void | Promise<void>;
  stop(): void | Promise<void>;
}

export class NullMatrix implements MatrixOutput {
  show(): void {}
  close(): void {}
}
