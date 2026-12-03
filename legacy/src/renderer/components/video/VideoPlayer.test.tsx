/**
 * @vitest-environment jsdom
 */
import { fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VideoPlayer } from './VideoPlayer'

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  localStorage.clear()
})

describe('VideoPlayer progress notice timer', () => {
  it('卸载必须清除恢复提示定时器', () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const { container, unmount } = render(<VideoPlayer src="test" />)
    const video = container.querySelector('video')!
    Object.defineProperty(video, 'duration', { configurable: true, value: 100 })
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 5 })
    fireEvent.pause(video)
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 0 })
    fireEvent.loadedMetadata(video)
    expect(video.currentTime).toBe(5)
    const timerIndex = setTimeoutSpy.mock.calls.findIndex((call) => call[1] === 3000)
    expect(timerIndex).toBeGreaterThanOrEqual(0)
    const timer = setTimeoutSpy.mock.results[timerIndex].value
    unmount()
    expect(clearTimeoutSpy).toHaveBeenCalledWith(timer)
  })
})
