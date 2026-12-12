// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TripDraft } from '../../lib/draft'
import type { TripRequest } from '../../types'
import { TripForm } from '../TripForm'

vi.mock('../../lib/api', () => ({ geocode: vi.fn(async () => []) }))

const draft: TripDraft = {
  origin: { label: 'Minneapolis, Minnesota', lat: 44.98, lon: -93.26 },
  destination: { label: 'Billings, Montana', lat: 45.78, lon: -108.5 },
  departureLocal: '2026-12-12T16:00',
  loadLbs: 42_000,
  interval: 25,
  hos: true,
}

function Harness({
  initial = draft,
  onSubmit = () => {},
  loading = false,
  fieldErrors = {},
}: {
  initial?: TripDraft
  onSubmit?: (r: TripRequest) => void
  loading?: boolean
  fieldErrors?: Record<string, string[]>
}) {
  const [value, setValue] = useState(initial)
  return (
    <TripForm draft={value} onDraftChange={setValue} onSubmit={onSubmit} loading={loading} fieldErrors={fieldErrors} />
  )
}

afterEach(cleanup)

const submitButton = () => screen.getByRole('button', { name: /plan safest route/i })
const chip = (text: RegExp) => screen.getByText(text).closest('.chip')!

describe('TripForm', () => {
  it('submits the trip with the departure converted to UTC', async () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    await userEvent.click(screen.getByRole('radio', { name: '50 mi' }))
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(submitButton())

    expect(onSubmit).toHaveBeenCalledWith({
      origin: draft.origin,
      destination: draft.destination,
      departure: new Date('2026-12-12T16:00').toISOString(),
      load_lbs: 42_000,
      interval_miles: 50,
      hos: false,
    })
  })

  it('blocks submission without an origin and focuses the invalid field', async () => {
    const onSubmit = vi.fn()
    render(<Harness initial={{ ...draft, origin: null }} onSubmit={onSubmit} />)
    expect(screen.queryByRole('alert')).toBeNull() // no error before the first attempt
    await userEvent.click(submitButton())

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Pick an origin from the suggestions.')
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Origin' }))
  })

  it('rejects a load above 80,000 lb', async () => {
    const onSubmit = vi.fn()
    render(<Harness initial={{ ...draft, loadLbs: 90_000 }} onSubmit={onSubmit} />)
    await userEvent.click(submitButton())
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/Load must be between 0 and 80,000 lb/)
  })

  it('lights only the load rules that apply to the load', () => {
    render(<Harness initial={{ ...draft, loadLbs: 35_000 }} />)
    expect(chip(/30k lb/).className).toContain('chip--on')
    expect(chip(/40k lb/).className).not.toContain('chip--on')
  })

  it('treats "over" as strict at exactly 30,000 lb', () => {
    render(<Harness initial={{ ...draft, loadLbs: 30_000 }} />)
    expect(chip(/30k lb/).className).not.toContain('chip--on')
  })

  it('keeps the slider and the number field in sync', () => {
    render(<Harness />)
    fireEvent.change(screen.getByRole('slider', { name: /load weight slider/i }), { target: { value: '45000' } })
    expect((screen.getByRole('spinbutton', { name: /load weight/i }) as HTMLInputElement).value).toBe('45000')
    expect(chip(/40k lb/).className).toContain('chip--on')
  })

  it('swaps origin and destination', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /swap origin and destination/i }))
    expect((screen.getByRole('combobox', { name: 'Origin' }) as HTMLInputElement).value).toBe('Billings, Montana')
    expect((screen.getByRole('combobox', { name: 'Destination' }) as HTMLInputElement).value).toBe(
      'Minneapolis, Minnesota',
    )
  })

  it('shows a field error returned by the API next to its field', () => {
    render(<Harness fieldErrors={{ departure: ['Departure is in the past.'] }} />)
    expect(screen.getByRole('alert').textContent).toBe('Departure is in the past.')
    expect(screen.getByLabelText('Departure').getAttribute('aria-invalid')).toBe('true')
  })

  it('disables the button while a plan is running', () => {
    render(<Harness loading />)
    const button = screen.getByRole('button', { name: /analyzing routes/i }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
  })
})
