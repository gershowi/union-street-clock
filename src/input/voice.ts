import type { Action } from '../state';
import type { DisplayState } from '../types';

export const WAKE_PHRASE = 'hey subway';
/** Vosk's garbage token for speech outside the grammar. */
export const UNK = '[unk]';

export const DIM_BRIGHTNESS = 15;
export const BRIGHT_BRIGHTNESS = 70;

export interface VoiceCommand {
  id: string;
  phrases: string[];
  action: Action;
}

/**
 * Everything the recognizer is allowed to hear. Every word must exist in the Vosk model's
 * vocabulary (checked against vosk-model-small-en-us-0.15). Phrases must be unique.
 */
export const VOICE_COMMANDS: VoiceCommand[] = [
  { id: 'north', phrases: ['manhattan', 'uptown', 'northbound'], action: { type: 'setDirection', direction: 'N' } },
  {
    id: 'south',
    phrases: ['bay ridge', 'brooklyn', 'downtown', 'southbound'],
    action: { type: 'setDirection', direction: 'S' },
  },
  { id: 'switch', phrases: ['switch', 'switch direction', 'other way'], action: { type: 'toggleDirection' } },
  { id: 'both', phrases: ['both directions', 'both ways', 'both'], action: { type: 'setLayout', layout: 'both' } },
  { id: 'single', phrases: ['one direction', 'one way'], action: { type: 'setLayout', layout: 'single' } },
  {
    id: 'off',
    phrases: ['turn off', 'screen off', 'lights off', 'go to sleep'],
    action: { type: 'setEnabled', enabled: false },
  },
  {
    id: 'on',
    phrases: ['turn on', 'screen on', 'lights on', 'wake up'],
    action: { type: 'setEnabled', enabled: true },
  },
  { id: 'dim', phrases: ['dim', 'dimmer'], action: { type: 'setBrightness', brightness: DIM_BRIGHTNESS } },
  { id: 'bright', phrases: ['bright', 'brighter'], action: { type: 'setBrightness', brightness: BRIGHT_BRIGHTNESS } },
];

const BY_PHRASE = new Map(VOICE_COMMANDS.flatMap((c) => c.phrases.map((p) => [p, c] as const)));

/** Phrase list for Vosk's restricted grammar. Vosk can still emit any sequence of these words. */
export function voiceGrammar(): string[] {
  const phrases = VOICE_COMMANDS.flatMap((c) => c.phrases);
  return [WAKE_PHRASE, ...phrases.map((p) => `${WAKE_PHRASE} ${p}`), ...phrases, UNK];
}

export type Utterance =
  | { kind: 'wake' }
  | { kind: 'command'; command: VoiceCommand; woke: boolean }
  | { kind: 'ignored' };

const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z[\] ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');

/**
 * Strict matching: the whole utterance must be exactly the wake phrase, wake phrase + one
 * command, or (only while listening) a bare command. Leading garbage is tolerated
 * ("[unk] hey subway manhattan") but anything after is not: TV speech like
 * "they say subway service is delayed" decodes as "hey subway [unk]" and must not count.
 */
export function parseUtterance(text: string): Utterance {
  let t = normalize(text);
  while (t.startsWith(`${UNK} `)) t = t.slice(UNK.length + 1);
  if (t === WAKE_PHRASE) return { kind: 'wake' };
  if (t.startsWith(`${WAKE_PHRASE} `)) {
    const command = BY_PHRASE.get(t.slice(WAKE_PHRASE.length + 1));
    return command ? { kind: 'command', command, woke: true } : { kind: 'ignored' };
  }
  const command = BY_PHRASE.get(t);
  return command ? { kind: 'command', command, woke: false } : { kind: 'ignored' };
}

export type VoiceOutcome =
  | { result: 'listening' }
  | { result: 'command'; command: string; action: Action }
  | { result: 'ignored'; reason: 'no wake phrase' | 'not a command' };

export interface VoiceCommandsOptions {
  /** How long after a bare "hey subway" a command is accepted. */
  listenMs: number;
}

export const DEFAULT_VOICE: VoiceCommandsOptions = { listenMs: 6000 };

/**
 * Turns recognized utterances into store actions. A bare wake phrase opens a short listening
 * window (shown by the display's listening indicator); a command needs the wake phrase in
 * the same utterance or an open window.
 */
export class VoiceCommands {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dispatch: (action: Action) => void,
    private readonly getState: () => DisplayState,
    private readonly opts: VoiceCommandsOptions = DEFAULT_VOICE,
  ) {}

  hear(text: string): VoiceOutcome {
    const u = parseUtterance(text);
    if (u.kind === 'wake') {
      this.listen();
      return { result: 'listening' };
    }
    if (u.kind === 'ignored') return { result: 'ignored', reason: 'not a command' };
    if (!u.woke && !this.getState().listening) return { result: 'ignored', reason: 'no wake phrase' };
    this.stopListening();
    this.dispatch(u.command.action);
    return { result: 'command', command: u.command.id, action: u.command.action };
  }

  dispose(): void {
    this.stopListening();
  }

  private listen(): void {
    clearTimeout(this.timer);
    if (!this.getState().listening) this.dispatch({ type: 'setListening', listening: true });
    this.timer = setTimeout(() => this.stopListening(), this.opts.listenMs);
  }

  private stopListening(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.getState().listening) this.dispatch({ type: 'setListening', listening: false });
  }
}
