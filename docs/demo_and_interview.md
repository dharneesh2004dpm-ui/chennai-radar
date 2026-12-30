# ChennaiRadar V3.1 — Demo Script & Interview Preparation

## 1. Crisp 20-Second Demonstration Script

> Practice speaking slowly and clearly while running the live app on desktop or mobile (~390px).

- **0:00 – 0:04 | Home Screen:**
  _"This is ChennaiRadar — a real-time transit tracker for all 1,117 MTC bus routes and 41 Chennai Metro stations. Notice the live citywide bus pulse and three simple commuter actions."_
- **0:04 – 0:08 | Go Somewhere (Step-by-Step + Collapse Pill):**
  _(Tap **Go Somewhere**, show Guindy → Velachery step-by-step boarding instructions, tap the **collapse chevron**.)_
  _"It calculates real direct, Metro+Bus, and exact-stop transfer routes — and collapsing turns it into a safe reopen pill without wiping your search."_
- **0:08 – 0:12 | Metro Feeder (All 41 Stations):**
  _(Tap **Metro**, pick Guindy / Airport / Central.)_
  _"Every CMRL station has pre-joined 500-metre feeder stops showing approximate walking time and a clear CAN CATCH or WILL MISS badge."_
- **0:12 – 0:17 | Live Map Radar + Locate Me + 3D Ride This Bus:**
  _(Open **Live Map / Radar**, tap **Locate Me** to show the pulsing blue dot & nearest stop banner, tap a live green bus → **Ride This Bus**.)_
  _"Live buses glide smoothly along road shapes with honest LIVE/AGING/STALE badges, Locate Me shows the closest stop and ETA, and Ride This Bus switches to a 3D chase camera."_
- **0:17 – 0:20 | Tamil Toggle (`தமிழ்`):**
  _(Tap **`தமிழ்`** in the top bar.)_
  _"And the entire app switches seamlessly between English and Unicode Tamil while preserving official route numbers and honest disclaimers."_

---

## 2. Eight Likely Software Developer Interview Questions (Fresher-Friendly Answers)

### 1. Why did you choose React, TypeScript (`strict: true`), and per-route data chunking?

- **Answer:** React lets me break the UI into clean reusable panels (`HomeScreen`, `GoSomewherePanel`, `StopOrRouteCard`, `MapViewV3`), and TypeScript strict mode (`noUncheckedIndexedAccess: true`) catches missing/null API fields at compile time before users hit crashes. For data performance, all 1,117 MTC routes total ~15.5 MiB raw — loading that on startup would hurt mobile users. So my Python pipeline emits tiny boot indexes (`~26.2 KB` gzipped), lazy-loads stops/route graphs only when needed, and fetches individual `routes/<id>.json` chunks (`~4.06 KB` avg gzipped) cached with a 20-route LRU map.

### 2. How does MapLibre GL JS work in ChennaiRadar, and how do you animate buses smoothly?

- **Answer:** MapLibre renders Carto Dark Matter vector tiles on the GPU inside a `<canvas>` using WebGL. I split MapLibre into its own Vite `manualChunk` so app JS stays light. Live bus GPS updates arrive roughly every 20 seconds — if I just moved markers directly, buses would teleport. Instead, inside `MapViewV3.tsx`, I keep marker DOM handles in a `useRef` map and run a `requestAnimationFrame` loop that interpolates each bus smoothly along the route polyline (or straight line if unmatched) and rotates its heading arrow without triggering React re-renders 60 times a second.

### 3. What are GTFS and GTFS-Realtime, and what protobuf bug did you catch?

- **Answer:** Static **GTFS** is a zip of CSV schedules (`routes.txt`, `stops.txt`, `trips.txt`, `stop_times.txt`, `shapes.txt`). **GTFS-Realtime** uses binary Protocol Buffers (`.pb`) for live `vehicle_positions` and `trip_updates`. One real bug I caught in `api/_lib/liveFeed.ts` is the **`protobufjs` proto2 default-`0` trap**: when the MTC feed omitted `speed` and `directionId`, `protobufjs` returned `0` instead of `undefined`, making parked/moving buses falsely look like `0 km/h`. I fixed it with `Object.prototype.hasOwnProperty.call(...)` so absent fields explicitly serialize as `null` and display `"Unavailable"`.

