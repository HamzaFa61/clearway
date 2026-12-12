import { CheckCircle, ShieldCheck, Warning } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { formatClock, formatDuration } from '../lib/format'
import type { PlanResponse } from '../types'

export function Recommendation({ plan }: { plan: PlanResponse }) {
  const best = plan.routes.find((r) => r.id === plan.recommendation.route_id)!
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {plan.warnings.map((w) => (
        <motion.div
          key={w}
          className="alert alert--warn"
          role="status"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <Warning className="alert__icon" size={16} weight="fill" />
          <span>{w}</span>
        </motion.div>
      ))}
      <motion.section
        className="reco"
        aria-labelledby="reco-title"
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="reco__eyebrow">
          <ShieldCheck size={14} weight="fill" /> Recommended
        </div>
        <h2 className="reco__title" id="reco-title">
          {best.name} · arrive {formatClock(best.arrival)}
        </h2>
        <ul className="reco__reasons">
          {plan.recommendation.reasons.map((r) => (
            <li key={r}>
              <CheckCircle size={14} weight="fill" />
              <span>{r}</span>
            </li>
          ))}
          {plan.recommendation.reasons.length === 0 && (
            <li>
              <CheckCircle size={14} weight="fill" />
              <span>Only route available · {formatDuration(best.elapsed_s)} trip.</span>
            </li>
          )}
        </ul>
      </motion.section>
    </div>
  )
}
