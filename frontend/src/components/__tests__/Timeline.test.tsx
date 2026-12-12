// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_HOUR, Timeline } from '../Timeline'

type Props = ComponentProps<typeof Timeline>

function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    baseTimeMs: Date.UTC(2026, 11, 12, 11),
    hour: 0,
    onHour: vi.fn(),
    playing: false,
    onPlaying: vi.fn(),
    layer: 'risk',
    onLayer: vi.fn(),
    heatVisible: true,
    onHeatVisible: vi.fn(),
    heatStatus: 'ready',
    tripWindow: [0, 24],
    truckStatus: null,
    disabled: false,
    ...overrides,
  }
  render(<Timeline {...props} />)
  return props
}

afterEach(cleanup)

const slider = () => screen.getByRole('slider', { name: 'Forecast hour' })

describe('Timeline keyboard', () => {
  it.each([
    ['ArrowRight', 2.4, 3],
    ['ArrowLeft', 2.6, 2],
    ['PageUp', 10, 16],
    ['PageDown', 10, 4],
    ['PageUp', 45, MAX_HOUR], // clamped at the end
    ['PageDown', 3, 0], // clamped at the start
    ['Home', 30, 0],
    ['End', 3, MAX_HOUR],
  ])('%s from hour %s goes to %s and pauses playback', (key, hour, expected) => {
    const props = setup({ hour, playing: true })
    fireEvent.keyDown(slider(), { key })
    expect(props.onHour).toHaveBeenCalledWith(expected)
    expect(props.onPlaying).toHaveBeenCalledWith(false)
  })

  it('ignores other keys', () => {
    const props = setup({ hour: 5 })
    fireEvent.keyDown(slider(), { key: 'a' })
    expect(props.onHour).not.toHaveBeenCalled()
  })
})

describe('Timeline controls', () => {
  it('dragging the slider sets a fractional hour and pauses', () => {
    const props = setup({ playing: true })
    fireEvent.change(slider(), { target: { value: '12.5' } })
    expect(props.onHour).toHaveBeenCalledWith(12.5)
    expect(props.onPlaying).toHaveBeenCalledWith(false)
  })

  it('play toggles playback and is labelled for its next action', async () => {
    const props = setup({ playing: false })
    await userEvent.click(screen.getByRole('button', { name: 'Play forecast animation' }))
    expect(props.onPlaying).toHaveBeenCalledWith(true)
  })

  it('show/hide heatmap reflects its pressed state', async () => {
    const props = setup({ heatVisible: true })
    const button = screen.getByRole('button', { name: 'Hide heatmap' })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(button)
    expect(props.onHeatVisible).toHaveBeenCalledWith(false)
  })

  it('switches layers', async () => {
    const props = setup()
    await userEvent.click(screen.getByRole('radio', { name: 'Wind' }))
    expect(props.onLayer).toHaveBeenCalledWith('wind')
  })

  it('shows the forecast offset, the truck status and the layer legend', () => {
    setup({ hour: 9.7, layer: 'wind', truckStatus: 'Driving · past mile 475' })
    expect(screen.getByText(/\+9h forecast/)).toBeTruthy()
    expect(screen.getByText(/Driving · past mile 475/)).toBeTruthy()
    expect(screen.getByLabelText('Heatmap scale: <25, 25, 35, 45, 55+')).toBeTruthy()
    expect(slider().getAttribute('aria-valuetext')).toMatch(/^9 hours after departure/)
  })

  it('says when the heatmap could not load', () => {
    setup({ heatStatus: 'error' })
    expect(screen.getByText(/heatmap unavailable/)).toBeTruthy()
  })

  it('is inert until a trip is planned', () => {
    setup({ disabled: true })
    expect((slider() as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Play forecast animation' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
