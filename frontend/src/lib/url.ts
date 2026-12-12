import type { TripRequest } from '../types'

/** Shareable trip links: the plan request is encoded in the query string. */
export function tripToQuery(t: TripRequest): string {
  const p = new URLSearchParams({
    o: t.origin.label,
    olat: t.origin.lat.toFixed(5),
    olon: t.origin.lon.toFixed(5),
    d: t.destination.label,
    dlat: t.destination.lat.toFixed(5),
    dlon: t.destination.lon.toFixed(5),
    dep: t.departure,
    load: String(t.load_lbs),
    int: String(t.interval_miles),
    hos: t.hos ? '1' : '0',
  })
  return `?${p}`
}

export function tripFromQuery(search: string): TripRequest | null {
  const p = new URLSearchParams(search)
  const num = (k: string) => Number(p.get(k))
  const required = ['o', 'olat', 'olon', 'd', 'dlat', 'dlon', 'dep', 'load', 'int']
  if (!required.every((k) => p.has(k))) return null
  const interval = num('int')
  if (![10, 25, 50].includes(interval)) return null
  const values = [num('olat'), num('olon'), num('dlat'), num('dlon'), num('load')]
  if (values.some((v) => !Number.isFinite(v))) return null
  if (Number.isNaN(Date.parse(p.get('dep')!))) return null
  return {
    origin: { label: p.get('o')!, lat: num('olat'), lon: num('olon') },
    destination: { label: p.get('d')!, lat: num('dlat'), lon: num('dlon') },
    departure: p.get('dep')!,
    load_lbs: num('load'),
    interval_miles: interval as 10 | 25 | 50,
    hos: p.get('hos') !== '0',
  }
}
