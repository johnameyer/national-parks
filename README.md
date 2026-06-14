# National Parks Road Trip Planner

An Angular static site for planning national park road trips — showing park boundaries, visitor centers, nearby airports, and drive-time distances between parks.

## Prerequisites

- [pnpm](https://pnpm.io) 10+
- [Node.js](https://nodejs.org) 20+
- [Finch](https://runfinch.com) (for local Valhalla routing — required only for `@national-parks/distances`)
- An [NPS API key](https://www.nps.gov/subjects/developer/get-started.htm)

## First-time setup

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure NPS API key

Create a `.env` file at the repo root:

```
NPS_API_KEY=your_key_here
```

### 3. Set up Valhalla routing (required for distances package only)

Valhalla needs a US OSM data file and a Finch VM with enough disk space.

**a) Expand the Finch VM data disk** (one-time, irreversible):

Edit `~/.finch/finch.yaml` and set `datadisk: 150GiB`, then:

```bash
finch vm stop && finch vm start
```

**b) Download the US OSM PBF** (~11.9 GB):

```bash
wget https://download.geofabrik.de/north-america/us-latest.osm.pbf \
  -O valhalla-data/us-latest.osm.pbf
```

> The file is gitignored. Re-download from [Geofabrik](https://download.geofabrik.de/north-america.html) if lost.

**c) Build Valhalla routing tiles** (one-time, takes ~4–6 hours on M1):

```bash
finch run -d --name valhalla \
  -p 8002:8002 \
  -v $(pwd)/valhalla-data:/custom_files \
  -e use_tiles_ignore_pbf=False \
  -e force_rebuild=True \
  -e build_tar=True \
  -e serve_tiles=True \
  -e build_admins=True \
  -e build_time_zones=True \
  -e update_existing_config=True \
  -e use_default_speeds_config=True \
  ghcr.io/valhalla/valhalla-scripted:latest build_tiles
```

Monitor with `finch logs -f valhalla`. Once tiles are built Valhalla serves on `http://localhost:8002`.

`use_default_speeds_config=True` downloads the [OpenStreetMapSpeeds](https://github.com/OpenStreetMapSpeeds/schema) dataset (~2.7 MB) and bakes per-state, per-density default speeds into the tiles. This replaces Valhalla's global road-class defaults with GPS-trace-derived values — for example, rural primary roads in North and South Dakota are set to 87–88 kph instead of 75 kph. Without this flag the image still enables it by default, but setting it explicitly ensures the behaviour is intentional and survives future image updates.

> **Known limitation:** Time estimates for routes passing through suburban zones near small towns are still conservative (~29 mph for a primary highway) because the OpenStreetMapSpeeds GPS dataset skews toward slower vehicles. For long, geographically direct rural routes, `pnpm generate` automatically re-queries the public [OSRM](https://router.project-osrm.org) instance and overrides those durations — this closes roughly half the gap vs Google Maps (Valhalla: ~40 mph → OSRM: ~50 mph on straight rural US highways).
>
> <!-- TODO: ~58% of OSM road segments in the US-85 corridor lack maxspeed tags, which forces both Valhalla and OSRM to fall back to GPS-derived defaults instead of the posted speed limit. Contributing missing maxspeed values to OpenStreetMap for major US highways would improve accuracy for everyone and eventually eliminate the need for the OSRM override entirely. See: https://wiki.openstreetmap.org/wiki/Key:maxspeed -->

**d) Start Valhalla on subsequent runs** (tiles already built):

```bash
finch run -d --name valhalla \
  -p 8002:8002 \
  -v $(pwd)/valhalla-data:/custom_files \
  -e use_tiles_ignore_pbf=True \
  -e serve_tiles=True \
  ghcr.io/valhalla/valhalla-scripted:latest build_tiles
```

### 4. Generate static data

```bash
pnpm generate
```

This runs all data packages in order. Each package writes to its own `dist/`; Angular picks the files up via asset entries in `angular.json`. Safe to re-run; skips files that already exist. Use `pnpm generate:force` to refresh everything.

> **Note:** `@national-parks/distances` and `@national-parks/airport-distances` require Valhalla running on `localhost:8002`. Run the other packages first if Valhalla isn't set up yet:
> ```bash
> pnpm --filter @national-parks/visitor-centers run generate
> pnpm --filter @national-parks/park-boundaries run generate
> pnpm --filter @national-parks/airports run generate
> ```

## Day-to-day development

```bash
pnpm dev          # start Angular dev server on http://localhost:4200
pnpm build        # generate data + production build → apps/web/dist/
```

## Monorepo structure

```
apps/
  web/                  Angular app
packages/
  visitor-centers/      Fetches NPS visitor center data (requires NPS_API_KEY)
  park-boundaries/      Fetches NPS park boundary polygons from ArcGIS (no key needed)
  airports/             Downloads US airport data from OurAirports (no key needed)
  distances/            Computes park-to-park drive times via Valhalla (requires local Valhalla)
  airport-distances/    Computes nearest large/medium airport per park via Valhalla (requires local Valhalla)
valhalla-data/          Valhalla routing tiles + config (gitignored)
```

## Data sources

| Dataset | Source | License |
|---|---|---|
| Visitor centers | [NPS API](https://www.nps.gov/subjects/developer/) | Public domain |
| Park boundaries | [NPS ArcGIS](https://services1.arcgis.com/fBc8EJBxQRMcHlei/arcgis/rest/services/NPS_Land_Resources_Division_Boundary_and_Tract_Data_Service/FeatureServer) | Public domain |
| Airports | [OurAirports](https://ourairports.com/data/) | Public domain |
| Road distances | [Valhalla](https://github.com/valhalla/valhalla) + [OpenStreetMap](https://www.openstreetmap.org) | ODbL |
| Airport distances | [Valhalla](https://github.com/valhalla/valhalla) + [OpenStreetMap](https://www.openstreetmap.org) | ODbL |
