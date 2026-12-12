import { ArrowClockwise, CheckCircle, CircleNotch, WarningOctagon } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { RISK_LEVELS } from '../lib/risk'

export function EmptyState() {
  const steps = [
    ['Three route options', 'from a truck-aware router, with sideways detours when needed.'],
    ['Weather at your ETA', 'sampled every 10, 25 or 50 miles at the hour the truck actually arrives.'],
    ['Risk-ranked', 'fewest Severe, then High miles, then average risk, then travel time.'],
  ]
  return (
    <div className="empty">
      {steps.map(([title, body], i) => (
        <motion.div
          key={title}
          className="step"
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.1 + i * 0.06 }}
        >
          <span className="step__num">{i + 1}</span>
          <span>
            <strong>{title}</strong> {body}
          </span>
        </motion.div>
      ))}
    </div>
  )
}

const PHASES = ['Finding three route options', 'Timing checkpoints with HOS breaks', 'Fetching forecasts at each ETA', 'Scoring risk & ranking routes']

/** Honest progress: phases advance on a timer only as a hint, and never claim completion. */
export function LoadingState() {
  const [phase, setPhase] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => setPhase((p) => Math.min(p + 1, PHASES.length - 1)), 1400)
    return () => window.clearInterval(t)
  }, [])
  return (
    <div aria-live="polite" aria-busy="true">
      <div className="loading-steps">
        {PHASES.map((label, i) => {
          const state = i < phase ? 'done' : i === phase ? 'active' : 'pending'
          return (
            <div key={label} className="loading-step" data-state={state}>
              {state === 'done' ? (
                <CheckCircle size={16} weight="fill" color="var(--risk-low)" />
              ) : state === 'active' ? (
                <CircleNotch size={16} className="spin" />
              ) : (
                <span style={{ width: 16, height: 16, borderRadius: 8, border: '1.5px solid var(--border-strong)' }} />
              )}
              {label}
            </div>
          )
        })}
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        <div className="skeleton" style={{ height: 96 }} />
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton" style={{ height: 150, animationDelay: `${i * 120}ms` }} />
        ))}
      </div>
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <motion.div className="alert alert--error" role="alert" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
      <WarningOctagon className="alert__icon" size={18} weight="fill" />
      <div>
        <strong>Couldn’t plan this trip.</strong>
        <div>{message}</div>
        <div className="alert__actions">
          <button type="button" className="btn btn--ghost" style={{ height: 34 }} onClick={onRetry}>
            <ArrowClockwise size={14} /> Try again
          </button>
        </div>
      </div>
    </motion.div>
  )
}

export function Legend() {
  return (
    <div className="legend" aria-label="Risk legend">
      <span className="legend__title">Route risk</span>
      {RISK_LEVELS.map((r) => (
        <span key={r.key} className="legend__row">
          <span className="legend__swatch" style={{ background: r.color }} />
          {r.label}
        </span>
      ))}
    </div>
  )
}
