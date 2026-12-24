import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gpiomonArgs, parseGpiomonLine, parseGpiomonVersion } from '../src/hardware/gpioButton';
import { ButtonGestures, DEFAULT_GESTURES, gestureToAction, type Gesture } from '../src/input/gestures';
import { initialState } from '../src/state';

describe('ButtonGestures', () => {
  let gestures: Gesture[];
  let button: ButtonGestures;

  beforeEach(() => {
    vi.useFakeTimers();
    gestures = [];
    button = new ButtonGestures((g) => gestures.push(g));
  });
  afterEach(() => {
    button.dispose();
    vi.useRealTimers();
  });

  /** Press for `holdMs`, then release; optional bounce on both edges. */
  function press(holdMs = 80, bounce = false): void {
    button.edge(true);
    if (bounce) [false, true, false, true].forEach((p) => button.edge(p));
    vi.advanceTimersByTime(holdMs);
    button.edge(false);
    if (bounce) [true, false, true, false].forEach((p) => button.edge(p));
  }

  it('fires a single press once the double-press window has passed', () => {
    press();
    vi.advanceTimersByTime(DEFAULT_GESTURES.doublePressMs - 1);
    expect(gestures).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(gestures).toEqual(['single']);
  });

  it('ignores contact bounce on press and release', () => {
    press(80, true);
    vi.advanceTimersByTime(1000);
    expect(gestures).toEqual(['single']);
  });

  it('does not lose a release that lands inside the debounce lockout', () => {
    button.edge(true);
    vi.advanceTimersByTime(10);
    button.edge(false); // faster than debounceMs; applied when the lockout ends
    vi.advanceTimersByTime(1000);
    expect(gestures).toEqual(['single']);
  });

  it('recognises a double press', () => {
    press();
    vi.advanceTimersByTime(150);
    press();
    vi.advanceTimersByTime(1000);
    expect(gestures).toEqual(['double']);
  });

  it('treats presses further apart than the window as two singles', () => {
    press();
    vi.advanceTimersByTime(DEFAULT_GESTURES.doublePressMs + 50);
    press();
    vi.advanceTimersByTime(1000);
    expect(gestures).toEqual(['single', 'single']);
  });

  it('fires hold while still pressed, and the release does not also click', () => {
    button.edge(true);
    vi.advanceTimersByTime(DEFAULT_GESTURES.holdMs);
    expect(gestures).toEqual(['hold']);
    button.edge(false);
    vi.advanceTimersByTime(1000);
    expect(gestures).toEqual(['hold']);
  });

  it('fires single immediately when double press is disabled', () => {
    button.dispose();
    button = new ButtonGestures((g) => gestures.push(g), { ...DEFAULT_GESTURES, enableDoublePress: false });
    press();
    expect(gestures).toEqual(['single']);
  });
});

describe('gestureToAction', () => {
  it('maps gestures to the shared actions', () => {
    expect(gestureToAction('single', initialState)).toEqual({ type: 'toggleDirection' });
    expect(gestureToAction('double', initialState)).toEqual({ type: 'toggleLayout' });
    expect(gestureToAction('hold', initialState)).toEqual({ type: 'setEnabled', enabled: false });
  });

  it('only wakes a blanked display, whatever the gesture', () => {
    const blank = { ...initialState, enabled: false };
    for (const g of ['single', 'double', 'hold'] as const) {
      expect(gestureToAction(g, blank)).toEqual({ type: 'setEnabled', enabled: true });
    }
  });
});

describe('gpiomon (libgpiod v1 and v2)', () => {
  it('detects the major version', () => {
    expect(parseGpiomonVersion('gpiomon (libgpiod) v1.6.3\nCopyright...')).toBe(1);
    expect(parseGpiomonVersion('gpiomon (libgpiod) v2.2.1\n')).toBe(2);
    expect(parseGpiomonVersion('nope')).toBeNull();
  });

  it('builds version-specific args with the pull-up enabled', () => {
    expect(gpiomonArgs(1, 'gpiochip0', 25)).toEqual(['--line-buffered', '--bias=pull-up', '--format=%e', 'gpiochip0', '25']);
    expect(gpiomonArgs(2, 'gpiochip0', 25)).toEqual(['--bias=pull-up', '--chip', 'gpiochip0', '--format=%E', '25']);
  });

  it('maps falling edges (closed to GND) to pressed', () => {
    expect(parseGpiomonLine(1, '0')).toBe(true);
    expect(parseGpiomonLine(1, '1')).toBe(false);
    expect(parseGpiomonLine(2, 'falling')).toBe(true);
    expect(parseGpiomonLine(2, 'rising\n')).toBe(false);
    expect(parseGpiomonLine(2, '2')).toBeNull();
  });
});
