import { MapPin, MagnifyingGlass } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { geocode } from '../lib/api'
import type { GeocodeResult, Place } from '../types'

interface Props {
  label: string
  value: Place | null
  onChange: (place: Place | null) => void
  placeholder: string
  icon: ReactNode
  error?: string
}

const DEBOUNCE_MS = 250

/** Accessible autocomplete combobox backed by /api/geocode. */
export function PlaceInput({ label, value, onChange, placeholder, icon, error }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const [text, setText] = useState(value?.label ?? '')
  const [syncedValue, setSyncedValue] = useState(value)
  const [query, setQuery] = useState('') // what the user typed; '' until they type
  const [results, setResults] = useState<GeocodeResult[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Adopt values set from outside (swap button, deep link) without an effect.
  if (value !== syncedValue) {
    setSyncedValue(value)
    if (value) {
      setText(value.label)
      setQuery('')
    }
  }

  useEffect(() => {
    if (query.length < 2) return
    const timer = window.setTimeout(() => {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      geocode(query, ctrl.signal)
        .then((r) => {
          setResults(r)
          setActive(r.length ? 0 : -1)
          setSearchError(null)
          setOpen(true)
        })
        .catch((err: Error) => {
          if (err.name !== 'AbortError') setSearchError(err.message)
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false)
        })
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query])

  const onType = (next: string) => {
    setText(next)
    const q = next.trim()
    setQuery(q)
    setLoading(q.length >= 2)
    if (q.length < 2) {
      abortRef.current?.abort()
      setResults([])
    }
    if (value) onChange(null)
  }

  const choose = (r: GeocodeResult) => {
    const place = { label: r.detail ? `${r.name}, ${r.detail}` : r.name, lat: r.lat, lon: r.lon }
    onChange(place)
    setOpen(false)
    setResults([])
    setQuery('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault()
      setOpen(true)
      setActive((a) => (a + 1) % results.length)
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault()
      setActive((a) => (a - 1 + results.length) % results.length)
    } else if (e.key === 'Enter' && open && active >= 0 && results[active]) {
      e.preventDefault()
      choose(results[active])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  const showList = open && (results.length > 0 || (!loading && query.length >= 2))
  const errorText = error ?? searchError ?? undefined

  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="input-wrap">
        <span className="input-wrap__icon">{icon}</span>
        <input
          id={id}
          className="input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={Boolean(errorText)}
          aria-describedby={errorText ? `${id}-err` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={text}
          onChange={(e) => onType(e.target.value)}
          onFocus={() => results.length && setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
        />
        {loading && (
          <span className="input-wrap__trail">
            <span className="spinner" aria-hidden="true" />
            <span className="sr-only">Searching</span>
          </span>
        )}
        <AnimatePresence>
          {showList && (
            <motion.ul
              id={listId}
              role="listbox"
              className="listbox"
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {results.length === 0 ? (
                <li className="option option--empty">
                  <MagnifyingGlass size={16} /> No places found for “{query}”
                </li>
              ) : (
                results.map((r, i) => (
                  <li
                    key={`${r.lat},${r.lon},${i}`}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className="option"
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(r)}
                  >
                    <MapPin className="option__icon" size={16} weight="duotone" />
                    <span>
                      <div className="option__name">{r.name}</div>
                      {r.detail && <div className="option__detail">{r.detail}</div>}
                    </span>
                  </li>
                ))
              )}
            </motion.ul>
          )}
        </AnimatePresence>
      </div>
      {errorText && (
        <span id={`${id}-err`} className="field__error" role="alert">
          {errorText}
        </span>
      )}
    </div>
  )
}
