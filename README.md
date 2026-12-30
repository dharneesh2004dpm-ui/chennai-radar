# ChennaiRadar (V3.1)

> **"Know where your bus is, when it will arrive, and how to reach your destination."**

ChennaiRadar is a real-time public transportation tracking, Metro feeder discovery, and multimodal journey planning platform for **Chennai** — covering **all 1,117 MTC bus routes**, **5,438 stops**, **49,953 trips**, and **41 CMRL / MRTS Metro stations** with **English & Tamil (தமிழ்)** support.

It is built with a **strict honesty policy**: never fabricating live GPS positions, speeds, routes, transfers, or arrival times. Estimated and stale records are always clearly distinguished from live GPS reports.

---

## Key Features (V3.1)

1. **Progressive-Disclosure Commuter Home** — 3 clear intent cards (`Go Somewhere`, `Buses Around Me`, `Metro Feeder`), a live citywide pulse (`?summary=1`, `< 1 KB`), and a one-tap **Live Map / Radar** launcher.
2. **Live Bus Radar (MapLibre GL JS)** — Dark-mode Chennai map with smooth 60 FPS `requestAnimationFrame` bus gliding, directional arrows, zoom-aware compact/full route pills (compact dots below zoom `13`, full pills at zoom `>= 13`, selected bus always readable), and explicit freshness states:
   - **LIVE** (`< 2 min`): bright green, pulsing ring, 100% opacity
   - **AGING** (`2–5 min`): amber, 75% opacity
   - **STALE** (`> 5 min`): grey, dashed border, 45% opacity
3. **Ride This Bus — 3D Follow Mode** — Smooth chase camera (`pitch: 60°`), bearing aligned with bus heading, 3D extruded buildings (where provided by Carto Protomaps), highlighted upcoming stops, honest `Speed: Unavailable` readout, and instant `EXIT` camera restoration.
4. **Go Somewhere (Full-City Journey Planner)** — Place ↔ Place, Place ↔ Metro, and Metro ↔ Place routing across all `2,118` canonical `(route_id, direction_id)` patterns and `41` CMRL stations with opposite-side stop clustering, exact `stop_id` 1-transfer BFS, one-tap **"Use my current location"**, and beginner-friendly step-by-step EN/தமிழ் instructions.
   - Collapses via a non-destructive **accordion chevron** into a top-center pill (`Search: Guindy → Velachery — Tap to reopen`) so user inputs are never lost accidentally.
5. **Metro Feeder Finder (All 41 CMRL / MRTS Stations)** — Pre-joined 500 m MTC feeder stops (`349` links, zero stations without feeders), approximate straight-line walking distance/time (`~4.5 km/h`), and **CAN CATCH / WILL MISS** checks (`ETA >= walk + 2 min buffer`).
6. **Live Locate Me & Nearest Stop Banner** — On-demand high-accuracy browser GPS (never forced on startup), pulsing blue "You are here" dot with true-scale GeoJSON accuracy halo (`10–2500 m`), and automatic **Nearest Stop + next approaching bus ETA** banner.
7. **Next Buses Here (Stop & Route Cards)** — Tap any MTC stop dot (along an active route or citywide at zoom `>= 14.5`) or pick a route (`MTC 515P`) to inspect live countdowns, serving route pills, `Clear Route`, and **`← Back`** drawer history.
8. **Persistent Map Dock** — Bottom dock (`Go | Around | Metro | Locate`) ensures closing any card never strands the commuter without navigation controls.
9. **Global Search (`Ctrl+K`) & Bilingual UI (`EN | தமிழ்`)** — Instant search across all `1,117` routes, `41` Metro stations, `5,438` stops, and live buses supporting English, Unicode Tamil, and transliteration (`kindi`, `velacheri`, `t nagar`).

---

## Technology Stack

| Layer             | Technology                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Frontend          | React 19, Vite 6, TypeScript 5.7 (`strict: true`, `noUncheckedIndexedAccess: true`), Tailwind CSS v4, MapLibre GL JS 5, Lucide React |
| Backend / Proxy   | Vercel Serverless Function (`api/live.ts`, TypeScript), `gtfs-realtime-bindings` (server-side protobuf decode)                       |
| Data Pipeline     | Python 3, Pandas, GTFS & GeoJSON chunk generator (`scripts/process_gtfs.py`)                                                         |
| Quality & Testing | Vitest (`6` files / `37` tests), ESLint, Prettier, Ruff (Python)                                                                     |
| Hosting & Maps    | Vercel + GitHub, Carto Dark Matter GL style (`basemaps.cartocdn.com`), OpenStreetMap data                                            |

---

## Architecture

Instead of forcing mobile browsers to download 15+ MB of schedules or 1+ MB of raw protobuf feeds on load, ChennaiRadar uses **boot indexes + lazy chunks + query-filtered server caching**:

```text
+-------------------------------------------------------------------+
|                     Browser (React + MapLibre)                    |
|                                                                   |
|  Boot (~26.2 KB gz):                                              |
|    - /data/manifest.json         (counts, IST metadata, calendar) |
|    - /data/routes_index.json     (all 1,117 MTC routes, 20 KB gz) |
|    - /data/metro_all.json        (41 CMRL + 349 feeders, 5 KB gz) |
|                                                                   |
|  Lazy-loaded on demand:                                           |
|    - /data/stops_index.json      (5,438 stops, 181 KB gz)         |
|    - /data/route_graph.json      (2,118 patterns, 154 KB gz)      |
|    - /data/routes/<id>.json      (LRU=20, ~4.06 KB avg gz/route)  |
+------------------------------+------------------------------------+
                               |
         GET /api/live?summary=1 | ?route=D70 | ?bbox=... | ?near=...
                               v
+-------------------------------------------------------------------+
|           Vercel Serverless Proxy (api/live.ts)                   |
|  - Strict input validation (HTTP 400 on invalid/OOB params)       |
|  - 20s in-memory decoded city snapshot + CDN s-maxage=20 cache    |
|  - AbortController 5s timeout per upstream .pb fetch              |
|  - Object.prototype.hasOwnProperty() proto2 presence checks       |
|  - Graceful stale_cache / HTTP 503 fallback                       |
+------------------------------+------------------------------------+
                               |
                               v
         https://maps.reclaim.city/mapsv2/rt/{vehicle_positions,trip_updates}.pb
```

