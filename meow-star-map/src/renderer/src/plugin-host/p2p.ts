import { invoke } from '@shared/plugin-sdk'
import { TokenBucket } from './token-bucket'

export type P2PRole = 'sender' | 'receiver'

export interface P2PConnectOptions {
  role: P2PRole
  /** 预计发送字节数；宿主据此在上传确认线前弹窗 */
  transferBytes?: number
}

export interface P2PDtlsFingerprints {
  local?: string
  remote?: string
}

export interface P2PSession {
  readonly id: string
  readonly role: P2PRole
  send(data: Uint8Array | string): Promise<void>
  onMessage(listener: (data: Uint8Array | string) => void): () => void
  onIceCandidate(listener: (candidate: RTCIceCandidateInit) => void): () => void
  onStateChange(listener: (state: RTCPeerConnectionState) => void): () => void
  onOpen(listener: () => void): () => void
  onClose(listener: () => void): () => void
  createOffer(): Promise<RTCSessionDescriptionInit>
  createAnswer(): Promise<RTCSessionDescriptionInit>
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>
  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void>
  dtlsFingerprints(): Promise<P2PDtlsFingerprints>
  close(): void
}

export interface P2PApi {
  connect(options: P2PConnectOptions): Promise<P2PSession>
}

export class P2PError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'P2PError'
  }
}

const HIGH_WATER = 4 * 1024 * 1024
const LOW_WATER = 1 * 1024 * 1024
const REPORT_BYTES = 1024 * 1024

interface P2PConfig {
  approved: boolean
  iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>
  uploadedTodayBytes: number
  uploadedMonthBytes: number
  capMbps: number
  throttled: boolean
  needsConfirm?: boolean
  softLimit?: boolean
  message?: string
}

class HostP2PSession implements P2PSession {
  readonly id: string
  private readonly pc: RTCPeerConnection
  private channel: RTCDataChannel | null = null
  private readonly bucket: TokenBucket
  private readonly messageListeners = new Set<(data: Uint8Array | string) => void>()
  private readonly iceListeners = new Set<(candidate: RTCIceCandidateInit) => void>()
  private readonly stateListeners = new Set<(state: RTCPeerConnectionState) => void>()
  private readonly openListeners = new Set<() => void>()
  private readonly closeListeners = new Set<() => void>()
  private pendingBytes = 0
  private lastReportAt = Date.now()
  private paused = false
  private closed = false
  private closeEmitted = false

  constructor(
    private readonly plugin: string,
    readonly role: P2PRole,
    config: P2PConfig
  ) {
    this.id = crypto.randomUUID()
    this.pc = new RTCPeerConnection({
      iceServers: config.iceServers as RTCIceServer[]
    })
    this.bucket = new TokenBucket({ rateBytesPerSecond: config.capMbps * 1024 * 1024 / 8 })
    this.pc.onicecandidate = (event) => {
      if (!event.candidate) return
      for (const listener of this.iceListeners) listener(event.candidate.toJSON())
    }
    this.pc.onconnectionstatechange = () => {
      for (const listener of this.stateListeners) listener(this.pc.connectionState)
      if (this.pc.connectionState === 'closed' || this.pc.connectionState === 'failed') {
        this.emitClose()
      }
    }
    this.pc.ondatachannel = (event) => {
      if (!this.channel) this.attachChannel(event.channel)
    }
    if (role === 'sender') {
      this.attachChannel(this.pc.createDataChannel('msm-share', { ordered: true }))
    }
  }

  async send(data: Uint8Array | string): Promise<void> {
    if (this.closed) throw new P2PError('closed', 'P2P 连接已关闭')
    if (this.paused) throw new P2PError('budget_exceeded', '本地上传额度已达确认线，传输已暂停')
    const channel = this.channel
    if (!channel || channel.readyState !== 'open') {
      throw new P2PError('not_open', '数据通道尚未建立')
    }
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data).byteLength : data.byteLength
    await this.bucket.take(bytes)
    if (this.closed) throw new P2PError('closed', 'P2P 连接已关闭')
    if (this.paused) throw new P2PError('budget_exceeded', '本地上传额度已达确认线，传输已暂停')
    channel.bufferedAmountLowThreshold = LOW_WATER
    const target = channel
    while (target.bufferedAmount > HIGH_WATER && !this.closed) {
      await new Promise<void>((resolve) => {
        let settled = false
        const timer = setTimeout(finish, 100)
        function finish(): void {
          if (settled) return
          settled = true
          clearTimeout(timer)
          target.onbufferedamountlow = null
          resolve()
        }
        target.onbufferedamountlow = finish
      })
    }
    if (typeof data === 'string') {
      channel.send(data)
    } else {
      channel.send(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
    }
    this.pendingBytes += bytes
    if (this.pendingBytes >= REPORT_BYTES || Date.now() - this.lastReportAt >= 1000) {
      await this.flushUsage()
    }
  }

