// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkpoint, plan, route } from '../../test/fixtures'
import { CheckpointDetail } from '../CheckpointDetail'
import { Recommendation } from '../Recommendation'
import { RiskStrip } from '../RiskStrip'
import { Segmented } from '../Segmented'

afterEach(cleanup)

describe('Recommendation', () => {
  it('names the recommended route and lists why it won', () => {
    render(<Recommendation plan={plan()} />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toMatch(/^Route B · arrive /)
    expect(screen.getByText(/lower average risk \(0\.19 vs 0\.24\)/)).toBeTruthy()
  })

  it('shows planner warnings', () => {
    const warning = 'Every route crosses No-Travel conditions at the planned time. Consider delaying departure.'
    render(<Recommendation plan={plan({ warnings: [warning] })} />)
    expect(screen.getByRole('status').textContent).toBe(warning)
  })

  it('explains a single-route result', () => {
    render(
      <Recommendation
        plan={plan({ routes: [route()], recommendation: { route_id: 'B', ranking: ['B'], reasons: [] } })}
      />,
    )
    expect(screen.getByText('Only route available · 24h 03m trip.')).toBeTruthy()
  })
})

describe('RiskStrip', () => {
  it('describes the non-Low stretches for screen readers', () => {
    render(<RiskStrip route={route()} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Risk along route: Moderate from mile 400 to 550')
  })

  it('sizes each stretch by its share of the route', () => {
    const { container } = render(<RiskStrip route={route()} />)
    const widths = [...container.querySelectorAll<HTMLElement>('.risk-strip__seg')].map((s) => parseFloat(s.style.width))
    expect(widths[1]).toBeCloseTo((150 / 805) * 100)
    expect(widths.reduce((a, b) => a + b)).toBeCloseTo(100)
  })

  it('says so when the whole route is Low', () => {
    const allLow = route({ segments: [{ level: 'low', start_mi: 0, end_mi: 805, coordinates: [] }] })
    render(<RiskStrip route={allLow} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Low risk along the entire route')
  })
})

describe('CheckpointDetail', () => {
  const moderate = checkpoint({
    index: 18,
    mile: 450,
    elapsed_s: 7 * 3600 + 43 * 60,
    weather: { wind_mph: 27.2, gust_mph: 39.5, rain_in_hr: 0, snow_in_hr: 0, temp_f: 21, weather_code: 3 },
    risk: { level: 'moderate', score: 1, wind: 'moderate', rain: 'low', snow: 'low', drivers: ['wind 27 mph'], load_rule: null },
  })

  it('shows where, when and why', () => {
    render(<CheckpointDetail checkpoint={moderate} count={33} onClose={() => {}} onStep={() => {}} />)
    expect(screen.getByText('Checkpoint 19/33 · mile 450')).toBeTruthy()
    expect(screen.getByText('7h 43m after departure')).toBeTruthy()
    expect(screen.getByText('Moderate risk')).toBeTruthy()
    expect(screen.getByText('Driven by wind 27 mph')).toBeTruthy()
    expect(screen.getByText(/gust 40/)).toBeTruthy()
  })

  it('says when a load rule raised the level', () => {
    const ruled = checkpoint({
      risk: { ...moderate.risk, level: 'no_travel', load_rule: '45–54 mph wind with load over 30,000 lb' },
    })
    render(<CheckpointDetail checkpoint={ruled} count={3} onClose={() => {}} onStep={() => {}} />)
    expect(screen.getByText(/Load rule applied: 45–54 mph wind with load over 30,000 lb/)).toBeTruthy()
  })

  it('explains a calm checkpoint by its weather', () => {
    render(<CheckpointDetail checkpoint={checkpoint()} count={3} onClose={() => {}} onStep={() => {}} />)
    expect(screen.getByText('Partly cloudy — all factors below thresholds')).toBeTruthy()
  })

  it('steps between checkpoints and disables the ends', async () => {
    const onStep = vi.fn()
    const onClose = vi.fn()
    render(<CheckpointDetail checkpoint={checkpoint({ index: 0 })} count={3} onClose={onClose} onStep={onStep} />)
    expect((screen.getByRole('button', { name: /previous/i }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(onStep).toHaveBeenCalledWith(1)
    await userEvent.click(screen.getByRole('button', { name: /close checkpoint details/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('disables Next on the last checkpoint', () => {
    render(<CheckpointDetail checkpoint={checkpoint({ index: 2 })} count={3} onClose={() => {}} onStep={() => {}} />)
    expect((screen.getByRole('button', { name: /next/i }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('Segmented', () => {
  function Interval() {
    const [value, setValue] = useState<10 | 25 | 50>(25)
    return (
      <Segmented
        label="Interval"
        value={value}
        onChange={setValue}
        options={[
          { value: 10, label: '10 mi' },
          { value: 25, label: '25 mi' },
          { value: 50, label: '50 mi' },
        ]}
      />
    )
  }

  it('is a radio group with one tab stop on the selected option', () => {
    render(<Interval />)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1])
  })

  it('moves the selection and focus with arrow keys, wrapping at the ends', () => {
    render(<Interval />)
    fireEvent.keyDown(screen.getByRole('radio', { name: '25 mi' }), { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: '50 mi' }).getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: '50 mi' }))
    fireEvent.keyDown(screen.getByRole('radio', { name: '50 mi' }), { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: '10 mi' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(screen.getByRole('radio', { name: '10 mi' }), { key: 'ArrowUp' })
    expect(screen.getByRole('radio', { name: '50 mi' }).getAttribute('aria-checked')).toBe('true')
  })
})
