import fs from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import type { HostToRuntimeMessage } from '../plugins/background/protocol'
import { LocalSyncServer } from './local-server'
import { TlsIdentityService } from './tls-identity'

const dirs: string[] = []
const servers: LocalSyncServer[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-local-server-'))
  dirs.push(dir)
  return dir
}

function request(
  port: number,
  pathName: string,
  headers: Record<string, string> = {},
  method = 'GET',
  body?: string
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: pathName,
        method,
        headers: body ? { ...headers, 'content-length': String(Buffer.byteLength(body)) } : headers,
        rejectUnauthorized: false
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          })
        )
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('LocalSyncServer', () => {
  it('转发 HTTP 请求并按 Range 输出宿主文件', async () => {
    const dir = tempDir()
    const media = path.join(dir, 'photo.jpg')
    fs.writeFileSync(media, '0123456789')
    const serverRef: { current: LocalSyncServer | null } = { current: null }
    const server = new LocalSyncServer({
      plugin: 'sync',
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      isMediaPath: (filePath) => filePath === media,
      sendToPlugin: (message: HostToRuntimeMessage) => {
        if (message.type !== 'http-request') return
        if (message.request.url === '/text') {
          serverRef.current?.handleResponse(message.id, { status: 200, body: 'ok' })
        } else {
          serverRef.current?.handleResponse(message.id, { status: 200, file: media })
        }
      },
      log: () => {}
    })
    serverRef.current = server
    servers.push(server)
    const port = await server.start(0)

    const text = await request(port, '/text')
    expect(text.status).toBe(200)
    expect(text.body).toBe('ok')

    const ranged = await request(port, '/file', { range: 'bytes=2-5' })
    expect(ranged.status).toBe(206)
    expect(ranged.headers['content-range']).toBe('bytes 2-5/10')
    expect(ranged.body).toBe('2345')
  })

  it('按 Origin 允许表处理 CORS 与预检', async () => {
    const dir = tempDir()
    let pluginCalls = 0
    const serverRef: { current: LocalSyncServer | null } = { current: null }
    const server = new LocalSyncServer({
      plugin: 'browser',
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      host: '127.0.0.1',
      corsOrigins: new Set(['https://site.example']),
      isMediaPath: () => false,
      sendToPlugin: (message: HostToRuntimeMessage) => {
        if (message.type !== 'http-request') return
        pluginCalls += 1
        serverRef.current?.handleResponse(message.id, { status: 200, body: 'ok' })
      },
      log: () => {}
    })
    serverRef.current = server
    servers.push(server)
    const port = await server.start(0)

    const allowed = await request(port, '/catalog', { origin: 'https://site.example' })
    expect(allowed.status).toBe(200)
    expect(allowed.headers['access-control-allow-origin']).toBe('https://site.example')
    expect(pluginCalls).toBe(1)

    const preflight = await request(
      port,
      '/media/1',
      {
        origin: 'https://site.example',
        'access-control-request-method': 'GET',
        'access-control-request-private-network': 'true'
      },
      'OPTIONS'
    )
    expect(preflight.status).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe('https://site.example')
    expect(preflight.headers['access-control-allow-private-network']).toBe('true')
    expect(pluginCalls).toBe(1)

    const denied = await request(port, '/catalog', { origin: 'https://evil.example' })
    expect(denied.status).toBe(403)
    expect(denied.headers['access-control-allow-origin']).toBeUndefined()
    expect(pluginCalls).toBe(1)
  })

  it('thumbnail 响应由宿主解析并输出缩略图', async () => {
    const dir = tempDir()
    const thumb = path.join(dir, 'thumb.jpg')
    fs.writeFileSync(thumb, 'thumbnail-bytes')
    const serverRef: { current: LocalSyncServer | null } = { current: null }
    const seen: Array<{ id: number; quality: string }> = []
    const server = new LocalSyncServer({
      plugin: 'browser',
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      host: '127.0.0.1',
      isMediaPath: () => false,
      resolveThumbnail: async (mediaId, quality) => {
        seen.push({ id: mediaId, quality })
        return { filePath: thumb, contentType: 'image/jpeg' }
      },
      sendToPlugin: (message: HostToRuntimeMessage) => {
        if (message.type !== 'http-request') return
        serverRef.current?.handleResponse(message.id, {
          status: 200,
          thumbnail: { mediaId: 7, quality: 'standard' }
        })
      },
      log: () => {}
    })
    serverRef.current = server
    servers.push(server)
    const port = await server.start(0)
    const response = await request(port, '/v1/thumbnail/7')
    expect(response.status).toBe(200)
    expect(response.headers['content-type']).toBe('image/jpeg')
    expect(response.body).toBe('thumbnail-bytes')
    expect(seen).toEqual([{ id: 7, quality: 'standard' }])
  })

  it('请求体超限立即 413，不转发插件', async () => {
    const dir = tempDir()
    let pluginCalls = 0
    const server = new LocalSyncServer({
      plugin: 'browser',
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      host: '127.0.0.1',
      isMediaPath: () => false,
      sendToPlugin: () => {
        pluginCalls += 1
      },
      log: () => {}
    })
    servers.push(server)
    const port = await server.start(0)
    const body = 'x'.repeat(1024 * 1024 + 1)
    const response = await request(port, '/upload', {}, 'POST', body)
    expect(response.status).toBe(413)
    expect(response.body).toContain('1MB')
    expect(pluginCalls).toBe(0)
  })

  it('strictPort 在端口占用时直接失败', async () => {
    const dir = tempDir()
    const first = new LocalSyncServer({
      plugin: 'browser',
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      host: '127.0.0.1',
      isMediaPath: () => false,
      sendToPlugin: () => {},
      log: () => {}
    })
    servers.push(first)
    const port = await first.start(0)

    const second = new LocalSyncServer({
      plugin: 'browser-2',
      tls: new TlsIdentityService(path.join(dir, 'tls-2')),
      host: '127.0.0.1',
      strictPort: true,
      isMediaPath: () => false,
      sendToPlugin: () => {},
      log: () => {}
    })
    servers.push(second)
    await expect(second.start(port)).rejects.toThrow('已被占用')
  })

  it('转发 WebSocket 消息', async () => {
    const dir = tempDir()
    const serverRef: { current: LocalSyncServer | null } = { current: null }
    const received: string[] = []
    const server = new LocalSyncServer({
      plugin: 'sync',
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      isMediaPath: () => false,
      sendToPlugin: (message: HostToRuntimeMessage) => {
        if (message.type === 'ws-open') serverRef.current?.wsSend(message.connectionId, 'hello')
        if (message.type === 'ws-message') received.push(message.data)
      },
      log: () => {}
    })
    serverRef.current = server
    servers.push(server)
    const port = await server.start(0)
    const socket = new WebSocket(`wss://127.0.0.1:${port}`, { rejectUnauthorized: false })
    const message = await new Promise<string>((resolve, reject) => {
      socket.once('message', (data) => resolve(data.toString()))
      socket.once('error', reject)
    })
    expect(message).toBe('hello')
    socket.send('ping')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(received).toContain('ping')
    socket.close()
  })
})
