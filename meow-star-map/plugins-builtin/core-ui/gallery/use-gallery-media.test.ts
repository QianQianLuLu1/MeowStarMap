import { describe, expect, it } from 'vitest'
import { RequestEpoch } from './use-gallery-media'

describe('RequestEpoch', () => {
  it('新查询开始后旧翻页请求立即失效', () => {
    const epoch = new RequestEpoch()
    epoch.begin()
    const oldMore = epoch.current()
    const next = epoch.begin()
    expect(epoch.isCurrent(oldMore)).toBe(false)
    expect(epoch.isCurrent(next)).toBe(true)
  })

  it('同一代请求仍然有效', () => {
    const epoch = new RequestEpoch()
    const token = epoch.begin()
    expect(epoch.isCurrent(token)).toBe(true)
  })

  it('组件卸载使当前请求失效，且不会误伤下一代', () => {
    const epoch = new RequestEpoch()
    const token = epoch.begin()
    epoch.invalidate(token)
    const next = epoch.begin()
    epoch.invalidate(token)
    expect(epoch.isCurrent(token)).toBe(false)
    expect(epoch.isCurrent(next)).toBe(true)
  })
})