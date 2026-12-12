// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DepartureField } from '../DepartureField'

// Only Date is faked, so user-event's own timers keep working.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 12, 16, 7)) // Sat 12 Dec 2026, 4:07 PM local
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function Harness({ initial = '2026-12-12T18:00', invalid = false }: { initial?: string; invalid?: boolean }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <DepartureField id="departure" value={value} onChange={setValue} invalid={invalid} />
      <output data-testid="value">{value}</output>
      <button type="button">Elsewhere</button>
    </>
  )
}

const trigger = () => screen.getByRole('button', { name: /departure/i })
const value = () => screen.getByTestId('value').textContent
const dialog = () => screen.queryByRole('dialog', { name: 'Choose departure date and time' })
const day = (label: RegExp) => within(dialog()!).getByRole('button', { name: label })
const timeButton = (label: RegExp) => within(dialog()!).getByRole('button', { name: label })

async function openPicker() {
  await userEvent.click(trigger())
  expect(dialog()).not.toBeNull()
}

describe('DepartureField', () => {
  it('shows the chosen departure on a labelled button', () => {
    render(<Harness />)
    expect(trigger().textContent).toMatch(/^Sat, Dec 12,? 6:00\sPM$/)
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
  })

  it('only offers days from today to 10 days ahead', async () => {
    render(<Harness />)
    await openPicker()
    expect((day(/December 11th/) as HTMLButtonElement).disabled).toBe(true)
    expect((day(/December 12th/) as HTMLButtonElement).disabled).toBe(false)
    expect((day(/December 22nd/) as HTMLButtonElement).disabled).toBe(false)
    expect((day(/December 23rd/) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lists today’s times from the next slot and marks the chosen one', async () => {
    render(<Harness />)
    await openPicker()
    const times = within(screen.getByRole('group')).getAllByRole('button')
    expect(times[0].textContent).toMatch(/^4:15\sPM$/)
    const chosen = times.filter((t) => t.getAttribute('aria-pressed') === 'true')
    expect(chosen.map((t) => t.textContent)).toEqual([expect.stringMatching(/^6:00\sPM$/)])
  })

  it('picking a time sets it, closes the picker and returns focus', async () => {
    render(<Harness />)
    await openPicker()
    await userEvent.click(timeButton(/^7:30\sPM$/))
    expect(value()).toBe('2026-12-12T19:30')
    await waitFor(() => expect(dialog()).toBeNull())
    expect(document.activeElement).toBe(trigger())
  })

  it('picking a day keeps the time and leaves the picker open', async () => {
    render(<Harness />)
    await openPicker()
    await userEvent.click(day(/December 14th/))
    expect(value()).toBe('2026-12-14T18:00')
    expect(dialog()).not.toBeNull()
    // A later day offers the whole day, from midnight.
    expect(within(screen.getByRole('group')).getAllByRole('button')).toHaveLength(96)
  })

  it('moves a time that has already passed today up to the next slot', async () => {
    render(<Harness initial="2026-12-14T09:00" />)
    await openPicker()
    await userEvent.click(day(/December 12th/))
    expect(value()).toBe('2026-12-12T16:15')
  })

  it('“Leave now” picks the next slot', async () => {
    render(<Harness />)
    await openPicker()
    await userEvent.click(within(dialog()!).getByRole('button', { name: 'Leave now' }))
    expect(value()).toBe('2026-12-12T16:15')
  })

  it('closes on Escape and returns focus to the field', async () => {
    render(<Harness />)
    await openPicker()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog()).toBeNull())
    expect(document.activeElement).toBe(trigger())
    expect(value()).toBe('2026-12-12T18:00')
  })

  it('closes on a click outside', async () => {
    render(<Harness />)
    await openPicker()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }))
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('moves between times with the arrow keys', async () => {
    render(<Harness />)
    await openPicker()
    const times = within(screen.getByRole('group')).getAllByRole('button')
    const chosen = times.findIndex((t) => t.getAttribute('aria-pressed') === 'true')
    expect(times.map((t) => t.tabIndex).filter((t) => t === 0)).toHaveLength(1)
    times[chosen].focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(times[chosen + 1])
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(times[0])
  })

  it('marks the field invalid for the form', () => {
    render(<Harness invalid />)
    expect(trigger().getAttribute('aria-invalid')).toBe('true')
  })
})
