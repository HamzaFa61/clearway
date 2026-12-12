import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, fetchHeatmap, geocode, planTrip } from '../api'
import { route } from '../../test/fixtures'
import type { TripRequest } from '../../types'

const trip: TripRequest = {
  origin: { label: 'Minneapolis', lat: 44.98, lon: -93.26 },
  destination: { label: 'Billings', lat: 45.78, lon: -108.5 },
  departure: '2026-12-12T11:00:00.000Z',
  load_lbs: 42_000,
  interval_miles: 25,
  hos: true,
}

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () =>
    typeof body === 'string'
      ? new Response(body, { status })
      : new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise
  } catch (err) {
    return err as ApiError
  }
  throw new Error('expected the request to fail')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('requests', () => {
  it('geocode encodes the query and unwraps the results', async () => {
    const results = [{ name: 'Billings', detail: 'Montana', lat: 45.78, lon: -108.5 }]
    const fetch = mockFetch(200, { results })
    expect(await geocode('St. Paul & Co')).toEqual(results)
    expect(fetch).toHaveBeenCalledWith('/api/geocode?q=St.+Paul+%26+Co', expect.anything())
  })

  it('planTrip posts the trip as JSON with the abort signal', async () => {
    const fetch = mockFetch(200, { routes: [] })
    const ctrl = new AbortController()
    await planTrip(trip, ctrl.signal)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/plan')
    expect(init.method).toBe('POST')
    expect(init.signal).toBe(ctrl.signal)
    expect(JSON.parse(init.body as string)).toEqual(trip)
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('fetchHeatmap sends only route geometries', async () => {
    const fetch = mockFetch(200, { hours: 48 })
    const r = route()
    await fetchHeatmap([r], trip.departure, 35_000)
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(JSON.parse(init.body as string)).toEqual({
      routes: [r.geometry],
      departure: trip.departure,
      load_lbs: 35_000,
    })
  })
})

describe('errors', () => {
  it('uses the API’s error message and status', async () => {
    mockFetch(503, { error: 'Open-Meteo — rate limited, try again shortly', provider: 'open-meteo' })
    const err = await rejection(planTrip(trip))
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(503)
    expect(err.message).toBe('Open-Meteo — rate limited, try again shortly')
    expect(err.fields).toEqual({})
  })

  it('flattens nested DRF field errors and leads with the first one', async () => {
    mockFetch(400, {
      load_lbs: ['Ensure this value is less than or equal to 80000.'],
      origin: { lat: ['Ensure this value is greater than or equal to -90.'] },
    })
    const err = await rejection(planTrip(trip))
    expect(err.status).toBe(400)
    expect(err.message).toBe('load lbs: Ensure this value is less than or equal to 80000.')
    expect(err.fields).toEqual({
      load_lbs: ['Ensure this value is less than or equal to 80000.'],
      'origin.lat': ['Ensure this value is greater than or equal to -90.'],
    })
  })

  it('falls back to the status code when the body is not JSON', async () => {
    mockFetch(500, '<html>Server Error</html>')
    const err = await rejection(planTrip(trip))
    expect(err.message).toBe('Request failed (500)')
    expect(err.status).toBe(500)
  })

  it('reports a network failure with status 0', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    const err = await rejection(geocode('Denver'))
    expect(err.status).toBe(0)
    expect(err.message).toMatch(/Network error/)
  })

  it('passes an abort through unchanged so callers can ignore it', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError')
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(abort)))
    await expect(geocode('Denver')).rejects.toBe(abort)
  })
})
