import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Frame } from '../src/display/frame';
import { TimedatectlClock } from '../src/hardware/clock';
import { HzellerMatrix, deviceBrightness, encodeFrame, type BridgeProcess } from '../src/hardware/hzellerMatrix';

class FakeStdin extends Writable {
  chunks: Buffer[] = [];
  /** When true, write() reports backpressure until drain is emitted manually. */
  full = false;
  override write(chunk: Buffer): boolean {
    this.chunks.push(Buffer.from(chunk));
    return !this.full;
  }
}

class FakeProc extends EventEmitter implements BridgeProcess {
  stdin = new FakeStdin();
  kill = vi.fn(() => true);
}

function makeMatrix(opts: { maxBrightness?: number } = {}) {
  const procs: FakeProc[] = [];
  const spawnFake = vi.fn(() => {
    const p = new FakeProc();
    procs.push(p);
    return p;
  });
  const matrix = new HzellerMatrix({
    command: ['bridge', '--x'],
    maxBrightness: opts.maxBrightness ?? 100,
    spawn: spawnFake,
    restartDelayMs: 1000,
  });
  return { matrix, procs, spawnFake };
}

function litFrame(n: number): Frame {
  const f = new Frame();
  for (let i = 0; i < n; i++) f.set(i, 0, [255, 255, 255]);
  return f;
}

describe('HzellerMatrix', () => {
  it('scales brightness by the configured cap', () => {
    expect(deviceBrightness(100, 50)).toBe(50);
    expect(deviceBrightness(1, 50)).toBe(1);
    expect(deviceBrightness(60, 100)).toBe(60);
  });

  it('writes [brightness][pixels] and skips unchanged frames', () => {
    const { matrix, procs, spawnFake } = makeMatrix({ maxBrightness: 50 });
    expect(spawnFake).toHaveBeenCalledWith('bridge', ['--x']);
    matrix.show(litFrame(3), 80);
    matrix.show(litFrame(3), 80);
    const chunks = procs[0]!.stdin.chunks;
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.length).toBe(1 + 64 * 32 * 3);
    expect(chunks[0]![0]).toBe(40);
    matrix.show(litFrame(3), 100);
    expect(chunks).toHaveLength(2);
  });

  it('drops intermediate frames under backpressure and sends the latest on drain', () => {
    const { matrix, procs } = makeMatrix();
    const stdin = procs[0]!.stdin;
    stdin.full = true;
    matrix.show(litFrame(1), 50);
    matrix.show(litFrame(2), 50);
    matrix.show(litFrame(3), 50);
    expect(stdin.chunks).toHaveLength(1);
    stdin.full = false;
    stdin.emit('drain');
    expect(stdin.chunks).toHaveLength(2);
    expect(stdin.chunks[1]!.equals(encodeFrame(litFrame(3), 50))).toBe(true);
  });

  it('restarts a crashed bridge with backoff and resends the last frame', () => {
    vi.useFakeTimers();
    try {
      const { matrix, procs } = makeMatrix();
      matrix.show(litFrame(5), 50);
      procs[0]!.emit('exit', 1, null);
      vi.advanceTimersByTime(999);
      expect(procs).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(procs).toHaveLength(2);
      expect(procs[1]!.stdin.chunks[0]!.equals(encodeFrame(litFrame(5), 50))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restarts after a spawn error that never emits exit', () => {
    vi.useFakeTimers();
    try {
      const { procs } = makeMatrix();
      procs[0]!.emit('error', new Error('spawn ENOENT'));
      vi.advanceTimersByTime(1000);
      expect(procs).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('backs off on repeated immediate crashes even though frames were written', () => {
    vi.useFakeTimers();
    try {
      const { matrix, procs } = makeMatrix();
      matrix.show(litFrame(1), 50);
      procs[0]!.emit('exit', 1, null);
      vi.advanceTimersByTime(1000);
      expect(procs).toHaveLength(2);
      procs[1]!.emit('exit', 1, null); // crashed again right after receiving a frame
      vi.advanceTimersByTime(1999);
      expect(procs).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(procs).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('close() ends stdin and does not restart', async () => {
    vi.useFakeTimers();
    try {
      const { matrix, procs } = makeMatrix();
      const ended = vi.spyOn(procs[0]!.stdin, 'end');
      const closing = matrix.close();
      expect(ended).toHaveBeenCalled();
      procs[0]!.emit('exit', 0, null);
      await closing;
      vi.advanceTimersByTime(60_000);
      expect(procs).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

const BRIDGE = fileURLToPath(new URL('../pi/matrix_bridge.py', import.meta.url));
const hasPython = spawnSync('python3', ['--version']).status === 0;

function runBridge(input: Buffer): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn('python3', [BRIDGE, '--backend', 'null']);
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('exit', (code) => resolve({ code, stdout, stderr }));
    p.stdin.end(input);
  });
}

describe.skipIf(!hasPython)('pi/matrix_bridge.py protocol (null backend)', () => {
  it('decodes frames written by encodeFrame and exits cleanly on EOF', async () => {
    const input = Buffer.concat([encodeFrame(litFrame(7), 40), encodeFrame(new Frame(), 255)]);
    const { code, stdout, stderr } = await runBridge(input);
    expect(code).toBe(0);
    expect(stdout.trim().split('\n')).toEqual(['frame brightness=40 lit=7', 'frame brightness=100 lit=0']);
    expect(stderr).toContain('exiting after 2 frames');
  });

  it('rejects a truncated frame', async () => {
    const { code, stderr } = await runBridge(encodeFrame(litFrame(1), 40).subarray(0, 100));
    expect(code).toBe(2);
    expect(stderr).toContain('truncated frame');
  });
});

describe('TimedatectlClock', () => {
  it('stays unsynced until NTPSynchronized=yes, then latches', async () => {
    vi.useFakeTimers();
    try {
      const answers = ['no\n', 'no\n', 'yes\n'];
      const run = vi.fn(async () => answers.shift() ?? 'no\n');
      const onSynced = vi.fn();
      const clock = new TimedatectlClock(run, 1000);
      clock.start(onSynced);
      await vi.advanceTimersByTimeAsync(0);
      expect(clock.isSynced()).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      expect(clock.isSynced()).toBe(true);
      expect(onSynced).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(run).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps retrying when timedatectl fails', async () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn().mockRejectedValueOnce(new Error('not found')).mockResolvedValue('yes');
      const clock = new TimedatectlClock(run, 1000);
      clock.start(() => {});
      await vi.advanceTimersByTimeAsync(1000);
      expect(clock.isSynced()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
