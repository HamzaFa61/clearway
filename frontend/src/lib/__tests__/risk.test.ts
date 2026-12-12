import { describe, expect, it } from 'vitest'
import type { HeatLayer } from '../../types'
import { HEAT_BAND_LABELS, HEAT_LAYERS, RISK, RISK_LEVELS } from '../risk'

describe('risk levels', () => {
  it('are ordered by score from Low to No Travel', () => {
    expect(RISK_LEVELS.map((r) => [r.key, r.score])).toEqual([
      ['low', 0],
      ['moderate', 1],
      ['high', 2],
      ['severe', 3],
      ['no_travel', 4],
    ])
  })

  it('are indexed by key with a text label for every colour', () => {
    for (const level of RISK_LEVELS) {
      expect(RISK[level.key]).toBe(level)
      expect(level.short).toMatch(/^[A-Z]+$/)
    }
    expect(new Set(RISK_LEVELS.map((r) => r.color)).size).toBe(RISK_LEVELS.length)
  })
})

describe('heat layer scales', () => {
  const layers = Object.keys(HEAT_LAYERS) as HeatLayer[]

  it.each(layers)('%s stops rise monotonically and end at 1', (layer) => {
    const stops = HEAT_LAYERS[layer].stops
    for (let i = 1; i < stops.length; i++) {
      expect(stops[i][0]).toBeGreaterThan(stops[i - 1][0])
      expect(stops[i][1]).toBeGreaterThan(stops[i - 1][1])
    }
    expect(stops.at(-1)![1]).toBe(1)
  })

  it('puts the brief’s rain and snow band edges on the colour-ramp stops', () => {
    expect(HEAT_LAYERS.rain.stops.slice(1)).toEqual([
      [0.1, 0.25],
      [0.25, 0.5],
      [0.5, 0.75],
      [1.0, 1],
    ])
    expect(HEAT_LAYERS.snow.stops.slice(1)).toEqual([
      [0.5, 0.25],
      [1, 0.5],
      [2, 0.75],
      [3, 1],
    ])
  })

  it.each(layers)('%s has a legend label for each of the five bands', (layer) => {
    expect(HEAT_BAND_LABELS[layer]).toHaveLength(5)
  })
})
