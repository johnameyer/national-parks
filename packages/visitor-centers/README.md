# @national-parks/visitor-centers

Fetches all NPS visitor center locations from the [NPS API](https://www.nps.gov/subjects/developer/) and writes them to `dist/visitor-centers.json`.

## Requirements

**NPS API key** — free from https://www.nps.gov/subjects/developer/get-started.htm

Add it to a `.env` file at the repo root:

```
NPS_API_KEY=your_key_here
```

## Usage

```bash
# From repo root:
pnpm generate

# Run only this package:
pnpm --filter @national-parks/visitor-centers run generate

# Force refresh:
pnpm --filter @national-parks/visitor-centers run generate -- --force
```
