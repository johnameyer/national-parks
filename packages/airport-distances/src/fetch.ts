/**
 * Pre-computes driving distance and route geometry from each national park's
 * representative visitor center to its nearest large airport, using a local
 * Valhalla routing instance (http://localhost:8002).
 *
 * Algorithm:
 *   1. Pick one point per national park (first NPS visitor center with valid coords).
 *   2. For each park, find the 5 nearest large airports by haversine.
 *   3. Route park → each candidate via Valhalla /sources_to_targets.
 *   4. Keep the airport with the shortest drive time.
 *   5. Fetch the actual road geometry for that winning pair via Valhalla /route.
 *   6. Write park-airport-distances.json and park-airport-routes.geojson.
 *
 * Run: pnpm generate  or  pnpm --filter @national-parks/airport-distances run generate
 * Requires Valhalla on localhost:8002 with US tiles built.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VC_FILE         = resolve(__dirname, '../../visitor-centers/dist/visitor-centers.json');
const BOUNDARIES_FILE = resolve(__dirname, '../../park-boundaries/dist/park-boundaries.geojson');
const AIRPORTS_FILE   = resolve(__dirname, '../../airports/dist/airports.json');
const OUT_DISTANCES   = resolve(__dirname, '../dist/park-airport-distances.json');
const OUT_ROUTES      = resolve(__dirname, '../dist/park-airport-routes.geojson');
const VALHALLA = 'http://localhost:8002';

const AIRPORT_CANDIDATES = 5; // how many nearest-by-haversine airports to route against per park

interface VisitorCenter {
  parkCode: string;
  name: string;
  latitude: string;
  longitude: string;
}

interface Airport {
  ident: string;
  type: string;
  name: string;
  latitude: number;
  longitude: number;
  iataCode: string;
  municipality: string;
  state: string;
}

interface Point {
  lat: number;
  lon: number;
}

export interface AirportResult {
  airportName: string;
  iataCode: string;
  distanceMi: number;
  durationMin: number;
}

export interface ParkAirportDistance {
  large: AirportResult | null;
  medium: AirportResult | null;
}

function toRad(deg: number) { return deg * Math.PI / 180; }

function haversineMi(a: Point, b: Point): number {
  const R = 3958.8;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function decodePolyline6(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    for (const isLat of [true, false]) {
      let result = 0, shift = 0, b: number;
      do {
        b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (isLat) lat += d; else lng += d;
    }
    coords.push([lng / 1e6, lat / 1e6]);
  }
  return coords;
}

function rdpSimplify(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length <= 2) return pts;
  const [x1, y1] = pts[0], [x2, y2] = pts[pts.length - 1];
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  let maxD = 0, maxI = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const d = len === 0
      ? Math.hypot(px - x1, py - y1)
      : Math.abs(dy * px - dx * py + x2 * y1 - y2 * x1) / len;
    if (d > maxD) { maxD = d; maxI = i; }
  }
  if (maxD > eps) {
    return [...rdpSimplify(pts.slice(0, maxI + 1), eps).slice(0, -1), ...rdpSimplify(pts.slice(maxI), eps)];
  }
  return [pts[0], pts[pts.length - 1]];
}

// Single /route call returning distance, duration, and geometry.
// Unlike sources_to_targets, /route has no internal distance cap and works
// reliably for long routes (e.g. Yellowstone → nearest airport).
async function valhallaRoute(src: Point, tgt: Point): Promise<{
  distanceMi: number;
  durationMin: number;
  shape: [number, number][];
} | null> {
  try {
    const res = await fetch(`${VALHALLA}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [
          { lon: src.lon, lat: src.lat, type: 'break' },
          { lon: tgt.lon, lat: tgt.lat, type: 'break' },
        ],
        costing: 'auto',
        units: 'miles',
      }),
    });
    if (!res.ok) return null;
    const data = await res.json() as { trip?: { summary?: { length?: number; time?: number }; legs?: { shape?: string }[] } };
    const summary = data.trip?.summary;
    const rawShape = data.trip?.legs?.[0]?.shape;
    if (!summary?.length || !summary.time || !rawShape) return null;
    return {
      distanceMi: summary.length,
      durationMin: Math.round(summary.time / 60),
      shape: rdpSimplify(decodePolyline6(rawShape), 0.001),
    };
  } catch {
    return null;
  }
}

async function main() {
  const vcs: VisitorCenter[] = JSON.parse(readFileSync(VC_FILE, 'utf-8'));
  const airports: Airport[] = JSON.parse(readFileSync(AIRPORTS_FILE, 'utf-8'));
  const largeAirports = airports.filter(a => a.type === 'large_airport');

  const boundariesRaw = JSON.parse(readFileSync(BOUNDARIES_FILE, 'utf-8')) as {
    features: { properties: { UNIT_CODE: string; UNIT_NAME: string } }[];
  };
  const nationalParkCodes = new Set(
    boundariesRaw.features
      .filter(f =>
        f.properties.UNIT_NAME.endsWith('National Park') ||
        f.properties.UNIT_NAME.includes('National Park & Preserve') ||
        f.properties.UNIT_NAME.includes('National Park and Preserve'),
      )
      .map(f => f.properties.UNIT_CODE.toLowerCase()),
  );
  nationalParkCodes.add('seki');
  console.log(`${nationalParkCodes.size} national parks`);

  const parkMap = new Map<string, Point & { parkCode: string }>();
  for (const vc of vcs) {
    if (!nationalParkCodes.has(vc.parkCode)) continue;
    if (parkMap.has(vc.parkCode)) continue;
    const lat = parseFloat(vc.latitude);
    const lon = parseFloat(vc.longitude);
    if (!isFinite(lat) || !isFinite(lon) || lat === 0 || lon === 0) continue;
    parkMap.set(vc.parkCode, { parkCode: vc.parkCode, lat, lon });
  }

  const parks = [...parkMap.values()];
  console.log(`${parks.length} parks with valid visitor center coordinates`);

  try {
    const status = await fetch(`${VALHALLA}/status`);
    if (!status.ok) throw new Error('not OK');
    console.log('✓ Valhalla reachable');
  } catch {
    console.error('✗ Valhalla not reachable at', VALHALLA);
    console.error('  Start with: finch run -d --name valhalla -p 8002:8002 \\');
    console.error('    -v $(pwd)/valhalla-data:/custom_files -e use_tiles_ignore_pbf=True \\');
    console.error('    -e serve_tiles=True ghcr.io/valhalla/valhalla-scripted:latest build_tiles');
    process.exit(1);
  }

  const mediumAirports = airports.filter(a => a.type === 'medium_airport');

  const distancesOut: Record<string, ParkAirportDistance> = {};
  const routeFeatures: object[] = [];

  async function bestForType(park: Point & { parkCode: string }, pool: Airport[], routeType: 'large' | 'medium') {
    const candidates = pool
      .map(a => ({ airport: a, hav: haversineMi(park, { lat: a.latitude, lon: a.longitude }) }))
      .sort((a, b) => a.hav - b.hav)
      .slice(0, AIRPORT_CANDIDATES)
      .map(x => x.airport);

    let best: { airport: Airport; distanceMi: number; durationMin: number; shape: [number, number][] } | null = null;
    for (const airport of candidates) {
      const r = await valhallaRoute(park, { lat: airport.latitude, lon: airport.longitude });
      if (!r) continue;
      if (!best || r.durationMin < best.durationMin) {
        best = { airport, ...r };
      }
    }
    if (!best) return null;

    if (best.shape.length) {
      routeFeatures.push({
        type: 'Feature',
        properties: {
          parkCode: park.parkCode,
          routeType,
          iataCode: best.airport.iataCode || best.airport.ident,
          distanceMi: best.distanceMi,
          durationMin: best.durationMin,
        },
        geometry: { type: 'LineString', coordinates: best.shape },
      });
    }

    return {
      airportName: best.airport.name,
      iataCode: best.airport.iataCode || best.airport.ident,
      distanceMi: best.distanceMi,
      durationMin: best.durationMin,
    };
  }

  for (let i = 0; i < parks.length; i++) {
    const park = parks[i];
    const [large, medium] = await Promise.all([
      bestForType(park, largeAirports, 'large'),
      bestForType(park, mediumAirports, 'medium'),
    ]);

    if (!large && !medium) {
      console.warn(`  ⚠ ${park.parkCode}: no routable airport found`);
      continue;
    }

    distancesOut[park.parkCode] = { large, medium };

    if ((i + 1) % 10 === 0 || i === parks.length - 1) {
      console.log(`  ${i + 1}/${parks.length} parks processed`);
    }
  }

  mkdirSync(resolve(OUT_DISTANCES, '..'), { recursive: true });
  writeFileSync(OUT_DISTANCES, JSON.stringify(distancesOut));
  console.log(`✓ Wrote park-airport-distances.json — ${Object.keys(distancesOut).length} parks`);

  writeFileSync(OUT_ROUTES, JSON.stringify({ type: 'FeatureCollection', features: routeFeatures }));
  console.log(`✓ Wrote park-airport-routes.geojson — ${routeFeatures.length} routes`);
}

main().catch(err => { console.error(err); process.exit(1); });
