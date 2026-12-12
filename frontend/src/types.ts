/** Mirrors the Django API payloads (backend/trips/services/planner.py & heatmap.py). */

export type RiskKey = 'low' | 'moderate' | 'high' | 'severe' | 'no_travel'
export type LngLat = [number, number]

export interface Place {
  label: string
  lat: number
  lon: number
}

export interface GeocodeResult {
  name: string
  detail: string
  lat: number
  lon: number
}

export interface CheckpointWeather {
  wind_mph: number
  gust_mph: number
  rain_in_hr: number
  snow_in_hr: number
  temp_f: number
  weather_code: number
}

export interface CheckpointRisk {
  level: RiskKey
  score: number
  wind: RiskKey
  rain: RiskKey
  snow: RiskKey
  drivers: string[]
  load_rule: string | null
}

export interface Checkpoint {
  index: number
  mile: number
  lon: number
  lat: number
  eta: string
  elapsed_s: number
  weather: CheckpointWeather
  risk: CheckpointRisk
}

export interface RiskSegment {
  level: RiskKey
  start_mi: number
  end_mi: number
  coordinates: LngLat[]
}

export interface Stop {
  kind: 'break' | 'rest'
  elapsed_s: number
  duration_s: number
  lon: number
  lat: number
}

export interface RouteSummary {
  miles_by_level: Record<RiskKey, number>
  avg_risk: number
  max_level: RiskKey
}

export interface RouteOption {
  id: string
  name: string
  via: string
  provider: 'valhalla' | 'osrm'
  distance_mi: number
  drive_s: number
  elapsed_s: number
  arrival: string
  rank: number
  geometry: LngLat[]
  segments: RiskSegment[]
  checkpoints: Checkpoint[]
  stops: Stop[]
  /** [elapsed_s, lon, lat] samples, sorted by time. */
  track: [number, number, number][]
  summary: RouteSummary
}

export interface PlanResponse {
  departure: string
  load_lbs: number
  interval_miles: 10 | 25 | 50
  hos_enabled: boolean
  origin: Place
  destination: Place
  routes: RouteOption[]
  recommendation: { route_id: string; ranking: string[]; reasons: string[] }
  warnings: string[]
}

export interface HeatmapResponse {
  base_time: string
  hours: number
  spacing_deg: number
  points: LngLat[]
  risk: number[][]
  wind_mph: number[][]
  rain_in_hr: number[][]
  snow_in_hr: number[][]
}

export type HeatLayer = 'risk' | 'wind' | 'rain' | 'snow'

export interface TripRequest {
  origin: Place
  destination: Place
  departure: string
  load_lbs: number
  interval_miles: 10 | 25 | 50
  hos: boolean
}
