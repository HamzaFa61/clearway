import { CalendarBlank } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DayPicker } from 'react-day-picker'
import 'react-day-picker/style.css'
import { firstSlot, lastSlot, onDay, slotsFor, startOfDay, startOfMonth } from '../lib/departure'
import { localZone, toLocalInput } from '../lib/format'

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p
  }
  return null
}

interface Props {
  id: string
  /** `datetime-local` style value in the browser's zone, e.g. "2026-12-12T16:00". */
  value: string
  onChange: (value: string) => void
  invalid: boolean
}

/** Departure picker: a calendar and a list of times, limited to what the API accepts. */
export function DepartureField({ id, value, onChange, invalid }: Props) {
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const parsed = value ? new Date(value) : null
  const selected = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null
  const min = firstSlot(now)
  const max = lastSlot(now)
  const day = selected && selected >= startOfDay(min) && selected <= max ? selected : min
  const dayKey = day.toDateString()
  const slots = slotsFor(day, min, max)
  const selectedIndex = selected ? slots.findIndex((s) => s.getTime() === selected.getTime()) : -1
  const tabStop = Math.max(0, selectedIndex)

  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }

  // Close on a click outside; bring the popover into view and centre the chosen time when it opens.
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    // Show the whole picker if it fits; if it is taller than the scroll area (phones), show its top.
    const pop = popoverRef.current
    if (pop) {
      const scroller = scrollParent(pop)
      const tall = scroller !== null && pop.getBoundingClientRect().height + 24 > scroller.clientHeight
      pop.scrollIntoView?.({ block: tall ? 'start' : 'nearest' })
    }
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  useEffect(() => {
    const list = listRef.current
    const item = list?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (list && item) list.scrollTop = item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2
  }, [open, dayKey])

  const pick = (slot: Date) => {
    onChange(toLocalInput(slot))
    close(true)
  }

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const target =
      e.key === 'ArrowDown' ? current + 1 : e.key === 'ArrowUp' ? current - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : null
    if (target === null) return
    e.preventDefault()
    buttons[Math.max(0, Math.min(buttons.length - 1, target))]?.focus()
  }

  return (
    <div className="field" ref={rootRef}>
      <label className="field__label" htmlFor={id}>
        Departure
      </label>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="input date-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={invalid}
        onClick={() => {
          if (!open) setNow(new Date())
          setOpen(!open)
        }}
      >
        <CalendarBlank size={16} className="date-trigger__icon" aria-hidden="true" />
        <span className="date-trigger__text">{selected ? fullFmt.format(selected) : 'Choose a time'}</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            ref={popoverRef}
            className="date-popover"
            role="dialog"
            aria-label="Choose departure date and time"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                close(true)
              }
            }}
            onBlur={(e) => {
              if (!rootRef.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget) setOpen(false)
            }}
          >
            <div className="date-popover__body">
              <DayPicker
                mode="single"
                required
                selected={selected ?? undefined}
                onSelect={(d) => onChange(toLocalInput(onDay(d, selected, min, max)))}
                defaultMonth={day}
                startMonth={startOfMonth(min)}
                endMonth={startOfMonth(max)}
                disabled={[{ before: startOfDay(min) }, { after: startOfDay(max) }]}
                showOutsideDays
                autoFocus
              />
              <div className="time-list-wrap">
                <div className="time-list__label" id={`${id}-times`}>
                  {dayFmt.format(day)}
                </div>
                <div className="time-list" ref={listRef} role="group" aria-labelledby={`${id}-times`} onKeyDown={onListKey}>
                  {slots.map((slot, i) => (
                    <button
                      key={slot.getTime()}
                      type="button"
                      className="time-slot"
                      aria-pressed={i === selectedIndex}
                      tabIndex={i === tabStop ? 0 : -1}
                      onClick={() => pick(slot)}
                    >
                      {timeFmt.format(slot)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="date-popover__foot">
              <span>Times in your zone ({localZone()})</span>
              <span className="date-popover__actions">
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => pick(min)}>
                  Leave now
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => close(true)}>
                  Done
                </button>
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
