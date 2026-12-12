import { CaretLeft, CaretRight, Drop, Scales, Snowflake, Thermometer, Wind, X } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { describeWeather, formatClock, formatDuration } from '../lib/format'
import { RISK } from '../lib/risk'
import type { Checkpoint, RiskKey } from '../types'
import { RiskBadge } from './RouteCard'

interface Props {
  checkpoint: Checkpoint
  count: number
  onClose: () => void
  onStep: (delta: number) => void
}

function Factor({ icon, label, value, unit, level }: { icon: React.ReactNode; label: string; value: string; unit: string; level?: RiskKey }) {
  return (
    <div className="wx">
      <div className="wx__label">
        <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          {icon} {label}
        </span>
        {level && <RiskBadge level={level} />}
      </div>
      <div className="wx__value">
        {value} <span className="wx__unit">{unit}</span>
      </div>
    </div>
  )
}

export function CheckpointDetail({ checkpoint: cp, count, onClose, onStep }: Props) {
  const meta = RISK[cp.risk.level]
  const wx = cp.weather
  return (
    <motion.aside
      className="detail"
      aria-label={`Checkpoint at mile ${Math.round(cp.mile)}`}
      initial={{ opacity: 0, x: 24, scale: 0.98 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 16, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', stiffness: 420, damping: 36 }}
    >
      <div className="detail__head">
        <div className="detail__title">
          <div className="detail__mile">
            Checkpoint {cp.index + 1}/{count} · mile {cp.mile.toFixed(0)}
          </div>
          <div className="detail__eta">ETA {formatClock(cp.eta)}</div>
          <div className="field__hint">{formatDuration(cp.elapsed_s)} after departure</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close checkpoint details">
          <X size={16} />
        </button>
      </div>
      <motion.div className="detail__body" key={`${cp.index}`} initial={{ opacity: 0.4 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
        <div className="detail__level" style={{ borderColor: meta.color, background: `${meta.color}1f` }}>
          <span className="risk-dot" style={{ background: meta.color, width: 12, height: 12 }} />
          <div>
            <div className="detail__level-name">{meta.label} risk</div>
            <div className="detail__drivers">
              {cp.risk.drivers.length ? `Driven by ${cp.risk.drivers.join(', ')}` : `${describeWeather(wx.weather_code)} — all factors below thresholds`}
            </div>
          </div>
        </div>
        <div className="wx-grid">
          <Factor icon={<Wind size={12} />} label="Wind" value={wx.wind_mph.toFixed(0)} unit={`mph · gust ${wx.gust_mph.toFixed(0)}`} level={cp.risk.wind} />
          <Factor icon={<Drop size={12} />} label="Rain" value={wx.rain_in_hr.toFixed(2)} unit="in/h" level={cp.risk.rain} />
          <Factor icon={<Snowflake size={12} />} label="Snow" value={wx.snow_in_hr.toFixed(2)} unit="in/h" level={cp.risk.snow} />
          <Factor icon={<Thermometer size={12} />} label="Temp" value={wx.temp_f.toFixed(0)} unit={`°F · ${describeWeather(wx.weather_code)}`} />
        </div>
        {cp.risk.load_rule && (
          <div className="detail__rule">
            <Scales size={14} weight="fill" /> Load rule applied: {cp.risk.load_rule}
          </div>
        )}
        <div className="detail__nav">
          <button type="button" className="btn btn--ghost" onClick={() => onStep(-1)} disabled={cp.index === 0}>
            <CaretLeft size={14} /> Previous
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => onStep(1)} disabled={cp.index === count - 1}>
            Next <CaretRight size={14} />
          </button>
        </div>
      </motion.div>
    </motion.aside>
  )
}
