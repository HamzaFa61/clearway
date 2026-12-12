import { motion } from 'motion/react'
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

interface Option<T> {
  value: T
  label: ReactNode
  ariaLabel?: string
}

interface Props<T> {
  label: string
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  className?: string
}

/** Radio group with a sliding thumb (shared-layout animation). Arrow keys move selection. */
export function Segmented<T extends string | number>({ label, value, options, onChange, className }: Props<T>) {
  const id = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  const onKey = (e: KeyboardEvent, index: number) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const next = (index + delta + options.length) % options.length
    onChange(options[next].value)
    refs.current[next]?.focus()
  }

  return (
    <div role="radiogroup" aria-label={label} className={`segmented ${className ?? ''}`}>
      {options.map((opt, i) => {
        const checked = opt.value === value
        return (
          <button
            key={String(opt.value)}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={opt.ariaLabel}
            tabIndex={checked ? 0 : -1}
            className="segmented__opt"
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {checked && (
              <motion.span
                layoutId={`thumb-${id}`}
                className="segmented__thumb"
                transition={{ type: 'spring', stiffness: 500, damping: 38 }}
              />
            )}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
