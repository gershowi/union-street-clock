import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Raw edge source for a momentary button: true = pressed. */
export interface ButtonSource {
  readonly name: string;
  start(onEdge: (pressed: boolean) => void): Promise<void>;
  stop(): void;
}

export type GpiomonMajor = 1 | 2;

/**
 * gpiomon argv for a normally-open button wired GPIO→GND with the internal pull-up, so a
 * press is a falling edge. libgpiod v1 (Bookworm) and v2 (Trixie) differ in syntax and in
 * how `%e` encodes edges, so the textual/numeric format is pinned per version.
 */
export function gpiomonArgs(major: GpiomonMajor, chip: string, line: number): string[] {
  return major === 1
    ? ['--line-buffered', '--bias=pull-up', '--format=%e', chip, String(line)]
    : ['--bias=pull-up', '--chip', chip, '--format=%E', String(line)];
}

/** Maps one gpiomon output line to pressed/released; null for anything unrecognised. */
export function parseGpiomonLine(major: GpiomonMajor, line: string): boolean | null {
  const v = line.trim();
  if (major === 1) return v === '0' ? true : v === '1' ? false : null; // v1: 0 falling, 1 rising
  return v === 'falling' ? true : v === 'rising' ? false : null;
}

export function parseGpiomonVersion(output: string): GpiomonMajor | null {
  const m = /v(\d+)\./.exec(output);
  return m?.[1] === '1' ? 1 : m?.[1] === '2' ? 2 : null;
}

export interface GpioButtonOptions {
  /** BCM GPIO number. Must be free on the matrix Bonnet (see README). */
  line: number;
  chip?: string;
  log?: (msg: string) => void;
  restartDelayMs?: number;
}

/**
 * Reads a GPIO button via libgpiod's `gpiomon` (apt package `gpiod`), avoiding native Node
 * modules. Needs read/write access to /dev/gpiochip0 (the `gpio` group on Raspberry Pi OS).
 */
export class GpioButton implements ButtonSource {
  readonly name: string;
  private proc?: ReturnType<typeof spawn>;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: GpioButtonOptions) {
    this.name = `gpio${opts.line}`;
    this.log = opts.log ?? (() => {});
  }

  async start(onEdge: (pressed: boolean) => void): Promise<void> {
    const major = await detectGpiomon();
    if (!major) {
      this.log('button disabled: gpiomon not found or unrecognised version (apt install gpiod)');
      return;
    }
    this.run(major, onEdge);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.proc?.kill('SIGTERM');
  }

  private run(major: GpiomonMajor, onEdge: (pressed: boolean) => void): void {
    if (this.stopped) return;
    const args = gpiomonArgs(major, this.opts.chip ?? 'gpiochip0', this.opts.line);
    // v2 has no line-buffered flag; stdbuf keeps events from sitting in a pipe buffer.
    const proc = major === 1 ? spawn('gpiomon', args) : spawn('stdbuf', ['-oL', 'gpiomon', ...args]);
    this.proc = proc;
    this.log(`button: watching GPIO${this.opts.line} via gpiomon v${major}`);
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      const pressed = parseGpiomonLine(major, line);
      if (pressed !== null) onEdge(pressed);
    });
    proc.stderr!.on('data', (d) => this.log(`gpiomon: ${String(d).trim()}`));
    let gone = false;
    const restart = (why: string) => {
      if (gone || this.stopped) return;
      gone = true;
      onEdge(false); // never leave the button "stuck" pressed
      const delay = this.opts.restartDelayMs ?? 5000;
      this.log(`gpiomon ${why}; restarting in ${delay} ms`);
      this.timer = setTimeout(() => this.run(major, onEdge), delay);
    };
    proc.once('error', (err) => restart(`failed: ${err.message}`));
    proc.once('exit', (code, signal) => restart(`exited (${signal ?? code})`));
  }
}

function detectGpiomon(): Promise<GpiomonMajor | null> {
  return new Promise((resolve) =>
    execFile('gpiomon', ['--version'], { timeout: 5000 }, (err, stdout) =>
      resolve(err ? null : parseGpiomonVersion(stdout)),
    ),
  );
}
