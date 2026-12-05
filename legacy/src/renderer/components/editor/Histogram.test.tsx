/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Histogram } from './Histogram'

class ControlledImage {
  crossOrigin = ''
  naturalWidth = 10
  naturalHeight = 10
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  src = ''
}

const images: ControlledImage[] = []

beforeEach(() => {
  vi.useFakeTimers()
  images.length = 0
  vi.stubGlobal(
    'Image',
    class extends ControlledImage {
      constructor() {
        super()
        images.push(this)
      }
    }
  )
  const context = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(10 * 10 * 4) })),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: '',
    lineWidth: 1
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function load(src: string): void {
  act(() => vi.advanceTimersByTime(80))
  expect(images.at(-1)?.src).toBe(src)
}

describe('Histogram image lifecycle', () => {
  it('A 加载失败后切到 B 时错误遮罩立即消失', () => {
    const { rerender } = render(<Histogram imageSrc="media://a" />)
    load('media://a')
    act(() => images[0].onerror?.())
    expect(screen.getByText('无法生成直方图')).toBeInTheDocument()

    rerender(<Histogram imageSrc="media://b" />)
    expect(screen.queryByText('无法生成直方图')).not.toBeInTheDocument()
    load('media://b')
    act(() => images[1].onload?.())
    expect(screen.queryByText('无法生成直方图')).not.toBeInTheDocument()
  })

  it('A 的迟到 error 不得污染已切换的 B', () => {
    const { rerender } = render(<Histogram imageSrc="media://a" />)
    load('media://a')
    const lateError = images[0].onerror
    rerender(<Histogram imageSrc="media://b" />)
    load('media://b')
    act(() => images[1].onload?.())
    act(() => lateError?.())
    expect(screen.queryByText('无法生成直方图')).not.toBeInTheDocument()
  })
})
