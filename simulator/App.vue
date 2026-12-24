<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { SimulatorPayload } from '../src/server';
import type { Action } from '../src/state';

const SCALE = 12;
const canvas = ref<HTMLCanvasElement>();
const payload = ref<SimulatorPayload>();
const connected = ref(false);
const brightness = ref(40);
let source: EventSource | undefined;

function draw(p: SimulatorPayload): void {
  const ctx = canvas.value?.getContext('2d');
  if (!ctx) return;
  const bytes = Uint8Array.from(atob(p.frame), (c) => c.charCodeAt(0));
  // Approximate the panel's PWM dimming; keep a floor so the preview stays legible.
  const gain = p.state.enabled ? 0.5 + 0.5 * (p.state.brightness / 100) : 0;
  ctx.fillStyle = '#050505';
  ctx.fillRect(0, 0, p.width * SCALE, p.height * SCALE);
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const i = (y * p.width + x) * 3;
      const [r, g, b] = [bytes[i]!, bytes[i + 1]!, bytes[i + 2]!];
      const lit = r + g + b > 0;
      ctx.fillStyle = lit ? `rgb(${r * gain},${g * gain},${b * gain})` : '#161616';
      ctx.beginPath();
      ctx.arc(x * SCALE + SCALE / 2, y * SCALE + SCALE / 2, SCALE * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function connect(): void {
  source = new EventSource('/api/stream');
  source.onopen = () => (connected.value = true);
  source.onerror = () => (connected.value = false);
  source.onmessage = (e) => {
    const p = JSON.parse(e.data) as SimulatorPayload;
    payload.value = p;
    draw(p);
  };
}

async function send(action: Action): Promise<void> {
  await fetch('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) });
}

let brightnessTimer: number | undefined;
watch(brightness, (value) => {
  clearTimeout(brightnessTimer);
  brightnessTimer = window.setTimeout(() => void send({ type: 'setBrightness', brightness: value }), 100);
});

// Raw press/release edges, sent strictly in order so a quick tap can never arrive as
// up-then-down (which would look like a stuck press and trigger a hold).
let buttonDown = false;
let buttonQueue: Promise<unknown> = Promise.resolve();
function setButton(pressed: boolean): void {
  if (pressed === buttonDown) return;
  buttonDown = pressed;
  buttonQueue = buttonQueue
    .then(() => fetch(`/api/button?pressed=${pressed}`, { method: 'POST' }))
    .catch(() => {});
}

function onKey(e: KeyboardEvent): void {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === ' ') {
    e.preventDefault();
    if (!e.repeat) setButton(true);
    return;
  }
  const map: Record<string, Action> = {
    b: { type: 'toggleLayout' },
    o: { type: 'toggleEnabled' },
  };
  const action = map[e.key];
  if (action) {
    e.preventDefault();
    void send(action);
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.key === ' ') {
    e.preventDefault();
    setButton(false);
  }
}

const releaseButton = () => setButton(false);

// Typed "speech": goes through the same wake-phrase/command logic as the microphone.
const said = ref('hey subway bay ridge');
const heard = ref('');
async function say(): Promise<void> {
  const res = await fetch('/api/voice', { method: 'POST', body: said.value });
  const o = (await res.json()) as { result: string; command?: string; reason?: string };
  heard.value = o.result === 'command' ? `→ ${o.command}` : o.reason ? `ignored: ${o.reason}` : `→ ${o.result}…`;
}

onMounted(() => {
  connect();
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', releaseButton);
});
onBeforeUnmount(() => {
  source?.close();
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('blur', releaseButton);
});

const feeds = computed(() => {
  const p = payload.value;
  if (!p) return [];
  return p.transit.feeds.map((f) => ({
    ...f,
    age: f.dataTimestamp ? `${Math.round(p.now - f.dataTimestamp)}s` : '—',
  }));
});

const upcomingByDir = computed(() => {
  const p = payload.value;
  if (!p) return { N: [], S: [] };
  const list = (dir: 'N' | 'S') =>
    p.transit.arrivals
      .filter((a) => a.direction === dir && a.arrivalTime >= p.now - 20)
      .slice(0, 6)
      .map((a) => ({ ...a, min: Math.max(0, Math.floor((a.arrivalTime - p.now) / 60)) }));
  return { N: list('N'), S: list('S') };
});
</script>

<template>
  <main>
    <h1>Union St clock <small>64×32 simulator</small></h1>
    <div class="panel">
      <canvas ref="canvas" :width="64 * SCALE" :height="32 * SCALE" />
    </div>

    <section class="controls">
      <button
        class="brass"
        title="Space: tap = N/S, double-tap = both directions, hold 2 s = blank"
        @pointerdown="setButton(true)"
        @pointerup="setButton(false)"
        @pointerleave="setButton(false)"
        @pointercancel="setButton(false)"
      >● Button</button>
      <button title="B" @click="send({ type: 'toggleLayout' })">Both directions</button>
      <button title="O" @click="send({ type: 'toggleEnabled' })">Blank / wake</button>
      <label>Brightness <input v-model.number="brightness" type="range" min="1" max="100" /> {{ brightness }}</label>
    </section>
    <form class="controls" @submit.prevent="say">
      <label>🎤 Say <input v-model="said" class="say" placeholder="hey subway manhattan" /></label>
      <button type="submit">Speak</button>
      <span class="hint">{{ heard }}</span>
    </form>
    <p class="hint">
      <kbd>Space</kbd> / ● = the physical button: tap = N/S · double-tap = both directions · hold 2 s = blank (any press wakes).
      Shortcuts: <kbd>B</kbd> both · <kbd>O</kbd> blank<br />
      Voice: “hey subway” + manhattan · bay ridge · switch · both directions · one direction · dim · bright · turn off ·
      turn on (or say “hey subway”, wait for the blue mark, then the command)
    </p>

    <section v-if="payload" class="debug">
      <div>
        <h2>
          Status: <span :class="payload.transit.status">{{ payload.transit.status }}</span>
          <span v-if="!connected" class="unavailable"> (app disconnected)</span>
        </h2>
        <table>
          <tr v-for="f in feeds" :key="f.id" :class="{ stale: f.stale }">
            <td>{{ f.id }}</td>
            <td>{{ f.age }}</td>
            <td>{{ f.lastError }}</td>
          </tr>
        </table>
      </div>
      <div v-for="dir in (['N', 'S'] as const)" :key="dir">
        <h2>{{ dir }}</h2>
        <ol>
          <li v-for="a in upcomingByDir[dir]" :key="a.tripId">
            <b>{{ a.routeId }}</b> {{ a.min }} min <small>{{ a.destination }}</small>
          </li>
        </ol>
      </div>
    </section>
    <p v-else class="hint">Waiting for app on /api/stream… (is <code>npm run dev:app</code> running?)</p>
  </main>
</template>

<style>
body { margin: 0; background: #1b1714; color: #ddd; font: 14px/1.4 system-ui, sans-serif; }
main { max-width: 820px; margin: 24px auto; padding: 0 16px; }
h1 { font-weight: 600; } h1 small { color: #888; font-weight: 400; font-size: 0.6em; }
h2 { font-size: 14px; margin: 0 0 6px; }
.panel { background: linear-gradient(#4a2e1c, #3a2314); padding: 18px; border-radius: 6px; display: inline-block; box-shadow: 0 8px 30px #000a; }
canvas { display: block; width: 100%; max-width: 768px; background: #050505; }
.controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 16px; }
button { background: #333; color: #eee; border: 1px solid #555; border-radius: 4px; padding: 6px 12px; cursor: pointer; }
button.brass { background: #b08d57; color: #1b1714; border-color: #d4b27a; font-weight: 600; }
.hint { color: #888; }
input.say { width: 240px; background: #222; color: #eee; border: 1px solid #555; border-radius: 4px; padding: 5px 8px; }
.debug { display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 16px; margin-top: 12px; }
table { border-collapse: collapse; font: 12px ui-monospace, monospace; } td { padding: 1px 8px 1px 0; }
tr.stale { color: #e85; }
ol { margin: 0; padding-left: 20px; font: 12px ui-monospace, monospace; }
.ok { color: #6c6; } .degraded { color: #fb0; } .unavailable { color: #f55; } .loading { color: #aaa; }
</style>
