import { describe, expect, it } from 'vitest'
import { truckAt, type TrackSample } from '../track'

const track: TrackSample[] = [
  [0, -100, 40],
  [3600, -99, 40],
  [7200, -99, 40], // stopped for an hour (HOS break)
  [10800, -98, 41],
]

describe('truckAt', () => {
  it('is at the origin before departure', () => {
    expect(truckAt(track, -50)).toEqual({ phase: 'before', position: [-100, 40] })
  })

  it('interpolates while driving', () => {
    const s = truckAt(track, 1800)
    expect(s.phase).toBe('driving')
    expect(s.position[0]).toBeCloseTo(-99.5)
  })

  it('stays put during a stop', () => {
    expect(truckAt(track, 5000)).toEqual({ phase: 'stopped', position: [-99, 40] })
  })

  it('reports arrival after the last sample', () => {
    expect(truckAt(track, 99999)).toEqual({ phase: 'arrived', position: [-98, 41] })
  })
})
