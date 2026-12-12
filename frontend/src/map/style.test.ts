import { describe, expect, it } from 'vitest'
import { HEAT_LAYERS } from '../lib/risk'
import { heatWeight } from './style'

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
