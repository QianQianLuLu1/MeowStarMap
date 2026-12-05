import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PluginStorageStore } from './plugin-storage'

const dirs: string[] = []

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-plugin-storage-'))
  dirs.push(dir)
  return path.join(dir, 'storage.json')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('PluginStorageStore', () => {
  it('按插件命名空间读写并持久化', () => {
    const file = tempFile()
    const store = new PluginStorageStore(file)
    expect(store.get('plugin-a', 'options')).toBeNull()

    store.set('plugin-a', 'options', { quality: 'high', retries: 2 })
    store.set('plugin-b', 'options', { quality: 'low' })

    const reloaded = new PluginStorageStore(file)
    expect(reloaded.get('plugin-a', 'options')).toEqual({ quality: 'high', retries: 2 })
    expect(reloaded.get('plugin-b', 'options')).toEqual({ quality: 'low' })

    reloaded.remove('plugin-a', 'options')
    expect(new PluginStorageStore(file).get('plugin-a', 'options')).toBeNull()
  })

  it('卸载时清空整个插件命名空间', () => {
    const file = tempFile()
    const store = new PluginStorageStore(file)
    store.set('plugin-a', 'a', 1)
    store.set('plugin-a', 'b', 2)
    store.forget('plugin-a')
    expect(new PluginStorageStore(file).get('plugin-a', 'a')).toBeNull()
  })
})
