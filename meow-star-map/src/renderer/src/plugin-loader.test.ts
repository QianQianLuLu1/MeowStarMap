import { describe, expect, it } from 'vitest'
import { evaluatePluginBundle } from './plugin-loader'

describe('evaluatePluginBundle', () => {
  it('求值 IIFE 产物并暴露 activate/deactivate', () => {
    const mod = evaluatePluginBundle(
      'var MSM_PLUGIN = { activate: function () {}, deactivate: function () {} };'
    )
    expect(typeof mod.activate).toBe('function')
    expect(typeof mod.deactivate).toBe('function')
  })

  it('MSM_HOST 提供 react/jsx-runtime/sdk', () => {
    const mod = evaluatePluginBundle(
      `var MSM_PLUGIN = { activate: function () {
        return Boolean(MSM_HOST.React && MSM_HOST.jsxRuntime && MSM_HOST.sdk.invoke)
      } };`
    )
    const hasHost = (mod.activate as unknown as () => boolean)()
    expect(hasHost).toBe(true)
  })

  it('未导出 MSM_PLUGIN 时报错', () => {
    expect(() => evaluatePluginBundle('var x = 1;')).toThrow('未导出 MSM_PLUGIN')
    expect(() => evaluatePluginBundle('var MSM_PLUGIN = 42;')).toThrow('未导出 MSM_PLUGIN')
  })

  it('缺少 activate 时报错', () => {
    expect(() => evaluatePluginBundle('var MSM_PLUGIN = {};')).toThrow('缺少 activate')
  })

  it('脚本语法错误给出可读信息', () => {
    expect(() => evaluatePluginBundle('var MSM_PLUGIN = {;')).toThrow('插件脚本执行失败')
  })
})
