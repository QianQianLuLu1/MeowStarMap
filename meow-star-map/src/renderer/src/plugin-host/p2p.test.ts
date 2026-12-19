import { afterEach, describe, expect, it, vi } from 'vitest'
import { createP2PApi } from './p2p'

class FakeChannel {
  readyState: RTCDataChannelState = 'open'
  bufferedAmount = 0
  bufferedAmountLowThreshold = 0
  binaryType = 'arraybuffer'
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onbufferedamountlow: (() => void) | null = null
  send = vi.fn()
  close = vi.fn()
}

class FakePeerConnection {
  connectionState: RTCPeerConnectionState = 'connected'
  onicecandidate: ((event: { candidate: null }) => void) | null = null
  onconnectionstatechange: (() => void) | null = null
  ondatachannel: ((event: { channel: FakeChannel }) => void) | null = null
  channel = new FakeChannel()
  createDataChannel = vi.fn(() => this.channel)
  close = vi.fn()
}

describe('HostP2PSession 生命周期', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('数据通道已打开后再注册 onOpen 也能立即收到通知（边界）', async () => {
    const pc = new FakePeerConnection()
    vi.stubGlobal('RTCPeerConnection', function FakeRTCPeerConnection() {
      return pc
    })
    vi.stubGlobal('window', {
      msm: {
        call: vi.fn(async () => ({
          approved: true,
          iceServers: [],
          uploadedTodayBytes: 0,
          uploadedMonthBytes: 0,
          capMbps: 20,
          throttled: false
        }))
      }
    })

    const session = await createP2PApi('demo.plugin').connect({ role: 'sender' })
    const opened = vi.fn()
    session.onOpen(opened)
    expect(opened).toHaveBeenCalledTimes(1)
    session.close()
    expect(pc.close).toHaveBeenCalledTimes(1)
  })
})