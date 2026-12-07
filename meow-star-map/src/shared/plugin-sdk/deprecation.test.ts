import { afterEach, describe, expect, it, vi } from 'vitest'
import { warnDeprecated } from './index'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('warnDeprecated', () => {
  it('同一插件同一 API 只警告一次', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    warnDeprecated('com.example.deprecated-test', 'ctx.demo', '改用 newApi')
    warnDeprecated('com.example.deprecated-test', 'ctx.demo', '改用 newApi')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain('[MeowStarMap][deprecated]')
  })
})
