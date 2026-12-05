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
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: pathName,
        method: 'GET',
        headers,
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
    req.end()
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
