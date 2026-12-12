# Clearway — weather-aware truck routing

Clearway helps a truck driver pick the safest route. Enter an origin, destination, departure time and load weight; it builds three route options, samples the forecast at each checkpoint **at the hour the truck will actually be there**, classifies risk with the brief's wind/rain/snow and load rules, and recommends a route. A corridor heatmap with a 0–48 h slider shows how the weather moves while a truck marker drives the selected route.

**Live demo:** https://clearway-truck-routing.vercel.app

**Stack:** Django 5 + DRF (Poetry) · React 19 + TypeScript + Vite (Bun) · MapLibre GL · Motion · docker-compose

![Clearway planning Chicago to Denver](docs/screenshot.png)

**Documentation**

- [App walkthrough](docs/WALKTHROUGH.md): every screen, with annotated screenshots.
- [Architecture and technical design](docs/ARCHITECTURE.md): diagrams, request flow, algorithms, API contract, performance, testing and trade-offs.

---

## Run it

### docker compose (recommended)

```bash
cp .env.example .env          # optional: set DJANGO_SECRET_KEY
docker compose up --build     # → http://localhost:8080
```

`api` runs Django on gunicorn. `web` is nginx serving the built frontend, and it proxies `/api` to `api`.

### Local development

```bash
# API → http://127.0.0.1:8000
cd backend
poetry install
DJANGO_DEBUG=1 poetry run python manage.py runserver

# UI → http://127.0.0.1:5173 (proxies /api to :8000)
cd frontend
bun install
bun run dev
```

No API keys are needed. Every provider is free and keyless.

### Tests & checks

```bash
cd backend  && DJANGO_DEBUG=1 poetry run pytest && poetry run ruff check .
cd frontend && bun run typecheck && bun run lint && bun run test
```

CI (`.github/workflows/ci.yml`) runs all of these on every push.

### Single-container deploy

