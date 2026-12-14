import { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { PluginWsClientService, type ManagedWsEvent } from './ws-client'

const servers: WebSocketServer[] = []

async function startServer(
  onConnection: (socket: import('ws').WebSocket, server: WebSocketServer) => void
): Promise<{ port: number; wss: WebSocketServer }> {
  const wss = new WebSocketServer({ port: 0 })
  servers.push(wss)
  wss.on('connection', (socket) => onConnection(socket, wss))
  await new Promise<void>((resolve) => wss.once('listening', resolve))
  const address = wss.address()
  if (typeof address === 'string' || !address) throw new Error('no port')
  return { port: address.port, wss }
}

function waitEvent(
  events: ManagedWsEvent[],
  predicate: (event: ManagedWsEvent) => boolean
): Promise<ManagedWsEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('event timeout')), 5000)
    const tick = (): void => {
      const found = events.find(predicate)
      if (found) {
        clearTimeout(timer)
        resolve(found)
        return
      }
      setTimeout(tick, 10)
    }
    tick()
  })
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

describe('PluginWsClientService', () => {
  it('连接、收发文本消息', async () => {
    const { port } = await startServer((socket) => {
      socket.on('message', (data) => socket.send(`echo:${data.toString()}`))
    })
    const events: ManagedWsEvent[] = []
    const svc = new PluginWsClientService({
      allowInsecureLocalhost: true,
      onEvent: (event) => events.push(event)
    })
    const id = await svc.open('p', `ws://127.0.0.1:${port}/ws`, ['127.0.0.1'])
    await waitEvent(events, (event) => event.type === 'open')
    svc.send('p', id, 'hello')
    const message = await waitEvent(events, (event) => event.type === 'message')
    expect(message.type === 'message' && message.data).toBe('echo:hello')
    svc.close('p', id)
    svc.dispose()
  })

  it('拒绝未声明域名与非 wss', async () => {
    const svc = new PluginWsClientService({ onEvent: () => {} })
    await expect(svc.open('p', 'https://example.com/ws', ['example.com'])).rejects.toThrow('wss')
    await expect(svc.open('p', 'wss://other.example.com/ws', ['example.com'])).rejects.toThrow(
      '未在 manifest'
    )
    svc.dispose()
  })

  it('拒绝未授权域名', async () => {
    const svc = new PluginWsClientService({
      isApprovedHost: () => false,
      onEvent: () => {}
    })
    await expect(
      svc.open('p', 'wss://signal.example.com/ws', ['signal.example.com'])
    ).rejects.toThrow('未授权')
    svc.dispose()
  })

  it('开发态回环地址免 manifest 声明与授权', async () => {
    const svc = new PluginWsClientService({
      allowInsecureLocalhost: true,
      isApprovedHost: () => false,
      onEvent: () => {}
    })
    const id = await svc.open('p', 'ws://127.0.0.1:1/ws', [])
    svc.close('p', id)
    svc.dispose()
    const strict = new PluginWsClientService({ onEvent: () => {} })
    await expect(strict.open('p', 'ws://127.0.0.1:1/ws', [])).rejects.toThrow('wss')
    strict.dispose()
  })

  it('断线自动重连并通知 open(reconnected)', async () => {
    let connections = 0
    const { port } = await startServer((socket) => {
      connections += 1
      if (connections === 1) socket.close(1011, 'boom')
    })
    const events: ManagedWsEvent[] = []
    const svc = new PluginWsClientService({
      allowInsecureLocalhost: true,
      onEvent: (event) => events.push(event)
    })
    const id = await svc.open('p', `ws://127.0.0.1:${port}/ws`, ['127.0.0.1'])
    await waitEvent(events, (event) => event.type === 'close')
    await waitEvent(events, (event) => event.type === 'open' && event.reconnected)
    expect(connections).toBe(2)
    svc.close('p', id)
    svc.dispose()
  })
})
