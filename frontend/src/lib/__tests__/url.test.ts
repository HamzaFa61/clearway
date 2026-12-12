import { describe, expect, it } from 'vitest'
import type { TripRequest } from '../../types'
import { tripFromQuery, tripToQuery } from '../url'

const trip: TripRequest = {
  origin: { label: 'Chicago, IL', lat: 41.87, lon: -87.62 },
  destination: { label: 'Denver, CO', lat: 39.74, lon: -104.98 },
  departure: '2026-12-13T15:00:00.000Z',
  load_lbs: 42000,
  interval_miles: 25,
  hos: false,
}

describe('trip links', () => {
  it('round-trips a request', () => {
    expect(tripFromQuery(tripToQuery(trip))).toEqual(trip)
  })

  it('keeps HOS on only when the link asks for it', () => {
    expect(tripFromQuery(tripToQuery({ ...trip, hos: true }))!.hos).toBe(true)
    expect(tripFromQuery(tripToQuery(trip).replace('&hos=0', ''))!.hos).toBe(false)
  })

  it('rejects incomplete or invalid links', () => {
    expect(tripFromQuery('?o=Chicago')).toBeNull()
    expect(tripFromQuery(tripToQuery({ ...trip, interval_miles: 25 }).replace('int=25', 'int=15'))).toBeNull()
    expect(tripFromQuery(tripToQuery(trip).replace('olat=41.87000', 'olat=abc'))).toBeNull()
  })
})
