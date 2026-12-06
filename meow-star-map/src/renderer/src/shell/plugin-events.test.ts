import { afterAll, describe, expect, it, vi } from 'vitest'
import { onPluginEvent } from './plugin-events'

let emit: (message: unknown) => void = () => {}

;(globalThis as unknown as { window: unknown }).window = {
  msm: {
    call: vi.fn(),
    on: (_event: string, handler: (payload: unknown) => void) => {
      emit = (message) => handler(message)
      return () => {}
    }
  }
}

afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('plugin events bus', () => {
  it('按插件与事件名分发，并支持退订', () => {
    const first = vi.fn()
    const second = vi.fn()
    const offFirst = onPluginEvent('plugin.a', 'change', first)
    const offSecond = onPluginEvent('plugin.a', 'other', second)

    emit({ plugin: 'plugin.a', name: 'change', payload: { revision: 2 } })
    expect(first).toHaveBeenCalledWith({ revision: 2 })
    expect(second).not.toHaveBeenCalled()

    emit({ plugin: 'plugin.b', name: 'change', payload: {} })
    expect(first).toHaveBeenCalledTimes(1)

    offFirst()
    emit({ plugin: 'plugin.a', name: 'change', payload: { revision: 3 } })
    expect(first).toHaveBeenCalledTimes(1)

    offSecond()
    emit({ plugin: 'plugin.a', name: 'other', payload: 1 })
    expect(second).not.toHaveBeenCalled()
  })
})
