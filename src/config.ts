export interface FeedConfig {
  id: string;
  url: string;
}

const MTA_BASE = 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2F';

/**
 * All NYCT subway GTFS-Realtime feed groups (verified Dec 2026, no API key required).
 * The 1/2/3/4/5/6/7/S routes live in the unsuffixed `gtfs` feed; there is no `gtfs-7`.
 * We poll every group so rerouted trains (e.g. D/N running via 4 Av local) are caught
 * by station match rather than by route.
 */
export const SUBWAY_FEEDS: FeedConfig[] = [
  { id: 'nqrw', url: `${MTA_BASE}gtfs-nqrw` },
  { id: 'bdfm', url: `${MTA_BASE}gtfs-bdfm` },
  { id: 'ace', url: `${MTA_BASE}gtfs-ace` },
  { id: '1234567s', url: `${MTA_BASE}gtfs` },
  { id: 'g', url: `${MTA_BASE}gtfs-g` },
  { id: 'jz', url: `${MTA_BASE}gtfs-jz` },
  { id: 'l', url: `${MTA_BASE}gtfs-l` },
  { id: 'si', url: `${MTA_BASE}gtfs-si` },
];

export interface StationConfig {
  /** Parent stop_id from static GTFS stops.txt. Platforms are `${id}N` / `${id}S`. */
  id: string;
  name: string;
  labels: { N: string; S: string };
}

/** Union St (4 Av line), Brooklyn. Verified in stops.txt: R32 = Union St (R30 is DeKalb Av). */
export const UNION_ST: StationConfig = {
  id: 'R32',
  name: 'UNION ST',
  labels: { N: 'MANHATTAN', S: 'BAY RIDGE' },
};

export interface AppConfig {
  station: StationConfig;
  feeds: FeedConfig[];
  pollIntervalMs: number;
  maxBackoffMs: number;
  fetchTimeoutMs: number;
  /** Feed data older than this (by feed header timestamp) is discarded, never displayed. */
  staleAfterSec: number;
  /** Keep showing a train as "NOW" for this long after its predicted arrival. */
  arrivalGraceSec: number;
  port: number;
  feedSource: 'live' | 'fixture';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    station: UNION_ST,
    feeds: SUBWAY_FEEDS,
    pollIntervalMs: 30_000,
    maxBackoffMs: 5 * 60_000,
    fetchTimeoutMs: 10_000,
    staleAfterSec: 180,
    arrivalGraceSec: 20,
    port: Number(env.PORT ?? 8787),
    feedSource: env.FEED_SOURCE === 'fixture' ? 'fixture' : 'live',
  };
}
