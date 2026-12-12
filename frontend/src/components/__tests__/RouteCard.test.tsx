// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { checkpoint, route } from '../../test/fixtures'
import { RouteCard } from '../RouteCard'

type Props = ComponentProps<typeof RouteCard>

// A 30-minute break at 8 h falls between the checkpoints at 7.5 h (mile 450) and 8.5 h (mile 475).
const withStop = route({
  elapsed_s: 86_586,
  arrival: '2026-12-13T11:03:06Z',
  checkpoints: [
    checkpoint({ index: 0, mile: 0 }),
    checkpoint({ index: 1, mile: 450, elapsed_s: 27_000 }),
    checkpoint({
      index: 2,
      mile: 475,
      elapsed_s: 30_600,
      weather: { wind_mph: 27.4, gust_mph: 39, rain_in_hr: 0.012, snow_in_hr: 0, temp_f: 20, weather_code: 3 },
      risk: { level: 'moderate', score: 1, wind: 'moderate', rain: 'low', snow: 'low', drivers: ['wind 27 mph'], load_rule: null },
    }),
  ],
  stops: [{ kind: 'break', elapsed_s: 28_800, duration_s: 1800, lon: -100, lat: 46 }],
})

function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    route: withStop,
    recommended: true,
    selected: true,
    selectedCheckpoint: null,
    index: 0,
    onSelect: vi.fn(),
    onCheckpoint: vi.fn(),
    ...overrides,
  }
  render(<RouteCard {...props} />)
  return props
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

describe('RouteCard', () => {
  it('labels the card with its route, roads and recommendation', () => {
    setup()
    const card = screen.getByRole('button', { name: 'Route B via US 12 · I 94 West, recommended' })
    expect(card.getAttribute('aria-pressed')).toBe('true')
    expect(within(card).getByText(/Recommended/)).toBeTruthy()
  })

  it('shows the rank instead of the tag on other routes', () => {
    setup({ route: route({ id: 'A', name: 'Route A', rank: 2 }), recommended: false })
    expect(screen.getByText('#2')).toBeTruthy()
    expect(screen.queryByText(/Recommended/)).toBeNull()
  })

  it('shows trip time, driving time, stops, distance and average risk', () => {
    setup()
    const metrics = within(document.querySelector<HTMLElement>('.metrics')!)
    expect(metrics.getByText('24h 03m')).toBeTruthy()
    expect(metrics.getByText('13h 33m driving · 1 stops')).toBeTruthy()
    expect(metrics.getByText('805 mi')).toBeTruthy()
    expect(metrics.getByText('avg risk 0.19')).toBeTruthy()
  })

  it('lists miles for each level above Low', () => {
    setup()
    const tags = [...document.querySelectorAll('.risk-tag')].map((t) => t.textContent)
    expect(tags).toEqual(['Moderate 150 mi'])
  })

  it('says when the route is Low the whole way', () => {
    setup({
      route: route({
        summary: { miles_by_level: { low: 805, moderate: 0.3, high: 0, severe: 0, no_travel: 0 }, avg_risk: 0, max_level: 'low' },
      }),
    })
    expect(screen.getByText('Low risk the whole way')).toBeTruthy()
  })

  it('selects the route when clicked', async () => {
    const props = setup({ selected: false })
    await userEvent.click(screen.getByRole('button', { name: /Route B via/ }))
    expect(props.onSelect).toHaveBeenCalledWith('B')
  })

  it('only lists checkpoints for the selected route', () => {
    setup({ selected: false })
    expect(screen.queryByRole('list', { name: 'Route B checkpoints' })).toBeNull()
  })

  it('lists each checkpoint with its mile, weather and risk badge', () => {
    setup()
    const list = screen.getByRole('list', { name: 'Route B checkpoints' })
    const rows = within(list).getAllByRole('button')
    expect(rows).toHaveLength(3)
    expect(rows[2].textContent).toContain('mi 475')
    expect(rows[2].textContent).toContain('27')
    expect(rows[2].textContent).toContain('0.01')
    expect(rows[2].textContent).toContain('MOD')
  })

  it('puts an HOS stop before the first checkpoint reached after it', () => {
    setup()
    const items = within(screen.getByRole('list', { name: 'Route B checkpoints' })).getAllByRole('listitem')
    const texts = items.map((i) => i.textContent ?? '')
    const stopIndex = texts.findIndex((t) => t.includes('30 min break'))
    expect(stopIndex).toBe(2)
    expect(texts[stopIndex + 1]).toContain('mi 475')
  })

  it('marks and reveals the selected checkpoint, and reports clicks', async () => {
    const props = setup({ selectedCheckpoint: 2 })
    const rows = within(screen.getByRole('list', { name: 'Route B checkpoints' })).getAllByRole('button')
    expect(rows.map((r) => r.getAttribute('aria-current'))).toEqual(['false', 'false', 'true'])
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
    await userEvent.click(rows[1])
    expect(props.onCheckpoint).toHaveBeenCalledWith(1)
  })
})
