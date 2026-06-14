# @national-parks/airports

Downloads US airport data from [OurAirports](https://ourairports.com/data/) (public domain CSV) and writes filtered results to `dist/airports.json`.

Keeps large and medium airports, plus small airports with scheduled service. No API key required.

## Output format

```json
[
  {
    "id": "3682",
    "ident": "KSLC",
    "type": "large_airport",
    "name": "Salt Lake City International Airport",
    "latitude": 40.7884,
    "longitude": -111.978,
    "iataCode": "SLC",
    "municipality": "Salt Lake City",
    "state": "Utah",
    "elevationFt": 4227,
    "scheduledService": true
  }
]
```

## Usage

```bash
# From repo root:
pnpm generate

# Run only this package:
pnpm --filter @national-parks/airports run generate

# Force refresh:
pnpm --filter @national-parks/airports run generate -- --force
```
