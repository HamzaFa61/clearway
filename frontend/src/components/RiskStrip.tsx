import { motion } from 'motion/react'
import { RISK } from '../lib/risk'
import type { RouteOption } from '../types'

/** Linear "where along the trip is the weather bad" bar, proportional to miles. */
export function RiskStrip({ route, delay = 0 }: { route: RouteOption; delay?: number }) {
  const total = route.distance_mi || 1
  const label = route.segments
    .filter((s) => s.level !== 'low')
    .map((s) => `${RISK[s.level].label} from mile ${Math.round(s.start_mi)} to ${Math.round(s.end_mi)}`)
    .join('; ')
  return (
    <div>
      <div
        className="risk-strip"
        role="img"
        aria-label={label ? `Risk along route: ${label}` : 'Low risk along the entire route'}
      >
        {route.segments.map((seg, i) => (
          <motion.span
            key={i}
            className="risk-strip__seg"
            style={{ width: `${((seg.end_mi - seg.start_mi) / total) * 100}%`, background: RISK[seg.level].color }}
            initial={{ scaleX: 0, opacity: 0 }}
            animate={{ scaleX: 1, opacity: 1 }}
            transition={{ duration: 0.45, delay: delay + (seg.start_mi / total) * 0.35, ease: [0.22, 1, 0.36, 1] }}
          />
        ))}
      </div>
      <div className="risk-strip__axis" aria-hidden="true">
        <span>0</span>
        <span>{Math.round(total / 2)}</span>
        <span>{Math.round(total)} mi</span>
      </div>
    </div>
  )
}
