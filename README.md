# mobilede-car-tracker

mobile.de ingestion app for price benchmarking without a database.

## What it does

- Accepts `m.mobile.de` listing URL.
- Downloads and parses listing page.
- Supports only:
  - Mercedes A AMG 45 S (`A45S`)
  - Mercedes C AMG 63 (`C63`)
- Prevents duplicates by URL/listing id.
- Saves records into XLSX files (source of truth):
  - `data/a45s.xlsx`
  - `data/c63.xlsx`
- Calculates a benchmark fair price from historical comparables.

## Run

```powershell
cd C:/git-repos/HomeAppHub/mobilede-car-tracker
npm install
npm start
```

Open: `http://localhost:3020`

## API

- `POST /api/analyze-url` body: `{ "url": "https://m.mobile.de/fahrzeuge/details.html?id=..." }`
- `GET /api/listings?model=A45S|C63`
- `GET /api/models`
- `GET /api/health`
