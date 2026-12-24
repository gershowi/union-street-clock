import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Frame } from './display/frame';
import { parseAction, type Action } from './state';
import type { DisplayState, TransitSnapshot } from './types';

export interface SimulatorPayload {
  width: number;
  height: number;
  /** base64 RGB888 */
  frame: string;
  state: DisplayState;
  transit: TransitSnapshot;
  now: number;
}

const STATIC_DIR = fileURLToPath(new URL('../dist/simulator/', import.meta.url));
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

/**
 * Local-only HTTP API for the simulator:
 *   GET  /api/stream  Server-Sent Events with rendered frames + state
 *   POST /api/action  JSON Action (same path the button/voice inputs use)
 *   POST /api/button?pressed=true|false  raw virtual button edges (gesture logic runs here)
 *   POST /api/voice  plain-text utterance, handled exactly like recognized speech
 * Serves the built simulator from dist/simulator when present.
 */
export class SimulatorServer {
  private clients = new Set<ServerResponse>();
  private last?: string;
  private server: Server;

  constructor(
    private readonly dispatch: (action: Action) => void,
    /** Raw virtual-button edges from the simulator; they go through the same gesture logic as GPIO. */
    private readonly buttonEdge: (pressed: boolean) => void = () => {},
    /** Typed "speech" from the simulator; returns what the voice logic did with it. */
    private readonly utterance: (text: string) => unknown = () => null,
  ) {
    this.server = createServer((req, res) => void this.handle(req, res));
  }

  listen(port: number): Promise<void> {
    return new Promise((resolve) => this.server.listen(port, resolve));
  }

  close(): void {
    for (const c of this.clients) c.end();
    this.server.close();
  }

  publish(frame: Frame, state: DisplayState, transit: TransitSnapshot, now: number): void {
    const payload: SimulatorPayload = {
      width: frame.width,
      height: frame.height,
      frame: Buffer.from(frame.pixels).toString('base64'),
      state,
      transit,
      now,
    };
    this.last = `data: ${JSON.stringify(payload)}\n\n`;
    for (const c of this.clients) c.write(this.last);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      this.clients.add(res);
      if (this.last) res.write(this.last);
      req.on('close', () => this.clients.delete(res));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/button') {
      const pressed = url.searchParams.get('pressed');
      if (pressed !== 'true' && pressed !== 'false') return void res.writeHead(400).end();
      this.buttonEdge(pressed === 'true');
      return void res.writeHead(204).end();
    }
    if (req.method === 'POST' && (url.pathname === '/api/action' || url.pathname === '/api/voice')) {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 10_000) return void res.writeHead(413).end();
      }
      if (url.pathname === '/api/voice') {
        const outcome = this.utterance(body);
        return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(outcome));
      }
      let action: Action | null = null;
      try {
        action = parseAction(JSON.parse(body));
      } catch {
        /* fall through */
      }
      if (!action) return void res.writeHead(400, { 'content-type': 'text/plain' }).end('invalid action');
      this.dispatch(action);
      return void res.writeHead(204).end();
    }
    if (req.method === 'GET' && !url.pathname.startsWith('/api/') && existsSync(STATIC_DIR)) {
      const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
      const file = join(STATIC_DIR, rel);
      if (file.startsWith(STATIC_DIR) && existsSync(file) && statSync(file).isFile()) {
        res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
        return void createReadStream(file).pipe(res);
      }
    }
    res.writeHead(404).end();
  }
}
