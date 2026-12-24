import type { Direction, TrainArrival } from '../types';
import { transit_realtime, toNumber, type FeedMessage } from './feeds';

const { ScheduleRelationship: StopRel } = transit_realtime.TripUpdate.StopTimeUpdate;
const { ScheduleRelationship: TripRel } = transit_realtime.TripDescriptor;

export type StationNameLookup = (parentStopId: string) => string | undefined;

export interface ExtractOptions {
  /** Parent station id, e.g. R32. Platform ids are matched as `${stationId}N|S`. */
  stationId: string;
  lookupStationName?: StationNameLookup;
}

function parentOf(stopId: string): string {
  return /[NS]$/.test(stopId) ? stopId.slice(0, -1) : stopId;
}

/**
 * Pulls every predicted passenger stop at the station out of a feed, regardless of route.
 * Skips canceled trips, skipped stops, and updates without a usable time.
 */
export function extractArrivals(feed: FeedMessage, { stationId, lookupStationName }: ExtractOptions): TrainArrival[] {
  const out: TrainArrival[] = [];
  for (const entity of feed.entity ?? []) {
    const tu = entity.tripUpdate;
    if (!tu || entity.isDeleted) continue;
    if (tu.trip?.scheduleRelationship === TripRel.CANCELED) continue;
    const updates = tu.stopTimeUpdate ?? [];
    const lastStopId = updates.at(-1)?.stopId ?? undefined;

    for (const stu of updates) {
      const stopId = stu.stopId;
      if (!stopId || parentOf(stopId) !== stationId || stopId === stationId) continue;
      if (stu.scheduleRelationship === StopRel.SKIPPED || stu.scheduleRelationship === StopRel.NO_DATA) continue;
      const time = toNumber(stu.arrival?.time) ?? toNumber(stu.departure?.time);
      if (!time || time <= 0) continue;
      const routeId = tu.trip?.routeId?.trim();
      if (!routeId) continue;

      out.push({
        tripId: tu.trip?.tripId ?? entity.id ?? `${routeId}-${time}`,
        routeId,
        stopId,
        direction: stopId.endsWith('N') ? 'N' : 'S',
        arrivalTime: time,
        destination: lastStopId && lastStopId !== stopId ? lookupStationName?.(parentOf(lastStopId)) : undefined,
      });
    }
  }
  return out;
}

/** Merges arrivals from several feeds, dropping duplicates (same trip at same platform), sorted by time. */
export function mergeArrivals(lists: TrainArrival[][]): TrainArrival[] {
  const byKey = new Map<string, TrainArrival>();
  for (const list of lists) {
    for (const a of list) {
      const key = `${a.tripId}|${a.stopId}`;
      if (!byKey.has(key)) byKey.set(key, a);
    }
  }
  return [...byKey.values()].sort((a, b) => a.arrivalTime - b.arrivalTime || a.routeId.localeCompare(b.routeId));
}

/** Upcoming arrivals for one direction, soonest first. `now` in unix seconds. */
export function upcoming(
  arrivals: TrainArrival[],
  direction: Direction,
  now: number,
  { graceSec = 20, limit = Infinity }: { graceSec?: number; limit?: number } = {},
): TrainArrival[] {
  return arrivals
    .filter((a) => a.direction === direction && a.arrivalTime >= now - graceSec)
    .sort((a, b) => a.arrivalTime - b.arrivalTime)
    .slice(0, limit);
}

/** Whole minutes until arrival, floored, never negative. */
export function minutesUntil(arrivalTime: number, now: number): number {
  return Math.max(0, Math.floor((arrivalTime - now) / 60));
}
