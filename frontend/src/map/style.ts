import type { FeatureCollection } from 'geojson'
import type { DataDrivenPropertyValueSpecification, ExpressionSpecification } from 'maplibre-gl'
import { HEAT_LAYERS, RISK_LEVELS } from '../lib/risk'
import type { HeatLayer, HeatmapResponse, PlanResponse, RouteOption } from '../types'

export const BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/dark'

export const riskColor: ExpressionSpecification = [
  'match',
  ['get', 'level'],
  ...RISK_LEVELS.flatMap((r) => [r.key, r.color]),
  '#94a3b8',
] as unknown as ExpressionSpecification

/** Heatmap colour ramp; stops at 0.25/0.5/0.75/1 match the risk band edges (see lib/risk). */
export const heatColor: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['heatmap-density'],
  0, 'rgba(34,197,94,0)',
  0.06, 'rgba(34,197,94,0)',
  0.16, 'rgba(34,197,94,0.30)',
  0.25, 'rgba(234,179,8,0.50)',
  0.5, 'rgba(249,115,22,0.62)',
  0.75, 'rgba(239,68,68,0.72)',
  1, 'rgba(217,70,239,0.80)',
]

/** Weight at fractional hour `hour`: lerp the two neighbouring hourly values, then normalise. */
export function heatWeight(layer: HeatLayer, hour: number, maxHour: number): DataDrivenPropertyValueSpecification<number> {
  const { prop, stops } = HEAT_LAYERS[layer]
  const h0 = Math.max(0, Math.min(maxHour, Math.floor(hour)))
  const h1 = Math.min(maxHour, h0 + 1)
  const f = Math.max(0, Math.min(1, hour - h0))
  const value: ExpressionSpecification = [
    '+',
    ['*', ['to-number', ['get', `${prop}${h0}`], 0], 1 - f],
    ['*', ['to-number', ['get', `${prop}${h1}`], 0], f],
  ]
  return ['interpolate', ['linear'], value, ...stops.flat()] as unknown as ExpressionSpecification
}

/**
 * Radius tied to grid spacing so the field looks continuous at every zoom. Grid points are
 * evenly spaced on screen in Web Mercator, `spacing_deg` of longitude apart.
 * MapLibre's kernel integrates to ≈0.2785·(r/s)² over a uniform grid, so with r = 1.6·s an
 * intensity of 1/0.713 ≈ 1.4 makes density ≈ weight inside the corridor.
 */
export const HEAT_RADIUS_FACTOR = 1.6
export const HEAT_INTENSITY = 1.4

export function heatRadius(spacingDeg: number): ExpressionSpecification {
  const pxAtZ0 = (spacingDeg / 360) * 512 * HEAT_RADIUS_FACTOR
  return ['interpolate', ['exponential', 2], ['zoom'], 0, pxAtZ0, 12, pxAtZ0 * 4096]
}

export function heatFeatures(heat: HeatmapResponse): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: heat.points.map((coordinates, i) => {
      const properties: Record<string, number> = {}
      for (let h = 0; h <= heat.hours; h++) {
        properties[`r${h}`] = heat.risk[i][h]
        properties[`w${h}`] = heat.wind_mph[i][h]
        properties[`p${h}`] = heat.rain_in_hr[i][h]
        properties[`s${h}`] = heat.snow_in_hr[i][h]
      }
      return { type: 'Feature', geometry: { type: 'Point', coordinates }, properties }
    }),
  }
}

export function routeFeatures(plan: PlanResponse | null): FeatureCollection {
  if (!plan) return { type: 'FeatureCollection', features: [] }
  return {
    type: 'FeatureCollection',
    features: plan.routes.flatMap((route) =>
      route.segments.map((seg) => ({
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: seg.coordinates },
        properties: { route: route.id, level: seg.level },
      })),
    ),
  }
}

export function checkpointFeatures(route: RouteOption | undefined): FeatureCollection {
  if (!route) return { type: 'FeatureCollection', features: [] }
  return {
    type: 'FeatureCollection',
    features: route.checkpoints.map((cp) => ({
      type: 'Feature',
      id: cp.index,
      geometry: { type: 'Point', coordinates: [cp.lon, cp.lat] },
      properties: { index: cp.index, level: cp.risk.level, score: cp.risk.score },
    })),
  }
}

export function stopFeatures(route: RouteOption | undefined): FeatureCollection {
  if (!route) return { type: 'FeatureCollection', features: [] }
  return {
    type: 'FeatureCollection',
    features: route.stops.map((s) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: { kind: s.kind },
    })),
  }
}
