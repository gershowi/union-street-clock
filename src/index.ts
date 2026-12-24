import { loadConfig } from './config';
import { render } from './display/renderer';
import { AssumeSynced, TimedatectlClock, type ClockCheck } from './hardware/clock';
import { GpioButton } from './hardware/gpioButton';
import { HzellerMatrix } from './hardware/hzellerMatrix';
import { NullMatrix, type InputSource, type MatrixOutput } from './hardware/types';
import { SimulatorServer } from './server';
import { createHttpFetcher } from './services/feeds';
import { createFixtureFetcher } from './services/fixtureFeeds';
import { lookupStationName } from './services/stations';
import { TransitService } from './services/transit';
import { ButtonGestures, DEFAULT_GESTURES, gestureToAction, type Gesture } from './input/gestures';
import { VoiceCommands, voiceGrammar } from './input/voice';
import { VoskVoice } from './hardware/voskVoice';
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

const matrix: MatrixOutput =
  config.matrix === 'hzeller'
    ? new HzellerMatrix({ command: config.matrixCommand, maxBrightness: config.matrixMaxBrightness, log })
    : new NullMatrix();
const clock: ClockCheck = config.clockCheck === 'timedatectl' ? new TimedatectlClock(undefined, 2000, log) : new AssumeSynced();
const inputs: InputSource[] = [];

// Each button source gets its own recognizer so their presses never merge into one gesture.
const gestureOpts = { ...DEFAULT_GESTURES, enableDoublePress: config.buttonDoublePress };
const makeButton = (source: string) =>
  new ButtonGestures((g: Gesture) => {
    log(`button (${source}): ${g}`);
    store.dispatch(gestureToAction(g, store.get()));
  }, gestureOpts);
const simButton = makeButton('simulator');
const gpioButton = config.buttonGpio != null ? new GpioButton({ line: config.buttonGpio, log }) : undefined;
const gpioGestures = gpioButton ? makeButton(gpioButton.name) : undefined;

// Mic and simulator share one voice state so the listening window behaves the same.
const voice = new VoiceCommands((a) => store.dispatch(a), () => store.get());
const hear = (source: string, text: string) => {
  const outcome = voice.hear(text);
  log(`voice (${source}): "${text}" -> ${outcome.result === 'command' ? outcome.command : outcome.result}`);
  return outcome;
};
const mic =
  config.voice === 'vosk' ? new VoskVoice({ command: config.voiceCommand, grammar: voiceGrammar(), log }) : undefined;

const server = new SimulatorServer(
  (action) => store.dispatch(action),
  (pressed) => simButton.edge(pressed),
  (text) => hear('simulator', text),
);

function tick(): void {
  const now = Date.now() / 1000;
  const state = store.get();
  const snapshot = transit.getSnapshot(now);
  const frame = render({
    state,
    transit: snapshot,
    station: config.station,
    now,
    graceSec: config.arrivalGraceSec,
    clockSynced: clock.isSynced(),
  });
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
if (gpioButton && gpioGestures) await gpioButton.start((pressed) => gpioGestures.edge(pressed));
mic?.start((text) => hear(mic.name, text));
await server.listen(config.port);
log(
  `feeds: ${config.feedSource}; matrix: ${config.matrix}; clock check: ${config.clockCheck}; ` +
    `voice: ${config.voice}; API on :${config.port}`,
);
clock.start(() => {
  // Data fetched before the clock synced was timestamped with the wrong time; refetch now.
  void transit.pollOnce();
  tick();
});
transit.start();
const interval = setInterval(tick, 1000);

async function shutdown(): Promise<void> {
  clearInterval(interval);
  clock.stop();
  transit.stop();
  for (const input of inputs) await input.stop();
  gpioButton?.stop();
  mic?.stop();
  voice.dispose();
  simButton.dispose();
  gpioGestures?.dispose();
  await matrix.close();
  server.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
