import type { Action } from '../state';
import type { DisplayState } from '../types';

export type Gesture = 'single' | 'double' | 'hold';

export interface GestureOptions {
  /** Edges within this long after an accepted edge are treated as contact bounce. */
  debounceMs: number;
  /** A second press released within this window after the first counts as a double press. */
  doublePressMs: number;
  /** Holding at least this long fires `hold` immediately (without waiting for release). */
  holdMs: number;
  /** When false, single presses fire on release with no double-press delay. */
  enableDoublePress: boolean;
}

export const DEFAULT_GESTURES: GestureOptions = {
  debounceMs: 30,
  doublePressMs: 300,
  holdMs: 2000,
  enableDoublePress: true,
};

/**
 * Turns raw, bouncy button edges into gestures. Source-agnostic: the GPIO reader and the
 * simulator's Space key both feed `edge()`.
 *
 * Debounce: after an accepted edge, further edges are ignored for `debounceMs`; once that
 * settles, the latest raw level is reconciled so a release during the lockout isn't lost.
 */
export class ButtonGestures {
  private raw = false;
  private pressed = false;
  private lockout?: NodeJS.Timeout;
  private holdTimer?: NodeJS.Timeout;
  private windowTimer?: NodeJS.Timeout;
  private clicks = 0;
  private held = false;

  constructor(
    private readonly onGesture: (g: Gesture) => void,
    private readonly opts: GestureOptions = DEFAULT_GESTURES,
  ) {}

  /** Report the raw contact level: true = pressed (closed to GND). */
  edge(pressed: boolean): void {
    this.raw = pressed;
    if (this.lockout || pressed === this.pressed) return;
    this.accept(pressed);
  }

  dispose(): void {
    clearTimeout(this.lockout);
    clearTimeout(this.holdTimer);
    clearTimeout(this.windowTimer);
  }

  private accept(pressed: boolean): void {
    this.pressed = pressed;
    this.lockout = setTimeout(() => {
      this.lockout = undefined;
      if (this.raw !== this.pressed) this.accept(this.raw);
    }, this.opts.debounceMs);
    if (pressed) this.onDown();
    else this.onUp();
  }

  private onDown(): void {
    clearTimeout(this.windowTimer);
    this.held = false;
    this.holdTimer = setTimeout(() => {
      // A hold cancels any pending single press from just before it.
      this.held = true;
      this.clicks = 0;
      this.onGesture('hold');
    }, this.opts.holdMs);
  }

  private onUp(): void {
    clearTimeout(this.holdTimer);
    if (this.held) return;
    this.clicks++;
    if (!this.opts.enableDoublePress) {
      this.clicks = 0;
      this.onGesture('single');
    } else if (this.clicks >= 2) {
      this.clicks = 0;
      this.onGesture('double');
    } else {
      this.windowTimer = setTimeout(() => {
        this.clicks = 0;
        this.onGesture('single');
      }, this.opts.doublePressMs);
    }
  }
}

/**
 * Gesture → action. A blanked display only wakes up, so a press in the dark never also
 * flips direction unexpectedly.
 */
export function gestureToAction(gesture: Gesture, state: DisplayState): Action {
  if (!state.enabled) return { type: 'setEnabled', enabled: true };
  switch (gesture) {
    case 'single':
      return { type: 'toggleDirection' };
    case 'double':
      return { type: 'toggleLayout' };
    case 'hold':
      return { type: 'setEnabled', enabled: false };
  }
}
