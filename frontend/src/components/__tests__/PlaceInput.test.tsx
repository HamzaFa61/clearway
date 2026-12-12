// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { geocode } from '../../lib/api'
import type { GeocodeResult, Place } from '../../types'
import { PlaceInput } from '../PlaceInput'

vi.mock('../../lib/api', () => ({ geocode: vi.fn() }))
const mockGeocode = vi.mocked(geocode)

const RESULTS: GeocodeResult[] = [
  { name: 'Billings', detail: 'Montana, United States', lat: 45.78, lon: -108.5 },
  { name: 'Billings', detail: 'Oklahoma, United States', lat: 36.53, lon: -97.44 },
]

function setup(value: Place | null = null) {
  const onChange = vi.fn()
  const view = render(<PlaceInput label="Destination" value={value} onChange={onChange} placeholder="City" icon={null} />)
  return { onChange, input: screen.getByRole('combobox', { name: 'Destination' }), ...view }
}

beforeEach(() => {
  // Braces matter: a function returned from beforeEach becomes a teardown hook.
  mockGeocode.mockReset()
})
afterEach(cleanup)

describe('PlaceInput', () => {
  it('waits for two characters before searching', async () => {
    mockGeocode.mockResolvedValue(RESULTS)
    const { input } = setup()
    await userEvent.type(input, 'B')
    await new Promise((r) => setTimeout(r, 400))
    expect(mockGeocode).not.toHaveBeenCalled()
  })

  it('debounces typing into a single search and lists the results', async () => {
    mockGeocode.mockResolvedValue(RESULTS)
    const { input } = setup()
    await userEvent.type(input, 'Billings')
    const options = await screen.findAllByRole('option')
    expect(options).toHaveLength(2)
    expect(mockGeocode).toHaveBeenCalledTimes(1)
    expect(mockGeocode.mock.calls[0][0]).toBe('Billings')
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(options[0].getAttribute('aria-selected')).toBe('true')
  })

  it('picks a place with the arrow keys and Enter', async () => {
    mockGeocode.mockResolvedValue(RESULTS)
    const { input, onChange } = setup()
    await userEvent.type(input, 'Billings')
    await screen.findAllByRole('option')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenLastCalledWith({
      label: 'Billings, Oklahoma, United States',
      lat: 36.53,
      lon: -97.44,
    })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  it('picks a place by clicking it', async () => {
    mockGeocode.mockResolvedValue(RESULTS)
    const { input, onChange } = setup()
    await userEvent.type(input, 'Billings')
    await userEvent.click((await screen.findAllByRole('option'))[0])
    expect(onChange).toHaveBeenLastCalledWith({ label: 'Billings, Montana, United States', lat: 45.78, lon: -108.5 })
  })

  it('closes the list on Escape', async () => {
    mockGeocode.mockResolvedValue(RESULTS)
    const { input } = setup()
    await userEvent.type(input, 'Billings')
    await screen.findAllByRole('option')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(input.getAttribute('aria-expanded')).toBe('false'))
  })

  it('says when nothing matches', async () => {
    mockGeocode.mockResolvedValue([])
    const { input } = setup()
    await userEvent.type(input, 'Zzzq')
    expect(await screen.findByText(/No places found for “Zzzq”/)).toBeTruthy()
  })

  it('shows a search failure as a field error', async () => {
    mockGeocode.mockRejectedValue(new Error('Photon — service unreachable'))
    const { input } = setup()
    await userEvent.type(input, 'Denver')
    expect((await screen.findByRole('alert')).textContent).toBe('Photon — service unreachable')
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  it('clears the chosen place as soon as the text is edited', async () => {
    mockGeocode.mockResolvedValue(RESULTS)
    const { input, onChange } = setup({ label: 'Denver, Colorado', lat: 39.74, lon: -104.99 })
    expect((input as HTMLInputElement).value).toBe('Denver, Colorado')
    await userEvent.type(input, 'x')
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('adopts a value set from outside, such as the swap button', () => {
    const { rerender } = setup({ label: 'Denver', lat: 39.74, lon: -104.99 })
    rerender(
      <PlaceInput
        label="Destination"
        value={{ label: 'Chicago', lat: 41.88, lon: -87.63 }}
        onChange={() => {}}
        placeholder="City"
        icon={null}
      />,
    )
    expect((screen.getByRole('combobox', { name: 'Destination' }) as HTMLInputElement).value).toBe('Chicago')
  })
})
