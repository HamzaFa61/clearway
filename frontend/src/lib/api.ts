import type { GeocodeResult, HeatmapResponse, PlanResponse, RouteOption, TripRequest } from '../types'

const BASE = import.meta.env.VITE_API_BASE ?? ''

export class ApiError extends Error {
  readonly status: number
  readonly fields: Record<string, string[]>

  constructor(message: string, status: number, fields: Record<string, string[]> = {}) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

function flattenErrors(body: unknown, prefix = ''): Record<string, string[]> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {}
  const out: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(body)) {
    const name = prefix ? `${prefix}.${key}` : key
    if (Array.isArray(value)) out[name] = value.map(String)
    else Object.assign(out, flattenErrors(value, name))
  }
  return out
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError('Network error — check your connection and try again.', 0)
  }
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const record = (body ?? {}) as Record<string, unknown>
    if (typeof record.error === 'string') throw new ApiError(record.error, res.status)
    const fields = flattenErrors(body)
    const first = Object.entries(fields)[0]
    const message = first ? `${first[0].replace(/_/g, ' ')}: ${first[1][0]}` : `Request failed (${res.status})`
    throw new ApiError(message, res.status, fields)
  }
  return body as T
}

export function geocode(q: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const params = new URLSearchParams({ q })
  return request<{ results: GeocodeResult[] }>(`/api/geocode?${params}`, { signal }).then(
    (r) => r.results,
  )
}

export function planTrip(trip: TripRequest, signal?: AbortSignal): Promise<PlanResponse> {
  return request('/api/plan', { method: 'POST', body: JSON.stringify(trip), signal })
}

export function fetchHeatmap(
  routes: RouteOption[],
  departure: string,
  loadLbs: number,
  signal?: AbortSignal,
): Promise<HeatmapResponse> {
  return request('/api/heatmap', {
    method: 'POST',
    body: JSON.stringify({
      routes: routes.map((r) => r.geometry),
      departure,
      load_lbs: loadLbs,
    }),
    signal,
  })
}
