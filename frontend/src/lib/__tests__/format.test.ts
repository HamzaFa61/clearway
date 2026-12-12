import { describe, expect, it } from 'vitest'
import { describeWeather, formatDuration, formatMiles, nextHour, toLocalInput } from '../format'

describe('formatDuration', () => {
  it.each([
    [0, '0m'],
    [29, '0m'],
    [45 * 60, '45m'],
    [3600, '1h'],
    [3600 + 5 * 60, '1h 05m'],
    [13 * 3600 + 32 * 60, '13h 32m'],
    // 59.6 minutes rounds up to a whole hour rather than showing "0h 60m".
    [59.6 * 60, '1h'],
  ])('%s s → %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })
})

describe('formatMiles', () => {
  it('rounds to whole miles and keeps the unit', () => {
    expect(formatMiles(804.6)).toMatch(/^805 mi$/)
    expect(formatMiles(0.4)).toBe('0 mi')
  })
})

describe('local datetime helpers', () => {
  it('formats a Date as a datetime-local value in the local zone', () => {
    expect(toLocalInput(new Date(2026, 0, 5, 7, 3))).toBe('2026-01-05T07:03')
  })

  it('rounds up to the next whole hour, across midnight', () => {
    const next = nextHour(new Date(2026, 11, 31, 23, 20, 45))
    expect(toLocalInput(next)).toBe('2027-01-01T00:00')
    expect(next.getSeconds()).toBe(0)
  })

  it('moves an exact hour on by one hour', () => {
    expect(toLocalInput(nextHour(new Date(2026, 5, 1, 9, 0)))).toBe('2026-06-01T10:00')
  })
})

describe('describeWeather', () => {
  it.each([
    [0, 'Clear'],
    [3, 'Partly cloudy'],
    [45, 'Fog'],
    [53, 'Drizzle'],
    [63, 'Rain'],
    [73, 'Snow'],
    [81, 'Rain showers'],
    [85, 'Snow showers'],
    [95, 'Thunderstorm'],
  ])('WMO code %i → %s', (code, label) => {
    expect(describeWeather(code)).toBe(label)
  })
})
