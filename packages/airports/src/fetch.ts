/**
 * Downloads US airport data from OurAirports (public domain).
 * Keeps large + medium airports, plus small airports with scheduled service.
 * Run via: pnpm generate (from repo root)
 */

import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'csv-parse/sync';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_FILE = resolve(__dirname, '../dist/airports.json');
const CSV_URL = 'https://davidmegginson.github.io/ourairports-data/airports.csv';

export interface Airport {
  id: string;
  ident: string;
  type: string;
  name: string;
  latitude: number;
  longitude: number;
  elevationFt: number | null;
  municipality: string;
  state: string;
  iataCode: string;
  scheduledService: boolean;
}

const KEEP_TYPES = new Set(['large_airport', 'medium_airport', 'small_airport']);

async function main() {
  const force = process.argv.includes('--force');
  if (!force && existsSync(OUT_FILE)) {
    console.log('✓ airports.json already exists (run with --force to refresh)');
    return;
  }

  console.log(`Downloading airports CSV from OurAirports...`);
  const res = await fetch(CSV_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const csv = await res.text();

  const rows = parse(csv, { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  console.log(`  parsed ${rows.length} total airports`);

  const airports: Airport[] = rows
    .filter(r =>
      r['iso_country'] === 'US' &&
      KEEP_TYPES.has(r['type']) &&
      r['latitude_deg'] && r['longitude_deg'] &&
      // drop small airports without scheduled service
      (r['type'] !== 'small_airport' || r['scheduled_service'] === 'yes'),
    )
    .map(r => ({
      id: r['id'],
      ident: r['ident'],
      type: r['type'],
      name: r['name'],
      latitude: parseFloat(r['latitude_deg']),
      longitude: parseFloat(r['longitude_deg']),
      elevationFt: r['elevation_ft'] ? parseInt(r['elevation_ft']) : null,
      municipality: r['municipality'],
      state: r['iso_region'].replace('US-', ''),
      iataCode: r['iata_code'],
      scheduledService: r['scheduled_service'] === 'yes',
    }));

  mkdirSync(resolve(OUT_FILE, '..'), { recursive: true });
  writeFileSync(OUT_FILE, JSON.stringify(airports, null, 2));
  console.log(`✓ Wrote ${airports.length} US airports to ${OUT_FILE}`);
}

main().catch(err => { console.error(err); process.exit(1); });
