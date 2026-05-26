/**
 * One-time data generation script.
 * Run via: pnpm generate  (from repo root)
 *
 * Requires NPS_API_KEY env var, or falls back to DEMO_KEY (5 req/hr per IP).
 * Register free at: https://www.nps.gov/subjects/developer/get-started.htm
 */

import { config } from 'dotenv';
import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load .env from the monorepo root (3 levels up from src/)
config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const OUT_FILE = resolve(__dirname, '../dist/visitor-centers.json');

const API_KEY = process.env['NPS_API_KEY'] ?? 'DEMO_KEY';
const BASE_URL = 'https://developer.nps.gov/api/v1';
const LIMIT = 50;

interface VisitorCenter {
  id: string;
  name: string;
  parkCode: string;
  description: string;
  latitude: string;
  longitude: string;
  addresses: { city: string; stateCode: string; type: string }[];
  operatingHours: { name: string; description: string }[];
}

interface NpsPage {
  total: string;
  limit: string;
  start: string;
  data: VisitorCenter[];
}

async function fetchPage(start: number): Promise<NpsPage> {
  const url = new URL(`${BASE_URL}/visitorcenters`);
  url.searchParams.set('api_key', API_KEY);
  url.searchParams.set('limit', String(LIMIT));
  url.searchParams.set('start', String(start));

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`NPS API ${res.status}: ${await res.text()}`);
  return res.json() as Promise<NpsPage>;
}

async function main() {
  const force = process.argv.includes('--force');
  if (!force && existsSync(OUT_FILE)) {
    console.log(`✓ visitor-centers.json already exists (run with --force to refresh)`);
    return;
  }
  console.log(`Fetching visitor centers (API key: ${API_KEY === 'DEMO_KEY' ? 'DEMO_KEY ⚠️' : '***'})...`);

  const allCenters: VisitorCenter[] = [];
  let start = 0;
  let total = Infinity;

  while (start < total) {
    const page = await fetchPage(start);
    total = parseInt(page.total);
    allCenters.push(...page.data);
    start += parseInt(page.limit);
    console.log(`  fetched ${allCenters.length} / ${total}`);
  }

  const withCoords = allCenters.filter(vc => vc.latitude && vc.longitude);
  console.log(`  ${withCoords.length} have coordinates (${allCenters.length - withCoords.length} skipped)`);

  mkdirSync(resolve(OUT_FILE, '..'), { recursive: true });
  writeFileSync(OUT_FILE, JSON.stringify(withCoords, null, 2));
  console.log(`✓ Wrote ${withCoords.length} visitor centers to ${OUT_FILE}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
