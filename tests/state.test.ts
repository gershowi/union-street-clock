import { describe, expect, it } from 'vitest';
import { Store, initialState, parseAction, reduce } from '../src/state';

describe('reduce', () => {
  it('toggles direction N <-> S', () => {
    const s1 = reduce(initialState, { type: 'toggleDirection' });
    expect(s1.direction).toBe('S');
    expect(reduce(s1, { type: 'toggleDirection' }).direction).toBe('N');
  });

  it('a direction press in both-directions layout returns to single view without flipping', () => {
    const both = reduce(initialState, { type: 'toggleLayout' });
    const next = reduce(both, { type: 'toggleDirection' });
    expect(next).toMatchObject({ layout: 'single', direction: 'N' });
  });

  it('a direction press wakes a blanked display', () => {
    const off = reduce(initialState, { type: 'toggleEnabled' });
    expect(reduce(off, { type: 'toggleDirection' }).enabled).toBe(true);
  });

  it('setLayout is idempotent (voice "both directions" twice stays in both)', () => {
    const both = reduce(initialState, { type: 'setLayout', layout: 'both' });
    expect(reduce(both, { type: 'setLayout', layout: 'both' }).layout).toBe('both');
    expect(parseAction({ type: 'setLayout', layout: 'sideways' })).toBeNull();
  });

  it('clamps brightness', () => {
    expect(reduce(initialState, { type: 'setBrightness', brightness: 500 }).brightness).toBe(100);
    expect(reduce(initialState, { type: 'setBrightness', brightness: -3 }).brightness).toBe(1);
  });
});

describe('Store', () => {
  it('notifies subscribers on change', () => {
    const store = new Store();
    const seen: string[] = [];
    store.on('change', (s) => seen.push(s.direction));
    store.dispatch({ type: 'setDirection', direction: 'S' });
    expect(seen).toEqual(['S']);
  });
});

describe('parseAction', () => {
  it('accepts valid actions and rejects malformed input', () => {
    expect(parseAction({ type: 'toggleDirection' })).toEqual({ type: 'toggleDirection' });
    expect(parseAction({ type: 'setDirection', direction: 'S' })).toEqual({ type: 'setDirection', direction: 'S' });
    expect(parseAction({ type: 'setDirection', direction: 'X' })).toBeNull();
    expect(parseAction({ type: 'setBrightness', brightness: '50' })).toBeNull();
    expect(parseAction({ type: 'rm -rf' })).toBeNull();
    expect(parseAction(null)).toBeNull();
  });
});
