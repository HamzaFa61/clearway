import { describe, expect, it } from 'vitest'
import { HEAT_LAYERS } from '../lib/risk'
import { checkpoint, plan, route } from '../test/fixtures'
import type { HeatmapResponse } from '../types'
import {
  checkpointFeatures,
  HEAT_RADIUS_FACTOR,
  heatFeatures,
  heatRadius,
  heatWeight,
  routeFeatures,
  stopFeatures,
} from './style'

describe('heatWeight', () => {
  it('blends the two neighbouring hours', () => {
    const expr = heatWeight('wind', 6.25, 48) as unknown[]
    const value = expr[2] as unknown[]
    expect(value).toEqual([
      '+',
      ['*', ['to-number', ['get', 'w6'], 0], 0.75],
      ['*', ['to-number', ['get', 'w7'], 0], 0.25],
    ])
  })

  it('clamps to the last hour', () => {
    const value = (heatWeight('risk', 48, 48) as unknown[])[2] as unknown[]
    expect(JSON.stringify(value)).toContain('"r48"')
    expect(JSON.stringify(value)).not.toContain('"r49"')
  })

  it('maps band edges onto colour-ramp stops', () => {
    // The 25 / 35 / 45 / 55 mph thresholds must land on 0.25 / 0.5 / 0.75 / 1.
    expect(HEAT_LAYERS.wind.stops.slice(1)).toEqual([
      [25, 0.25],
      [35, 0.5],
      [45, 0.75],
      [55, 1],
    ])
  })
})

describe('GeoJSON builders', () => {
  const heat: HeatmapResponse = {
    base_time: '2026-12-12T11:00:00+00:00',
    hours: 1,
    spacing_deg: 0.15,
    points: [
      [-100, 40],
      [-99.85, 40],
    ],
    risk: [
      [0.5, 1.2],
      [0, 0],
    ],
    wind_mph: [
      [20, 28],
      [5, 6],
    ],
    rain_in_hr: [
      [0, 0.12],
      [0, 0],
    ],
    snow_in_hr: [
      [0, 0],
      [0.6, 0],
    ],
  }

  it('flattens every hour of every layer onto its grid point', () => {
    const fc = heatFeatures(heat)
    expect(fc.features).toHaveLength(2)
    expect(fc.features[0].geometry).toEqual({ type: 'Point', coordinates: [-100, 40] })
    expect(fc.features[0].properties).toEqual({ r0: 0.5, r1: 1.2, w0: 20, w1: 28, p0: 0, p1: 0.12, s0: 0, s1: 0 })
    expect(fc.features[1].properties!.s0).toBe(0.6)
  })

  it('draws each risk segment of each route as its own line', () => {
    const p = plan()
    const fc = routeFeatures(p)
    expect(fc.features).toHaveLength(p.routes.length * 3)
    expect(fc.features[1].properties).toEqual({ route: 'B', level: 'moderate' })
    expect(routeFeatures(null).features).toEqual([])
  })

  it('places checkpoints and HOS stops on the selected route', () => {
    const r = route({
      checkpoints: [checkpoint({ index: 4, lon: -101, lat: 46, risk: { ...checkpoint().risk, level: 'high', score: 2 } })],
      stops: [{ kind: 'rest', elapsed_s: 41_400, duration_s: 36_000, lon: -104, lat: 46.5 }],
    })
    const [cp] = checkpointFeatures(r).features
    expect(cp.id).toBe(4)
    expect(cp.geometry).toEqual({ type: 'Point', coordinates: [-101, 46] })
    expect(cp.properties).toEqual({ index: 4, level: 'high', score: 2 })
    expect(stopFeatures(r).features[0].properties).toEqual({ kind: 'rest' })
    expect(checkpointFeatures(undefined).features).toEqual([])
    expect(stopFeatures(undefined).features).toEqual([])
  })

  it('scales the heat radius with grid spacing and doubles it per zoom level', () => {
    const expr = heatRadius(0.15) as unknown[]
    const atZ0 = (0.15 / 360) * 512 * HEAT_RADIUS_FACTOR
    expect(expr.slice(3)).toEqual([0, atZ0, 12, atZ0 * 4096])
    expect((heatRadius(0.3) as unknown[])[4]).toBeCloseTo(atZ0 * 2)
  })
})
