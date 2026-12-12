import type { HeatLayer, RiskKey } from '../types'

export interface RiskMeta {
  key: RiskKey
  label: string
  short: string
  score: number
  color: string
}

/** Single source of truth for risk colours (CSS vars mirror these in index.css). */
export const RISK_LEVELS: RiskMeta[] = [
  { key: 'low', label: 'Low', short: 'LOW', score: 0, color: '#22c55e' },
  { key: 'moderate', label: 'Moderate', short: 'MOD', score: 1, color: '#eab308' },
  { key: 'high', label: 'High', short: 'HIGH', score: 2, color: '#f97316' },
  { key: 'severe', label: 'Severe', short: 'SEV', score: 3, color: '#ef4444' },
  { key: 'no_travel', label: 'No Travel', short: 'STOP', score: 4, color: '#d946ef' },
]

export const RISK: Record<RiskKey, RiskMeta> = Object.fromEntries(
  RISK_LEVELS.map((r) => [r.key, r]),
) as Record<RiskKey, RiskMeta>

/**
 * Heatmap normalisation: each raw value is mapped onto 0–1 so that the band edges from the
 * risk table land exactly on 0.25 / 0.5 / 0.75 / 1.0 — the same stops as the colour ramp.
 * So "yellow" on the wind layer means the Moderate wind band, etc.
 */
export const HEAT_LAYERS: Record<
  HeatLayer,
  { label: string; unit: string; prop: string; stops: [number, number][] }
> = {
  risk: { label: 'Risk', unit: 'level', prop: 'r', stops: [[0, 0], [4, 1]] },
  wind: {
    label: 'Wind',
    unit: 'mph',
    prop: 'w',
    stops: [[10, 0], [25, 0.25], [35, 0.5], [45, 0.75], [55, 1]],
  },
  rain: {
    label: 'Rain',
    unit: 'in/h',
    prop: 'p',
    stops: [[0, 0], [0.1, 0.25], [0.25, 0.5], [0.5, 0.75], [1.0, 1]],
  },
  snow: {
    label: 'Snow',
    unit: 'in/h',
    prop: 's',
    stops: [[0, 0], [0.5, 0.25], [1, 0.5], [2, 0.75], [3, 1]],
  },
}

export const HEAT_BAND_LABELS: Record<HeatLayer, string[]> = {
  risk: ['Low', 'Moderate', 'High', 'Severe', 'No Travel'],
  wind: ['<25', '25', '35', '45', '55+'],
  rain: ['<0.10', '0.10', '0.25', '0.50', '1.0+'],
  snow: ['<0.5', '0.5', '1', '2', '3+'],
}
