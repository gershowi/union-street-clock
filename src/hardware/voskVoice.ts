import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Something that hears speech and reports final recognized text. */
export interface UtteranceSource {
  readonly name: string;
  start(onUtterance: (text: string) => void): void;
  stop(): void;
}

export type BridgeMessage = { event: 'ready'; device: string; rate: number } | { text: string };

export function parseBridgeLine(line: string): BridgeMessage | null {
  try {
    const m = JSON.parse(line) as Record<string, unknown>;
    if (typeof m.text === 'string') return { text: m.text };
    if (m.event === 'ready') return { event: 'ready', device: String(m.device), rate: Number(m.rate) };
  } catch {
    /* not JSON */
  }
  return null;
}

export interface VoskVoiceOptions {
  /** Bridge argv (VOICE_CMD + VOICE_ARGS); `--grammar` is appended. */
  command: string[];
  grammar: string[];
  log?: (msg: string) => void;
  minRestartMs?: number;
  maxRestartMs?: number;
  /** A bridge that ran this long is considered healthy and resets the backoff. */
  stableAfterMs?: number;
}

/**
 * Runs pi/voice_bridge.py (Vosk, fully offline) as a child process and forwards final
 * recognized text. Restarts with exponential backoff (e.g. mic unplugged, model missing).
 */
export class VoskVoice implements UtteranceSource {
  readonly name = 'vosk';
  private proc?: ChildProcess;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private backoff: number;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: VoskVoiceOptions) {
    this.log = opts.log ?? (() => {});
    this.backoff = opts.minRestartMs ?? 5000;
  }

  start(onUtterance: (text: string) => void): void {
    if (this.stopped || this.proc) return;
    const [cmd, ...args] = this.opts.command;
    if (!cmd) return this.log('voice disabled: empty VOICE_CMD');
    const startedAt = Date.now();
    // stdin stays open; the bridge exits when it closes, so it never outlives us.
    const proc = spawn(cmd, [...args, '--grammar', JSON.stringify(this.opts.grammar)], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      const msg = parseBridgeLine(line);
      if (!msg) return;
      if ('text' in msg) onUtterance(msg.text);
      else this.log(`voice: listening on "${msg.device}" @ ${msg.rate} Hz`);
    });
    proc.stderr!.on('data', (d) => this.log(`voice_bridge: ${String(d).trim()}`));
    proc.stdin!.on('error', () => {}); // EPIPE if the bridge died first

    let gone = false;
    const onGone = (why: string) => {
      if (gone) return;
      gone = true;
      this.proc = undefined;
      if (this.stopped) return;
      const max = this.opts.maxRestartMs ?? 5 * 60_000;
      if (Date.now() - startedAt >= (this.opts.stableAfterMs ?? 60_000)) this.backoff = this.opts.minRestartMs ?? 5000;
      const delay = this.backoff;
      this.backoff = Math.min(max, this.backoff * 2);
      this.log(`voice bridge ${why}; restarting in ${delay} ms`);
      this.timer = setTimeout(() => this.start(onUtterance), delay);
    };
    proc.once('error', (err) => onGone(`failed: ${err.message}`));
    proc.once('exit', (code, signal) => onGone(`exited (${signal ?? code})`));
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.proc?.stdin?.end();
    this.proc?.kill('SIGTERM');
  }
}
