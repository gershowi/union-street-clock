export type Direction = 'N' | 'S';
export type Layout = 'single' | 'both';

export interface TrainArrival {
  tripId: string;
  routeId: string;
  /** Platform stop id, e.g. R32N */
  stopId: string;
  direction: Direction;
  /** Unix seconds. Countdown is always derived from this and the current clock. */
  arrivalTime: number;
  /** Human name of the trip's last known stop, if resolvable. */
  destination?: string;
}

export type TransitStatus = 'loading' | 'ok' | 'degraded' | 'unavailable';

export interface FeedStatus {
  id: string;
  /** Feed header timestamp (unix seconds) of the last good fetch. */
  dataTimestamp?: number;
  lastError?: string;
  stale: boolean;
}

export interface TransitSnapshot {
  status: TransitStatus;
  /** Merged arrivals for the station (both directions), sorted by time, from non-stale feeds only. */
  arrivals: TrainArrival[];
  /** Oldest data timestamp among feeds in use. */
  dataTimestamp?: number;
  /** Most recent data timestamp ever received (for "last updated" messaging when unavailable). */
  lastGoodTimestamp?: number;
  feeds: FeedStatus[];
}

export interface DisplayState {
  direction: Direction;
  layout: Layout;
  /** 0-100. Applied by the output device, not baked into frames. */
  brightness: number;
  enabled: boolean;
  listening: boolean;
}
