import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBridgeLine, VoskVoice } from '../src/hardware/voskVoice';
import { parseUtterance, VOICE_COMMANDS, VoiceCommands, voiceGrammar } from '../src/input/voice';
import { initialState, reduce, type Action } from '../src/state';
import type { DisplayState } from '../src/types';

const commandOf = (text: string) => {
  const u = parseUtterance(text);
  return u.kind === 'command' ? `${u.command.id}${u.woke ? '' : ' (bare)'}` : u.kind;
};

describe('parseUtterance', () => {
  it('maps wake phrase + command, tolerating case, punctuation and leading noise', () => {
    expect(commandOf('hey subway manhattan')).toBe('north');
    expect(commandOf('Hey, Subway: Bay Ridge!')).toBe('south');
    expect(commandOf('[unk] hey subway both directions')).toBe('both');
    expect(commandOf('hey subway')).toBe('wake');
    expect(commandOf('switch direction')).toBe('switch (bare)');
  });

  it('rejects anything with extra words after the wake phrase or command', () => {
    // Real Vosk output for TV speech "they say subway service is delayed on the R train".
    expect(commandOf('hey subway [unk]')).toBe('ignored');
    expect(commandOf('hey subway manhattan [unk]')).toBe('ignored');
    expect(commandOf('[unk] manhattan [unk]')).toBe('ignored');
    expect(commandOf('subway manhattan')).toBe('ignored');
    expect(commandOf('')).toBe('ignored');
  });

  it('has unique phrases, all present in the grammar', () => {
    const phrases = VOICE_COMMANDS.flatMap((c) => c.phrases);
    expect(new Set(phrases).size).toBe(phrases.length);
    const grammar = voiceGrammar();
    for (const p of phrases) expect(grammar).toContain(`hey subway ${p}`);
    expect(grammar).toContain('[unk]');
  });
});

describe('VoiceCommands', () => {
  let state: DisplayState;
  let actions: Action[];
  let voice: VoiceCommands;

  beforeEach(() => {
    vi.useFakeTimers();
    state = initialState;
    actions = [];
    voice = new VoiceCommands(
      (a) => {
        actions.push(a);
        state = reduce(state, a);
      },
      () => state,
      { listenMs: 6000 },
    );
  });
  afterEach(() => {
    voice.dispose();
    vi.useRealTimers();
  });

  it('runs a command spoken with the wake phrase', () => {
    expect(voice.hear('hey subway bay ridge')).toMatchObject({ result: 'command', command: 'south' });
    expect(state).toMatchObject({ direction: 'S', layout: 'single', listening: false });
  });

  it('ignores bare commands unless a wake phrase opened the listening window', () => {
    expect(voice.hear('turn off')).toEqual({ result: 'ignored', reason: 'no wake phrase' });
    expect(actions).toEqual([]);

    voice.hear('hey subway');
    expect(state.listening).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(voice.hear('both directions')).toMatchObject({ result: 'command', command: 'both' });
    expect(state).toMatchObject({ layout: 'both', listening: false });

    voice.hear('turn off');
    expect(state.enabled).toBe(true);
  });

  it('closes the listening window after the timeout', () => {
    voice.hear('hey subway');
    vi.advanceTimersByTime(6000);
    expect(state.listening).toBe(false);
    expect(voice.hear('manhattan').result).toBe('ignored');
  });

  it('keeps listening through unrecognized speech', () => {
    voice.hear('hey subway');
    expect(voice.hear('[unk]').result).toBe('ignored');
    expect(state.listening).toBe(true);
    expect(voice.hear('dim')).toMatchObject({ result: 'command', command: 'dim' });
    expect(state.brightness).toBe(15);
  });

  it('wakes a blank display with "turn on"', () => {
    state = { ...state, enabled: false };
    voice.hear('hey subway turn on');
    expect(state.enabled).toBe(true);
  });
});

describe('VoskVoice', () => {
  it('parses bridge output lines', () => {
    expect(parseBridgeLine('{"text":"hey subway"}')).toEqual({ text: 'hey subway' });
    expect(parseBridgeLine('{"event":"ready","device":"USB mic","rate":48000}')).toEqual({
      event: 'ready',
      device: 'USB mic',
      rate: 48000,
    });
    expect(parseBridgeLine('LOG (VoskAPI...)')).toBeNull();
  });

  it('passes the grammar, forwards utterances and restarts a dead bridge', async () => {
    // Fake bridge: echoes its --grammar argument back as an utterance, then exits.
    const script = 'const a = process.argv; console.log(JSON.stringify({ text: a[a.indexOf("--grammar") + 1] }))';
    const heard: string[] = [];
    const logs: string[] = [];
    const voice = new VoskVoice({
      command: [process.execPath, '-e', script, '--'],
      grammar: ['hey subway', '[unk]'],
      minRestartMs: 20,
      log: (m) => logs.push(m),
    });
    voice.start((t) => heard.push(t));
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    voice.stop();
    expect(JSON.parse(heard[0]!)).toEqual(['hey subway', '[unk]']);
    expect(logs.some((l) => /restarting in 20 ms/.test(l))).toBe(true);
    expect(logs.some((l) => /restarting in 40 ms/.test(l))).toBe(true);
  });
});

// End-to-end with the real recognizer: needs `npm run voice:setup` and macOS `say`.
const VOSK_PY = '.voice/venv/bin/python';
const VOSK_MODEL = '.voice/vosk-model-small-en-us-0.15';
const hasVosk = existsSync(VOSK_PY) && existsSync(VOSK_MODEL) && spawnSync('which', ['say']).status === 0;

describe.skipIf(!hasVosk)('pi/voice_bridge.py with Vosk (local)', () => {
  it('recognizes synthesized commands and does not wake on TV-like speech', () => {
    const dir = mkdtempSync(join(tmpdir(), 'voice-'));
    try {
      const run = (sentence: string) => {
        const wav = join(dir, 'u.wav');
        execFileSync('say', ['-o', wav, '--data-format=LEI16@16000', sentence]);
        const out = execFileSync(VOSK_PY, [
          'pi/voice_bridge.py',
          '--model', VOSK_MODEL,
          '--wav', wav,
          '--grammar', JSON.stringify(voiceGrammar()),
        ]).toString();
        const texts = out.trim().split('\n').map(parseBridgeLine).flatMap((m) => (m && 'text' in m ? [m.text] : []));
        return texts.map(commandOf);
      };
      expect(run('hey subway manhattan')).toEqual(['north']);
      expect(run('hey subway, both directions')).toEqual(['both']);
      expect(run('they say subway service is delayed on the R train')).not.toContain('wake');
      expect(run('the weather in manhattan tonight is cold').every((r) => r === 'ignored')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
