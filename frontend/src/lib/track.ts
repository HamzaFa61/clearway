import type { LngLat } from '../types'

export type TrackSample = [number, number, number] // [elapsed_s, lon, lat]

export type TruckState =
  | { phase: 'before'; position: LngLat }
  | { phase: 'driving' | 'stopped'; position: LngLat }
  | { phase: 'arrived'; position: LngLat }

/** Where the truck is `elapsed` seconds after departure (binary search + linear interp). */
export function truckAt(track: TrackSample[], elapsed: number): TruckState {
  const first = track[0]
  const last = track[track.length - 1]
  if (elapsed <= first[0]) return { phase: 'before', position: [first[1], first[2]] }
  if (elapsed >= last[0]) return { phase: 'arrived', position: [last[1], last[2]] }

  let lo = 0
  let hi = track.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (track[mid][0] <= elapsed) lo = mid
    else hi = mid
  }
  const a = track[lo]
  const b = track[hi]
  const span = b[0] - a[0]
  const f = span === 0 ? 0 : (elapsed - a[0]) / span
  const stationary = a[1] === b[1] && a[2] === b[2]
  return {
    phase: stationary ? 'stopped' : 'driving',
    position: [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f],
  }
}