---

## Local Development Setup

### Prerequisites

- Node.js `>= 20` (tested on Node `v24.21.0`)
- Python `3.11+` _(optional — only needed to regenerate `public/data/` from raw GTFS)_

### Run the App Locally

```bash
git clone <your-repo-url>
cd chennai-radar
npm install
npm run dev
```

Vite's dev server automatically mounts the exact same `/api/live` handler used in production (`vite.config.ts`), so live proxy queries work out of the box at `http://localhost:5173`.

### Quality Gates

```bash
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build
```

_(Optional Python data pipeline checks if regenerating GTFS chunks:)_

```bash
python scripts/process_gtfs.py
python scripts/verify_processed.py
ruff check scripts/
ruff format --check scripts/
```

### Environment Variables

**None required.** Zero API keys or secrets are used in the frontend or serverless proxy.

---

## Data Sources, Licence & Attribution

| Source                                                                            | Type                                          | Licence / Notes                                                        |
| --------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| Live MTC Vehicle Positions & Trip Updates (`maps.reclaim.city/mapsv2/rt/*.pb`)    | GTFS-RT v2.0 (unofficial live feed)           | Credit required; server-side polling cached ~20s                       |
| Chennai MTC Static GTFS (`mtc-bus.zip`, `mtc-official-2026-12-27`)                | Static GTFS (`1,117` routes, `5,438` stops)   | No explicit licence stated by source (via `reclaimchennai/India_GTFS`) |
| Chennai Metro & MRTS (`metro-india-metro.zip`, cross-checked vs `metro-cmrl.zip`) | Static GTFS (`41` stations, Tamil `ta` names) | **ODbL** (stations & tracks from OpenStreetMap)                        |
| Carto Dark Matter GL Basemap (`basemaps.cartocdn.com`)                            | Vector tiles / sprites / glyphs               | **© OpenStreetMap contributors (ODbL)**                                |

Required attribution (displayed inside the app's Feed Health footer):

- `Live bus data: MTC (Chennai), via reclaim.city`
- `Static GTFS: reclaimchennai/India_GTFS`
- `Base map & Metro station/track data © OpenStreetMap contributors (ODbL)`

---

## Known Limitations

1. **Walking distances are approximate:** Straight-line Haversine distance (`~4.5 km/h` / `75 m/min`) is used for feeder & journey walk estimates — not OpenStreetMap pedestrian routing. Always clearly labeled approximate.
2. **Missing live fields:** The upstream MTC GTFS-RT feed omits `speed` (0% present), `direction_id` (0% present), and `departure.time` (0% present). ChennaiRadar explicitly reports `"Unavailable"` rather than fabricating `0 km/h` or guessing direction.
3. **No live CMRL Metro train GPS:** Metro legs and schedules rely on static GTFS / Sunday frequency rules (`exact_times=0`, `480s`–`540s` headways).
4. **Flagged route geometry gaps:** `753` of `3,716` MTC shapes contain straight segments `> 1,000 m`. These are flagged visually under **`QA Shapes`** rather than inventing fake road curves.
5. **Unmatched live trips (`new-*`):** ~8.5% of matched live vehicles carry synthetic `trip_id`s not present in static `trips.txt`; these display live `trip_updates` only without static schedule fallback.
6. **Unofficial live feed:** Upstream `maps.reclaim.city` endpoints may occasionally time out or serve stale timestamps. The proxy falls back gracefully and exposes feed age transparently.

---

## Deploying to Vercel

`public/data/` (`1,122` files, `17.34 MiB` raw / `~4.8 MiB` gz) is committed so Vercel serves static GTFS chunks directly without running Python during build — well under Vercel Hobby's **100 MB** static upload limit and **15,000** source files limit. `vercel.json` configures strict CSP (allowing only `'self'`, `blob:` workers, and Carto tile domains), security headers, and `Permissions-Policy: geolocation=(self)`.

1. Push the repository to GitHub (see commands below).
2. In [Vercel](https://vercel.com), click **Add New → Project** and import your GitHub repository.
3. Keep the defaults:
   - Framework Preset: **Vite**
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Environment Variables: _(leave empty)_
4. Click **Deploy**. Both the static app and `/api/live` serverless function deploy automatically.

---

## Documentation & Interview Prep

- Blank 10-bus field validation sheet: [`docs/eta_validation_sheet.csv`](docs/eta_validation_sheet.csv)
- 20-second demo script & 8 interview Q&As: [`docs/demo_and_interview.md`](docs/demo_and_interview.md)

## Future Improvements

- Replace straight-line walk estimates with free OSM pedestrian routing (Valhalla / OSRM).
- Map-match the `753` flagged `> 1,000 m` MTC shape segments against OpenStreetMap road ways.
- Populate [`docs/eta_validation_sheet.csv`](docs/eta_validation_sheet.csv) from real field rides in Chennai to benchmark ETA error distribution.
- Add offline PWA caching (`vite-plugin-pwa`) for boot indexes and recently viewed route chunks.
