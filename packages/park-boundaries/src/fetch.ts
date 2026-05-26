/**
 * Fetches NPS park boundary polygons from the NPS ArcGIS feature service.
 * No API key required — the service is public.
 * Run via: pnpm generate (from repo root)
 */

import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_FILE = resolve(__dirname, '../dist/park-boundaries.geojson');

const FEATURE_SERVICE =
  'https://services1.arcgis.com/fBc8EJBxQRMcHlei/arcgis/rest/services' +
  '/NPS_Land_Resources_Division_Boundary_and_Tract_Data_Service/FeatureServer/2/query';

const BATCH = 500;

interface GeoJsonFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: unknown;
}

interface GeoJsonCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

async function fetchPage(offset: number): Promise<GeoJsonCollection> {
  const url = new URL(FEATURE_SERVICE);
  url.searchParams.set('f', 'geojson');
  url.searchParams.set('where', '1=1');
  url.searchParams.set('outFields', 'UNIT_CODE,UNIT_NAME,PARKNAME,STATE');
  url.searchParams.set('outSR', '4326');
  url.searchParams.set('geometryPrecision', '4');
  url.searchParams.set('resultOffset', String(offset));
  url.searchParams.set('resultRecordCount', String(BATCH));

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`ArcGIS ${res.status}: ${await res.text()}`);
  return res.json() as Promise<GeoJsonCollection>;
}

async function main() {
  const force = process.argv.includes('--force');
  if (!force && existsSync(OUT_FILE)) {
    console.log(`✓ park-boundaries.geojson already exists (run with --force to refresh)`);
    return;
  }
  console.log('Fetching NPS park boundaries from ArcGIS...');

  const allFeatures: GeoJsonFeature[] = [];
  let offset = 0;

  while (true) {
    const page = await fetchPage(offset);
    allFeatures.push(...page.features);
    console.log(`  fetched ${allFeatures.length} features`);

    if (page.features.length < BATCH) break;
    offset += BATCH;
  }

  const output: GeoJsonCollection = { type: 'FeatureCollection', features: allFeatures };

  mkdirSync(resolve(OUT_FILE, '..'), { recursive: true });
  writeFileSync(OUT_FILE, JSON.stringify(output));
  console.log(`✓ Wrote ${allFeatures.length} boundary features to ${OUT_FILE}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
