/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaFile } from '../../stores/mediaStore'
import type { TaskProgress } from '../../../shared/types/progress'
import { VideoEditor } from './VideoEditor'

let progress: ((value: TaskProgress) => void) | null = null

vi.mock('../../hooks/useRefreshMedia', () => ({ useRefreshMedia: () => vi.fn() }))
vi.mock('./WatermarkPanel', () => ({ WatermarkPanel: () => null }))
vi.mock('../common/TaskProgressOverlay', () => ({
  TaskProgressOverlay: ({ progress }: { progress: TaskProgress | null }) => (
    <div data-testid="task">{progress?.taskId ?? 'none'}</div>
  )
}))

const media = {
  id: '1',
  file_path: '/video.mp4',
  file_type: 'video',
  file_name: 'video.mp4'
} as MediaFile

beforeEach(() => {
  vi.useFakeTimers()
  progress = null
  ;(window as unknown as { electronAPI: unknown }).electronAPI = {
    task: {
      onProgress: (callback: (value: TaskProgress) => void) => {
        progress = callback
        return vi.fn()
      }
    }
  }
})

afterEach(() => {
  vi.useRealTimers()
  delete (window as unknown as { electronAPI?: unknown }).electronAPI
})

describe('VideoEditor terminal progress timer', () => {
  it('新终态替换旧清理定时器，卸载后归零', () => {
    const { unmount } = render(<VideoEditor media={media} onExit={vi.fn()} />)
    const terminal = (taskId: string): TaskProgress => ({
      taskId,
      taskType: 'video-edit',
      phase: 'done',
      current: 1,
      total: 1,
      percent: 100,
      message: 'done',
      startedAt: 0,
      canCancel: false
    })
    act(() => progress?.(terminal('first')))
    act(() => vi.advanceTimersByTime(1000))
    act(() => progress?.(terminal('second')))
    expect(vi.getTimerCount()).toBe(1)
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByTestId('task').textContent).toBe('second')
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
