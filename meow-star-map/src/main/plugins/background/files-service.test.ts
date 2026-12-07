import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PluginFilesService } from './files-service'

const dirs: string[] = []

function service(): { root: string; files: PluginFilesService } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-plugin-files-'))
  dirs.push(root)
  return { root, files: new PluginFilesService(root) }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('PluginFilesService', () => {
  it('在插件目录内读写入并列出文件', () => {
    const { files } = service()
    files.writeBase64('demo.plugin', 'a/b.txt', Buffer.from('hello').toString('base64'))
    expect(files.readBase64('demo.plugin', 'a/b.txt')).toBe(
      Buffer.from('hello').toString('base64')
    )
    expect(files.stat('demo.plugin', 'a/b.txt')).toMatchObject({ type: 'file', size: 5 })
    expect(files.list('demo.plugin', 'a')).toEqual([
      { name: 'b.txt', path: 'a/b.txt', type: 'file', size: 5 }
    ])
    files.remove('demo.plugin', 'a')
    expect(files.list('demo.plugin')).toEqual([])
  })

  it('appendBase64 分块追加且单次写入超限直接失败', () => {
    const { files } = service()
    files.appendBase64('demo.plugin', 'upload/part.bin', Buffer.from('abc').toString('base64'))
    files.appendBase64('demo.plugin', 'upload/part.bin', Buffer.from('def').toString('base64'))
    expect(files.readBase64('demo.plugin', 'upload/part.bin')).toBe(
      Buffer.from('abcdef').toString('base64')
    )
    expect(files.stat('demo.plugin', 'upload/part.bin')).toMatchObject({ size: 6 })
    expect(() =>
      files.appendBase64(
        'demo.plugin',
        'upload/part.bin',
        Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64')
      )
    ).toThrow('8MB')
  })

  it('拒绝越出插件目录的路径', () => {
    const { files } = service()
    expect(() => files.readBase64('demo.plugin', '../other/x')).toThrow('越出')
    expect(() => files.writeBase64('demo.plugin', '/abs.txt', '')).toThrow('相对路径')
    expect(() => files.remove('demo.plugin', '')).toThrow('根目录')
  })

  it('按插件隔离目录', () => {
    const { root, files } = service()
    files.writeBase64('a.plugin', 'x.txt', Buffer.from('a').toString('base64'))
    expect(files.list('b.plugin')).toEqual([])
    expect(fs.existsSync(path.join(root, 'a.plugin', 'x.txt'))).toBe(true)
  })

  it('拒绝指向目录外或自身的插件名', () => {
    // root 独占一个父目录，防止未修复时 forget('..') 真实波及 tmpdir
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-plugin-files-guard-'))
    dirs.push(base)
    const root = path.join(base, 'root')
    fs.mkdirSync(root)
    const files = new PluginFilesService(root)
    expect(() => files.forget('..')).toThrow('非法插件名')
    expect(() => files.forget('.')).toThrow('非法插件名')
    expect(() => files.list('.', '')).toThrow('非法插件名')
    expect(fs.existsSync(base)).toBe(true)
  })
})
