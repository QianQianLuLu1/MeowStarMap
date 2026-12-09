import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const module = await import(pathToFileURL(path.resolve('dist/background.js')).href)
if (typeof module.activate !== 'function') throw new Error('后台入口缺少 activate')

const handlers = new Map()
const dir = mkdtempSync(path.join(os.tmpdir(), 'nikki-decoder-'))
const filePath = path.join(dir, '100234567', 'photo.jpg')
mkdirSync(path.dirname(filePath), { recursive: true })
writeFileSync(filePath, Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x41, 0x42]))
const ctx = {
  manifest: { name: 'nikki.decoder' },
  log: () => {},
  handlers: { register: (name, handler) => handlers.set(name, handler) },
  library: {
    get: async (id) =>
      id === 1
        ? { id: 1, filePath, fileType: 'image', modifiedAt: '2026-12-08T00:00:00.000Z' }
        : null
  }
}

try {
  module.activate(ctx)
  const info = await handlers.get('info')()
  if (!info.ok) throw new Error(`DLL 自检失败：${info.error}`)
  const decoded = await handlers.get('decode')({ id: 1 })
  if (decoded.ok) throw new Error('伪造样本不应解码成功')
  const missing = await handlers.get('decode')({ id: 999 })
  if (missing.ok) throw new Error('不存在的媒体应返回失败')
  console.log(`[smoke] 解码器自检通过（abi=${info.abi}，样本返回：${decoded.error}）`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
