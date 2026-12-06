import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(path.join(os.tmpdir(), 'nikkisync-plugin-'))
const files = [1, 2, 3].map((id) => {
  const file = path.join(dir, `${id}.jpg`)
  writeFileSync(file, Buffer.from(`jpeg-${id}`))
  return file
})

const now = new Date().toISOString()
const items = files.map((filePath, index) => ({
  id: index + 1,
  filePath,
  fileName: `${index + 1}.jpg`,
  fileType: 'image',
  fileExt: '.jpg',
  fileSize: 6,
  width: 100,
  height: 100,
  duration: null,
  createdAt: now,
  modifiedAt: now,
  updatedAt: new Date(Date.parse(now) + index * 1000).toISOString(),
  indexedAt: now,
  sha256: null,
  favorite: false,
  rating: 0,
  tags: [],
  notes: '',
  albumKey: '',
  sceneCategory: null,
  accountUid: 'default',
  mediaSource: 'game',
  isDuplicate: false,
  isMissing: false,
  isCorrupted: false,
  deleted: false,
  deletedAt: null,
  editorMetadata: null,
  thumbnail: null
}))

const storage = new Map()
const handlers = new Map()
let httpHandler = null
const ctx = {
  manifest: { name: 'nikkisync.companion', version: '1.0.0' },
  log: () => {},
  handlers: {
    register(name, handler) {
      handlers.set(name, handler)
    }
  },
  events: {
    emit() {}
  },
  task: {
    report() {},
    onCancel() {},
    isCancelled() {
      return false
    }
  },
  storage: {
    async get(key) {
      return storage.has(key) ? storage.get(key) : null
    },
    async set(key, value) {
      storage.set(key, value)
    },
    async remove(key) {
      storage.delete(key)
    }
  },
  tls: {
    async identity() {
      return { fingerprintSha256: 'a'.repeat(64), certificatePem: 'cert' }
    }
  },
  net: {
    async serve(options) {
      httpHandler = options.onRequest
      return { port: 27124, addresses: ['192.168.1.10'] }
    }
  },
  library: {
    async list(input = {}) {
      let list = [...items]
      const cursor = input.cursor
      if (cursor) {
        list = list.filter(
          (item) =>
            item.updatedAt > cursor.updatedAt ||
            (item.updatedAt === cursor.updatedAt && item.id > cursor.id)
        )
      }
      const limit = input.limit ?? 200
      const page = list.slice(0, limit)
      const last = page[page.length - 1]
      return {
        items: page,
        nextCursor: list.length > limit && last ? { updatedAt: last.updatedAt, id: last.id } : null
      }
    }
  }
}

const mod = await import(pathToFileURL(path.resolve('dist/background.js')).href)
await mod.activate(ctx)

async function request({ method = 'GET', url, headers = {}, body = null }) {
  const response = await httpHandler({
    method,
    url,
    headers,
    bodyBase64: body ? Buffer.from(JSON.stringify(body)).toString('base64') : '',
    remoteAddress: '127.0.0.1'
  })
  return {
    status: response.status,
    json: response.body ? JSON.parse(response.body) : null
  }
}

const server = await request({ url: '/v1/server' })
assert.equal(server.status, 200)
assert.equal(server.json.protocolVersion, 1)
assert.ok(server.json.libraryRevision > 0)

assert.ok(handlers.has('command'), '后台应注册 command handler')
const commandResult = await handlers.get('command')({ action: 'pair' })
assert.equal(commandResult.ok, true)
const offer = storage.get('sync.pairing')
assert.ok(offer?.content?.startsWith('NS1|'), `unexpected pairing content: ${offer?.content}`)
const [, , , , token] = offer.content.split('|')

const device = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})
const paired = await request({
  method: 'POST',
  url: '/v1/pair',
  body: {
    pairingToken: token,
    device: {
      deviceId: 'device-1',
      deviceName: 'Test Phone',
      platform: 'android',
      publicKey: device.publicKey,
      appVersion: '1.0.0'
    }
  }
})
assert.equal(paired.status, 200)
assert.ok(paired.json.deviceCredential)

const unsigned = await request({ url: '/v1/assets?limit=2' })
assert.equal(unsigned.status, 401)

function signedHeaders(method, url) {
  const timestamp = String(Date.now())
  const nonce = randomBytes(16).toString('base64url')
  const canonical = [method, url, timestamp, nonce, createHash('sha256').update('').digest('hex')].join('\n')
  const signature = sign(null, Buffer.from(canonical), device.privateKey).toString('base64url')
  return {
    'x-nikkisync-device-id': 'device-1',
    'x-nikkisync-timestamp': timestamp,
    'x-nikkisync-nonce': nonce,
    'x-nikkisync-signature': signature
  }
}

const assetsUrl = '/v1/assets?limit=2'
const assets = await request({ url: assetsUrl, headers: signedHeaders('GET', assetsUrl) })
assert.equal(assets.status, 200)
assert.equal(assets.json.items.length, 2)

const changesUrl = '/v1/changes?after=0'
const changes = await request({ url: changesUrl, headers: signedHeaders('GET', changesUrl) })
assert.equal(changes.status, 200)
assert.ok(changes.json.changes.length >= 3)

const detailUrl = '/v1/assets/1'
const detail = await request({ url: detailUrl, headers: signedHeaders('GET', detailUrl) })
assert.equal(detail.status, 200)
assert.equal(detail.json.asset.assetId, '1')
assert.ok(detail.json.asset.resources[0].sha256.length === 64)

await mod.deactivate()
rmSync(dir, { recursive: true, force: true })
console.log('[smoke] 同步插件协议冒烟通过')
