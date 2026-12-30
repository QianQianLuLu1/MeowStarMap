import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAPABILITIES, CONTRACT_VERSION, DECODER_VERSION, SUPPORTED_FORMATS } from '../src/version'

const root = path.resolve(__dirname, '..')

describe('version', () => {
  it('版本常量与 manifest / package 保持一致（正常）', () => {
    const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8')) as {
      name: string
      version: string
      permissions: string[]
      slots: string[]
      type: string
    }
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      version: string
    }
    expect(manifest.version).toBe(DECODER_VERSION)
    expect(pkg.version).toBe(DECODER_VERSION)
    expect(manifest.name).toBe('nikki.decoder')
    expect(CONTRACT_VERSION).toBe(1)
  })

  it('权限最小化：只声明媒体只读与插件缓存文件权限，不声明任何网络权限（边界）', () => {
    const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8')) as {
      permissions: string[]
      slots: string[]
      type: string
    }
    expect(manifest.permissions).toEqual(['library.read', 'files.read', 'files.write'])
    expect(manifest.permissions.some((p) => p.startsWith('net'))).toBe(false)
    expect(manifest.slots).toEqual(['main.handlers'])
    expect(manifest.type).toBe('main-process')
  })

  it('能力与支持格式声明完整（异常防御：不允许空列表）', () => {
    expect(CAPABILITIES.length).toBeGreaterThanOrEqual(6)
    expect(SUPPORTED_FORMATS.cameraParams).toEqual(['v1', 'v2', 'v3'])
    expect(SUPPORTED_FORMATS.shareCode).toEqual(['cloth-diy', 'home-build', 'camera'])
    expect(SUPPORTED_FORMATS.archive).toBe(1)
  })
})
