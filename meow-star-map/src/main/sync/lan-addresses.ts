import os from 'node:os'

export interface LanAddress {
  address: string
  interfaceName: string
}

const LINK_LOCAL = /^169\.254\./
const LOOPBACK = /^127\./

function isPrivate(address: string): boolean {
  return (
    address.startsWith('10.') ||
    address.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(address)
  )
}

/** 局域网 IPv4 地址：排除回环/链路本地，私有网段优先，供配对二维码展示 */
export function listLanAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): LanAddress[] {
  const seen = new Set<string>()
  const result: LanAddress[] = []
  for (const [interfaceName, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.internal || info.family !== 'IPv4') continue
      if (!info.address || LOOPBACK.test(info.address) || LINK_LOCAL.test(info.address)) continue
      if (seen.has(info.address)) continue
      seen.add(info.address)
      result.push({ address: info.address, interfaceName })
    }
  }
  return result.sort((a, b) => Number(isPrivate(b.address)) - Number(isPrivate(a.address)))
}
