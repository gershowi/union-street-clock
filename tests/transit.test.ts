import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedConfig } from '../src/config';
import type { FeedFetcher, FeedMessage } from '../src/services/feeds';
import { TransitService } from '../src/services/transit';
import { NOW, lookup, makeFeed } from './helpers';

const feeds: FeedConfig[] = [
  { id: 'nqrw', url: 'x' },
  { id: 'bdfm', url: 'y' },
];

function setup(responses: Record<string, FeedMessage | Error>, clock = { now: NOW }) {
  const fetcher: FeedFetcher = vi.fn(async (f: FeedConfig) => {
    const r = responses[f.id];
    if (!r || r instanceof Error) throw r ?? new Error('missing');
    return r;
  });
  const service = new TransitService({
    stationId: 'R32',
    feeds,
    fetcher,
    pollIntervalMs: 30_000,
    maxBackoffMs: 300_000,
    staleAfterSec: 180,
    lookupStationName: lookup,
    clock: () => clock.now,
  });
  return { service, fetcher, responses, clock };
}

const nqrw = () => makeFeed([{ tripId: 'r1', routeId: 'R', stops: [['R32N', NOW + 600]] }]);
const bdfm = () => makeFeed([{ tripId: 'd1', routeId: 'D', stops: [['R32N', NOW + 240]] }]);

afterEach(() => vi.useRealTimers());

describe('TransitService', () => {
  it('is loading before the first poll', () => {
    expect(setup({}).service.getSnapshot().status).toBe('loading');
  });

  it('merges arrivals across feeds (rerouted D at Union St) sorted by time', async () => {
    const { service } = setup({ nqrw: nqrw(), bdfm: bdfm() });
    await service.pollOnce();
    const snap = service.getSnapshot();
    expect(snap.status).toBe('ok');
    expect(snap.arrivals.map((a) => a.routeId)).toEqual(['D', 'R']);
  });

  it('reports degraded but keeps serving other feeds when one fails', async () => {
    const { service } = setup({ nqrw: nqrw(), bdfm: new Error('HTTP 503') });
    await service.pollOnce();
    const snap = service.getSnapshot();
    expect(snap.status).toBe('degraded');
    expect(snap.arrivals.map((a) => a.routeId)).toEqual(['R']);
    expect(snap.feeds.find((f) => f.id === 'bdfm')?.lastError).toBe('HTTP 503');
  });

  it('keeps last good data through a transient failure, then drops it once stale', async () => {
    const { service, responses, clock } = setup({ nqrw: nqrw(), bdfm: bdfm() });
    await service.pollOnce();
    responses.nqrw = new Error('timeout');
    responses.bdfm = new Error('timeout');
    clock.now = NOW + 60;
    await service.pollOnce();
    expect(service.getSnapshot().arrivals).toHaveLength(2);

    clock.now = NOW + 181;
    const snap = service.getSnapshot();
    expect(snap.status).toBe('unavailable');
    expect(snap.arrivals).toEqual([]);
    expect(snap.lastGoodTimestamp).toBe(NOW);
  });

  it('is unavailable when every feed fails from the start', async () => {
    const { service } = setup({ nqrw: new Error('x'), bdfm: new Error('y') });
    await service.pollOnce();
    expect(service.getSnapshot().status).toBe('unavailable');
  });

  it('treats feed data by its header timestamp, not fetch time', async () => {
    const { service } = setup({ nqrw: makeFeed([], NOW - 200), bdfm: bdfm() });
    await service.pollOnce();
    const snap = service.getSnapshot();
    expect(snap.feeds.find((f) => f.id === 'nqrw')?.stale).toBe(true);
    expect(snap.status).toBe('degraded');
  });

  it('clamps future header timestamps to fetch time', async () => {
    const { service } = setup({ nqrw: makeFeed([], NOW + 3600), bdfm: bdfm() });
    await service.pollOnce();
    expect(service.getSnapshot().feeds[0]?.dataTimestamp).toBe(NOW);
  });

  it('backs off exponentially when all feeds fail', async () => {
    vi.useFakeTimers();
    const { service, fetcher } = setup({ nqrw: new Error('x'), bdfm: new Error('y') });
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2); // first poll, 2 feeds
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetcher).toHaveBeenCalledTimes(2); // backoff doubled to 60s
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetcher).toHaveBeenCalledTimes(4);
    service.stop();
  });
});