The root `Dockerfile` builds the UI with Bun and serves it from Django/WhiteNoise next to the API, so it runs on any one-service host (Render, Fly.io, Railway). Set `DJANGO_SECRET_KEY` and `DJANGO_ALLOWED_HOSTS` (on Render only the secret is needed: the app adds Render's `RENDER_EXTERNAL_HOSTNAME` itself). The host's `PORT` is respected, and `/api/health` is the health check.

### Vercel deploy (the hosted demo)

`vercel.json` builds the UI with Bun and serves it from Vercel's CDN, and sends every `/api/*` request to `api/index.py`, which runs the same Django app as one Python function (region `fra1`, near the routing and weather providers). Dependencies come from the root `requirements.txt`, exported from `backend/poetry.lock`. Settings: `DJANGO_SECRET_KEY`, plus `DJANGO_ALLOWED_HOSTS` for any extra domain (here `clearway-truck-routing.vercel.app`); the app adds Vercel's own deployment hostnames itself. Pushing to `main` redeploys.

---

## How it works

```
POST /api/plan ─┬─ routing.fetch_routes      Valhalla truck costing (OSRM fallback), padded to 3 routes
                ├─ planner.build_checkpoints every 10/25/50 mi → drive time → HOS-adjusted clock time
                ├─ weather.fetch_hourly      Open-Meteo, batched, deduped to a 0.05° grid, cached 30 min
                ├─ risk.assess               brief's thresholds + load rules
                └─ recommend.rank            No-Travel → Severe → High miles → avg risk → time
POST /api/heatmap ── corridor grid × 49 hourly frames (risk, wind, rain, snow)
GET  /api/geocode ── Photon (OpenStreetMap) place search
```

All decision logic is pure Python under [`backend/trips/services/`](backend/trips/services). The UI only renders it.

### Routes

- **Valhalla** (`truck` costing) is the primary router. It uses truck speeds and restrictions, and is passed the gross weight (35,000 lb tractor-trailer + load).
- Public routers return at most 1–2 alternatives. When fewer than 3 come back, Clearway asks for detours through via points offset sideways from the main route. A detour is kept only if it is:
  - under 80% overlapping any existing route,
  - free of backtracking (no out-and-back spurs),
  - no more than 1.5× the main route's drive time.
- The public Valhalla server caps a request at 1,500 km of straight-line distance between its locations. Longer trips use **OSRM** for every route, so all three share one time model. OSRM only has a car profile, so its speeds are capped at 65 mph per segment and the UI shows a warning.

### Checkpoints & ETAs

- Checkpoints sit at mile 0, N, 2N, … and the destination, where N is 10, 25 or 50. A tail shorter than 20% of N merges into the destination checkpoint.
- Drive time at each checkpoint is interpolated from per-segment router timings, not a constant speed.
- **Hours of service** (off by default, so ETAs are driving time as the brief describes; one toggle turns it on) converts drive time to clock time: a 30-minute break after 8 h of driving, and a 10-hour rest after each 11-hour shift. The 14-hour window and weekly limits are not modelled. Stops are listed in the checkpoint list and shown on the map.

### Weather at the ETA

- Open-Meteo hourly forecast, in mph and inches.
- **Wind:** sustained 10 m wind, linearly interpolated between the hours either side of the ETA. Gusts are shown for context but are not classified.
- **Rain / snow:** Open-Meteo's hourly values are totals for the *preceding* hour, so the checkpoint uses the bucket the truck is driving through. Rain is `rain + showers`; snow is `snowfall` depth.
- The whole trip must fit inside the forecast window, so departures are limited to the next 10 days.

### Risk rules

Thresholds come straight from the brief:

| Condition | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | <25 | 25–34 | 35–44 | 45–54 | ≥55 |
| Rain (in/h) | <0.10 | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | >1.00 |
| Snow (in/h) | <0.5 | 0.5–1.0 | 1.0–2.0 | 2.0–3.0 | >3.0 |

- **Band edges:** a band's lower bound is inclusive, so exactly 0.25 in/h is High. Rain and snow No Travel are strictly greater than the limit, as the table states (">1.00").
- **Load rules (wind only):**
  - 45–54 mph with a load over 30,000 lb → No Travel
  - 35–44 mph with a load over 40,000 lb → Severe
  - "Over" is strict: exactly 30,000 lb does not trigger the first rule.
- A checkpoint's level is the worst of its three factors. The detail card names which factor(s) set it and whether a load rule applied.

### Miles per level & recommendation

- Each checkpoint owns the stretch of road closer to it than to its neighbours, so owned miles add up exactly to the route length. The map colours the route line by these stretches.
- Routes are ranked lexicographically:
  1. **No-Travel miles** — added on top of the brief, because No Travel must never lose to Severe
  2. Severe miles
  3. High miles
  4. Average risk — distance-weighted mean of level scores 0–4
  5. Travel time — clock time including HOS stops
- Miles are compared to the nearest whole mile. Among routes with the same miles, any route within 0.05 average risk of the safest one counts as equally safe, so sampling noise can't outrank a real time saving. The tolerance is measured from the safest route rather than between pairs, so the result never depends on the order the routes arrive in.
- The recommendation card explains the deciding criterion against each other route, e.g. "0 Severe miles vs 42 on Route A."
- If even the best route crosses No-Travel conditions, a warning suggests delaying departure.

### Heatmap

- `/api/heatmap` lays a grid over the corridor (within ~50 km of any route) and returns 49 hourly frames of risk index, wind, rain and snow. The grid is capped at 450 points.
- Grid points are evenly spaced **on screen** in Web Mercator, so one GPU heatmap radius, tied to the grid spacing, gives a continuous field at any zoom.
- **Smooth slider:** the slider is fractional. The heatmap weight expression blends hour ⌊h⌋ and ⌈h⌉ on the GPU, so dragging or playing animates continuously without re-uploading data.
- **Measured:** playback ran at the display refresh rate (109 fps on a 120 Hz screen) with zero long tasks.
- **One colour language:** each layer's values are normalised so the brief's band edges land at 0.25 / 0.5 / 0.75 / 1.0, the same stops as the colour ramp. Yellow always means the Moderate band, whether you're looking at risk, wind, rain or snow.
- **Consistency guarantee:** the continuous risk index always has the checkpoint's level as its integer part (checked across a dense grid of inputs in `test_risk.py`), so map colours and checkpoint badges always agree.

### Providers

| Purpose | Service | Notes |
|---|---|---|
| Routing | [Valhalla](https://valhalla1.openstreetmap.de) (FOSSGIS) | truck costing; 1,500 km request cap |
| Routing fallback | [OSRM demo](https://router.project-osrm.org) | car profile, capped to 65 mph |
| Weather | [Open-Meteo](https://open-meteo.com) | free tier ≈600 calls/min; set `OPEN_METEO_API_KEY` to lift limits |
| Geocoding | [Photon](https://photon.komoot.io) | OpenStreetMap data |
| Basemap | [OpenFreeMap](https://openfreemap.org) | dark vector style |

All URLs are overridable via environment variables (see [`config/settings.py`](backend/config/settings.py)).

---

## Limitations

- **Shared public services.** The free routing, geocoding and weather APIs are shared and rate-limited. Under heavy use, Open-Meteo can return 429s; the UI says so and offers a retry.
- **Wind metric.** Risk uses sustained wind, not gusts. Gusts run well above sustained speeds, so applying the brief's thresholds to gusts would mark ordinary days as Moderate. The metric is one constant in `risk.py` if you want to change it.
- **In-process cache.** The forecast cache lives in memory, so gunicorn runs one worker with 8 threads to keep it shared. Scaling out would mean adding Redis.
