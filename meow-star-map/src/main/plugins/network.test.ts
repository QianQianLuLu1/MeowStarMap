import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isPrivateAddress } from './network'
import { NetworkApprovalStore } from './network-store'

const tempDirs: string[] = []

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-network-'))
  tempDirs.push(dir)
  return path.join(dir, 'approvals.json')
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('isPrivateAddress', () => {
  it('阻止内网、回环、链路本地与保留网段', () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.1.1',
      '100.64.0.1',
      '198.18.0.17',
      '198.19.255.254',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:192.168.1.1'
    ]) {
      expect(isPrivateAddress(address), address).toBe(true)
    }
  })

  it('放行公网地址', () => {
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
      expect(isPrivateAddress(address), address).toBe(false)
    }
  })
})

describe('NetworkApprovalStore', () => {
  it('合并域名授权、保存端点并持久化', () => {
    const file = tempFile()
    const store = new NetworkApprovalStore(file)
    expect(store.get('plugin')).toEqual({ approvedHosts: [], endpoints: [] })

    store.approveHosts('plugin', ['api.example.com'])
    store.approveHosts('plugin', ['api.example.com', 'cdn.example.com'])
    store.setEndpoint('plugin', {
      origin: 'https://dav.example.com',
      label: 'WebDAV',
      methods: ['PROPFIND', 'PUT'],
      lastProbeAt: '2026-12-05T00:00:00.000Z',
      lastStatus: 200
    })

    const reloaded = new NetworkApprovalStore(file)
    const value = reloaded.get('plugin')
    expect(value.approvedHosts).toEqual(['api.example.com', 'cdn.example.com'])
    expect(value.endpoints[0]).toMatchObject({
      origin: 'https://dav.example.com',
      methods: ['PROPFIND', 'PUT']
    })

    reloaded.forget('plugin')
    expect(new NetworkApprovalStore(file).get('plugin').approvedHosts).toEqual([])
  })
})
