import { describe, expect, it } from 'vitest'
import { firstSlot, lastSlot, MAX_DAYS_AHEAD, onDay, slotsFor } from '../departure'
import { toLocalInput } from '../format'

const NOW = new Date(2026, 11, 12, 16, 7, 30) // Sat 12 Dec 2026, 4:07:30 PM local
const at = (d: Date) => toLocalInput(d)

describe('departure window', () => {
  it('starts at now rounded up to the next 15 minutes', () => {
    expect(at(firstSlot(NOW))).toBe('2026-12-12T16:15')
    expect(at(firstSlot(new Date(2026, 11, 12, 16, 0, 0)))).toBe('2026-12-12T16:00')
    expect(at(firstSlot(new Date(2026, 11, 12, 23, 53)))).toBe('2026-12-13T00:00')
  })

  it(`ends ${MAX_DAYS_AHEAD} days ahead, rounded down to a slot`, () => {
    expect(at(lastSlot(NOW))).toBe('2026-12-22T16:00')
  })
})

describe('slotsFor', () => {
  const min = firstSlot(NOW)
  const max = lastSlot(NOW)

  it('offers today only from the first slot onwards', () => {
    const today = slotsFor(NOW, min, max)
    expect(at(today[0])).toBe('2026-12-12T16:15')
    expect(at(today.at(-1)!)).toBe('2026-12-12T23:45')
    expect(today).toHaveLength(31)
  })

  it('offers a full day of 15-minute slots in between', () => {
    expect(slotsFor(new Date(2026, 11, 15), min, max)).toHaveLength(96)
  })

  it('stops the last day at the end of the window', () => {
    const last = slotsFor(new Date(2026, 11, 22), min, max)
    expect(at(last.at(-1)!)).toBe('2026-12-22T16:00')
    expect(slotsFor(new Date(2026, 11, 23), min, max)).toEqual([])
  })
})

describe('onDay', () => {
  const min = firstSlot(NOW)
  const max = lastSlot(NOW)

  it('keeps the chosen clock time on the new day', () => {
    expect(at(onDay(new Date(2026, 11, 14), new Date(2026, 11, 12, 18, 30), min, max))).toBe('2026-12-14T18:30')
  })

  it('pulls a time that has already passed today up to the first slot', () => {
    expect(at(onDay(new Date(2026, 11, 12), new Date(2026, 11, 14, 9, 0), min, max))).toBe('2026-12-12T16:15')
  })

  it('pulls a time past the end of the window back to the last slot', () => {
    expect(at(onDay(new Date(2026, 11, 22), new Date(2026, 11, 14, 20, 0), min, max))).toBe('2026-12-22T16:00')
  })

  it('uses the first slot’s time when nothing is chosen yet', () => {
    expect(at(onDay(new Date(2026, 11, 15), null, min, max))).toBe('2026-12-15T16:15')
  })
})
