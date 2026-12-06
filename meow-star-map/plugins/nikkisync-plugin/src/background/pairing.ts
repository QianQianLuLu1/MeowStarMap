import { createHash, createPublicKey, randomBytes } from 'node:crypto'
import type { PluginContext } from './context'
import type { ServerIdentity } from './identity'
import {
  PROTOCOL_VERSION,
  buildPairingUri,
  type PairRequest,
  type PairResponse
} from '../shared/protocol'

const SESSIONS_KEY = 'pairing.sessions'
const DEVICES_KEY = 'paired.devices'
const DEFAULT_TTL_MS = 5 * 60_000
const LAST_SEEN_PERSIST_MS = 60_000

interface PairingSession {
  hash: string
  expiresAt: string
}

export interface StoredDevice {
  deviceId: string
  deviceName: string
  platform: 'ios' | 'android'
  publicKey: string
  credentialHash: string
  appVersion: string
  pairedAt: string
  lastSeenAt: string | null
  revokedAt: string | null
}

export type PairingErrorCode = 'bad_request' | 'pairing_invalid' | 'pairing_expired'

export class PairingError extends Error {
  constructor(readonly code: PairingErrorCode) {
    super(`pairing failed: ${code}`)
    this.name = 'PairingError'
  }
}

export interface PairingOffer {
  content: string
  expiresAt: string
  serverId: string
  host: string
  port: number
  fingerprintSha256: string
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function requireText(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value === '') throw new PairingError('bad_request')
}

function assertParseablePublicKey(value: string): void {
  try {
    if (value.includes('BEGIN PUBLIC KEY')) createPublicKey(value)
    else createPublicKey({ key: Buffer.from(value, 'base64url'), format: 'der', type: 'spki' })
  } catch {
    throw new PairingError('bad_request')
  }
}

export class PairingStore {
  private sessions: PairingSession[] = []
  private devices: Record<string, StoredDevice> = {}
  private queue: Promise<void> = Promise.resolve()

  constructor(
    private readonly ctx: PluginContext,
    private readonly identity: ServerIdentity
  ) {}

  async init(): Promise<void> {
    this.sessions = (await this.ctx.storage.get<PairingSession[]>(SESSIONS_KEY)) ?? []
    this.devices = (await this.ctx.storage.get<Record<string, StoredDevice>>(DEVICES_KEY)) ?? {}
    this.pruneSessions()
  }

  private pruneSessions(): void {
    const now = Date.now()
    this.sessions = this.sessions.filter((session) => Date.parse(session.expiresAt) > now)
  }

  private persist(): Promise<void> {
    this.queue = this.queue
      .then(async () => {
        this.pruneSessions()
        await this.ctx.storage.set(SESSIONS_KEY, this.sessions)
        await this.ctx.storage.set(DEVICES_KEY, this.devices)
      })
      .catch((error) => {
        this.ctx.log('warn', `同步状态保存失败: ${String(error)}`)
      })
    return this.queue
  }

  async createOffer(input: {
    hosts: string[]
    port: number
    fingerprintSha256: string
    ttlMs?: number
  }): Promise<PairingOffer> {
    const hosts = [...new Set(input.hosts.filter((host) => host.length > 0))]
    if (hosts.length === 0) throw new Error('没有可用的局域网地址')
    const token = randomBytes(24).toString('base64url')
    const expiresAt = new Date(Date.now() + (input.ttlMs ?? DEFAULT_TTL_MS)).toISOString()
    this.sessions.push({ hash: sha256Hex(token), expiresAt })
    await this.persist()
    return {
      content: buildPairingUri({
        scheme: 'nikki-sync',
        action: 'pair',
        serverId: this.identity.serverId,
        host: hosts[0]!,
        hosts,
        port: input.port,
        pairingToken: token,
        protocolVersion: PROTOCOL_VERSION,
        expiresAt,
        tlsFingerprintSha256: input.fingerprintSha256
      }),
      expiresAt,
      serverId: this.identity.serverId,
      host: hosts[0]!,
      port: input.port,
      fingerprintSha256: input.fingerprintSha256
    }
  }

  async redeem(request: PairRequest): Promise<PairResponse> {
    requireText(request?.pairingToken)
    const device = request.device
    if (!device) throw new PairingError('bad_request')
    requireText(device.deviceId)
    requireText(device.deviceName)
    if (device.platform !== 'ios' && device.platform !== 'android') {
      throw new PairingError('bad_request')
    }
    requireText(device.publicKey)
    assertParseablePublicKey(device.publicKey)

    const hash = sha256Hex(request.pairingToken)
    const index = this.sessions.findIndex((session) => session.hash === hash)
    if (index < 0) throw new PairingError('pairing_invalid')
    const session = this.sessions[index]!
    if (Date.parse(session.expiresAt) <= Date.now()) {
      this.sessions.splice(index, 1)
      await this.persist()
      throw new PairingError('pairing_expired')
    }
    this.sessions.splice(index, 1)

    const credential = randomBytes(32).toString('base64url')
    const now = new Date().toISOString()
    this.devices[device.deviceId] = {
      deviceId: device.deviceId,
      deviceName: device.deviceName,
      platform: device.platform,
      publicKey: device.publicKey,
      credentialHash: sha256Hex(credential),
      appVersion: device.appVersion ?? '',
      pairedAt: now,
      lastSeenAt: now,
      revokedAt: null
    }
    await this.persist()
    // 一次性码兑换后立即从 UI 快照移除，避免重复展示已失效二维码
    await this.ctx.storage.remove('sync.pairing')
    return {
      serverId: this.identity.serverId,
      serverName: this.identity.serverName,
      serverPublicKey: this.identity.publicKeyPem,
      deviceCredential: credential,
      protocolVersion: PROTOCOL_VERSION
    }
  }

  getDeviceRow(deviceId: string): { public_key: string; revoked_at: string | null } | null {
    const device = this.devices[deviceId]
    if (!device) return null
    return { public_key: device.publicKey, revoked_at: device.revokedAt }
  }

  touchDevice(deviceId: string): void {
    const device = this.devices[deviceId]
    if (!device) return
    const now = Date.now()
    if (device.lastSeenAt && now - Date.parse(device.lastSeenAt) < LAST_SEEN_PERSIST_MS) return
    device.lastSeenAt = new Date(now).toISOString()
    void this.persist()
  }

  listDevices(): Array<Omit<StoredDevice, 'publicKey' | 'credentialHash'>> {
    return Object.values(this.devices)
      .sort((a, b) => b.pairedAt.localeCompare(a.pairedAt))
      .map(({ publicKey: _publicKey, credentialHash: _credentialHash, ...rest }) => rest)
  }

  async revoke(deviceId: string): Promise<boolean> {
    const device = this.devices[deviceId]
    if (!device || device.revokedAt) return false
    device.revokedAt = new Date().toISOString()
    await this.persist()
    return true
  }
}
