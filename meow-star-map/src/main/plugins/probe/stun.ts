export interface StunEndpoint {
  host: string
  port?: number
}

export interface StunMapping {
  address: string
  port: number
}

const MAGIC_COOKIE = 0x2112a442
const BINDING_REQUEST = 0x0001
const BINDING_SUCCESS = 0x0101
const ATTR_MAPPED_ADDRESS = 0x0001
const ATTR_XOR_MAPPED_ADDRESS = 0x0020

export function createBindingRequest(transactionId: Buffer): Buffer {
  if (transactionId.byteLength !== 12) throw new Error('STUN 事务 id 必须是 12 字节')
  const packet = Buffer.alloc(20)
  packet.writeUInt16BE(BINDING_REQUEST, 0)
  packet.writeUInt16BE(0, 2)
  packet.writeUInt32BE(MAGIC_COOKIE, 4)
  transactionId.copy(packet, 8)
  return packet
}

export function parseBindingResponse(
  packet: Buffer,
  transactionId: Buffer
): StunMapping | null {
  if (packet.byteLength < 20) return null
  if (packet.readUInt16BE(0) !== BINDING_SUCCESS) return null
  if (packet.readUInt32BE(4) !== MAGIC_COOKIE) return null
  if (!packet.subarray(8, 20).equals(transactionId)) return null
  const length = packet.readUInt16BE(2)
  let offset = 20
  const end = Math.min(packet.byteLength, 20 + length)
  while (offset + 4 <= end) {
    const type = packet.readUInt16BE(offset)
    const size = packet.readUInt16BE(offset + 2)
    const value = packet.subarray(offset + 4, offset + 4 + size)
    if (type === ATTR_XOR_MAPPED_ADDRESS) {
      const mapped = decodeAddress(value, transactionId, true)
      if (mapped) return mapped
    }
    if (type === ATTR_MAPPED_ADDRESS) {
      const mapped = decodeAddress(value, transactionId, false)
      if (mapped) return mapped
    }
    offset += 4 + Math.ceil(size / 4) * 4
  }
  return null
}

function decodeAddress(
  value: Buffer,
  transactionId: Buffer,
  xor: boolean
): StunMapping | null {
  if (value.byteLength < 8) return null
  const family = value[1]
  let port = value.readUInt16BE(2)
  let address: string
  if (family === 0x01) {
    const raw = value.subarray(4, 8)
    if (xor) {
      port ^= MAGIC_COOKIE >>> 16
      for (let index = 0; index < 4; index += 1) {
        raw[index] = raw[index]! ^ ((MAGIC_COOKIE >>> (24 - index * 8)) & 0xff)
      }
    }
    address = [...raw].join('.')
  } else if (family === 0x02 && value.byteLength >= 20) {
    const raw = Buffer.from(value.subarray(4, 20))
    if (xor) {
      port ^= MAGIC_COOKIE >>> 16
      const mask = Buffer.alloc(16)
      mask.writeUInt32BE(MAGIC_COOKIE, 0)
      transactionId.copy(mask, 4)
      for (let index = 0; index < 16; index += 1) raw[index] = raw[index]! ^ mask[index]!
    }
    address = formatIpv6(raw)
  } else {
    return null
  }
  return { address, port }
}

function formatIpv6(raw: Buffer): string {
  const groups: string[] = []
  for (let index = 0; index < 16; index += 2) {
    groups.push(raw.readUInt16BE(index).toString(16))
  }
  return groups.join(':').replace(/(^|:)0(:0)+(:|$)/, '::')
}
