import { describe, expect, it } from 'vitest'
import { channels, isKnownChannel } from './index'

describe('契约通道表', () => {
  it('已知通道命中，未知通道拒绝（含原型链键）', () => {
    expect(isKnownChannel('plugins:list')).toBe(true)
    expect(isKnownChannel('health:ui-ready')).toBe(true)
    expect(isKnownChannel('nope')).toBe(false)
    expect(isKnownChannel('toString')).toBe(false)
  })

  it('plugins:set-enabled 入参校验', () => {
    const contract = channels['plugins:set-enabled']
    expect(
      contract.input.safeParse({ name: 'meow-star-map.example-extension', enabled: false }).success
    ).toBe(true)
    expect(contract.input.safeParse({ name: '', enabled: true }).success).toBe(false)
    expect(contract.input.safeParse({ name: 'x' }).success).toBe(false)
  })

  it('health:plugin-error 限制消息长度', () => {
    const contract = channels['health:plugin-error']
    expect(
      contract.input.safeParse({ plugin: 'p', message: 'x'.repeat(2000) }).success
    ).toBe(true)
    expect(
      contract.input.safeParse({ plugin: 'p', message: 'x'.repeat(2001) }).success
    ).toBe(false)
  })

  it('tasks 通道校验任务列表与取消/关闭入参', () => {
    const list = channels['tasks:list']
    const sample = [
      {
        plugin: 'nikki.decoder',
        label: '解码游戏照片',
        percent: 50,
        message: '1 / 2',
        state: 'running'
      }
    ]
    expect(list.output.safeParse(sample).success).toBe(true)
    expect(list.output.safeParse([{ ...sample[0], state: 'paused' }]).success).toBe(false)
    expect(channels['tasks:cancel'].input.safeParse({ plugin: 'nikki.decoder' }).success).toBe(true)
    expect(channels['tasks:cancel'].input.safeParse({ name: 'nikki.decoder' }).success).toBe(false)
    expect(channels['tasks:dismiss'].input.safeParse({ plugin: '' }).success).toBe(false)
  })

  it('plugins:list 出参可校验插件信息', () => {
    const contract = channels['plugins:list']
    const sample = [
      {
        name: 'meow-star-map.core-ui',
        version: '0.1.0',
        kind: 'core-ui',
        type: 'renderer',
        enabled: true,
        builtin: true,
        slots: ['page']
      }
    ]
    expect(contract.output.safeParse(sample).success).toBe(true)
    expect(contract.output.safeParse([{ ...sample[0], enabled: 'yes' }]).success).toBe(false)
  })
})
