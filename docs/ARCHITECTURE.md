# Clearway architecture and technical design

This document covers how Clearway is built:

- how the system is put together and deployed;
- what happens on each request;
- the algorithms behind routes, ETAs, risk and the recommendation;
- the API contract;
- how the frontend keeps the map and heatmap smooth;
- how the work is tested;
- the trade-offs behind the main decisions.

For a screen-by-screen tour of the app, see [WALKTHROUGH.md](WALKTHROUGH.md). The [README](../README.md) covers how to run it.

**Contents**

1. [System overview](#1-system-overview)
2. [Deployment](#2-deployment)
3. [Request lifecycle](#3-request-lifecycle)
4. [Backend structure](#4-backend-structure)
5. [Core algorithms](#5-core-algorithms)
6. [API reference](#6-api-reference)
7. [Frontend architecture](#7-frontend-architecture)
8. [Performance](#8-performance)
9. [Errors, resilience and security](#9-errors-resilience-and-security)
10. [Configuration](#10-configuration)
11. [Testing and CI](#11-testing-and-ci)
12. [Decisions and trade-offs](#12-decisions-and-trade-offs)
13. [Limitations and next steps](#13-limitations-and-next-steps)

---

## 1. System overview

Clearway is a stateless web app.

- **Django API.** Takes a trip, asks public services for routes and forecasts, and returns a fully worked-out plan: routes, checkpoints, ETAs, risk levels, summaries and a recommendation.
- **React frontend.** Only renders that plan. It makes no decisions about risk.

There is no database. The only state is an in-memory cache of forecasts and place searches.

```mermaid
flowchart LR
    user([Driver / dispatcher])

    subgraph browser[Browser]
        spa["React 19 SPA<br/>TypeScript · Vite"]
        gl["MapLibre GL<br/>WebGL map + heatmap"]
        spa --- gl
    end

    subgraph server[Clearway server]
        api["Django 5 + DRF<br/>/api/plan · /api/heatmap · /api/geocode"]
        cache[("In-process cache<br/>forecasts 30 min<br/>places 24 h")]
        api --- cache
    end

    valhalla["Valhalla<br/>truck routing"]
    osrm["OSRM<br/>fallback routing"]
    meteo["Open-Meteo<br/>hourly forecast"]
    photon["Photon<br/>place search"]
    tiles["OpenFreeMap<br/>vector basemap"]

    user --> spa
    spa -- "JSON over HTTPS" --> api
    api --> valhalla
    api -. "when Valhalla can't route the trip" .-> osrm
    api --> meteo
    api --> photon
    gl -- "tiles, fonts, sprites" --> tiles
```

**Stack**

| Layer | Choice | Why |
|---|---|---|
| API | Django 5.2, Django REST Framework, Poetry | Serializers give strict, declarative validation of the trip request; Poetry locks the dependencies. |
| Domain logic | Plain Python modules under `backend/trips/services/` | Pure functions with no framework coupling, so the risk, ETA and ranking rules are tested directly. |
| UI | React 19, TypeScript (strict), Vite, Bun | Fast builds; typed API contract in `src/types.ts`. |
| Map | MapLibre GL 6 | WebGL rendering; the heatmap is a GPU layer, so animating it costs almost nothing. |
| Motion | `motion` (Framer Motion) | Layout and presence animations; respects reduce-motion. |
| Serving | nginx + gunicorn (compose), or Django + WhiteNoise (single image) | One container or two, depending on the host. |

All providers are free and need no key. An Open-Meteo key is optional and lifts its rate limit.

## 2. Deployment

There are two ways to deploy it. They run the same code.

```mermaid
flowchart TB
    subgraph compose["docker compose (local / VM)"]
        direction LR
        web["web · nginx:1.27<br/>static UI from Vite build<br/>/api/* → api:8000<br/>published on :8080"]
        apic["api · python:3.12-slim<br/>gunicorn: 1 worker × 8 threads<br/>non-root uid 10001<br/>healthcheck /api/health"]
        web -- "proxy /api" --> apic
    end

    subgraph single["Root Dockerfile (Render / Fly.io / Railway)"]
        direction LR
        one["one container<br/>stage 1: bun build → dist/<br/>stage 2: Django + WhiteNoise serves dist/ and /api<br/>listens on $PORT"]
    end
```

- **docker compose.** `web` waits for `api` to pass its health check before starting.
  - nginx serves the hashed `/assets/*` with `immutable` caching and `index.html` with `no-cache`, and gzips JSON, JS and CSS.
  - The `/api` proxy read timeout is 90 s, matching gunicorn's timeout.
- **Single image.** Django serves the built UI through WhiteNoise, and a catch-all route returns `index.html` for client-side deep links.
- **One worker, eight threads.** The forecast cache is in process memory. Several gunicorn worker processes would each hold their own cache and get fewer cache hits. One process with eight threads shares a single cache. The work is almost all waiting on upstream HTTP, so threads suit it. Scaling out would mean moving the cache to Redis ([§13](#13-limitations-and-next-steps)).

## 3. Request lifecycle

Planning a trip takes two requests. The plan comes back first so the routes appear quickly. The heatmap request follows, for the corridor around the routes that were just returned.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as React app
    participant API as Django /api/plan
    participant R as routing.py
    participant P as planner.py
    participant W as weather.py
    participant M as Open-Meteo
    participant K as risk.py + recommend.py

    U->>UI: Plan safest route
    UI->>UI: abort any in-flight plan, show loading steps
    UI->>API: POST /api/plan {origin, destination, departure, load_lbs, interval_miles, hos}
    API->>API: validate (PlanRequestSerializer), throttle 30/min per IP
    API->>R: fetch_routes(origin, dest, load)
    R->>R: Valhalla truck costing, alternates=2
    alt fewer than 3 distinct routes
        R->>R: detours through sideways via points (2 in parallel)
    end
    opt Valhalla fails or the trip exceeds its distance cap
        R->>R: OSRM for all routes, speeds capped at 65 mph
    end
    R-->>P: up to 3 routes (coords, per-segment times, road names)
    P->>P: checkpoints every N mi → drive time → HOS-adjusted clock time
    P->>W: fetch_hourly(all checkpoints, departure … latest arrival + 1 h)
    W->>W: snap to 0.05° grid, dedupe, check cache
    W->>M: batches of 50 points, 4 threads
    M-->>W: hourly wind, gusts, rain, showers, snow, temp, code
    W-->>P: forecast per checkpoint
    P->>K: assess each checkpoint at its ETA, sum owned miles per level
    K-->>P: levels, route summaries, ranking, reasons
    P-->>UI: 200 plan JSON
    UI->>UI: select recommended route, fit map, write URL

    UI->>API: POST /api/heatmap {route geometries, departure, load_lbs}
    API->>W: corridor grid (≤ 450 points) × 49 hours
    W->>M: (cached where possible)
    API-->>UI: risk, wind, rain, snow per point per hour
    UI->>UI: upload once to GPU, then animate with the slider
```

Weather is fetched **once per request for all checkpoints on all routes**, not route by route. Nearby checkpoints share grid cells, so the routes' shared start and end sections cost a single forecast lookup.

## 4. Backend structure

```
backend/
├── config/                 settings (all from env), urls (API + SPA catch-all), wsgi
└── trips/
    ├── views.py            4 endpoints; maps domain errors to HTTP status codes
    ├── serializers.py      request validation
    ├── urls.py
    ├── services/
    │   ├── geometry.py     haversine, polyline decode, interpolation, RDP simplify,
    │   │                   resample, grid-hash nearest point, overlap, backtrack test
    │   ├── http.py         shared requests session: retries, timeouts, timing logs
    │   ├── routing.py      Valhalla / OSRM clients, detours, distinctness, route labels
    │   ├── weather.py      Open-Meteo client, grid snapping, batching, cache, time lookup
    │   ├── hos.py          hours-of-service clock
    │   ├── risk.py         the brief's thresholds and load rules
    │   ├── recommend.py    owned-mile summaries, ranking, reasons
    │   ├── planner.py      orchestrates a plan
    │   ├── heatmap.py      corridor grid + 49 hourly frames
    │   └── geocoding.py    Photon search
    └── tests/              144 tests (pytest-django)
```

```mermaid
flowchart TD
    views[views.py] --> planner[planner.py]
    views --> heatmap[heatmap.py]
    views --> geocoding[geocoding.py]
    planner --> routing[routing.py]
    planner --> weather[weather.py]
    planner --> hos[hos.py]
    planner --> risk[risk.py]
    planner --> recommend[recommend.py]
    heatmap --> weather
    heatmap --> risk
    recommend --> risk
    routing --> http[http.py]
    weather --> http
    geocoding --> http
    routing --> geometry[geometry.py]
    planner --> geometry
    heatmap --> geometry
```

The rules live in `risk.py`, `hos.py`, `recommend.py` and `geometry.py`. These modules make no network calls and import nothing from Django. Network access is limited to `http.py` and the three clients built on it.

## 5. Core algorithms

### 5.1 Three route options

1. **Primary request.** Valhalla's `truck` costing. Its `weight` is the gross vehicle weight in metric tonnes: (35,000 lb tractor-trailer + load) ÷ 2,204.62. `alternates=2` asks for up to two more routes.
2. **Duplicates.** Any route that overlaps an already-kept route by more than 97% is dropped.
3. **Detours.** If fewer than three routes remain, Clearway asks for detours through **via points pushed sideways off the primary route**:
   - Each via point is 90° left or right of the route's heading, at 50%, 40% and 60% of its length.
   - The offset is 12% of the route's length, clamped to 20–160 km. A last pair at 50% uses 1.8× that offset.
   - Via points use `min_road_class = primary`, so a detour doesn't send a truck down a farm track to reach a point.
   - Candidates are tried two at a time, in parallel, until there are three routes.
4. **Detour acceptance.** A detour is kept only if:
   - it overlaps every existing route by **≤ 80%**;
   - it has **no backtracking**, meaning no out-and-back spur to reach the via point (a later point returns within 250 m of an earlier one after an 8 km gap);
   - its drive time is **≤ 1.5×** the primary route's.
5. **Fallback.** The public Valhalla server rejects requests whose locations span more than 1,500 km. Multi-stop requests are split into one request per leg and joined, but a trip longer than that cap, or a Valhalla failure, falls back to **OSRM** for every route. All three routes then share one time model. OSRM only has a car profile, so each segment's speed is capped at 65 mph, and the UI shows a warning.
6. **Names.** Each route gets a "via" label from the roads it uses most, chosen so no two routes share the same label (for example "US 12 · I 94 West" vs "I 94 West").

Some trips genuinely have fewer than three sensible routes. Rather than invent a bad one, the plan returns what exists with a warning: "Only 2 meaningfully different route(s) exist for this trip."

### 5.2 Checkpoints and ETAs

```mermaid
flowchart LR
    a["Checkpoint distances<br/>0, N, 2N, … , end<br/>(a tail under 20% of N merges)"] --> b["Drive time at each distance<br/>interpolated from the router's<br/>per-segment timings"]
    b --> c["HOS clock<br/>+30 min after 8 h driving<br/>+10 h after each 11 h shift"]
    c --> d["ETA = departure + elapsed"]
```

- **Drive time.** It comes from the router's own segment timings, so a checkpoint after a city section reflects the slower speed there. A constant average speed would not.
- **HOS model** (`hos.py`). This is a deliberately simple version of the US rules. Each 11-hour driving shift has one 30-minute break after its 8th hour of driving and is followed by a 10-hour rest. The 14-hour on-duty window and the 60/70-hour weekly limits are not modelled.
- **Stops.** Each stop is returned with its position in time, so the UI can list it in the checkpoint list and park the truck marker during it.

### 5.3 Weather at the ETA

| Step | Detail |
|---|---|
| Variables | `wind_speed_10m`, `wind_gusts_10m`, `rain`, `showers`, `snowfall`, `temperature_2m`, `weather_code`, in mph, inches and °F |
| Deduplication | Points are snapped to a **0.05° grid** (~5 km), which is finer than the forecast models' own grid. Duplicate cells are fetched once. |
| Batching | **50 locations per call**, 4 calls in parallel |
| Cache | Each grid cell's forecast is cached for **30 minutes**, keyed by the cell and the hour window requested |
| Wind at ETA | **Linear interpolation** between the two hours either side of the ETA |
| Rain / snow at ETA | Open-Meteo's hourly precipitation is the total for the **preceding** hour. The checkpoint uses the bucket that ends at the next full hour after the ETA, which is the hour the truck is driving through. Rain = `rain + showers`. |

### 5.4 Risk classification

`risk.py` encodes the brief's table as data. The same `Thresholds` objects give both the discrete level and the continuous index used by the heatmap.

| Factor | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | < 25 | 25–34 | 35–44 | 45–54 | **≥ 55** |
| Rain (in/h) | < 0.10 | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | **> 1.00** |
| Snow (in/h) | < 0.5 | 0.5–1.0 | 1.0–2.0 | 2.0–3.0 | **> 3.0** |

- **Band edges.** Lower bounds are inclusive: exactly 0.25 in/h is High. Wind's No Travel edge is inclusive (≥ 55), as the brief states. Rain's and snow's are strict (> 1.00, > 3.0).
- **Load rules.** They apply to wind only, and "over" is strict.
  - 45–54 mph with a load over 30,000 lb → **No Travel**.
  - 35–44 mph with a load over 40,000 lb → **Severe**.
- **Checkpoint level.** The worst of wind, rain and snow after the load rules. The result also records which factors set the level and whether a load rule applied, so the UI can explain it.
- **Continuous index.** For the heatmap, the index is the level plus the fraction of the way through its band, for example 1.4 = Moderate, 40% of the way to High. **`floor(index)` always equals the discrete level.** `test_risk.py` checks this across a dense grid of inputs, so the heatmap and the checkpoint badges cannot disagree.

### 5.5 Miles per level and the recommendation

**Owned miles.** A checkpoint is a sample at one point, but the ranking compares *miles*. Each checkpoint therefore owns the stretch of road from the midpoint with its previous neighbour to the midpoint with its next. These stretches tile the route exactly, so the owned miles always add up to the route length, and the route line on the map is coloured by them.

```
checkpoints:   0 ────── 25 ────── 50 ────── 75 ──── 89 (destination)
ownership:   [0, 12.5) [12.5, 37.5) [37.5, 62.5) [62.5, 82) [82, 89]
```

**Ranking.** `recommend.rank` compares routes lexicographically:

```mermaid
flowchart LR
    nt["1. No-Travel miles<br/>(whole miles)"] --> sev["2. Severe miles<br/>(whole miles)"] --> high["3. High miles<br/>(whole miles)"] --> avg["4. Average risk<br/>(within 0.05 of safest = tie)"] --> time["5. Travel time<br/>(incl. HOS stops)"]
```

- **No-Travel miles first.** This criterion is added to the brief. Without it, a route crossing No-Travel conditions could beat a route with a few Severe miles.
- **Tie tolerances.** Miles are compared to the nearest whole mile. Among routes with the same miles, every route within 0.05 average risk of the safest counts as equally safe, and travel time decides between them; the routes left over are banded the same way. Without these, a fraction of a mile of extra Moderate exposure from sampling noise would outweigh hours of travel time.
- **A real sort, not pairwise ties.** An earlier version treated any two routes within 0.05 of each other as tied. That is not transitive (A ties B, B ties C, but A beats C), so the winner could depend on the order the routing engine returned the routes. `recommend.rank` now builds one sort key per route (miles, risk band, travel time), and `explain` derives its sentence from the same keys, so a reason can never claim the wrong direction.
- **Reasons.** For each losing route, `recommend.explain` names the first criterion that separated it from the winner, with both values, for example:
  - "0 Severe miles vs 42 on Route A."
  - "Comparable weather risk to Route C and 48 min faster."
- **No safe route.** If even the winner crosses No-Travel conditions, the response warns: "Every route crosses No-Travel conditions at the planned time. Consider delaying departure."

### 5.6 Corridor heatmap

**Grid** (`heatmap.corridor_grid`)

- The routes are resampled every 5 km. Grid points are kept only if they lie within the corridor half-width of a route sample.
- Grid steps are **equal on screen in Web Mercator**: a longitude step `s` and a latitude step `s · cos(lat)`. One heatmap radius in pixels, tied to the grid spacing, then gives an even, continuous field at every zoom level.
- Spacing starts at 0.15° and grows by 1.25× until the grid has **≤ 450 points**.
- Half-width = max(50 km, 2.2 × spacing).

**Frames.** Each grid point gets 49 hourly values, from the departure hour to +48 h. Each value set covers:

- the continuous risk index, with the load rules applied for this trip's load;
- wind in mph;
- rain in in/h;
- snow in in/h.

**Rendering** (`frontend/src/map/style.ts`)

- All 49 hours of every point are uploaded to the GPU **once**, as feature properties `s0 … s48`.
- The heatmap layer's `heatmap-weight` is a MapLibre expression that blends hour ⌊h⌋ and ⌈h⌉ by the fractional part of `h`. Moving the slider only changes that expression. Nothing is recomputed or re-uploaded on the CPU.
- Each layer's values pass through normalisation stops that put the brief's band edges at 0.25 / 0.5 / 0.75 / 1.0 on the colour ramp. Yellow therefore means "Moderate band" whether the layer is risk, wind (25–34 mph), rain or snow.
- The heat layer is inserted below the basemap's first label layer, so place names stay readable on top of it.

## 6. API reference

All endpoints are under `/api`. Validation errors (400) use DRF's standard shape, one list of messages per field: `{"departure": ["Departure is in the past."]}`. Provider and routing errors return `{"error": "..."}`.

| Method | Path | Purpose | Success | Errors |
|---|---|---|---|---|
| GET | `/api/health` | Liveness | 200 `{"status":"ok"}` | — |
| GET | `/api/geocode?q=…` | Place search | 200 `{"results":[{name, detail, lat, lon}]}` | 400, 502 |
| POST | `/api/plan` | Plan a trip | 200 plan | 400 invalid, 422 no route, 429 throttled, 502 provider down, 503 provider rate-limited |
| POST | `/api/heatmap` | Corridor frames | 200 frames | 400, 429, 502, 503 |

**`POST /api/plan` request**

```json
{
  "origin":      { "label": "Minneapolis, Minnesota", "lat": 44.9773, "lon": -93.2655 },
  "destination": { "label": "Billings, Montana",      "lat": 45.7875, "lon": -108.4961 },
  "departure": "2026-12-12T11:00:00Z",
  "load_lbs": 42000,
  "interval_miles": 25,
  "hos": true
}
```

| Field | Rules |
|---|---|
| `departure` | Must carry a time zone. No more than 1 hour in the past, no more than 10 days ahead. |
| `load_lbs` | 0–80,000 |
| `interval_miles` | 10, 25 or 50 |
| `hos` | Optional, default `false`. When `true`, ETAs include hours-of-service breaks. |
| origin / destination | Must be different places |

**Response (abridged)**

```jsonc
{
  "departure": "2026-12-12T11:00:00+00:00",
  "load_lbs": 42000, "interval_miles": 25, "hos_enabled": true,
  "origin": {…}, "destination": {…},
  "recommendation": {
    "route_id": "B",
    "ranking": ["B", "C", "A"],
    "reasons": ["Comparable weather risk to Route C and 48 min faster.", "…"]
  },
  "warnings": [],                                   // e.g. OSRM fallback, fewer than 3 routes, No Travel on every route
  "routes": [{
    "id": "B", "name": "Route B", "via": "US 12 · I 94 West", "provider": "valhalla",
    "distance_mi": 805.0, "drive_s": 48786, "elapsed_s": 86586,
    "arrival": "2026-12-13T11:03:05.863000+00:00", "rank": 1,
    "geometry": [[-93.26612, 44.97758], …],           // simplified ~40 m, [lon, lat]
    "segments": [                                     // contiguous stretches at one level
      { "level": "low",      "start_mi": 0.0,   "end_mi": 437.5, "coordinates": [[…], …] },
      { "level": "moderate", "start_mi": 437.5, "end_mi": 587.5, "coordinates": [[…], …] }, …],
    "summary": { "miles_by_level": { "low": 655.0, "moderate": 150.0, "high": 0.0,
                                     "severe": 0.0, "no_travel": 0.0 },
                 "avg_risk": 0.186, "max_level": "moderate" },
    "checkpoints": [{
      "index": 18, "mile": 450.0, "lon": -101.71676, "lat": 45.93664,
      "eta": "2026-12-12T18:43:04.451674+00:00", "elapsed_s": 27784,
      "weather": { "wind_mph": 27.0, "gust_mph": 39.5, "rain_in_hr": 0.0,
                   "snow_in_hr": 0.0, "temp_f": 28, "weather_code": 0 },
      "risk": { "level": "moderate", "score": 1, "wind": "moderate", "rain": "low",
                "snow": "low", "drivers": ["Wind 27 mph"], "load_rule": null }
    }, …],
    "stops": [
      { "kind": "break", "elapsed_s": 28800, "duration_s": 1800,  "lon": -102.07417, "lat": 45.93487 },
      { "kind": "rest",  "elapsed_s": 41400, "duration_s": 36000, "lon": -105.46526, "lat": 46.42885 }],
    "track": [[0, -93.26612, 44.97758], [190, -93.29491, 44.97248], …]  // [elapsed_s, lon, lat] every 2 mi + stops
  }, …]
}
```

`track` is what moves the truck marker. The UI binary-searches it for the slider's time and interpolates between the two neighbouring entries.

**`POST /api/heatmap`**

- **Request:** `{ routes: [[[lon,lat],…], …up to 3], departure, load_lbs }`
- **Response:** `{ base_time, hours: 48, spacing_deg, points: [[lon,lat],…], risk: [[49 values],…], wind_mph, rain_in_hr, snow_in_hr }`

## 7. Frontend architecture

```mermaid
flowchart TD
    App["App.tsx<br/>state: draft · plan · selection · hour · heat layer"]
    App --> MapView["MapView (memo)<br/>imperative MapLibre"]
    App --> Panel["Planner panel"]
    App --> Timeline["Timeline<br/>rAF playback · slider · layer switch"]
    App --> Detail["CheckpointDetail"]
    App --> Legend
    Panel --> TripForm
    TripForm --> PlaceInput["PlaceInput ×2<br/>ARIA combobox"]
    TripForm --> DepartureField["DepartureField<br/>react-day-picker + time list"]
    TripForm --> Segmented
    Panel --> Recommendation
    Panel --> RouteCard["RouteCard ×3 (memo)"]
    RouteCard --> RiskStrip
    RouteCard --> CheckpointList
    lib["lib/: api · format · track · url · risk · draft · departure"] -.-> App
    style_["map/style.ts<br/>expressions · GeoJSON builders"] -.-> MapView
```

- **State.** All state lives in `App.tsx`, held with React state; there is no global store. A plan is immutable once received. Changing the selected route, checkpoint, layer or hour only changes small values that are passed down.
- **MapView.** MapLibre is driven imperatively. React effects compare the props to the map's state and call `setData`, `setFilter`, `setFeatureState` or `setPaintProperty`, so the map is never recreated. There are layers for:
  - the heatmap;
  - route casings and glow;
  - the selected and alternative routes;
  - a wide invisible hit area for clicking route lines;
  - HOS stops;
  - checkpoints.

  Checkpoint hover and selection use `feature-state`, so neither rebuilds the GeoJSON. Pins, route badges and the truck are HTML markers.
- **Timeline.** Playback runs on `requestAnimationFrame` and advances the hour by elapsed time (3 forecast hours per second), so it plays at the same speed whatever the display's refresh rate.
- **Deep links.** `lib/url.ts` writes the trip into the query string after each plan. Opening such a URL plans the trip automatically.
- **Cancellation.** A new plan aborts the previous `fetch`, and the heatmap request is tied to the plan that started it, so a slow old response can't overwrite a newer one.
- **Bundle.** MapLibre is split into its own chunk, and its web worker is bundled as an ES module (`?worker&url` + `setWorkerUrl`), so the map works the same in development and in the production build.
- **Design.**
  - Dark theme tokens in `index.css`, Fira Sans and Fira Code, and Phosphor icons.
  - Risk colours are shared by the route lines, badges, legend and heatmap ramp.
  - Below 900 px the panel becomes a bottom sheet.
  - `MotionConfig reducedMotion="user"` plus a CSS override honour the reduce-motion setting.

## 8. Performance

| What | Approach | Measured |
|---|---|---|
| Heatmap animation | All frames on the GPU; slider changes one paint expression | **109–120 fps** during playback in Chrome on a 120 Hz display (p95 frame 8.4–8.9 ms), **0 long tasks**, in both the dev server and the Docker production build |
| Weather calls | Grid snapping, deduplication across routes, batches of 50, 4 threads, 30-minute cache | Repeat plans for the same corridor are served from cache |
| Payload | Route geometry simplified with Ramer–Douglas–Peucker at ~40 m; track sampled every 2 mi; heatmap capped at 450 points | — |
| Rendering | `RouteCard` and `MapView` are memoised; checkpoint lists group stops with `useMemo` | — |

The frame-rate figures come from a Playwright script that plays the timeline for 4 seconds and records `requestAnimationFrame` intervals and `longtask` entries.

## 9. Errors, resilience and security

**Upstream calls** (`http.py`)

- All calls share one `requests` session with a 20 s timeout.
- Failed calls are retried up to 2 times on 502, 503 and 504, with backoff.
- Each call's provider, duration and status are logged.

**Error mapping** (`views.py`)

| Condition | HTTP status |
|---|---|
| A provider is down | 502 |
| A provider is rate-limiting us | 503 |
| No router can drive the trip | 422 |
| Validation failure | 400, with per-field messages the UI shows next to each field |

**Abuse protection.** `/api/plan` and `/api/heatmap` are throttled per client IP (`PLAN_RATE_LIMIT`, default 30/min). Every request fans out to several upstream calls, so the throttle protects the shared free services as well as the server.

**Security posture**

- No database, no user data and no authentication.
- Secrets come from the environment only; `DJANGO_SECRET_KEY` is required unless debug is on.
- CORS is limited to configured origins.
- `SECURE_PROXY_SSL_HEADER` is set for TLS-terminating hosts.
- The containers run as a non-root user.
- Request bodies are bounded: at most 3 routes of at most 20,000 points, and coordinates are range-checked.

## 10. Configuration

Everything is set through environment variables; see `backend/config/settings.py` and `.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `DJANGO_SECRET_KEY` | required unless `DJANGO_DEBUG=1` | Django secret |
| `DJANGO_DEBUG` | `false` | Debug mode |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` | Host header allow-list |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | empty | For HTTPS hosts |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173` | Dev UI origin |
| `PLAN_RATE_LIMIT` | `30/min` | Throttle for plan and heatmap |
| `VALHALLA_URL` / `OSRM_URL` / `PHOTON_URL` | public instances | Swap in self-hosted providers |
| `OPEN_METEO_URL` / `OPEN_METEO_API_KEY` | free tier | A key switches to the customer API |
| `FRONTEND_DIST` | `../frontend/dist` | Built UI for WhiteNoise |
| `LOG_LEVEL` | `INFO` | `clearway` logger level |
| `WEB_PORT` (compose) | `8080` | Published port |

## 11. Testing and CI

**Backend: 144 tests** (`pytest`, `pytest-django`; about 99% line coverage of `trips/`, measured with `pytest --cov=trips`)

| File | What it pins down |
|---|---|
| `test_risk.py` | Every band edge for wind, rain and snow; both load rules, including "over" being strict; the worst factor winning and every tied factor being named; and `floor(risk_index) == level` across a dense input grid |
| `test_hos.py` | Elapsed time for trips of various lengths, elapsed time never decreasing, break and rest placement, no stop at the destination, HOS off |
| `test_recommend.py` | Owned-mile summaries; each ranking criterion deciding in turn; No Travel worse than any amount of Severe; sub-mile differences not overriding time; the reason sentence for every criterion, including time savings and a full tie; the same ranking for every input order (the live case that exposed the old pairwise tolerance); the tolerance measured from the safest route within each miles group; `explain` refusing to describe a worse route as better |
| `test_planner.py` | Checkpoint spacing and the short-tail merge; owned miles covering the route exactly; ETAs following segment speeds and HOS; a full plan (providers mocked) recommending a safer route over a faster one |
| `test_weather.py` | Wind interpolation; the precipitation bucket for the hour being driven through; clamping outside the window; deduplicating snapped points and caching; rejecting trips beyond the forecast horizon |
| `test_routing.py` | Valhalla parsing (a polyline encoder builds the fixtures), the gross truck weight it is sent, and splitting via requests into legs; OSRM parsing, the 65 mph cap, the time fallback without annotations and road naming; joining legs; distinct "via" labels; filling to three routes with detours, rejecting slow detours, and the warning when fewer than three exist; the OSRM fallback and its warning; the no-route error |
| `test_heatmap.py` | Corridor points staying within the corridor and under the point cap; spacing growing in ×1.25 steps; one row per point and 49 hourly frames; `[lon, lat]` output; the load rule applied to the risk layer |
| `test_geocoding.py` | Place labels (house numbers, no repeated city); skipping nameless results; case-insensitive caching keyed on the limit |
| `test_http.py` | Network failure, rate limit (429), non-JSON and error bodies becoming `ProviderError`s with the provider's own message; the retry policy |
| `test_geometry.py` | Haversine and polyline decoding against reference values; interpolation and slicing; simplification; overlap and backtracking; destination-point round trip |
| `test_api.py` | Health; validated input reaching the planner, with HOS off unless requested; validation errors; provider errors mapped to 502/503 and no route to 422 on every endpoint; geocode results; heatmap coordinates converted from `[lon, lat]` |

**Frontend: 135 tests** (`vitest`; component tests use React Testing Library in jsdom)

| File | What it pins down |
|---|---|
| `track.test.ts` | Truck position before departure, while driving, during a stop, after arrival |
| `url.test.ts` | Deep links: a round trip, HOS on only when the link asks for it, and rejecting incomplete or invalid links |
| `style.test.ts` | Heatmap weight blending neighbouring hours and clamping; band edges on the colour-ramp stops; the GeoJSON built for the heatmap, routes, checkpoints and stops; heat radius scaling |
| `api.test.ts` | Request URLs and bodies; API errors, DRF field errors flattened to `origin.lat`-style keys, non-JSON bodies and network failures; aborts passed through |
| `departure.test.ts` | Departure slots: rounding now up to the next 15 minutes, the 10-day limit, today's and the last day's slots, keeping the clock time when the day changes |
| `format.test.ts`, `risk.test.ts` | Duration, mile and date formatting; weather codes; risk levels and the heat-layer scales |
| `TripForm.test.tsx` | The submitted request (UTC departure); blocking and focusing an invalid field; the load limit; load-rule chips, including "over" being strict; slider sync; swap; API field errors; the busy button |
| `DepartureField.test.tsx` | Only today to 10 days ahead offered; today's times start at the next slot; picking a time or a day; a passed time moved up; Leave now; Escape, outside click and focus return; arrow keys in the time list |
| `PlaceInput.test.tsx` | Search after two characters and debounced; picking with the keyboard or mouse; Escape; no results; a search failure; clearing on edit; adopting outside values |
| `Timeline.test.tsx` | Every slider key and its clamping; dragging; play, layer and heatmap toggles; forecast offset, truck status and legend |
| `RouteCard.test.tsx` | Card label, rank, figures and miles per level; the checkpoint list, HOS stop placement and the selected row |
| `Panels.test.tsx`, `States.test.tsx` | Recommendation reasons and warnings; risk strip description and widths; checkpoint detail and its navigation; the segmented control's keyboard support; loading, error, empty and legend states |

`App.tsx` and `MapView.tsx` have no automated tests: they need a real browser with WebGL, which jsdom does not provide. A browser end-to-end suite (for example Playwright) would be the next step for them.

**CI** (`.github/workflows/ci.yml`) runs on every push:

| Job | Steps |
|---|---|
| backend | `ruff check`, `ruff format --check`, `pytest` |
| frontend | `bun install`, `typecheck`, `oxlint`, `vitest`, `vite build` |

The tests never call the real providers: provider responses are hand-built fixtures or mocks. Live behaviour was checked by hand on Chicago → Denver, Dallas → Houston, Minneapolis → Billings, and New York → Los Angeles (the OSRM fallback).

## 12. Decisions and trade-offs

| Decision | Alternative | Reason |
|---|---|---|
| All rules computed on the server; UI only renders | Compute risk in the browser | One source of truth that is tested in Python; the UI can't drift from the rules. |
| Sustained wind is classified; gusts are shown only | Classify gusts | Gusts run well above sustained wind (27 mph sustained with 39.5 mph gusts at the checkpoint in [§6](#6-api-reference)). Applying the brief's thresholds to gusts would turn ordinary days Moderate or High. Changing this is one constant in `risk.py`. |
| No-Travel miles ranked above Severe | The brief's order exactly | The brief doesn't mention No Travel in the ranking; ranking it first is the only safe reading. |
| Tie tolerances in the ranking, measured from the safest route | Exact comparison, or pairwise tolerance | Stops sampling noise from overriding real time differences, while keeping the ranking independent of input order. |
| Owned-mile ownership by midpoints | Count checkpoints, or the interval × count | Miles sum exactly to the route length, and the trailing short segment is weighted correctly. |
| Detours through sideways via points | Show only what the router returns | Public routers rarely return 3 alternatives; the brief needs 3. The acceptance checks keep the detours realistic. |
| OSRM for *all* routes when falling back | Mix providers | Mixing truck and car time models would make the travel-time comparison unfair. |
| GPU-blended heatmap frames | Re-render on the CPU each frame | Smooth playback at display refresh rate with no main-thread work. |
| In-process cache, one worker with threads | Redis | No extra service to run for an assessment; the path to Redis is a settings change. |
| No database | Postgres for trip history | Nothing needs to persist; deep links carry the whole trip. |

## 13. Limitations and next steps

- **Shared public services.** Valhalla, OSRM, Photon and Open-Meteo are community or free tiers. Under load they rate-limit, and the UI says so. Production would self-host Valhalla (which also removes the 1,500 km cap) and use an Open-Meteo key.
- **Simplified HOS.** No 14-hour window, no 60/70-hour limits, and no choosing where to stop (for example at truck stops).
- **Point weather.** Each checkpoint reads the forecast at one point and one time. Precipitation between checkpoints is only covered through the owned-mile approximation; the 10-mile interval narrows that gap.
- **Scaling.** Moving the cache to Redis would allow several gunicorn workers or replicas; nothing else in the code is tied to one process.
- **Possible additions:** a departure-time sweep ("leave 3 hours later to avoid the Severe band"), truck restrictions from Valhalla shown on the map (height, weight and hazmat), and alerts when a planned trip's forecast changes.
