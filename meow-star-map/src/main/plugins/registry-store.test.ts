import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PluginStateStore } from './registry-store'

const dirs: string[] = []

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-plugins-'))
  dirs.push(dir)
  return path.join(dir, 'plugins-state.json')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('PluginStateStore', () => {
  it('文件不存在时返回空状态', () => {
    const store = new PluginStateStore(tempFile())
    expect(store.load()).toEqual({})
  })

  it('保存后可完整读回', () => {
    const file = tempFile()
    const store = new PluginStateStore(file)
    store.save({
      'meow-star-map.example-extension': { enabled: false, disabledReason: '健康监测：超时' }
    })
    expect(store.load()).toEqual({
      'meow-star-map.example-extension': { enabled: false, disabledReason: '健康监测：超时' }
    })
  })

  it('损坏的 JSON 按空状态处理', () => {
    const file = tempFile()
    fs.writeFileSync(file, '{not json', 'utf-8')
    expect(new PluginStateStore(file).load()).toEqual({})
  })

  it('跳过结构非法的条目', () => {
    const file = tempFile()
    fs.writeFileSync(
      file,
      JSON.stringify({
        bad1: 'x',
        bad2: { enabled: 'yes' },
        good: { enabled: true }
      }),
      'utf-8'
    )
    expect(new PluginStateStore(file).load()).toEqual({ good: { enabled: true } })
  })
})
