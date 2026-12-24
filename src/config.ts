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
  /** `hzeller` drives the real panel through pi/matrix_bridge.py; `none` = simulator only. */
  matrix: 'none' | 'hzeller';
  /** Bridge command line (MATRIX_CMD + MATRIX_ARGS, whitespace-separated). */
  matrixCommand: string[];
  /** Upper bound for device brightness, 1-100. Start low: the panel is bright and power-hungry. */
  matrixMaxBrightness: number;
  /** `timedatectl` waits for NTP before showing countdowns (Pi has no RTC). */
  clockCheck: 'none' | 'timedatectl';
  /** BCM GPIO of the physical button (wired to GND); undefined = no hardware button. */
  buttonGpio?: number;
  /** Double press toggles both-directions view; off makes single presses instant. */
  buttonDoublePress: boolean;
  /** `vosk` runs offline speech recognition via pi/voice_bridge.py; `none` = no microphone. */
  voice: 'none' | 'vosk';
  /** Voice bridge command line (VOICE_CMD + VOICE_ARGS, whitespace-separated). */
  voiceCommand: string[];
}

/** Where pi/setup.sh installs the bridge (root-owned, so the sudoers rule can't be abused). */
export const DEFAULT_MATRIX_CMD =
  'sudo -n /usr/local/lib/union-street/venv/bin/python /usr/local/lib/union-street/matrix_bridge.py';

/** Where pi/setup.sh installs the voice bridge and model. Runs as the service user (no sudo). */
export const DEFAULT_VOICE_CMD =
  '/usr/local/lib/union-street/venv/bin/python /usr/local/lib/union-street/voice_bridge.py';

const words = (s: string | undefined): string[] => (s ?? '').split(/\s+/).filter(Boolean);

function clampInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (value == null || value.trim() === '' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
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
    matrix: env.MATRIX === 'hzeller' ? 'hzeller' : 'none',
    matrixCommand: [...words(env.MATRIX_CMD || DEFAULT_MATRIX_CMD), ...words(env.MATRIX_ARGS)],
    matrixMaxBrightness: clampInt(env.MATRIX_MAX_BRIGHTNESS, 50, 1, 100),
    clockCheck: env.CLOCK_CHECK === 'timedatectl' ? 'timedatectl' : 'none',
    buttonGpio: /^\d+$/.test(env.BUTTON_GPIO ?? '') ? Number(env.BUTTON_GPIO) : undefined,
    buttonDoublePress: env.BUTTON_DOUBLE_PRESS !== '0',
    voice: env.VOICE === 'vosk' ? 'vosk' : 'none',
    voiceCommand: [...words(env.VOICE_CMD || DEFAULT_VOICE_CMD), ...words(env.VOICE_ARGS)],
  };
}
