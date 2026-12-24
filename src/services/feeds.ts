import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import type { FeedConfig } from '../config';

export const { transit_realtime } = GtfsRealtimeBindings;
export type FeedMessage = GtfsRealtimeBindings.transit_realtime.IFeedMessage;

/** Fetches one feed and returns the decoded message. Throws on HTTP, timeout, or decode failure. */
export type FeedFetcher = (feed: FeedConfig) => Promise<FeedMessage>;

export function toNumber(value: number | { toNumber(): number } | null | undefined): number | undefined {
  if (value == null) return undefined;
  const n = typeof value === 'number' ? value : value.toNumber();
  return Number.isFinite(n) ? n : undefined;
}

export function decodeFeed(bytes: Uint8Array): FeedMessage {
  // The MTA endpoint returns HTTP 200 with an XML error body for unknown feeds.
  if (bytes.length > 0 && bytes[0] === 0x3c /* '<' */) {
    const text = new TextDecoder().decode(bytes.subarray(0, 200));
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1];
    throw new Error(`feed returned XML instead of protobuf${code ? ` (${code})` : ''}`);
  }
  const message = transit_realtime.FeedMessage.decode(bytes);
  if (!message.header) throw new Error('feed missing header');
  return message;
}

export function createHttpFetcher(timeoutMs: number): FeedFetcher {
  return async (feed) => {
    const res = await fetch(feed.url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return decodeFeed(new Uint8Array(await res.arrayBuffer()));
  };
}
