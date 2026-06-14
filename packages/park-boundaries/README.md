# @national-parks/park-boundaries

Downloads NPS park boundary polygons from the public NPS ArcGIS FeatureServer and writes them to `dist/park-boundaries.geojson` (~49 MB, 437 features). No API key required.

The output includes all NPS unit types (national parks, monuments, recreation areas, etc.). The web app filters this down to units whose name ends in "National Park" or "National Park & Preserve".

## Output format

Standard GeoJSON `FeatureCollection`. Each feature's `properties` includes at minimum:

```json
{
  "UNIT_CODE": "YOSE",
  "UNIT_NAME": "Yosemite National Park",
  "PARKNAME": "Yosemite",
  "STATE": "CA"
}
```

## Usage

```bash
# From repo root:
pnpm generate

# Run only this package:
pnpm --filter @national-parks/park-boundaries run generate

# Force refresh:
pnpm --filter @national-parks/park-boundaries run generate -- --force
```
