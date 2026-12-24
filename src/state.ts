import { EventEmitter } from 'node:events';
import type { Direction, DisplayState, Layout } from './types';

/** Every input source (button, voice, simulator) dispatches these; nothing mutates state directly. */
export type Action =
  | { type: 'toggleDirection' }
  | { type: 'setDirection'; direction: Direction }
  | { type: 'toggleLayout' }
  | { type: 'setLayout'; layout: Layout }
  | { type: 'toggleEnabled' }
  | { type: 'setEnabled'; enabled: boolean }
  | { type: 'setBrightness'; brightness: number }
  | { type: 'setListening'; listening: boolean };

export const initialState: DisplayState = {
  direction: 'N',
  layout: 'single',
  brightness: 40,
  enabled: true,
  listening: false,
};

export function reduce(state: DisplayState, action: Action): DisplayState {
  switch (action.type) {
    case 'toggleDirection':
      // In the both-directions layout a press returns to single view rather than silently flipping.
      return state.layout === 'both'
        ? { ...state, layout: 'single', enabled: true }
        : { ...state, direction: state.direction === 'N' ? 'S' : 'N', enabled: true };
    case 'setDirection':
      return { ...state, direction: action.direction, layout: 'single', enabled: true };
    case 'toggleLayout':
      return { ...state, layout: state.layout === 'single' ? 'both' : 'single', enabled: true };
    case 'setLayout':
      return { ...state, layout: action.layout, enabled: true };
    case 'toggleEnabled':
      return { ...state, enabled: !state.enabled };
    case 'setEnabled':
      return { ...state, enabled: action.enabled };
    case 'setBrightness':
      return { ...state, brightness: Math.round(Math.min(100, Math.max(1, action.brightness))) };
    case 'setListening':
      return { ...state, listening: action.listening };
  }
}

const ACTION_TYPES = new Set<Action['type']>([
  'toggleDirection', 'setDirection', 'toggleLayout', 'setLayout', 'toggleEnabled', 'setEnabled', 'setBrightness', 'setListening',
]);

/** Validates untrusted input (e.g. HTTP body) into an Action. */
export function parseAction(input: unknown): Action | null {
  if (!input || typeof input !== 'object') return null;
  const a = input as Record<string, unknown>;
  if (!ACTION_TYPES.has(a.type as Action['type'])) return null;
  switch (a.type) {
    case 'setDirection':
      return a.direction === 'N' || a.direction === 'S' ? { type: 'setDirection', direction: a.direction } : null;
    case 'setLayout':
      return a.layout === 'single' || a.layout === 'both' ? { type: 'setLayout', layout: a.layout } : null;
    case 'setEnabled':
      return typeof a.enabled === 'boolean' ? { type: 'setEnabled', enabled: a.enabled } : null;
    case 'setListening':
      return typeof a.listening === 'boolean' ? { type: 'setListening', listening: a.listening } : null;
    case 'setBrightness':
      return typeof a.brightness === 'number' && Number.isFinite(a.brightness)
        ? { type: 'setBrightness', brightness: a.brightness }
        : null;
    default:
      return { type: a.type } as Action;
  }
}

export class Store extends EventEmitter {
  constructor(private state: DisplayState = initialState) {
    super();
  }

  get(): DisplayState {
    return this.state;
  }

  dispatch(action: Action): void {
    const next = reduce(this.state, action);
    if (next !== this.state) {
      this.state = next;
      this.emit('change', next, action);
    }
  }
}
