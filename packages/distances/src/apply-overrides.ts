/**
 * Reads audit-progress.json and patches the GOOGLE_MAPS_OVERRIDES table in fetch.ts.
 * Run after audit-overrides.ts to apply all confirmed Google Maps times.
 *
 *   pnpm --filter @national-parks/distances exec tsx src/apply-overrides.ts
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROGRESS_FILE = resolve(__dirname, '../audit-progress.json');
const FETCH_FILE    = resolve(__dirname, 'fetch.ts');

const THRESHOLD = 10; // only add override if Valhalla is >10% off

const saved = JSON.parse(readFileSync(PROGRESS_FILE, 'utf-8')) as Record<string, {
  key: string; srcCode: string; tgtCode: string;
  valhallaMi: number; valhallaMin: number;
  gmapsMi: number; gmapsMin: number; diffPct: number;
}>;

const needsOverride = Object.values(saved).filter(r => r.diffPct > THRESHOLD);
needsOverride.sort((a, b) => a.key.localeCompare(b.key));

console.log(`${needsOverride.length} pairs need overrides (>${THRESHOLD}% off)`);

let fetch = readFileSync(FETCH_FILE, 'utf-8');

let added = 0, skipped = 0;
for (const r of needsOverride) {
  const key = [r.srcCode, r.tgtCode].sort().join('|');
  const entry = `  '${key}':  { durationMin: ${r.gmapsMin}, distanceMi: ${Math.round(r.gmapsMi)} }, // ${r.srcCode.toUpperCase()} → ${r.tgtCode.toUpperCase()} (was ${r.valhallaMin}min, +${r.diffPct}%)`;

  // Already present?
  if (fetch.includes(`'${key}':`)) {
    console.log(`  skip (exists): ${key}`);
    skipped++;
    continue;
  }

  // Find the closing }; of the GOOGLE_MAPS_OVERRIDES block and insert before it.
  const blockStart = fetch.indexOf('const GOOGLE_MAPS_OVERRIDES');
  const blockEnd   = fetch.indexOf('\n};', blockStart);
  fetch = fetch.slice(0, blockEnd) + '\n' + entry + fetch.slice(blockEnd);
  console.log(`  +${key}`);
  added++;
}

writeFileSync(FETCH_FILE, fetch);
console.log(`\nDone — added ${added}, skipped ${skipped} existing.`);
