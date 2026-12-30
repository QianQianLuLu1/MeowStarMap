import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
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

const offline = (args, input) =>
  JSON.parse(
    execFileSync(process.execPath, ['dist/offline.js', ...args], {
      input,
      encoding: 'utf8',
      windowsHide: true
    })
  )

try {
  module.activate(ctx)
  for (const name of [
    'info',
    'decode',
    'decode-many',
    'decode-cached',
    'auto-decode',
    'camera-params-parse',
    'share-code-parse',
    'share-payload-parse',
    'share-history-parse',
    'share-qr-parse',
    'params-export',
    'params-import',
    'parambox-import',
    'parambox-export',
    'result-read',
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
  assert(info.bridge?.ok && info.bridge.abi === 1 && info.offline, '原生参数桥自检失败')
  const code = readFileSync('test/fixtures/upstream-camera.txt', 'utf8').trim()
  const camera = await handlers.get('camera-params-parse')({ text: code })
  assert(camera.ok && camera.camera?.labels?.aperture === 'f/16', '上游相机参数码解析失败')
  const auto = await handlers.get('share-code-parse')({ text: '参数码：' + code })
  assert(auto.type === 'camera' && auto.result?.camera?.focalLength === 55, '自动识别相机码失败')
  const qr = await handlers.get('share-qr-parse')({ text: '{"Content":{"Content":"SMOKE-QR#"}}' })
  assert(qr.shareCode === 'SMOKE-QR#', '二维码文本提取失败')
  const cloth = JSON.parse(readFileSync('test/fixtures/cloth-diy-payload.json', 'utf8')).payload
  const outfit = await handlers.get('share-payload-parse')({ type: 'cloth-diy', text: cloth })
  assert(outfit.result?.details?.clothes?.length === 2, '搭配参数解析失败')
  const manifest = await handlers.get('parambox-export')({ box: { sets: [], tags: [], items: [] } })
  assert(manifest.manifestBase64 === 'gwGQApADkA==', 'ParamBox 的数字键编码不兼容')
  const box = await handlers.get('parambox-import')({ manifestBase64: manifest.manifestBase64 })
  assert(box.ok && box.box?.items?.length === 0, 'ParamBox 清单读取失败')
  const home = JSON.stringify({
    Name: '示例',
    MapID: 7,
    Uid: '9007199254740993',
    PlaceInfo: [{}],
    LastModifyTime: 1,
    GameArea: 'cn',
    TemplateType: 2
  })
  const shown = offline(['home', '-'], home).result.details
  assert(!('uid' in shown) && shown.furnitureCount === 1, '本地工具默认应隐藏账号')
  assert(
    offline(['home', '-', '--sensitive'], home).result.details.uid === '9007199254740993',
    '本地工具未保留长 ID'
  )
  const old = offline(['archive-import', 'test/fixtures/archive-v1.json'])
  assert(old.ok && old.summary.accepted > 0, '本地工具无法导入旧归档')

  const decoded = await handlers.get('decode')({ id: 1 })
  assert(!decoded.ok, '伪造样本不应解码成功')
  assert(
    typeof decoded.status === 'string' && typeof decoded.code === 'string',
    '失败结果缺少 status/code'
  )
  const missing = await handlers.get('decode')({ id: 999 })
  assert(!missing.ok, '不存在的媒体应返回失败')
  const invalidDecode = await handlers.get('decode')({ id: 'abc' })
  assert(invalidDecode.code === 'INVALID_MEDIA_ID', '非法 id 应返回 INVALID_MEDIA_ID')

  const invalidCode = await handlers.get('share-code-parse')({ text: 'probe-invalid-code' })
  assert(
    !invalidCode.ok && invalidCode.code === 'INVALID_SHARE_CODE',
    '非法码应返回 INVALID_SHARE_CODE'
  )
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
  assert(
    !joinedLogs.includes(code) && !joinedLogs.includes('SMOKE-QR#'),
    '日志不应包含相机码或二维码文本'
  )

  console.log(
    `[smoke] 解码器和 CLI 自检通过（${handlers.size} 个处理器，DLL ABI ${info.abi}，参数桥 ABI ${info.bridge.abi}）`
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
