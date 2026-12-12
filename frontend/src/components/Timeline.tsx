import { CloudRain, Eye, EyeSlash, Pause, Play, Snowflake, Truck, Warning, Wind } from '@phosphor-icons/react'
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { formatClock } from '../lib/format'
import { HEAT_BAND_LABELS } from '../lib/risk'
import type { HeatLayer } from '../types'
import { Segmented } from './Segmented'

export const MAX_HOUR = 48
const HOURS_PER_SECOND = 3 // 48 h plays in 16 s

interface Props {
  baseTimeMs: number
  hour: number
  onHour: (h: number) => void
  playing: boolean
  onPlaying: (p: boolean) => void
  layer: HeatLayer
  onLayer: (l: HeatLayer) => void
  heatVisible: boolean
  onHeatVisible: (v: boolean) => void
  heatStatus: 'idle' | 'loading' | 'ready' | 'error'
  /** Selected route's trip window in slider hours, for the amber band. */
  tripWindow: [number, number] | null
  truckStatus: string | null
  disabled: boolean
}

const clamp = (h: number) => Math.max(0, Math.min(MAX_HOUR, h))

export function Timeline(props: Props) {
  const { hour, onHour, playing, onPlaying, baseTimeMs, disabled } = props
  const hourRef = useRef(hour)
  useLayoutEffect(() => {
    hourRef.current = hour
  }, [hour])

  // rAF playback: advances fractional hours so the heatmap blends smoothly between frames.
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    if (hourRef.current >= MAX_HOUR) onHour(0)
    const tick = (now: number) => {
      const next = hourRef.current + ((now - last) / 1000) * HOURS_PER_SECOND
      last = now
      if (next >= MAX_HOUR) {
        onHour(MAX_HOUR)
        onPlaying(false)
        return
      }
      onHour(next)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, onHour, onPlaying])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const steps: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 6, PageDown: -6 }
    if (e.key in steps) {
      e.preventDefault()
      onPlaying(false)
      onHour(clamp(Math.round(hour) + steps[e.key]))
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      onPlaying(false)
      onHour(e.key === 'Home' ? 0 : MAX_HOUR)
    }
  }

  const pct = (h: number) => `${(clamp(h) / MAX_HOUR) * 100}%`
  const at = new Date(baseTimeMs + hour * 3600_000)
  const labels = HEAT_BAND_LABELS[props.layer]

  return (
    <section className="timeline" aria-label="Forecast timeline">
      <div className="timeline__top">
        <button
          type="button"
          className="play-btn"
          onClick={() => onPlaying(!playing)}
          disabled={disabled}
          aria-label={playing ? 'Pause forecast animation' : 'Play forecast animation'}
        >
          {playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}
        </button>
        <div className="timeline__time" aria-live="off">
          <div className="timeline__clock">{formatClock(at)}</div>
          <div className="timeline__offset">
            +{Math.floor(hour)}h forecast
            {props.heatStatus === 'loading' && ' · loading weather grid…'}
            {props.heatStatus === 'error' && (
              <>
                {' '}
                · <Warning size={11} weight="fill" /> heatmap unavailable
              </>
            )}
          </div>
        </div>
        <Segmented
          className="layer-switch"
          label="Heatmap layer"
          value={props.layer}
          onChange={props.onLayer}
          options={[
            { value: 'risk', label: <>Risk</> },
            { value: 'wind', label: <><Wind size={14} /> Wind</>, ariaLabel: 'Wind' },
            { value: 'rain', label: <><CloudRain size={14} /> Rain</>, ariaLabel: 'Rain' },
            { value: 'snow', label: <><Snowflake size={14} /> Snow</>, ariaLabel: 'Snow' },
          ]}
        />
        <button
          type="button"
          className="icon-btn"
          onClick={() => props.onHeatVisible(!props.heatVisible)}
          aria-pressed={props.heatVisible}
          aria-label={props.heatVisible ? 'Hide heatmap' : 'Show heatmap'}
        >
          {props.heatVisible ? <Eye size={18} /> : <EyeSlash size={18} />}
        </button>
      </div>

      <div className="slider">
        <div className="slider__track">
          {props.tripWindow && (
            <div
              className="slider__trip"
              style={{ left: pct(props.tripWindow[0]), width: `calc(${pct(props.tripWindow[1])} - ${pct(props.tripWindow[0])})` }}
            />
          )}
          <div className="slider__fill" style={{ transform: `scaleX(${clamp(hour) / MAX_HOUR})` }} />
        </div>
        <input
          className="slider__input"
          type="range"
          min={0}
          max={MAX_HOUR}
          step="any"
          value={hour}
          disabled={disabled}
          onChange={(e) => {
            onPlaying(false)
            onHour(e.target.valueAsNumber)
          }}
          onKeyDown={onKeyDown}
          aria-label="Forecast hour"
          aria-valuetext={`${Math.floor(hour)} hours after departure, ${formatClock(at)}`}
        />
        <div className="slider__thumb" style={{ left: pct(hour) }} />
        <div className="slider__ticks" aria-hidden="true">
          {[0, 12, 24, 36, 48].map((h) => (
            <span key={h} className="slider__tick" style={{ left: pct(h) }}>
              {h === 0 ? 'Depart' : `+${h}h`}
            </span>
          ))}
        </div>
      </div>

      <div className="timeline__foot">
        <span className="truck-status">
          {props.truckStatus && (
            <>
              <Truck size={14} weight="fill" /> {props.truckStatus}
            </>
          )}
        </span>
        <div className="heat-legend" aria-label={`Heatmap scale: ${labels.join(', ')}`}>
          <div>
            <div className="heat-legend__bar" />
            <div className="heat-legend__labels">
              <span>{labels[0]}</span>
              <span>{labels[2]}</span>
              <span>{labels[4]}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
