# @national-parks/distances

Pre-computes driving distances and times between national park visitor centers using a local [Valhalla](https://github.com/valhalla/valhalla) routing instance.

Outputs `dist/park-distances.json` and `dist/park-routes.geojson`.

## Requirements

- Valhalla running on `http://localhost:8002` with US routing tiles built **with `use_default_speeds_config=True`** (see root README)
- `@national-parks/visitor-centers` and `@national-parks/park-boundaries` already generated (their `dist/` files are read as inputs)

See the [root README](../../README.md) for full Valhalla setup instructions (US OSM PBF download + tile build). The `use_default_speeds_config` flag is required for reasonable drive-time estimates — without it Valhalla uses conservative global defaults that can overestimate long rural routes by 30–60%.

After Valhalla routing, `pnpm generate` automatically re-queries the public [OSRM](https://router.project-osrm.org) instance for routes identified as suspect (≥ 100 mi, geographically direct, average < 50 mph) and overrides their durations. No API key is required.

## Usage

```bash
# From repo root (runs all packages including this one):
pnpm generate

# Run only this package:
pnpm --filter @national-parks/distances run generate

# Force regenerate even if output exists:
pnpm --filter @national-parks/distances run generate -- --force
```

## Output format

```json
{
  "yose": [
    { "parkCode": "seki", "distanceMi": 176.9, "durationMin": 207 },
    { "parkCode": "kica", "distanceMi": 183.4, "durationMin": 215 }
  ]
}
```

Each park lists up to 15 routable neighbors sorted by drive time. Parks with no routable path (e.g. Hawaii, remote Alaska) will have fewer or no entries.

## How the web app uses this data

The web app builds a park network overlay using a **greedy t-spanner** on drive times (see `apps/web/src/app/map/delaunay.util.ts`). Edges are considered in ascending drive-time order; an edge (A, B) is included only if the shortest path already in the graph exceeds `t × direct_drive_time` (default t = 1.35). This produces a sparse, non-redundant network — every pair of parks has a path no more than 35 % longer than their direct drive.

This approach was chosen over Delaunay triangulation on geographic coordinates, which connected parks that appeared close on a map but had no practical direct route (e.g. Capitol Reef and Petrified Forest are ~230 mi apart as the crow flies but 375 mi / 6 h by road through canyon terrain — the spanner correctly omits that edge because Arches provides a path within the stretch budget).

The "up to 15 neighbors" limit in this package is sufficient because the spanner only needs each park's nearest drive-time neighbors; long-range edges are pruned by the algorithm regardless of whether the data includes them.
