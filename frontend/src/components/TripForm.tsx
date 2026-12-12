import { ArrowsDownUp, Circle, FlagCheckered, NavigationArrow, Warning } from '@phosphor-icons/react'
import { useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import type { TripDraft } from '../lib/draft'
import { formatNumber } from '../lib/format'
import type { TripRequest } from '../types'
import { PlaceInput } from './PlaceInput'
import { Segmented } from './Segmented'

interface Props {
  draft: TripDraft
  onDraftChange: (d: TripDraft) => void
  onSubmit: (req: TripRequest) => void
  loading: boolean
  fieldErrors: Record<string, string[]>
}

const MAX_LOAD = 80_000

export function TripForm({ draft, onDraftChange, onSubmit, loading, fieldErrors }: Props) {
  const [touched, setTouched] = useState(false)
  const set = <K extends keyof TripDraft>(key: K, value: TripDraft[K]) => onDraftChange({ ...draft, [key]: value })

  const errors: Record<string, string | undefined> = {
    origin: !draft.origin ? 'Pick an origin from the suggestions.' : fieldErrors['origin']?.[0],
    destination: !draft.destination
      ? 'Pick a destination from the suggestions.'
      : fieldErrors['destination']?.[0] ?? fieldErrors['non_field_errors']?.[0],
    departure: !draft.departureLocal ? 'Choose a departure time.' : fieldErrors['departure']?.[0],
    load:
      draft.loadLbs < 0 || draft.loadLbs > MAX_LOAD
        ? `Load must be between 0 and ${formatNumber(MAX_LOAD)} lb.`
        : fieldErrors['load_lbs']?.[0],
  }
  const clientInvalid = !draft.origin || !draft.destination || !draft.departureLocal || draft.loadLbs < 0 || draft.loadLbs > MAX_LOAD
  const show = (k: string) => (touched || fieldErrors[k] ? errors[k] : undefined)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    // Render the errors now, so the invalid field is marked before we look for it to focus.
    flushSync(() => setTouched(true))
    if (clientInvalid || !draft.origin || !draft.destination) {
      const first = document.querySelector<HTMLElement>('.form [aria-invalid="true"]')
      first?.focus()
      return
    }
    onSubmit({
      origin: draft.origin,
      destination: draft.destination,
      departure: new Date(draft.departureLocal).toISOString(),
      load_lbs: draft.loadLbs,
      interval_miles: draft.interval,
      hos: draft.hos,
    })
  }

  const over30 = draft.loadLbs > 30_000
  const over40 = draft.loadLbs > 40_000

  return (
    <form className="form" onSubmit={submit} noValidate aria-label="Plan a trip">
      <div className="places">
        <PlaceInput
          label="Origin"
          value={draft.origin}
          onChange={(p) => set('origin', p)}
          placeholder="City, address or terminal"
          icon={<Circle size={14} weight="bold" />}
          error={show('origin')}
        />
        <PlaceInput
          label="Destination"
          value={draft.destination}
          onChange={(p) => set('destination', p)}
          placeholder="City, address or terminal"
          icon={<FlagCheckered size={16} />}
          error={show('destination')}
        />
        <button
          type="button"
          className="swap-btn"
          aria-label="Swap origin and destination"
          onClick={() => onDraftChange({ ...draft, origin: draft.destination, destination: draft.origin })}
        >
          <ArrowsDownUp size={16} />
        </button>
      </div>

      <div className="row-2">
        <div className="field">
          <label className="field__label" htmlFor="departure">
            Departure
          </label>
          <input
            id="departure"
            className="input"
            type="datetime-local"
            value={draft.departureLocal}
            onChange={(e) => set('departureLocal', e.target.value)}
            aria-invalid={Boolean(show('departure'))}
            required
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="load">
            Load weight (lb)
          </label>
          <input
            id="load"
            className="input num"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_LOAD}
            step={500}
            value={Number.isFinite(draft.loadLbs) ? draft.loadLbs : ''}
            onChange={(e) => set('loadLbs', e.target.valueAsNumber)}
            aria-invalid={Boolean(show('load'))}
            aria-describedby="load-rules"
          />
        </div>
      </div>
      {show('departure') && <span className="field__error" role="alert">{show('departure')}</span>}
      {show('load') && <span className="field__error" role="alert">{show('load')}</span>}

      <div className="field">
        <input
          className="range"
          type="range"
          min={0}
          max={MAX_LOAD}
          step={1000}
          value={Number.isFinite(draft.loadLbs) ? draft.loadLbs : 0}
          onChange={(e) => set('loadLbs', e.target.valueAsNumber)}
          aria-label="Load weight slider"
        />
        <div className="load-rules" id="load-rules" aria-live="polite">
          <span className={`chip ${over30 ? 'chip--on' : ''}`}>
            {over30 && <Warning size={12} weight="fill" />} &gt;30k lb · 45–54 mph → No Travel
          </span>
          <span className={`chip ${over40 ? 'chip--on' : ''}`}>
            {over40 && <Warning size={12} weight="fill" />} &gt;40k lb · 35–44 mph → Severe
          </span>
        </div>
      </div>

      <div className="field">
        <span className="field__label" id="interval-label">
          Weather checkpoint every
        </span>
        <Segmented
          label="Weather checkpoint interval"
          value={draft.interval}
          onChange={(v) => set('interval', v)}
          options={[
            { value: 10, label: '10 mi' },
            { value: 25, label: '25 mi' },
            { value: 50, label: '50 mi' },
          ]}
        />
      </div>

      <label className="switch">
        <span className="switch__text">
          <span className="switch__title">Hours-of-service breaks</span>
          <span className="field__hint">30 min after 8 h driving, 10 h rest after 11 h</span>
        </span>
        <input type="checkbox" className="sr-only" checked={draft.hos} onChange={(e) => set('hos', e.target.checked)} />
        <span className="switch__track" aria-hidden="true">
          <span className="switch__thumb" />
        </span>
      </label>

      <button type="submit" className="btn btn--primary btn--block" disabled={loading} aria-busy={loading}>
        {loading ? <span className="spinner" aria-hidden="true" /> : <NavigationArrow size={18} weight="fill" />}
        {loading ? 'Analyzing routes…' : 'Plan safest route'}
      </button>
    </form>
  )
}
