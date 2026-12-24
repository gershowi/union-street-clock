/** Prints live upcoming arrivals at the configured station, both directions. */
import { loadConfig } from '../src/config';
import { minutesUntil, upcoming } from '../src/services/arrivals';
import { createHttpFetcher } from '../src/services/feeds';
import { lookupStationName } from '../src/services/stations';
import { TransitService } from '../src/services/transit';

const config = loadConfig();
const service = new TransitService({
  ...config,
  stationId: config.station.id,
  fetcher: createHttpFetcher(config.fetchTimeoutMs),
  lookupStationName,
});
await service.pollOnce();
const now = Date.now() / 1000;
const snap = service.getSnapshot(now);
console.log(`${config.station.name} (${config.station.id}) status=${snap.status}`);
for (const f of snap.feeds) {
  const age = f.dataTimestamp ? `${Math.round(now - f.dataTimestamp)}s old` : 'no data';
  console.log(`  feed ${f.id.padEnd(9)} ${age}${f.lastError ? `  ERROR: ${f.lastError}` : ''}`);
}
for (const dir of ['N', 'S'] as const) {
  console.log(`\n${dir} ${config.station.labels[dir]}`);
  for (const a of upcoming(snap.arrivals, dir, now, { limit: 8 })) {
    console.log(`  ${a.routeId.padEnd(3)} ${String(minutesUntil(a.arrivalTime, now)).padStart(3)} min  ${a.destination ?? ''}`);
  }
}
