import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractArrivals, mergeArrivals, minutesUntil, upcoming } from '../src/services/arrivals';
import { decodeFeed } from '../src/services/feeds';
import { FIXTURE_DIR } from '../src/services/fixtureFeeds';
import { NOW, lookup, makeFeed } from './helpers';

const opts = { stationId: 'R32', lookupStationName: lookup };

describe('extractArrivals', () => {
  it('matches every route stopping at the station, not just the R', () => {
    const feed = makeFeed([
      { tripId: 'r1', routeId: 'R', stops: [['R31S', NOW + 60], ['R32S', NOW + 180], ['R45S', NOW + 1800]] },
      { tripId: 'n1', routeId: 'N', stops: [['R32N', NOW + 300], ['R01N', NOW + 3000]] },
      { tripId: 'd1', routeId: 'D', stops: [['R32N', NOW + 120], ['D01N', NOW + 4000]] },
      { tripId: 'f1', routeId: 'F', stops: [['F20N', NOW + 100]] },
    ]);
    const result = extractArrivals(feed, opts);
    expect(result.map((a) => [a.routeId, a.stopId, a.direction])).toEqual([
      ['R', 'R32S', 'S'],
      ['N', 'R32N', 'N'],
      ['D', 'R32N', 'N'],
    ]);
  });

  it('resolves destination from the trip’s last stop', () => {
    const feed = makeFeed([{ tripId: 'r1', routeId: 'R', stops: [['R32S', NOW + 180], ['R45S', NOW + 1800]] }]);
    expect(extractArrivals(feed, opts)[0]?.destination).toBe('Bay Ridge-95 St');
  });

  it('skips canceled trips, skipped stops, NO_DATA stops and missing times', () => {
    const feed = makeFeed([
      { tripId: 'c', routeId: 'R', canceled: true, stops: [['R32N', NOW + 60]] },
      { tripId: 's', routeId: 'N', stops: [['R32N', NOW + 60, 'skipped']] },
      { tripId: 'x', routeId: 'N', stops: [['R32N', NOW + 60, 'nodata']] },
      { tripId: 'm', routeId: 'D', stops: [['R32N', null]] },
      { tripId: 'ok', routeId: 'R', stops: [['R32N', NOW + 90]] },
    ]);
    expect(extractArrivals(feed, opts).map((a) => a.tripId)).toEqual(['ok']);
  });

  it('returns nothing for an empty feed', () => {
    expect(extractArrivals(makeFeed([]), opts)).toEqual([]);
  });
});

describe('upcoming', () => {
  const all = extractArrivals(
    makeFeed([
      { tripId: 'a', routeId: 'R', stops: [['R32N', NOW + 840]] },
      { tripId: 'b', routeId: 'N', stops: [['R32N', NOW + 360]] },
      { tripId: 'c', routeId: 'R', stops: [['R32S', NOW + 180]] },
      { tripId: 'd', routeId: 'D', stops: [['R32N', NOW - 10]] },
      { tripId: 'e', routeId: 'R', stops: [['R32N', NOW - 120]] },
    ]),
    opts,
  );

  it('filters by direction and orders soonest first', () => {
    expect(upcoming(all, 'N', NOW).map((a) => a.tripId)).toEqual(['d', 'b', 'a']);
    expect(upcoming(all, 'S', NOW).map((a) => a.tripId)).toEqual(['c']);
  });

  it('drops trains that arrived longer ago than the grace period', () => {
    expect(upcoming(all, 'N', NOW, { graceSec: 0 }).map((a) => a.tripId)).toEqual(['b', 'a']);
  });

  it('respects the limit', () => {
    expect(upcoming(all, 'N', NOW, { limit: 2 })).toHaveLength(2);
  });
});

describe('mergeArrivals', () => {
  it('dedupes the same trip/platform seen in overlapping feeds and sorts across feeds', () => {
    const a = extractArrivals(makeFeed([{ tripId: 't1', routeId: 'R', stops: [['R32N', NOW + 500]] }]), opts);
    const b = extractArrivals(
      makeFeed([
        { tripId: 't1', routeId: 'R', stops: [['R32N', NOW + 500]] },
        { tripId: 't2', routeId: 'D', stops: [['R32N', NOW + 100]] },
      ]),
      opts,
    );
    expect(mergeArrivals([a, b]).map((x) => x.tripId)).toEqual(['t2', 't1']);
  });
});

describe('minutesUntil', () => {
  it('floors and never goes negative', () => {
    expect(minutesUntil(NOW + 119, NOW)).toBe(1);
    expect(minutesUntil(NOW + 120, NOW)).toBe(2);
    expect(minutesUntil(NOW - 30, NOW)).toBe(0);
  });
});

describe('captured MTA fixtures', () => {
  it('decode and contain Union St arrivals in both directions', () => {
    const feed = decodeFeed(readFileSync(`${FIXTURE_DIR}nqrw.pb`));
    const arrivals = extractArrivals(feed, opts);
    expect(arrivals.some((a) => a.direction === 'N')).toBe(true);
    expect(arrivals.some((a) => a.direction === 'S')).toBe(true);
    expect(arrivals.every((a) => a.stopId === 'R32N' || a.stopId === 'R32S')).toBe(true);
  });
});
