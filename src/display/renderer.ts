import type { StationConfig } from '../config';
import { minutesUntil, upcoming } from '../services/arrivals';
import type { Direction, DisplayState, TrainArrival, TransitSnapshot } from '../types';
import { AMBER, BLUE, DIM, DIRECTION_COLORS, GREEN, LABEL, RED, WHITE, routeBadge, routeColors } from './colors';
import { LARGE, SMALL, drawText, fitText, textWidth } from './fonts';
import { Frame, HEIGHT, WIDTH, type RGB } from './frame';

export interface RenderInput {
  state: DisplayState;
  transit: TransitSnapshot;
  station: StationConfig;
  /** Unix seconds */
  now: number;
  graceSec?: number;
  /** False until the system clock is trustworthy (NTP); countdowns are hidden until then. */
  clockSynced?: boolean;
}

const ARROW: Record<Direction, string> = { N: '↑', S: '↓' };
const BULLET = 11;

/** Urgency colour for a countdown: red at 2 min or less (incl. NOW), green at 3-4 min. */
export function countdownColor(minutes: number): RGB {
  if (minutes <= 2) return RED;
  if (minutes <= 4) return GREEN;
  return WHITE;
}

function drawBullet(frame: Frame, routeId: string, x: number, y: number): void {
  const { bg, fg } = routeColors(routeId);
  const { label, express } = routeBadge(routeId);
  const c = (BULLET - 1) / 2;
  for (let dy = 0; dy < BULLET; dy++) {
    for (let dx = 0; dx < BULLET; dx++) {
      const inside = express
        ? Math.abs(dx - c) + Math.abs(dy - c) <= c
        : (dx - c) ** 2 + (dy - c) ** 2 <= (c + 0.5) ** 2;
      if (inside) frame.set(x + dx, y + dy, bg);
    }
  }
  if (label.length === 1 && LARGE.glyphs[label]) {
    drawText(frame, LARGE, label, x + 3, y + 2, fg);
  } else {
    const text = fitText(SMALL, label, BULLET - 2);
    drawText(frame, SMALL, text, x + Math.floor((BULLET - textWidth(SMALL, text)) / 2), y + 3, fg);
  }
}

function drawCentered(frame: Frame, text: string, y: number, color: RGB): void {
  const t = fitText(SMALL, text, WIDTH);
  drawText(frame, SMALL, t, Math.floor((WIDTH - textWidth(SMALL, t)) / 2), y, color);
}

/** Draws a large countdown ending at `right`. Returns the left x. */
function drawCountdown(frame: Frame, minutes: number, right: number, y: number): number {
  if (minutes === 0) {
    const w = textWidth(LARGE, 'NOW');
    drawText(frame, LARGE, 'NOW', right - w + 1, y, countdownColor(minutes));
    return right - w + 1;
  }
  const num = String(Math.min(minutes, 99));
  const labelW = textWidth(SMALL, 'MIN');
  const numW = textWidth(LARGE, num);
  const left = right - labelW - 2 - numW + 1;
  drawText(frame, LARGE, num, left, y, countdownColor(minutes));
  drawText(frame, SMALL, 'MIN', right - labelW + 1, y + 2, LABEL);
  return left;
}

const BORDER_LEVEL = 0.4;

/** Dimmed 1px direction-coloured outline. */
function drawBorder(frame: Frame, x: number, y: number, w: number, h: number, accent: RGB): void {
  const c: RGB = [
    Math.round(accent[0] * BORDER_LEVEL),
    Math.round(accent[1] * BORDER_LEVEL),
    Math.round(accent[2] * BORDER_LEVEL),
  ];
  frame.fillRect(x, y, w, 1, c);
  frame.fillRect(x, y + h - 1, w, 1, c);
  frame.fillRect(x, y, 1, h, c);
  frame.fillRect(x + w - 1, y, 1, h, c);
}

/** Status marks are short segments painted over the top border's right end. */
function drawIndicators(frame: Frame, { state, transit }: RenderInput): void {
  if (transit.status === 'degraded') frame.fillRect(58, 0, 4, 1, AMBER);
  if (state.listening) frame.fillRect(52, 0, 4, 1, BLUE);
}

