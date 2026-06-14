/**
 * Audits park-distances.json against Google Maps Distance Matrix to find routes
 * where Valhalla's time estimate is significantly off.
 *
 * Loads MAPS_KEY from root .env. Run with:
 *   pnpm --filter @national-parks/distances tsx src/audit-overrides.ts
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const API_KEY = process.env['MAPS_KEY'];
if (!API_KEY) { console.error('MAPS_KEY not set in .env'); process.exit(1); }

const VC_FILE      = resolve(__dirname, '../../../apps/web/public/data/visitor-centers.json');
const DIST_FILE    = resolve(__dirname, '../../../apps/web/public/data/park-distances.json');
const PROGRESS_FILE = resolve(__dirname, '../audit-progress.json'); // saves results across runs
const ROUTES_API = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const THROTTLE_MS = 200; // self-throttle between calls

const SKIP_VC_NAMES = new Set([
  'Alpine Visitor Center', 'Hans Flat Ranger Station', 'Garden Key Visitor Center',
  'San Miguel Island Ranger and Visitor Contact Station', 'Santa Barbara Island Visitor Center',
  'Santa Rosa Island Visitor Contact Station', 'Scorpion Ranch Visitor Center on Santa Cruz Island',
  'Visitor Center Anacapa Island', 'Golden West Visitor Center', 'North Unit Visitor Center',
  'Mesa Verde Museum', // deep inside park on slow switchback roads; VRC at entrance is representative
]);

// Already have correct Google Maps values for these — skip re-checking.
const ALREADY_OVERRIDDEN = new Set([
  'arch|grba','arch|meve','arch|pefo','bisc|drto','blca|grba','brca|grba',
  'cany|grba','cany|meve','cany|pefo','cave|grsa','cave|sagu','chis|jotr',
  'chis|pinn','deva|pefo','deva|sagu','deva|zion','glac|yell','grba|yose',
  'grca|sagu','grsa|gumo','jotr|pinn','jotr|yose','lavo|pinn','mora|noca',
  'thro|wica',
]);

interface VC { parkCode: string; name: string; lat: number; lon: number }
interface ParkDist { parkCode: string; distanceMi: number; durationMin: number }

function haversineMi(a: VC, b: VC): number {
  const R = 3958.8, r = (d: number) => d * Math.PI / 180;
  const s = Math.sin(r(b.lat - a.lat) / 2) ** 2 +
    Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function closestPair(aVCs: VC[], bVCs: VC[]): { a: VC; b: VC } {
  let best = { a: aVCs[0], b: bVCs[0], dist: Infinity };
  for (const a of aVCs) for (const b of bVCs) {
    const d = haversineMi(a, b);
    if (d < best.dist) best = { a, b, dist: d };
  }
  return best;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function computeRoute(
  src: VC,
  tgt: VC,
): Promise<{ durationMin: number; distanceMi: number } | null> {
  const body = {
    origin:      { location: { latLng: { latitude: src.lat, longitude: src.lon } } },
    destination: { location: { latLng: { latitude: tgt.lat, longitude: tgt.lon } } },
    travelMode: 'DRIVE',
    routingPreference: 'TRAFFIC_UNAWARE',
  };
  const res = await fetch(ROUTES_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': API_KEY!,
      'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Routes API ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json() as { routes?: { duration: string; distanceMeters: number }[] };
  const route = data.routes?.[0];
  if (!route) return null;
  return {
    durationMin: Math.round(parseInt(route.duration) / 60),
    distanceMi: route.distanceMeters / 1609.34,
  };
}

async function main() {
  const vcsRaw = JSON.parse(readFileSync(VC_FILE, 'utf-8')) as {
    parkCode: string; name: string; latitude: string; longitude: string;
  }[];
  const dist = JSON.parse(readFileSync(DIST_FILE, 'utf-8')) as Record<string, ParkDist[]>;

  const parkVCs = new Map<string, VC[]>();
  for (const vc of vcsRaw) {
    if (SKIP_VC_NAMES.has(vc.name)) continue;
    const lat = parseFloat(vc.latitude), lon = parseFloat(vc.longitude);
    if (!isFinite(lat) || !isFinite(lon) || !lat || !lon) continue;
    if (!parkVCs.has(vc.parkCode)) parkVCs.set(vc.parkCode, []);
    parkVCs.get(vc.parkCode)!.push({ parkCode: vc.parkCode, name: vc.name, lat, lon });
  }

  // Collect all unique suspect pairs (≥100mi, <50mph avg, not already overridden).
  // No directness filter — let Google Maps tell us what actually needs fixing.
  const seen = new Set<string>();
  const suspects: { key: string; srcCode: string; tgtCode: string; srcVC: VC; tgtVC: VC; valhallaMi: number; valhallaMin: number }[] = [];

  for (const [src, neighbors] of Object.entries(dist)) {
    for (const n of neighbors) {
      const key = [src, n.parkCode].sort().join('|');
      if (seen.has(key) || ALREADY_OVERRIDDEN.has(key)) continue;
      seen.add(key);
      const srcVCs = parkVCs.get(src), tgtVCs = parkVCs.get(n.parkCode);
      if (!srcVCs || !tgtVCs) continue;
      const mph = n.distanceMi / (n.durationMin / 60);
      if (n.distanceMi < 100 || mph >= 50) continue;
      const { a: srcVC, b: tgtVC } = closestPair(srcVCs, tgtVCs);
      suspects.push({ key, srcCode: src, tgtCode: n.parkCode, srcVC, tgtVC, valhallaMi: n.distanceMi, valhallaMin: n.durationMin });
    }
  }

  // Load previously saved results so we can resume after quota resets.
  type AuditResult = { key: string; srcCode: string; tgtCode: string; valhallaMi: number; valhallaMin: number; gmapsMi: number; gmapsMin: number; diffPct: number };
  const saved: Record<string, AuditResult> = existsSync(PROGRESS_FILE)
    ? JSON.parse(readFileSync(PROGRESS_FILE, 'utf-8'))
    : {};
  const pending = suspects.filter(s => !saved[s.key]);
  console.log(`${suspects.length} suspect pairs total | ${Object.keys(saved).length} already checked | ${pending.length} remaining\n`);

  const results: AuditResult[] = [...Object.values(saved)];

  for (let i = 0; i < pending.length; i++) {
    const s = pending[i];
    try {
      const g = await computeRoute(s.srcVC, s.tgtVC);
      if (g) {
        const diffPct = Math.round((s.valhallaMin - g.durationMin) / g.durationMin * 100);
        const r: AuditResult = { key: s.key, srcCode: s.srcCode, tgtCode: s.tgtCode, valhallaMi: s.valhallaMi, valhallaMin: s.valhallaMin, gmapsMi: g.distanceMi, gmapsMin: g.durationMin, diffPct };
        results.push(r);
        saved[s.key] = r;
        process.stdout.write(`  ${s.srcCode}->${s.tgtCode}: ${s.valhallaMin}min → ${g.durationMin}min (${diffPct > 0 ? '+' : ''}${diffPct}%)\n`);
      }
    } catch (err) {
      const msg = (err as Error).message;
      console.warn(`  ⚠ ${s.srcCode}->${s.tgtCode}: ${msg.slice(0, 80)}`);
      if (msg.includes('429')) break; // quota hit — save and stop
    }
    writeFileSync(PROGRESS_FILE, JSON.stringify(saved, null, 2));
    if (i < pending.length - 1) await sleep(THROTTLE_MS);
  }
  writeFileSync(PROGRESS_FILE, JSON.stringify(saved, null, 2));

  results.sort((a, b) => b.diffPct - a.diffPct);

  const THRESHOLD = 10; // flag if Valhalla is >10% slower than Google Maps
  const needsOverride = results.filter(r => r.diffPct > THRESHOLD);
  const ok = results.filter(r => r.diffPct <= THRESHOLD);

  console.log(`NEEDS OVERRIDE (Valhalla >${THRESHOLD}% over Google Maps) — ${needsOverride.length} pairs:`);
  for (const r of needsOverride) {
    console.log(`  ${r.srcCode}->${r.tgtCode}`.padEnd(16),
      `Valhalla: ${r.valhallaMin}min/${Math.round(r.valhallaMi)}mi`,
      `→ Google: ${r.gmapsMin}min/${Math.round(r.gmapsMi)}mi`,
      `(+${r.diffPct}%)`);
  }

  console.log(`\nOK (within ${THRESHOLD}% of Google Maps) — ${ok.length} pairs:`);
  for (const r of ok) {
    console.log(`  ${r.srcCode}->${r.tgtCode}`.padEnd(16),
      `Valhalla: ${r.valhallaMin}min  Google: ${r.gmapsMin}min  (${r.diffPct > 0 ? '+' : ''}${r.diffPct}%)`);
  }
}

main().catch(err => { console.error(err); process.exit(1); });
