import data from '../data/static.json' with { type: 'json' };

const stations: Record<string, string> = data.stations;
const routes: Record<string, { color: string; textColor: string }> = data.routes;

export const lookupStationName = (parentStopId: string): string | undefined => stations[parentStopId];
export const lookupRouteColors = (routeId: string) => routes[routeId];
