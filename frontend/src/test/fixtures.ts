import type { Checkpoint, PlanResponse, RouteOption } from '../types'

export function checkpoint(overrides: Partial<Checkpoint> = {}): Checkpoint {
  return {
    index: 0,
    mile: 0,
    lon: -93.26,
    lat: 44.98,
    eta: '2026-12-12T11:00:00Z',
    elapsed_s: 0,
    weather: { wind_mph: 12, gust_mph: 20, rain_in_hr: 0, snow_in_hr: 0, temp_f: 18, weather_code: 3 },
    risk: { level: 'low', score: 0, wind: 'low', rain: 'low', snow: 'low', drivers: [], load_rule: null },
    ...overrides,
  }
}

export function route(overrides: Partial<RouteOption> = {}): RouteOption {
  return {
    id: 'B',
    name: 'Route B',
    via: 'US 12 · I 94 West',
    provider: 'valhalla',
    distance_mi: 805,
    drive_s: 48_786,
    elapsed_s: 86_586,
    arrival: '2026-12-13T11:03:06Z',
    rank: 1,
    geometry: [
      [-93.26, 44.98],
      [-108.5, 45.78],
    ],
    segments: [
      { level: 'low', start_mi: 0, end_mi: 400, coordinates: [] },
      { level: 'moderate', start_mi: 400, end_mi: 550, coordinates: [] },
      { level: 'low', start_mi: 550, end_mi: 805, coordinates: [] },
    ],
    checkpoints: [checkpoint()],
    stops: [],
    track: [
      [0, -93.26, 44.98],
      [86_586, -108.5, 45.78],
    ],
    summary: {
      miles_by_level: { low: 655, moderate: 150, high: 0, severe: 0, no_travel: 0 },
      avg_risk: 0.186,
      max_level: 'moderate',
    },
    ...overrides,
  }
}

export function plan(overrides: Partial<PlanResponse> = {}): PlanResponse {
  return {
    departure: '2026-12-12T11:00:00Z',
    load_lbs: 42_000,
    interval_miles: 25,
    hos_enabled: true,
    origin: { label: 'Minneapolis', lat: 44.98, lon: -93.26 },
    destination: { label: 'Billings', lat: 45.78, lon: -108.5 },
    routes: [route(), route({ id: 'A', name: 'Route A', rank: 2 })],
    recommendation: {
      route_id: 'B',
      ranking: ['B', 'A'],
      reasons: ['Same Severe/High exposure as Route A but lower average risk (0.19 vs 0.24).'],
    },
    warnings: [],
    ...overrides,
  }
}
