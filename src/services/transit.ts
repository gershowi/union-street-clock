import { EventEmitter } from 'node:events';
import type { FeedConfig } from '../config';
import type { FeedStatus, TrainArrival, TransitSnapshot, TransitStatus } from '../types';
import { extractArrivals, mergeArrivals, type StationNameLookup } from './arrivals';
import { toNumber, type FeedFetcher } from './feeds';

interface FeedCache {
  arrivals: TrainArrival[];
  dataTimestamp: number;
}

export interface TransitServiceOptions {
  stationId: string;
  feeds: FeedConfig[];
  fetcher: FeedFetcher;
  pollIntervalMs: number;
  maxBackoffMs: number;
  staleAfterSec: number;
  lookupStationName?: StationNameLookup;
  /** Unix seconds; injectable for tests. */
  clock?: () => number;
  log?: (msg: string) => void;
}

/**
 * Polls all feeds, keeps the last good result per feed, and exposes a snapshot
 * that only includes data younger than `staleAfterSec`. Emits 'update' after each poll.
 */
export class TransitService extends EventEmitter {
  private cache = new Map<string, FeedCache>();
  private errors = new Map<string, string>();
  private polled = false;
  private failures = 0;
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly clock: () => number;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: TransitServiceOptions) {
    super();
    this.clock = opts.clock ?? (() => Date.now() / 1000);
    this.log = opts.log ?? (() => {});
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
  }

  private async loop(): Promise<void> {
    if (!this.running) return;
    await this.pollOnce();
    if (!this.running) return;
    const delay = Math.min(this.opts.pollIntervalMs * 2 ** this.failures, this.opts.maxBackoffMs);
    this.timer = setTimeout(() => void this.loop(), delay);
  }

  async pollOnce(): Promise<void> {
    const results = await Promise.allSettled(this.opts.feeds.map((f) => this.opts.fetcher(f)));
    let anyOk = false;
    results.forEach((result, i) => {
      const feed = this.opts.feeds[i]!;
      if (result.status === 'rejected') {
        const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
        this.errors.set(feed.id, msg);
        this.log(`feed ${feed.id} failed: ${msg}`);
        return;
      }
      const fetchedAt = this.clock();
      const headerTs = toNumber(result.value.header?.timestamp);
      // Never trust a header timestamp from the future; fall back to fetch time if missing.
      const dataTimestamp = headerTs ? Math.min(headerTs, fetchedAt) : fetchedAt;
      this.cache.set(feed.id, {
        dataTimestamp,
        arrivals: extractArrivals(result.value, {
          stationId: this.opts.stationId,
          lookupStationName: this.opts.lookupStationName,
        }),
      });
      this.errors.delete(feed.id);
      anyOk = true;
    });
    this.polled = true;
    this.failures = anyOk ? 0 : this.failures + 1;
    this.emit('update');
  }

  getSnapshot(now = this.clock()): TransitSnapshot {
    const feeds: FeedStatus[] = [];
    const fresh: FeedCache[] = [];
    let lastGoodTimestamp: number | undefined;
    for (const { id } of this.opts.feeds) {
      const cached = this.cache.get(id);
      const stale = !cached || now - cached.dataTimestamp > this.opts.staleAfterSec;
      if (cached && !stale) fresh.push(cached);
      if (cached) lastGoodTimestamp = Math.max(lastGoodTimestamp ?? 0, cached.dataTimestamp);
      feeds.push({ id, dataTimestamp: cached?.dataTimestamp, lastError: this.errors.get(id), stale });
    }

    let status: TransitStatus;
    if (!this.polled) status = 'loading';
    else if (fresh.length === 0) status = 'unavailable';
    else if (feeds.some((f) => f.stale || f.lastError)) status = 'degraded';
    else status = 'ok';

    return {
      status,
      arrivals: mergeArrivals(fresh.map((c) => c.arrivals)),
      dataTimestamp: fresh.length ? Math.min(...fresh.map((c) => c.dataTimestamp)) : undefined,
      lastGoodTimestamp,
      feeds,
    };
  }
}
