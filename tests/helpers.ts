import { decodeFeed, transit_realtime, type FeedMessage } from '../src/services/feeds';

export const NOW = 1_800_000_000;

export interface TripSpec {
  tripId: string;
  routeId: string;
  canceled?: boolean;
  /** [stopId, unix time | null, 'skipped'?] */
  stops: Array<[string, number | null, ('skipped' | 'nodata')?]>;
}

/** Builds a GTFS-RT feed and round-trips it through protobuf encoding, like a real fetch. */
export function makeFeed(trips: TripSpec[], timestamp = NOW): FeedMessage {
  const { StopTimeUpdate } = transit_realtime.TripUpdate;
  const message = transit_realtime.FeedMessage.fromObject({
    header: { gtfsRealtimeVersion: '1.0', timestamp },
    entity: trips.map((t) => ({
      id: t.tripId,
      tripUpdate: {
        trip: {
          tripId: t.tripId,
          routeId: t.routeId,
          scheduleRelationship: t.canceled ? transit_realtime.TripDescriptor.ScheduleRelationship.CANCELED : 0,
        },
        stopTimeUpdate: t.stops.map(([stopId, time, rel]) => ({
          stopId,
          ...(time != null ? { arrival: { time } } : {}),
          scheduleRelationship:
            rel === 'skipped'
              ? StopTimeUpdate.ScheduleRelationship.SKIPPED
              : rel === 'nodata'
                ? StopTimeUpdate.ScheduleRelationship.NO_DATA
                : StopTimeUpdate.ScheduleRelationship.SCHEDULED,
        })),
      },
    })),
  });
  return decodeFeed(transit_realtime.FeedMessage.encode(message).finish());
}

export const names: Record<string, string> = {
  R32: 'Union St',
  R45: 'Bay Ridge-95 St',
  G08: 'Forest Hills-71 Av',
  D01: 'Norwood-205 St',
  R01: 'Astoria-Ditmars Blvd',
};
export const lookup = (id: string) => names[id];
