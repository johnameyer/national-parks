# @national-parks/airport-distances

Pre-computes driving distance and route geometry from each national park's representative visitor center to its nearest large and medium airports, using a local [Valhalla](https://github.com/valhalla/valhalla) routing instance.

Outputs `dist/park-airport-distances.json` and `dist/park-airport-routes.geojson`.

## Requirements

- Valhalla running on `http://localhost:8002` with US routing tiles built (see root README)
- `@national-parks/visitor-centers`, `@national-parks/park-boundaries`, and `@national-parks/airports` already generated (their `dist/` files are read as inputs)

## Usage

```bash
# From repo root (runs all packages including this one):
pnpm generate

# Run only this package:
pnpm --filter @national-parks/airport-distances run generate

# Force regenerate even if output exists:
pnpm --filter @national-parks/airport-distances run generate -- --force
```

## Algorithm

1. Pick one representative point per national park — the first NPS visitor center with valid coordinates.
2. For each park, find the 5 nearest large airports and 5 nearest medium airports by straight-line distance.
3. Route park → each candidate via Valhalla `/sources_to_targets`.
4. Keep the airport with the shortest drive time for each type (large, medium).
5. Fetch road geometry for each winning pair via Valhalla `/route` and write it to the routes file.

Parks with no routable airport (e.g. remote Alaska) are omitted from the output.

## Output format

`park-airport-distances.json` — keyed by park code:

```json
{
  "yose": {
    "large":  { "airportName": "Fresno Yosemite International Airport", "iataCode": "FAT", "distanceMi": 63.2, "durationMin": 81 },
    "medium": { "airportName": "Merced Regional Airport",               "iataCode": "MCE", "distanceMi": 54.1, "durationMin": 68 }
  }
}
```

Either `large` or `medium` may be `null` if no routable airport of that type was found.

`park-airport-routes.geojson` — a `FeatureCollection` of `LineString` features, one per park/airport pair. Each feature's `properties` includes `parkCode`, `iataCode`, and `routeType` (`"large"` or `"medium"`).