function renderSingle(frame: Frame, input: RenderInput, list: TrainArrival[]): void {
  const { state, station, now } = input;
  const dir = state.direction;
  const accent = DIRECTION_COLORS[dir];
  drawBorder(frame, 0, 0, WIDTH, HEIGHT, accent);
  drawText(frame, SMALL, ARROW[dir], 2, 2, accent);
  drawText(frame, SMALL, fitText(SMALL, station.labels[dir], 50), 9, 2, accent);

  if (list.length === 0) {
    drawCentered(frame, 'NO UPCOMING', 13, LABEL);
    drawCentered(frame, 'TRAINS', 20, LABEL);
    return;
  }
  list.slice(0, 2).forEach((a, i) => {
    const top = 8 + i * 12;
    drawBullet(frame, a.routeId, 2, top);
    const left = drawCountdown(frame, minutesUntil(a.arrivalTime, now), WIDTH - 3, top + 2);
    if (a.destination) {
      const destX = 2 + BULLET + 2;
      const maxW = left - 2 - destX;
      drawText(frame, SMALL, fitText(SMALL, shortDestination(a.destination), maxW), destX, top + 3, DIM);
    }
  });
}

function renderBoth(frame: Frame, input: RenderInput, byDir: Record<Direction, TrainArrival[]>): void {
  (['N', 'S'] as const).forEach((dir, i) => {
    const top = i * 16;
    const [first, second] = byDir[dir];
    const accent = DIRECTION_COLORS[dir];
    drawBorder(frame, 0, top, WIDTH, 16, accent);
    drawText(frame, SMALL, ARROW[dir], 2, top + 5, accent);
    if (!first) {
      drawText(frame, SMALL, 'NO TRAINS', 9, top + 5, LABEL);
      return;
    }
    drawBullet(frame, first.routeId, 7, top + 2);
    const firstMin = minutesUntil(first.arrivalTime, input.now);
    // Left-align the primary countdown just right of the bullet.
    const numText = firstMin === 0 ? 'NOW' : String(Math.min(firstMin, 99));
    const x = 20;
    const w = drawText(frame, LARGE, numText, x, top + 4, countdownColor(firstMin));
    if (firstMin > 0) drawText(frame, SMALL, 'MIN', x + w + 2, top + 6, LABEL);
    if (second) {
      const mins = minutesUntil(second.arrivalTime, input.now);
      const minsText = mins === 0 ? 'NOW' : String(Math.min(mins, 99));
      const label = routeBadge(second.routeId).label;
      const totalW = textWidth(SMALL, `${label} ${minsText}`);
      const sx = WIDTH - 2 - totalW;
      const lw = drawText(frame, SMALL, label, sx, top + 6, routeColors(second.routeId).bg);
      drawText(frame, SMALL, ` ${minsText}`, sx + lw + 1, top + 6, countdownColor(mins));
    }
  });
}

export function render(input: RenderInput): Frame {
  const frame = new Frame();
  const { state, transit, station, now, graceSec = 20 } = input;
  if (!state.enabled) return frame;

  if (input.clockSynced === false) {
    drawCentered(frame, station.name, 9, LABEL);
    drawCentered(frame, 'SYNCING CLOCK', 18, AMBER);
    return frame;
  }

  if (transit.status === 'loading') {
    drawCentered(frame, station.name, 9, LABEL);
    drawCentered(frame, 'LOADING...', 18, WHITE);
    return frame;
  }
  if (transit.status === 'unavailable') {
    drawCentered(frame, 'NO LIVE DATA', 9, AMBER);
    const last = transit.lastGoodTimestamp;
    drawCentered(frame, last ? `DATA ${Math.floor((now - last) / 60)} MIN OLD` : 'RETRYING...', 18, LABEL);
    drawIndicators(frame, input);
    return frame;
  }

  const byDir = {
    N: upcoming(transit.arrivals, 'N', now, { graceSec, limit: 2 }),
    S: upcoming(transit.arrivals, 'S', now, { graceSec, limit: 2 }),
  };
  if (state.layout === 'both') renderBoth(frame, input, byDir);
  else renderSingle(frame, input, byDir[state.direction]);
  drawIndicators(frame, input);
  return frame;
}

/** ASCII dump for tests/debugging: '.' = off, '#' = lit. */
export function frameToAscii(frame: Frame): string {
  const lines: string[] = [];
  for (let y = 0; y < frame.height; y++) {
    let line = '';
    for (let x = 0; x < frame.width; x++) line += frame.get(x, y).some((v) => v > 0) ? '#' : '.';
    lines.push(line);
  }
  return lines.join('\n');
}

/** "Forest Hills-71 Av" -> "FOREST HILLS"; the renderer truncates further to fit. */
export function shortDestination(name: string): string {
  return name.split('-')[0]!.trim().toUpperCase();
}
