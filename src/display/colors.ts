import { lookupRouteColors } from '../services/stations';
import type { RGB } from './frame';

export const BLACK: RGB = [0, 0, 0];
export const WHITE: RGB = [255, 255, 255];
export const LABEL: RGB = [150, 150, 150];
export const DIM: RGB = [105, 105, 105];
export const AMBER: RGB = [255, 150, 0];
export const RED: RGB = [220, 30, 20];
export const BLUE: RGB = [40, 110, 255];
export const GREEN: RGB = [40, 220, 60];

/** Direction accents (header + edge bar). Kept clear of urgency red/green and route yellow/orange. */
export const DIRECTION_COLORS = {
  N: [0, 200, 255] as RGB, // cyan
  S: [255, 60, 200] as RGB, // magenta
} as const;

const FALLBACK = { color: '808183', textColor: 'FFFFFF' };

function hex(h: string): RGB {
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function routeColors(routeId: string): { bg: RGB; fg: RGB } {
  const c = lookupRouteColors(routeId) ?? FALLBACK;
  return { bg: hex(c.color), fg: hex(c.textColor) };
}

/** How a route id is shown in its bullet, e.g. GS -> S, 6X -> 6 in a diamond. */
export function routeBadge(routeId: string): { label: string; express: boolean } {
  if (routeId === 'GS' || routeId === 'FS' || routeId === 'H') return { label: 'S', express: false };
  if (/^[0-9A-Z]X$/.test(routeId)) return { label: routeId[0]!, express: true };
  return { label: routeId, express: false };
}
