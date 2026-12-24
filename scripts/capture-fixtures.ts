/** Saves the current live feeds to tests/fixtures/<id>.pb for offline sim mode. */
import { writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config';
import { decodeFeed } from '../src/services/feeds';
import { FIXTURE_DIR } from '../src/services/fixtureFeeds';

const { feeds, fetchTimeoutMs } = loadConfig();
for (const feed of feeds) {
  try {
    const res = await fetch(feed.url, { signal: AbortSignal.timeout(fetchTimeoutMs) });
    const bytes = new Uint8Array(await res.arrayBuffer());
    decodeFeed(bytes);
    writeFileSync(`${FIXTURE_DIR}${feed.id}.pb`, bytes);
    console.log(`saved ${feed.id} (${bytes.length} bytes)`);
  } catch (err) {
    console.error(`skip ${feed.id}: ${(err as Error).message}`);
  }
}
