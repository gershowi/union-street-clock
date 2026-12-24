import { describe, expect, it } from 'vitest';
import { UNION_ST } from '../src/config';
import { AMBER, DIRECTION_COLORS, GREEN, RED, WHITE, routeColors } from '../src/display/colors';
import { countdownColor, frameToAscii, render, type RenderInput } from '../src/display/renderer';
import { extractArrivals } from '../src/services/arrivals';
import { initialState } from '../src/state';
import type { DisplayState, TransitSnapshot } from '../src/types';
import { NOW, lookup, makeFeed } from './helpers';

const arrivals = extractArrivals(
  makeFeed([
    { tripId: 'r1', routeId: 'R', stops: [['R32N', NOW + 6 * 60 + 5], ['G08N', NOW + 3000]] },
    { tripId: 'd1', routeId: 'D', stops: [['R32N', NOW + 14 * 60 + 5], ['D01N', NOW + 4000]] },
    { tripId: 'r2', routeId: 'R', stops: [['R32S', NOW + 10], ['R45S', NOW + 1500]] },
    { tripId: 'r3', routeId: 'R', stops: [['R32S', NOW + 12 * 60 + 5]] },
  ]),
  { stationId: 'R32', lookupStationName: lookup },
);

const ok: TransitSnapshot = { status: 'ok', arrivals, dataTimestamp: NOW, feeds: [] };

function frame(state: Partial<DisplayState> = {}, transit: TransitSnapshot = ok) {
  const input: RenderInput = { state: { ...initialState, ...state }, transit, station: UNION_ST, now: NOW };
  return render(input);
}

const hasColor = (f: ReturnType<typeof frame>, rgb: readonly number[]) => {
  for (let i = 0; i < f.pixels.length; i += 3) {
    if (f.pixels[i] === rgb[0] && f.pixels[i + 1] === rgb[1] && f.pixels[i + 2] === rgb[2]) return true;
  }
  return false;
};

describe('render', () => {
  it('draws route bullets in route colour, soonest first (northbound)', () => {
    const f = frame();
    expect(f.get(2, 13)).toEqual(routeColors('R').bg); // first row bullet edge
    expect(f.get(2, 25)).toEqual(routeColors('D').bg); // second row bullet edge
  });

  it('switching direction changes what is drawn', () => {
    const s = frame({ direction: 'S' });
    expect(frameToAscii(s)).not.toEqual(frameToAscii(frame()));
    expect(s.get(2, 25)).toEqual(routeColors('R').bg);
    expect(hasColor(s, routeColors('D').bg)).toBe(false);
  });

  it('renders the single-direction layout (pixel snapshot)', () => {
    expect(frameToAscii(frame())).toMatchSnapshot();
  });

  it('renders the both-directions layout (pixel snapshot)', () => {
    expect(frameToAscii(frame({ layout: 'both' }))).toMatchSnapshot();
  });

  it('is fully blank when disabled', () => {
    expect(frame({ enabled: false }).isBlank()).toBe(true);
  });

  it('never shows arrivals when data is unavailable', () => {
    const f = frame({}, { status: 'unavailable', arrivals: [], feeds: [], lastGoodTimestamp: NOW - 600 });
    expect(hasColor(f, routeColors('R').bg)).toBe(false);
    expect(f.isBlank()).toBe(false);
  });

  it('hides countdowns until the system clock has synced', () => {
    const f = render({ state: initialState, transit: ok, station: UNION_ST, now: NOW, clockSynced: false });
    expect(hasColor(f, routeColors('R').bg)).toBe(false);
    expect(hasColor(f, AMBER)).toBe(true);
  });

  it('shows a no-trains message rather than an empty screen', () => {
    const f = frame({}, { status: 'ok', arrivals: [], feeds: [] });
    expect(f.isBlank()).toBe(false);
  });

  it('colours countdowns red at <=2 min, green at 3-4 min, white otherwise', () => {
    expect([0, 1, 2, 3, 4, 5, 14].map(countdownColor)).toEqual([RED, RED, RED, GREEN, GREEN, WHITE, WHITE]);
    // Southbound has a train arriving now (red) and one at 12 min (white); northbound 6 + 14 min (no red/green).
    const s = frame({ direction: 'S' });
    expect(hasColor(s, RED)).toBe(true);
    expect(hasColor(s, WHITE)).toBe(true);
    const n = frame();
    expect(hasColor(n, RED) || hasColor(n, GREEN)).toBe(false);
  });

  it('draws a dimmed full border in the direction colour', () => {
    const dim = (c: readonly number[]) => c.map((v) => Math.round(v * 0.4));
    const n = frame();
    for (const [x, y] of [[0, 0], [63, 0], [0, 31], [63, 31], [0, 16], [30, 31]] as const) {
      expect(n.get(x, y)).toEqual(dim(DIRECTION_COLORS.N));
    }
    const s = frame({ direction: 'S' });
    expect(s.get(0, 16)).toEqual(dim(DIRECTION_COLORS.S));
    expect(hasColor(s, DIRECTION_COLORS.N)).toBe(false);
    const both = frame({ layout: 'both' });
    expect(both.get(10, 15)).toEqual(dim(DIRECTION_COLORS.N));
    expect(both.get(10, 16)).toEqual(dim(DIRECTION_COLORS.S));
  });

  it('flags degraded data with an indicator pixel', () => {
    expect(frame({}, { ...ok, status: 'degraded' }).get(60, 0)).toEqual(AMBER);
    expect(frame().get(60, 0)).not.toEqual(AMBER);
  });
});
