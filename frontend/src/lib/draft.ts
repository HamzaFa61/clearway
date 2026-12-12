import type { Place } from '../types'
import { nextHour, toLocalInput } from './format'

export interface TripDraft {
  origin: Place | null
  destination: Place | null
  departureLocal: string
  loadLbs: number
  interval: 10 | 25 | 50
  hos: boolean
}

export const DEFAULT_DRAFT: TripDraft = {
  origin: { label: 'Chicago, Illinois, United States', lat: 41.8756, lon: -87.6244 },
  destination: { label: 'Denver, Colorado, United States', lat: 39.7392, lon: -104.9849 },
  departureLocal: toLocalInput(nextHour()),
  loadLbs: 42_000,
  interval: 25,
  hos: false,
}
