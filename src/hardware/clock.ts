import { execFile } from 'node:child_process';

/**
 * The Pi has no real-time clock: after boot it may run on a stale time until NTP syncs.
 * Countdowns are computed from the system clock, so we refuse to show arrivals until synced.
 */
export interface ClockCheck {
  isSynced(): boolean;
  start(onSynced: () => void): void;
  stop(): void;
}

export class AssumeSynced implements ClockCheck {
  isSynced(): boolean {
    return true;
  }
  start(): void {}
  stop(): void {}
}

export type RunCommand = () => Promise<string>;

const timedatectl: RunCommand = () =>
  new Promise((resolve, reject) =>
    execFile('timedatectl', ['show', '--property=NTPSynchronized', '--value'], { timeout: 5000 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    ),
  );

/** Polls systemd's NTPSynchronized flag until it reports yes, then latches (no flapping). */
export class TimedatectlClock implements ClockCheck {
  private synced = false;
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private loggedFailure = false;

  constructor(
    private readonly run: RunCommand = timedatectl,
    private readonly intervalMs = 2000,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  isSynced(): boolean {
    return this.synced;
  }

  start(onSynced: () => void): void {
    const check = async (): Promise<void> => {
      try {
        if ((await this.run()).trim() === 'yes' && !this.stopped) {
          this.synced = true;
          this.log('system clock synchronized (NTP)');
          onSynced();
          return;
        }
      } catch (err) {
        if (!this.loggedFailure) {
          this.loggedFailure = true;
          this.log(`timedatectl failed (will keep retrying): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      this.retry(check);
    };
    void check();
  }

  private retry(check: () => Promise<void>): void {
    if (!this.stopped) this.timer = setTimeout(() => void check(), this.intervalMs);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}
