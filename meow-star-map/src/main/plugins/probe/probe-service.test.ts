import dgram from 'node:dgram'
import { afterEach, describe, expect, it } from 'vitest'
import { NetworkProbeService, computeConfidence } from './probe-service'
import { createBindingRequest, parseBindingResponse } from './stun'

const sockets: dgram.Socket[] = []

function xorMapped(address: string, port: number, transaction: Buffer): Buffer {
  const attr = Buffer.alloc(8)
  attr[0] = 0
  attr[1] = 0x01
  attr.writeUInt16BE(port ^ 0x2112, 2)
  const bytes = address.split('.').map((item) => Number(item))
  const cookie = [0x21, 0x12, 0xa4, 0x42]
  for (let index = 0; index < 4; index += 1) attr[4 + index] = bytes[index]! ^ cookie[index]!
  const header = Buffer.alloc(20)
  header.writeUInt16BE(0x0101, 0)
  header.writeUInt16BE(12, 2)
  header.writeUInt32BE(0x2112a442, 4)
  transaction.copy(header, 8)
  const attrHeader = Buffer.alloc(4)
  attrHeader.writeUInt16BE(0x0020, 0)
  attrHeader.writeUInt16BE(8, 2)
  return Buffer.concat([header, attrHeader, attr])
}

async function fakeStun(publicPort: number): Promise<number> {
  const socket = dgram.createSocket('udp4')
  sockets.push(socket)
  socket.on('message', (packet, remote) => {
    const transaction = packet.subarray(8, 20)
    socket.send(xorMapped('203.0.113.7', publicPort, transaction), remote.port, remote.address)
  })
  await new Promise<void>((resolve) => socket.bind({ address: '127.0.0.1', port: 0 }, resolve))
  const address = socket.address()
  if (typeof address === 'string') throw new Error('bad address')
  return address.port
}

const budget = {
  uploadedTodayBytes: 0,
  uploadedMonthBytes: 0,
  capMbps: 20,
  throttled: false
}

afterEach(() => {
  for (const socket of sockets.splice(0)) {
    try {
      socket.close()
    } catch {
      // closed
    }
  }
})

describe('STUN codec', () => {
  it('解析 XOR-MAPPED-ADDRESS', () => {
    const transaction = Buffer.alloc(12, 7)
    const packet = xorMapped('198.51.100.9', 51820, transaction)
    expect(parseBindingResponse(packet, transaction)).toEqual({
      address: '198.51.100.9',
      port: 51820
    })
    expect(parseBindingResponse(packet, Buffer.alloc(12, 8))).toBeNull()
  })

  it('拒绝错误事务 id 的请求体', () => {
    expect(() => createBindingRequest(Buffer.alloc(8))).toThrow('12')
  })
})

describe('NetworkProbeService', () => {
  it('置信度取决于响应数、映射一致性与隧道出口', () => {
    expect(computeConfidence(3, true, false)).toBe('high')
    expect(computeConfidence(3, true, true)).toBe('medium')
    expect(computeConfidence(2, true, false)).toBe('medium')
    expect(computeConfidence(3, false, false)).toBe('low')
    expect(computeConfidence(1, true, false)).toBe('low')
  })

  it('多端点同一映射判 EIM，并给出一致置信度', async () => {
    const [a, b, c] = await Promise.all([fakeStun(40000), fakeStun(40000), fakeStun(40000)])
    const service = new NetworkProbeService({
      endpoints: [
        { host: '127.0.0.1', port: a },
        { host: '127.0.0.1', port: b },
        { host: '127.0.0.1', port: c }
      ],
      timeoutMs: 300,
      cacheTtlMs: 1000,
      getBudget: () => budget
    })
    const summary = await service.probe()
    expect(summary.ipv4.udpAllowed).toBe(true)
    expect(summary.ipv4.mapping).toBe('eim')
    expect(summary.ipv4.egress).toBe('public')
    expect(summary.budget.capMbps).toBe(20)
  })

  it('同一公网 IP 不同端口判对称', async () => {
    const [a, b] = await Promise.all([fakeStun(40001), fakeStun(40002)])
    const service = new NetworkProbeService({
      endpoints: [
        { host: '127.0.0.1', port: a },
        { host: '127.0.0.1', port: b }
      ],
      timeoutMs: 300,
      getBudget: () => budget
    })
    const summary = await service.probe()
    expect(summary.ipv4.mapping).toBe('apdm')
    expect(summary.reasons).toContain('symmetric_likely')
  })

  it('全部超时标记 udp 不可用但保持低置信度', async () => {
    const service = new NetworkProbeService({
      endpoints: [{ host: '127.0.0.1', port: 9 }],
      timeoutMs: 100,
      getBudget: () => budget
    })
    const summary = await service.probe()
    expect(summary.ipv4.udpAllowed).toBe(false)
    expect(summary.confidence).toBe('low')
    expect(summary.reasons).toContain('udp_timeout')
  })

  it('缓存命中与强制重探', async () => {
    const [a] = await Promise.all([fakeStun(40000)])
    const service = new NetworkProbeService({
      endpoints: [{ host: '127.0.0.1', port: a }],
      timeoutMs: 200,
      cacheTtlMs: 60_000,
      getBudget: () => budget
    })
    const first = await service.probe()
    const second = await service.probe()
    expect(second.probedAt).toBe(first.probedAt)
    const forced = await service.probe(true)
    expect(forced).not.toBe(first)
  })
})
