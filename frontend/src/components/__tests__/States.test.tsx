// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmptyState, ErrorState, Legend, LoadingState } from '../States'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const stepStates = () => [...document.querySelectorAll('.loading-step')].map((s) => s.getAttribute('data-state'))

describe('LoadingState', () => {
  it('advances its hint steps on a timer and never marks the last one done', () => {
    vi.useFakeTimers()
    render(<LoadingState />)
    expect(stepStates()).toEqual(['active', 'pending', 'pending', 'pending'])
    act(() => vi.advanceTimersByTime(1400))
    expect(stepStates()).toEqual(['done', 'active', 'pending', 'pending'])
    act(() => vi.advanceTimersByTime(60_000))
    expect(stepStates()).toEqual(['done', 'done', 'done', 'active'])
  })

  it('announces itself as busy', () => {
    const { container } = render(<LoadingState />)
    expect(container.firstElementChild!.getAttribute('aria-busy')).toBe('true')
  })
})

describe('ErrorState', () => {
  it('shows the message and retries', async () => {
    const onRetry = vi.fn()
    render(<ErrorState message="Valhalla — service unreachable" onRetry={onRetry} />)
    expect(screen.getByRole('alert').textContent).toContain('Valhalla — service unreachable')
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(onRetry).toHaveBeenCalledOnce()
  })
})

describe('EmptyState and Legend', () => {
  it('summarises the method in three steps', () => {
    const { container } = render(<EmptyState />)
    expect(container.querySelectorAll('.step')).toHaveLength(3)
  })

  it('labels every risk colour', () => {
    render(<Legend />)
    const legend = screen.getByLabelText('Risk legend')
    for (const label of ['Low', 'Moderate', 'High', 'Severe', 'No Travel']) {
      expect(legend.textContent).toContain(label)
    }
  })
})
