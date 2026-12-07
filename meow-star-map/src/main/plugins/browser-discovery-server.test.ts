import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import https from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { BrowserDiscoveryServer } from './browser-discovery-server'
import { BrowserServiceRegistry } from './browser-services'
import { TlsIdentityService } from '../sync/tls-identity'

const dirs: string[] = []
const servers: BrowserDiscoveryServer[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-discovery-'))
  dirs.push(dir)
  return dir
}

function request(
  port: number,
  pathName: string,
  headers: Record<string, string> = {},
  method = 'GET'
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: '127.0.0.1', port, path: pathName, method, headers, rejectUnauthorized: false },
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
  for (const server of servers.splice(0)) await server.stop()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('BrowserDiscoveryServer', () => {
  it('按 Origin 下发服务列表，不包含 token', async () => {
    const dir = tempDir()
    const registry = new BrowserServiceRegistry()
    registry.register({
      plugin: 'com.example.nuanlifang',
      listenerId: 'web',
      version: '1.0.0',
      title: '暖立方',
      url: 'https://127.0.0.1:27125',
      transports: ['https'],
      origins: ['https://site.example'],
      auth: 'plugin'
    })
    const discovery = new BrowserDiscoveryServer({
      registry,
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      port: 0
    })
    servers.push(discovery)
    await discovery.sync()
    const port = discovery.listenPort

    const allowed = await request(
      port,
      '/.well-known/meowstarmap/services',
      { origin: 'https://site.example' }
    )
    expect(allowed.status).toBe(200)
    expect(allowed.headers['access-control-allow-origin']).toBe('https://site.example')
    const body = JSON.parse(allowed.body) as {
      services: Array<Record<string, unknown>>
    }
    expect(body.services).toHaveLength(1)
    expect(body.services[0]).toMatchObject({
      plugin: 'com.example.nuanlifang',
      url: 'https://127.0.0.1:27125',
      auth: 'plugin'
    })
    expect(allowed.body).not.toContain('token')

    const preflight = await request(
      port,
      '/.well-known/meowstarmap/services',
      {
        origin: 'https://site.example',
        'access-control-request-method': 'GET',
        'access-control-request-private-network': 'true'
      },
      'OPTIONS'
    )
    expect(preflight.status).toBe(204)
    expect(preflight.headers['access-control-allow-private-network']).toBe('true')

    const denied = await request(
      port,
      '/.well-known/meowstarmap/services',
      { origin: 'https://evil.example' }
    )
    expect(denied.status).toBe(403)
  })

  it('同一插件可注册多个 listener，并按 listener 注销', () => {
    const registry = new BrowserServiceRegistry()
    const base = {
      plugin: 'com.example.nuanlifang',
      version: '1.0.0',
      title: '暖立方',
      transports: ['https'],
      origins: ['https://site.example'],
      auth: 'plugin' as const
    }
    registry.register({ ...base, listenerId: 'web', url: 'https://127.0.0.1:27125' })
    registry.register({ ...base, listenerId: 'admin', url: 'https://127.0.0.1:27127' })
    expect(registry.list()).toHaveLength(2)
    registry.unregister(base.plugin, 'web')
    expect(registry.list()).toMatchObject([{ listenerId: 'admin' }])
    registry.unregister(base.plugin)
    expect(registry.list()).toHaveLength(0)
  })

  it('没有服务时停止发现端口', async () => {
    const dir = tempDir()
    const registry = new BrowserServiceRegistry()
    registry.register({
      plugin: 'com.example.nuanlifang',
      listenerId: 'web',
      version: '1.0.0',
      title: '暖立方',
      url: 'https://127.0.0.1:27125',
      transports: ['https'],
      origins: ['https://site.example'],
      auth: 'plugin'
    })
    const discovery = new BrowserDiscoveryServer({
      registry,
      tls: new TlsIdentityService(path.join(dir, 'tls')),
      port: 0
    })
    servers.push(discovery)
    await discovery.sync()
    expect(discovery.listenPort).toBeGreaterThan(0)
    registry.unregister('com.example.nuanlifang')
    await discovery.sync()
    expect(discovery.listenPort).toBe(0)
  })
})
