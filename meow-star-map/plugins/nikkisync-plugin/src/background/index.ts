import { AuthService } from './auth'
import type { PluginContext, Socket } from './context'
import { ensureServerIdentity } from './identity'
import { LibraryCache, type LibraryChange } from './library'
import { PairingStore } from './pairing'
import { createRouter } from './router'
import { PROTOCOL_VERSION, type WsEvent } from '../shared/protocol'

const STATUS_KEY = 'sync.status'
const PAIRING_KEY = 'sync.pairing'
const DEVICES_KEY = 'sync.devices'
const LIBRARY_REFRESH_MS = 20_000

interface SyncCommand {
  action: 'pair' | 'revoke' | 'refresh'
  deviceId?: string
}

export interface SyncStatus {
  running: boolean
  port: number | null
  addresses: string[]
  fingerprintSha256: string | null
  serverId: string | null
  serverName: string | null
  libraryRevision: number
  deviceCount: number
  updatedAt: string
}

let timers: NodeJS.Timeout[] = []
let sockets = new Set<Socket>()

function logFor(ctx: PluginContext, level: 'info' | 'warn' | 'error', message: string): void {
  try {
    ctx.log(level, message)
  } catch {
    // 日志不可用不阻塞协议
  }
}

export async function activate(ctx: PluginContext): Promise<void> {
  const identity = await ensureServerIdentity(ctx)
  const tls = await ctx.tls.identity()
  const pairing = new PairingStore(ctx, identity)
  await pairing.init()
  const library = new LibraryCache(ctx)

  const auth = new AuthService(
    {
      getDevice: (deviceId) => pairing.getDeviceRow(deviceId),
      touchDevice: (deviceId) => pairing.touchDevice(deviceId),
      logger: {
        info: (message) => logFor(ctx, 'info', message),
        warn: (message) => logFor(ctx, 'warn', message)
      }
    },
    { clockSkewMs: 5 * 60_000 }
  )

  let lastChanges: LibraryChange[] = []
  try {
    lastChanges = await library.refreshAll()
  } catch (error) {
    logFor(ctx, 'warn', `初始图库扫描失败: ${String(error)}`)
  }

  let current: SyncStatus = {
    running: false,
    port: null,
    addresses: [],
    fingerprintSha256: tls.fingerprintSha256,
    serverId: identity.serverId,
    serverName: identity.serverName,
    libraryRevision: library.libraryRevision,
    deviceCount: pairing.listDevices().filter((device) => !device.revokedAt).length,
    updatedAt: new Date().toISOString()
  }
  const notifyUi = (): void => {
    try {
      ctx.events.emit('change')
    } catch (error) {
      logFor(ctx, 'warn', `UI 事件推送失败: ${String(error)}`)
    }
  }
  const writeStatus = (): Promise<void> =>
    ctx.storage
      .set(STATUS_KEY, current)
      .then(notifyUi)
      .catch((error) => {
        logFor(ctx, 'warn', `状态写入失败: ${String(error)}`)
      })
  await writeStatus()
  let devicesSignature = ''
  const syncDevicesSnapshot = async (): Promise<void> => {
    const list = pairing.listDevices()
    const signature = JSON.stringify(list)
    if (signature === devicesSignature) return
    devicesSignature = signature
    await ctx.storage.set(DEVICES_KEY, list).catch(() => {})
    notifyUi()
    const deviceCount = list.filter((device) => !device.revokedAt).length
    if (deviceCount !== current.deviceCount) {
      current = { ...current, deviceCount, updatedAt: new Date().toISOString() }
      await writeStatus()
    }
  }

  const broadcast = (change: LibraryChange): void => {
    const event: WsEvent = {
      event: change.deleted ? 'asset.deleted' : change.created ? 'asset.created' : 'asset.updated',
      revision: change.revision,
      assetId: change.assetId,
      occurredAt: new Date().toISOString()
    }
    for (const socket of sockets) {
      try {
        socket.send(JSON.stringify(event))
      } catch {
        sockets.delete(socket)
      }
    }
  }

  const broadcastChanges = (changes: LibraryChange[]): void => {
    for (const change of changes) broadcast(change)
  }

  const router = createRouter({
    identity,
    auth,
    pairing,
    library,
    getAddresses: () => current.addresses,
    fingerprintSha256: tls.fingerprintSha256,
    log: (level, message) => logFor(ctx, level, message)
  })

  const { port, addresses } = await ctx.net.serve({
    port: 27124,
    onRequest: (request) => router(request),
    onWebSocket: (socket) => {
      void (async () => {
        const result = await auth.verifyRequest({
          method: 'GET',
          url: socket.url,
          headers: socket.headers
        })
        if (!result.ok) {
          logFor(ctx, 'warn', `WS 鉴权失败: ${result.reason}`)
          socket.close()
          return
        }
        sockets.add(socket)
        socket.onClose(() => sockets.delete(socket))
        socket.onMessage(() => {})
        const hello: WsEvent = {
          event: 'server.hello',
          protocolVersion: PROTOCOL_VERSION,
          serverId: identity.serverId,
          libraryRevision: library.libraryRevision,
          occurredAt: new Date().toISOString()
        }
        socket.send(JSON.stringify(hello))
      })().catch((error) => {
        logFor(ctx, 'warn', `WS 初始化失败: ${String(error)}`)
        socket.close()
      })
    }
  })

  current = {
    ...current,
    running: true,
    port,
    addresses,
    updatedAt: new Date().toISOString()
  }
  await writeStatus()
  await syncDevicesSnapshot()
  if (lastChanges.length > 0) broadcastChanges(lastChanges)
  lastChanges = []

  let pairingBusy = false

  const handleCommand = async (command: SyncCommand): Promise<void> => {
    if (pairingBusy) return
    pairingBusy = true
    try {
      if (command.action === 'pair') {
        const offer = await pairing.createOffer({
          hosts: current.addresses,
          port,
          fingerprintSha256: tls.fingerprintSha256
        })
        await ctx.storage.set(PAIRING_KEY, offer)
        notifyUi()
        logFor(ctx, 'info', `配对码已生成: host=${offer.host} port=${offer.port}`)
      } else if (command.action === 'revoke' && command.deviceId) {
        await pairing.revoke(command.deviceId)
        await syncDevicesSnapshot()
      } else if (command.action === 'refresh') {
        const changes = await library.refreshAll()
        broadcastChanges(changes)
        current = { ...current, libraryRevision: library.libraryRevision }
        await writeStatus()
      }
    } catch (error) {
      logFor(ctx, 'warn', `命令执行失败 ${command.action}: ${String(error)}`)
    } finally {
      pairingBusy = false
      await syncDevicesSnapshot()
    }
  }

  // 渲染层通过 ctx.handlers.call 直接读取快照/触发命令，状态变化经 ctx.events 推送
  ctx.handlers.register('snapshot', async () => ({
    status: await ctx.storage.get(STATUS_KEY),
    pairing: await ctx.storage.get(PAIRING_KEY),
    devices: (await ctx.storage.get(DEVICES_KEY)) ?? []
  }))
  ctx.handlers.register('command', async (payload) => {
    const command = payload as SyncCommand | undefined
    if (
      !command ||
      (command.action !== 'pair' && command.action !== 'revoke' && command.action !== 'refresh')
    ) {
      throw new Error('无效的同步命令')
    }
    await handleCommand(command)
    return { ok: true }
  })

  timers.push(
    setInterval(() => {
      void library
        .refreshAll()
        .then(async (changes) => {
          if (changes.length > 0) {
            broadcastChanges(changes)
            current = {
              ...current,
              libraryRevision: library.libraryRevision,
              updatedAt: new Date().toISOString()
            }
            await writeStatus()
          }
        })
        .catch((error) => logFor(ctx, 'warn', `增量扫描失败: ${String(error)}`))
    }, LIBRARY_REFRESH_MS)
  )

  logFor(ctx, 'info', `同步服务已启动: port=${port} revision=${library.libraryRevision}`)
}

export async function deactivate(): Promise<void> {
  for (const timer of timers) clearInterval(timer)
  timers = []
  for (const socket of sockets) {
    try {
      socket.close()
    } catch {
      // 连接可能已断开
    }
  }
  sockets = new Set()
}
