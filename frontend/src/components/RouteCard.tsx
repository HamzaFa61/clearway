import { Bed, Coffee, Drop, Snowflake, Star, Wind } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { Fragment, memo, useEffect, useMemo, useRef } from 'react'
import { formatClock, formatDuration, formatMiles } from '../lib/format'
import { RISK } from '../lib/risk'
import type { RiskKey, RouteOption, Stop } from '../types'
import { RiskStrip } from './RiskStrip'

interface Props {
  route: RouteOption
  recommended: boolean
  selected: boolean
  selectedCheckpoint: number | null
  index: number
  onSelect: (id: string) => void
  onCheckpoint: (index: number) => void
}

const SHOWN_LEVELS: RiskKey[] = ['no_travel', 'severe', 'high', 'moderate']

export function RiskBadge({ level }: { level: RiskKey }) {
  const meta = RISK[level]
  return (
    <span className="badge" style={{ background: meta.color }}>
      {meta.short}
    </span>
  )
}

function RouteCardImpl({ route, recommended, selected, selectedCheckpoint, index, onSelect, onCheckpoint }: Props) {
  const miles = route.summary.miles_by_level
  const breaks = route.stops.length
  const listRef = useRef<HTMLDivElement>(null)

  // Keep the selected checkpoint row visible when it changes from the map.
  useEffect(() => {
    if (!selected || selectedCheckpoint === null) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-cp="${selectedCheckpoint}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selected, selectedCheckpoint])

  return (
    <motion.article
      layout="position"
      className="route-card"
      data-selected={selected}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: 0.08 + index * 0.06, ease: [0.22, 1, 0.36, 1] }}
    >
      <button
        type="button"
        className="route-card__button"
        aria-pressed={selected}
        aria-label={`${route.name} via ${route.via}${recommended ? ', recommended' : ''}`}
        onClick={() => onSelect(route.id)}
      >
        <div className="route-card__head">
          <span className="route-letter">{route.id}</span>
          <div className="route-card__via">
            <div className="route-card__name">{route.name}</div>
            <div className="route-card__road" title={route.via}>
              via {route.via}
            </div>
          </div>
          {recommended ? (
            <span className="pill pill--best">
              <Star size={11} weight="fill" /> Recommended
            </span>
          ) : (
            <span className="pill pill--rank">#{route.rank}</span>
          )}
        </div>

        <div className="metrics">
          <div>
            <div className="metric__label">Arrive</div>
            <div className="metric__value">{formatClock(route.arrival)}</div>
          </div>
          <div>
            <div className="metric__label">Trip time</div>
            <div className="metric__value">{formatDuration(route.elapsed_s)}</div>
            <div className="metric__sub">
              {formatDuration(route.drive_s)} driving{breaks ? ` · ${breaks} stops` : ''}
            </div>
          </div>
          <div>
            <div className="metric__label">Distance</div>
            <div className="metric__value">{formatMiles(route.distance_mi)}</div>
            <div className="metric__sub">avg risk {route.summary.avg_risk.toFixed(2)}</div>
          </div>
        </div>

        <RiskStrip route={route} delay={0.15 + index * 0.06} />

        <div className="risk-miles">
          {SHOWN_LEVELS.filter((l) => miles[l] >= 0.5).map((l) => (
            <span key={l} className="risk-tag">
              <span className="risk-dot" style={{ background: RISK[l].color }} />
              {RISK[l].label} <strong>{Math.round(miles[l])} mi</strong>
            </span>
          ))}
          {SHOWN_LEVELS.every((l) => miles[l] < 0.5) && (
            <span className="risk-tag">
              <span className="risk-dot" style={{ background: RISK.low.color }} />
              Low risk the whole way
            </span>
          )}
        </div>
      </button>

      <AnimatePresence initial={false}>
        {selected && (
          <motion.div
            key="cps"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0, transition: { duration: 0.18 } }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            style={{ overflow: 'hidden' }}
          >
            <CheckpointList route={route} selected={selectedCheckpoint} onSelect={onCheckpoint} listRef={listRef} />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  )
}

export const RouteCard = memo(RouteCardImpl)

function CheckpointList({
  route,
  selected,
  onSelect,
  listRef,
}: {
  route: RouteOption
  selected: number | null
  onSelect: (i: number) => void
  listRef: React.RefObject<HTMLDivElement | null>
}) {
  // Interleave HOS stops before the first checkpoint reached after them.
  const stopsBefore = useMemo(() => {
    const groups = route.checkpoints.map(() => [] as Stop[])
    for (const stop of route.stops) {
      const i = route.checkpoints.findIndex((c) => c.elapsed_s > stop.elapsed_s)
      if (i >= 0) groups[i].push(stop)
    }
    return groups
  }, [route])
  return (
    <div className="cp-list" ref={listRef}>
      <ol className="cp-list__items" aria-label={`${route.name} checkpoints`}>
      {route.checkpoints.map((cp) => {
        const wx = cp.weather
        return (
          <Fragment key={cp.index}>
            {stopsBefore[cp.index].map((s) => (
              <li key={`s${s.elapsed_s}`} className="cp-row__stop">
                {s.kind === 'rest' ? <Bed size={14} /> : <Coffee size={14} />}
                {s.kind === 'rest' ? '10 h rest' : '30 min break'} · {formatClock(new Date(Date.parse(route.arrival) - (route.elapsed_s - s.elapsed_s) * 1000))}
              </li>
            ))}
            <li>
            <button
              type="button"
              className="cp-row"
              data-cp={cp.index}
              aria-current={selected === cp.index}
              onClick={() => onSelect(cp.index)}
            >
              <span className="cp-row__mile">mi {Math.round(cp.mile)}</span>
              <span className="cp-row__main">
                <span className="cp-row__eta">{formatClock(cp.eta)}</span>
                <span className="cp-row__wx">
                  <span>
                    <Wind size={11} /> {Math.round(wx.wind_mph)}
                  </span>
                  <span>
                    <Drop size={11} /> {wx.rain_in_hr.toFixed(2)}
                  </span>
                  <span>
                    <Snowflake size={11} /> {wx.snow_in_hr.toFixed(2)}
                  </span>
                </span>
              </span>
              <RiskBadge level={cp.risk.level} />
            </button>
            </li>
          </Fragment>
        )
      })}
      </ol>
    </div>
  )
}
