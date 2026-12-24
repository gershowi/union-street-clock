import { loadConfig } from './config';
import { render } from './display/renderer';
import { NullMatrix, type InputSource, type MatrixOutput } from './hardware/types';
import { SimulatorServer } from './server';
import { createHttpFetcher } from './services/feeds';
import { createFixtureFetcher } from './services/fixtureFeeds';
import { lookupStationName } from './services/stations';
import { TransitService } from './services/transit';
import { Store } from './state';

const config = loadConfig();
const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);

const store = new Store();
const transit = new TransitService({
  stationId: config.station.id,
  feeds: config.feeds,
  fetcher: config.feedSource === 'fixture' ? createFixtureFetcher() : createHttpFetcher(config.fetchTimeoutMs),
  pollIntervalMs: config.pollIntervalMs,
  maxBackoffMs: config.maxBackoffMs,
  staleAfterSec: config.staleAfterSec,
  lookupStationName,
  log,
});

// Real hardware drivers plug in here once the Pi arrives.
const matrix: MatrixOutput = new NullMatrix();
const inputs: InputSource[] = [];
const server = new SimulatorServer((action) => store.dispatch(action));

function tick(): void {
  const now = Date.now() / 1000;
  const state = store.get();
  const snapshot = transit.getSnapshot(now);
  const frame = render({ state, transit: snapshot, station: config.station, now, graceSec: config.arrivalGraceSec });
  void matrix.show(frame, state.brightness);
  server.publish(frame, state, snapshot, now);
}

store.on('change', (state, action) => {
  log(`action ${JSON.stringify(action)} -> ${state.direction}/${state.layout}${state.enabled ? '' : ' (blank)'}`);
  tick();
});
transit.on('update', () => {
  const s = transit.getSnapshot();
  log(`poll: ${s.status}, ${s.arrivals.length} arrivals at ${config.station.id}`);
  tick();
});

for (const input of inputs) await input.start((a) => store.dispatch(a));
await server.listen(config.port);
log(`feeds: ${config.feedSource}; simulator API on http://localhost:${config.port}`);
transit.start();
const interval = setInterval(tick, 1000);

async function shutdown(): Promise<void> {
  clearInterval(interval);
  transit.stop();
  for (const input of inputs) await input.stop();
  await matrix.close();
  server.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