### 4. How does the Vercel serverless proxy (`api/live.ts`) work with `?bbox=`, `?route=`, and `?near=`?

- **Answer:** The upstream `.pb` feeds exceed 1 MB every few seconds, so downloading them directly on mobile wastes bandwidth and hits upstream rate limits. My Vercel serverless function fetches both `.pb` feeds with a **5-second `AbortController` timeout**, caches the decoded citywide snapshot in memory + CDN (`Cache-Control: public, s-maxage=20, stale-while-revalidate=10`), and filters strictly on validated query params (`?summary=1`, `?route=D70`, `?bbox=minLon,minLat,maxLon,maxLat`, `?near=lat,lon,radiusKm`). Invalid params return `HTTP 400`, and slow/failed upstream requests gracefully return `stale_cache` or `HTTP 503` without crashing the UI.

### 5. How does your full-Chennai Journey Planner work without inventing fake transfers?

- **Answer:** In `src/lib/plannerV3.ts`, I build an **inverted index** (`stop_id → list of route|direction patterns`) once `route_graph.json` loads. Origin and destination points expand to nearby stops within `650 m` (solving Chennai's opposite-side duplicate stop names).
  - **Direct buses:** set intersection of origin and destination patterns where boarding index `<` alighting index.
  - **Metro + Bus:** checks all `41` CMRL stations using their pre-joined `500 m` MTC feeder links.
  - **1-Transfer Bus:** runs a fast indexed breadth-first reachability scan requiring an **exact shared GTFS `stop_id`** — zero guessed transfers. Results sort by fewest transfers → shortest walk → shortest duration.

### 6. How do you handle ETA calculation and stale GPS reports honestly?

- **Answer:** First, `classifyFreshness()` compares the report timestamp against current epoch time (`< 120s = LIVE`, `120–300s = AGING`, `> 300s = STALE`, otherwise `UNKNOWN`), ticked every second so buses age cleanly on screen. For ETAs, priority is strictly: (1) live `trip_updates` `arrival.time`, (2) matched static GTFS template offset fallback strictly tagged `SCHEDULE`, (3) `"Data unavailable"` if neither exists. Past/negative ETAs within 2 minutes clamp to `"Arriving / At stop"`. Confidence (`HIGH` / `MEDIUM` / `LOW`) reflects live freshness and trip-update availability — never claimed as unvalidated statistical accuracy.

### 7. How does the Metro feeder `CAN CATCH / WILL MISS` calculation work?

- **Answer:** For each of the `41` CMRL stations, I pre-computed all MTC stops within `500 m` (`349` links). Walking time uses straight-line Haversine distance divided by `75 m/min` (`~4.5 km/h`), clearly labeled approximate. Using a `2-minute` boarding buffer:
  - If `busEtaMin >= walkMin + 2` → **`CAN CATCH`** (e.g., `10 >= 6 + 2`).
  - If `busEtaMin < walkMin + 2` → **`WILL MISS`** (e.g., `7 < 6 + 2`).
    Both boundary cases are covered by Vitest unit tests in `src/lib/eta.test.ts`.

### 8. How did you prevent users from losing their route search when collapsing `Go Somewhere`?

- **Answer:** Initially, `GoSomewherePanel` kept `fromQuery`/`toQuery`/`fromPick`/`toPick` in local component state, so closing it unmounted the component and wiped user input. In V3.1, I **lifted `goState` up into `App.tsx`** and replaced the destructive `X` button with an accordion chevron toggle (`ChevronUp` / `ChevronDown`). Collapsing simply flips `goMinimized = true` and shows a compact reopen pill (`Search: Guindy → Velachery — Tap to reopen`), while clearing inputs is moved to an explicit `"Clear search"` text button strictly inside the expanded panel.
