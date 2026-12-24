import { spawn as nodeSpawn } from 'node:child_process';
import type { Writable } from 'node:stream';
import type { Frame } from '../display/frame';
import type { MatrixOutput } from './types';

/** The subset of ChildProcess we rely on, so tests can inject a fake. */
export interface BridgeProcess {
  readonly stdin: Writable | null;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: 'error', listener: (err: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export type SpawnBridge = (command: string, args: string[]) => BridgeProcess;

export interface HzellerMatrixOptions {
  /** e.g. `sudo -n /usr/local/lib/union-street/venv/bin/python /usr/local/lib/union-street/matrix_bridge.py` */
  command: string[];
  /** Caps app brightness (1-100) to protect eyes/power supply: device = brightness * max / 100. */
  maxBrightness: number;
  spawn?: SpawnBridge;
  log?: (msg: string) => void;
  restartDelayMs?: number;
  maxRestartDelayMs?: number;
  /** A bridge that ran at least this long counts as healthy, which resets restart backoff. */
  stableAfterMs?: number;
}

const defaultSpawn: SpawnBridge = (command, args) =>
  nodeSpawn(command, args, { stdio: ['pipe', 'inherit', 'inherit'] });

/** Converts app brightness (1-100) to the device brightness byte sent to the bridge. */
export function deviceBrightness(brightness: number, maxBrightness: number): number {
  return Math.max(1, Math.min(100, Math.round((brightness * maxBrightness) / 100)));
}

/** Encodes one bridge message: [brightness][RGB888 pixels]. See pi/matrix_bridge.py. */
export function encodeFrame(frame: Frame, device: number): Buffer {
  const msg = Buffer.allocUnsafe(1 + frame.pixels.length);
  msg[0] = device;
  msg.set(frame.pixels, 1);
  return msg;
}

/**
 * Streams frames to the Python hzeller bridge. Only the latest frame matters, so if the
 * pipe is backed up we drop intermediate frames instead of queueing them. If the bridge
 * dies it is restarted with backoff and the last frame is re-sent.
 */
export class HzellerMatrix implements MatrixOutput {
  private proc?: BridgeProcess;
  private latest?: Buffer;
  private sent?: Buffer;
  private waitingForDrain = false;
  private closing = false;
  private restartTimer?: NodeJS.Timeout;
  private delay: number;
  private startedAt = 0;
  private readonly spawnBridge: SpawnBridge;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: HzellerMatrixOptions) {
    if (opts.command.length === 0) throw new Error('HzellerMatrix: empty bridge command');
    this.spawnBridge = opts.spawn ?? defaultSpawn;
    this.log = opts.log ?? (() => {});
    this.delay = opts.restartDelayMs ?? 1000;
    this.start();
  }

  show(frame: Frame, brightness: number): void {
    this.latest = encodeFrame(frame, deviceBrightness(brightness, this.opts.maxBrightness));
    this.flush();
  }

  close(): Promise<void> {
    this.closing = true;
    clearTimeout(this.restartTimer);
    const proc = this.proc;
    if (!proc) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        proc.kill('SIGTERM');
        resolve();
      }, 2000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      // EOF tells the bridge to clear the panel and exit.
      proc.stdin?.end();
    });
  }

  private start(): void {
    const [cmd, ...args] = this.opts.command;
    const proc = this.spawnBridge(cmd!, args);
    this.proc = proc;
    this.startedAt = Date.now();
    this.sent = undefined;
    this.waitingForDrain = false;
    proc.stdin?.on('error', (err) => this.log(`matrix bridge stdin: ${err.message}`));
    // A failed spawn may emit 'error' without 'exit'; both paths funnel into one restart.
    proc.once('error', (err) => this.onGone(proc, `failed: ${err.message}`));
    proc.once('exit', (code, signal) => this.onGone(proc, `exited (${signal ?? code})`));
    this.flush();
  }

  private onGone(proc: BridgeProcess, reason: string): void {
    if (this.proc !== proc) return;
    this.proc = undefined;
    if (this.closing) return;
    const initial = this.opts.restartDelayMs ?? 1000;
    if (Date.now() - this.startedAt >= (this.opts.stableAfterMs ?? 60_000)) this.delay = initial;
    this.log(`matrix bridge ${reason}; restarting in ${this.delay} ms`);
    this.restartTimer = setTimeout(() => this.start(), this.delay);
    this.delay = Math.min(this.delay * 2, this.opts.maxRestartDelayMs ?? 30_000);
  }

  private flush(): void {
    const proc = this.proc;
    const stdin = proc?.stdin;
    if (!stdin || !stdin.writable || this.waitingForDrain || !this.latest) return;
    if (this.sent && this.latest.equals(this.sent)) return;
    const msg = this.latest;
    this.sent = msg;
    if (!stdin.write(msg)) {
      this.waitingForDrain = true;
      stdin.once('drain', () => {
        if (this.proc !== proc) return;
        this.waitingForDrain = false;
        this.flush();
      });
    }
  }
}