  onMessage(listener: (data: Uint8Array | string) => void): () => void {
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  onIceCandidate(listener: (candidate: RTCIceCandidateInit) => void): () => void {
    this.iceListeners.add(listener)
    return () => this.iceListeners.delete(listener)
  }

  onStateChange(listener: (state: RTCPeerConnectionState) => void): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  onOpen(listener: () => void): () => void {
    // 通道可能在插件注册监听前就已打开，此时直接补发一次，避免等待永不触发的事件
    if (!this.closed && this.channel?.readyState === 'open') {
      listener()
      return () => {}
    }
    this.openListeners.add(listener)
    return () => this.openListeners.delete(listener)
  }

  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    const offer = await this.pc.createOffer()
    await this.pc.setLocalDescription(offer)
    return offer
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    const answer = await this.pc.createAnswer()
    await this.pc.setLocalDescription(answer)
    return answer
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    await this.pc.setRemoteDescription(description)
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    try {
      await this.pc.addIceCandidate(candidate)
    } catch {
      // 候选晚到/重复时忽略，ICE 自身会收敛
    }
  }

  async dtlsFingerprints(): Promise<P2PDtlsFingerprints> {
    const stats = await this.pc.getStats()
    const reports = new Map<string, Record<string, unknown>>()
    stats.forEach((report) => {
      reports.set(report.id, report as unknown as Record<string, unknown>)
    })
    let transport: Record<string, unknown> | undefined
    for (const report of reports.values()) {
      if (report.type === 'transport') {
        transport = report
        break
      }
    }
    const pick = (id: unknown): string | undefined => {
      if (typeof id !== 'string') return undefined
      const fingerprint = reports.get(id)?.fingerprint
      return typeof fingerprint === 'string' ? fingerprint : undefined
    }
    const local = pick(transport?.localCertificateId)
    const remote = pick(transport?.remoteCertificateId)
    return {
      ...(local ? { local } : {}),
      ...(remote ? { remote } : {})
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    void this.flushUsage().catch(() => {})
    this.bucket.cancel(new P2PError('closed', 'P2P 连接已关闭'))
    const channel = this.channel
    this.channel = null
    if (channel) {
      channel.onopen = channel.onclose = channel.onmessage = channel.onbufferedamountlow = null
      channel.close()
    }
    this.pc.onicecandidate = this.pc.onconnectionstatechange = this.pc.ondatachannel = null
    this.pc.close()
    this.emitClose()
  }

  private attachChannel(channel: RTCDataChannel): void {
    this.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      for (const listener of this.openListeners) listener()
    }
    channel.onclose = () => this.emitClose()
    channel.onmessage = (event) => {
      const data =
        typeof event.data === 'string' ? event.data : new Uint8Array(event.data as ArrayBuffer)
      for (const listener of this.messageListeners) listener(data)
    }
    if (channel.readyState === 'open') {
      for (const listener of this.openListeners) listener()
    }
  }

  private emitClose(): void {
    if (this.closeEmitted) return
    this.closeEmitted = true
    for (const listener of this.closeListeners) listener()
    this.messageListeners.clear()
    this.iceListeners.clear()
    this.stateListeners.clear()
    this.openListeners.clear()
    this.closeListeners.clear()
  }

  private async flushUsage(): Promise<void> {
    const bytes = this.pendingBytes
    if (bytes === 0) return
    this.pendingBytes = 0
    this.lastReportAt = Date.now()
    let result: { paused: boolean; message?: string }
    try {
      result = (await invoke('net:p2p-report', { plugin: this.plugin, bytes })) as {
        paused: boolean
        message?: string
      }
    } catch (error) {
      this.pendingBytes += bytes
      throw error
    }
    if (result.paused) {
      this.paused = true
      throw new P2PError('budget_exceeded', result.message ?? '本地上传额度已达确认线')
    }
  }
}

export function createP2PApi(plugin: string): P2PApi {
  return {
    connect: async (options) => {
      const config = (await invoke('net:p2p-config', { plugin })) as P2PConfig
      if (!config.approved) {
        throw new P2PError('not_authorized', '点对点传输未获授权，请在插件管理中重新允许')
      }
      if (options.transferBytes && options.transferBytes > 0) {
        const decision = (await invoke('net:p2p-authorize', {
          plugin,
          bytes: options.transferBytes
        })) as P2PConfig
        if (!decision.approved) {
          throw new P2PError('budget_exceeded', decision.message ?? '上传额度未确认，已取消传输')
        }
      }
      return new HostP2PSession(plugin, options.role, config)
    }
  }
}
