/**
 * Downloads the MTA static subway GTFS and writes src/data/static.json with
 * parent-station names and route colors. Also validates the configured station id.
 *   npm run gtfs:static
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UNION_ST } from '../src/config';

const STATIC_URL = 'https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip';

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header!.map((h, i) => [h.trim(), r[i] ?? ''])));
}

const dir = mkdtempSync(join(tmpdir(), 'gtfs-'));
try {
  const res = await fetch(STATIC_URL);
  if (!res.ok) throw new Error(`static GTFS download failed: HTTP ${res.status}`);
  const zip = join(dir, 'gtfs.zip');
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  const read = (name: string) => execFileSync('unzip', ['-p', zip, name], { maxBuffer: 64 << 20 }).toString('utf8');

  const stations: Record<string, string> = {};
  for (const s of parseCsv(read('stops.txt'))) {
    if (s.location_type === '1') stations[s.stop_id!] = s.stop_name!;
  }
  const routes: Record<string, { color: string; textColor: string }> = {};
  for (const r of parseCsv(read('routes.txt'))) {
    routes[r.route_id!] = { color: r.route_color || '808183', textColor: r.route_text_color || 'FFFFFF' };
  }

  const name = stations[UNION_ST.id];
  if (!name || !/union st/i.test(name)) {
    throw new Error(`Configured station ${UNION_ST.id} resolves to "${name}", expected Union St`);
  }
  const out = { source: STATIC_URL, generatedAt: new Date().toISOString(), stations, routes };
  writeFileSync(new URL('../src/data/static.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
  console.log(`OK: ${UNION_ST.id} = ${name}; ${Object.keys(stations).length} stations, ${Object.keys(routes).length} routes`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
