import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const module = await import(pathToFileURL(path.resolve('dist/background.js')).href)
if (typeof module.activate !== 'function') throw new Error('后台入口缺少 activate')

const handlers = new Map()
const logs = []
const dir = mkdtempSync(path.join(os.tmpdir(), 'nikki-decoder-'))
const filePath = path.join(dir, '100234567', 'photo.jpg')
mkdirSync(path.dirname(filePath), { recursive: true })
writeFileSync(filePath, Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x41, 0x42]))
const ctx = {
  manifest: { name: 'nikki.decoder' },
  log: (_level, message) => logs.push(message),
  handlers: { register: (name, handler) => handlers.set(name, handler) },
  library: {
    get: async (id) =>
      id === 1
        ? { id: 1, filePath, fileType: 'image', modifiedAt: '2026-12-08T00:00:00.000Z' }
        : null
  }
}

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

try {
  module.activate(ctx)
  for (const name of [
    'info',
    'decode',
    'decode-many',
    'share-code-parse',
    'params-export',
    'params-import',
    'cache-clear'
  ]) {
    assert(handlers.has(name), `缺少 handler：${name}`)
  }

  const info = await handlers.get('info')()
  assert(info.ok, `DLL 自检失败：${info.error}`)
  assert(info.abi === 1, `ABI 应为 1，实际 ${info.abi}`)
  assert(info.contractVersion === 1, 'info.contractVersion 应为 1')
  assert(info.capabilities.includes('share-code-parse'), 'info 缺少 share-code-parse 能力')
  assert(info.capabilities.includes('params-import'), 'info 缺少 params-import 能力')

  const decoded = await handlers.get('decode')({ id: 1 })
  assert(!decoded.ok, '伪造样本不应解码成功')
  assert(typeof decoded.status === 'string' && typeof decoded.code === 'string', '失败结果缺少 status/code')
  const missing = await handlers.get('decode')({ id: 999 })
  assert(!missing.ok, '不存在的媒体应返回失败')
  const invalidDecode = await handlers.get('decode')({ id: 'abc' })
  assert(invalidDecode.code === 'INVALID_MEDIA_ID', '非法 id 应返回 INVALID_MEDIA_ID')

  const invalidCode = await handlers.get('share-code-parse')({ text: 'probe-invalid-code' })
  assert(!invalidCode.ok && invalidCode.code === 'INVALID_SHARE_CODE', '非法码应返回 INVALID_SHARE_CODE')
  const emptyCode = await handlers.get('share-code-parse')({ text: '   ' })
  assert(!emptyCode.ok && emptyCode.code === 'SHARE_CODE_EMPTY', '空文本应返回 SHARE_CODE_EMPTY')
  const badInput = await handlers.get('share-code-parse')({ text: 123 })
  assert(!badInput.ok && badInput.code === 'INVALID_INPUT', '非字符串 text 应返回 INVALID_INPUT')

  const exported = await handlers.get('params-export')({
    items: [{ kind: 'home-build', code: 'SMOKE-CODE', local: { server: 1 } }]
  })
  assert(exported.ok && exported.archive?.format === 'msm.nikki.params', 'params-export 应返回归档')
  const imported = await handlers.get('params-import')({ archive: exported.archive })
  assert(imported.ok && imported.summary?.accepted === 1, 'params-import 回环应接受 1 条')
  const badExport = await handlers.get('params-export')({ items: [] })
  assert(!badExport.ok && badExport.code === 'INVALID_INPUT', '空 items 应返回 INVALID_INPUT')

  const cleared = await handlers.get('cache-clear')({})
  assert(cleared.ok && cleared.scope === 'all', 'cache-clear 应成功')
  const badClear = await handlers.get('cache-clear')({ scope: 'nope' })
  assert(!badClear.ok && badClear.code === 'INVALID_INPUT', '非法 scope 应返回 INVALID_INPUT')

  const joinedLogs = logs.join('\n')
  assert(!joinedLogs.includes('SMOKE-CODE'), '日志不应包含分享码文本')
  assert(!joinedLogs.includes('probe-invalid-code'), '日志不应包含分享码文本')

  console.log(
    `[smoke] 解码器自检通过（abi=${info.abi}，契约 v${info.contractVersion}，样本返回：${decoded.error}）`
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
