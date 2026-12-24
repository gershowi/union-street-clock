import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FeedConfig } from '../config';
import { decodeFeed, transit_realtime, type FeedFetcher, type FeedMessage } from './feeds';

export const FIXTURE_DIR = fileURLToPath(new URL('../../tests/fixtures/', import.meta.url));

/** Shifts every timestamp in a feed by `offset` seconds. */
export function shiftFeed(feed: FeedMessage, offset: number): FeedMessage {
  const obj = transit_realtime.FeedMessage.toObject(transit_realtime.FeedMessage.fromObject(feed), { longs: Number });
  const shift = (t: unknown) => (typeof t === 'number' && t > 0 ? t + offset : t);
  obj.header.timestamp = shift(obj.header.timestamp);
  for (const e of obj.entity ?? []) {
    for (const stu of e.tripUpdate?.stopTimeUpdate ?? []) {
      if (stu.arrival) stu.arrival.time = shift(stu.arrival.time);
      if (stu.departure) stu.departure.time = shift(stu.departure.time);
    }
  }
  return transit_realtime.FeedMessage.fromObject(obj);
}

/**
 * Serves captured feeds from tests/fixtures/<id>.pb, time-shifted once so the
 * capture appears to have been taken at startup. Missing fixtures fail like a dead feed.
 */
export function createFixtureFetcher(now = Date.now() / 1000, dir = FIXTURE_DIR): FeedFetcher {
  const cache = new Map<string, FeedMessage>();
  return async (feed: FeedConfig) => {
    if (!cache.has(feed.id)) {
      const path = `${dir}${feed.id}.pb`;
      if (!existsSync(path)) throw new Error(`no fixture for ${feed.id}`);
      const raw = decodeFeed(readFileSync(path));
      const offset = Math.round(now - Number(raw.header?.timestamp ?? now));
      cache.set(feed.id, shiftFeed(raw, offset));
    }
    return cache.get(feed.id)!;
  };
}
