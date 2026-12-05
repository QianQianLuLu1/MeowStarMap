import type { NetworkInterfaceInfo } from 'node:os'
import { describe, expect, it } from 'vitest'
import { listLanAddresses } from './lan-addresses'

function info(
  address: string,
  options: { family?: string; internal?: boolean } = {}
): NetworkInterfaceInfo {
  return {
    address,
    netmask: '255.255.255.0',
    family: options.family ?? 'IPv4',
    mac: '00:00:00:00:00:00',
    internal: options.internal ?? false,
    cidr: `${address}/24`
  } as NetworkInterfaceInfo
}

describe('listLanAddresses', () => {
  it('过滤回环、链路本地与 IPv6，私有网段优先', () => {
    const result = listLanAddresses({
      Ethernet: [
        info('8.8.4.4'),
        info('192.168.1.20'),
        info('127.0.0.1'),
        info('169.254.10.2'),
        info('fe80::1', { family: 'IPv6' })
      ],
      WiFi: [info('10.0.0.8'), info('192.168.1.20')],
      Loopback: [info('127.0.0.1', { internal: true })]
    })
    expect(result.map((item) => item.address)).toEqual(['192.168.1.20', '10.0.0.8', '8.8.4.4'])
    expect(result[0]?.interfaceName).toBe('Ethernet')
    expect(result[1]?.interfaceName).toBe('WiFi')
  })
})
