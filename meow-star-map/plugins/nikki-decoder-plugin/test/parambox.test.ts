import path from 'node:path'
import os from 'node:os'
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, symlink } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { transferBox } from '../src/io/box-folder'
import {
  type ParamBox,
  importParamBox,
  exportParamBox,
  readManifest,
  writeManifest,
  mergeParamBoxes
} from '../src/io/parambox'
import { CODES } from '../src/contract'

function sample(): ParamBox {
  return {
    sets: [{ uuid: 'set', name: '相机', allowType: 'camera', children: ['a'] }],
    tags: [{ uuid: 'tag', name: '旅行', specifiedType: null, color: 0xffcc6500 }],
    items: [
      {
        uuid: 'a',
        type: 'camera',
        value: 'camera-1',
        createdTime: 1750000000000,
        modifiedTime: 1750010000000,
        tag: ['tag'],
        set: 'set',
        top: true,
        delete: false,
        title: '测试',
        description: '备注',
        originImagePath: 'private',
        image: 'p'
      },
      {
        uuid: 'b',
        type: 'cloth-diy',
        value: 'outfit',
        createdTime: 1,
        modifiedTime: 10,
        tag: [],
        top: false,
        delete: true
      },
      {
        uuid: 'c',
        type: 'home-build',
        value: 'home',
        createdTime: 2,
        modifiedTime: 20,
        tag: [],
        top: false,
        delete: false,
        image: 'missing'
      }
    ]
  }
}

describe.runIf(process.platform === 'win32' && process.arch === 'x64')(
  'ParamBox 数字键清单',
  () => {
    it('三种参数及元数据往返一致，默认不导出原始路径', () => {
      const data = writeManifest(sample(), true)
      expect(data.subarray(0, 3)).toEqual(Buffer.from([0x83, 1, 0x91]))
      const box = readManifest(data, true)
      expect(box).toMatchObject(sample())
      expect(writeManifest(box, true)).toEqual(data)
      const exported = exportParamBox({ box })
      if (!('manifestBase64' in exported)) throw new Error(exported.code)
      const result = importParamBox({ manifestBase64: exported.manifestBase64 })
      expect(result.ok).toBe(true)
      expect(JSON.stringify(result)).not.toContain('private')
      expect(
        readManifest(Buffer.from(exported.manifestBase64, 'base64'), true).items[0].originImagePath
      ).toBeNull()
    })
    it('二进制使用上游数字键，拒绝损坏数据、重复 UUID 及越界路径', () => {
      const empty = Buffer.from([0x83, 1, 0x90, 2, 0x90, 3, 0x90])
      expect(readManifest(empty)).toEqual({ sets: [], tags: [], items: [] })
      for (const input of [Buffer.from('x'), empty.subarray(0, 5), Buffer.concat([empty, empty])]) {
        expect(importParamBox({ manifestBase64: input.toString('base64') })).toMatchObject({
          ok: false,
          code: CODES.invalidBox
        })
      }
      const box = sample()
      box.items[0].image = '../not-a-cover'
      expect(exportParamBox({ box })).toMatchObject({ ok: false, code: CODES.invalidBox })
      box.items[0].image = 'normal'
      box.items.push(box.items[0])
      expect(exportParamBox({ box })).toMatchObject({ ok: false, code: CODES.invalidBox })
    })
    it('保留第一份同时间记录，删除标记按更新时间参与合并', () => {
      const first = sample(),
        second = sample()
      second.items[0].value = 'same-time'
      second.items[1].modifiedTime = 12
      second.items[1].delete = false
      second.items[2].delete = true
      second.items[2].modifiedTime = 22
      second.tags[0].name = '后者'
      const result = mergeParamBoxes(first, second)
      expect(result.items[0].value).toBe('camera-1')
      expect(result.items[1].delete).toBe(false)
      expect(result.items[2].delete).toBe(true)
      expect(result.tags[0].name).toBe('旅行')
    })
    it('拒绝多余的未知字段和跨分组重复标识，避免重打包时悄悄丢失条目', () => {
      const newer = Buffer.from([0x84, 1, 0x90, 2, 0x90, 3, 0x90, 4, 0x90])
      expect(importParamBox({ manifestBase64: newer.toString('base64') })).toMatchObject({
        ok: false,
        code: CODES.invalidBox
      })
      const box = sample()
      box.tags[0].uuid = box.items[0].uuid
      expect(exportParamBox({ box })).toMatchObject({ ok: false, code: CODES.invalidBox })
    })
    it('完整目录展开、重打包和合并均保留封面字节，拒绝覆盖和目录链接', async () => {
      const parent = await realpath(os.tmpdir())
      const root = await mkdtemp(path.join(parent, 'nikki-box-test-'))
      const testPath = (file: string) => path.join(root, file)
      try {
        const dirA = testPath('a'),
          dirB = testPath('b')
        const box = sample()
        await mkdir(path.join(dirA, 'image'), { recursive: true })
        const orig = writeManifest(box, true)
        await writeFile(path.join(dirA, 'manifest'), orig)
        const image = Buffer.alloc(1024 * 1024 + 20, 11)
        await writeFile(path.join(dirA, 'image', 'p.png'), image)
        const stats = await transferBox('box-unpack', [dirA], dirB)
        expect(stats).toMatchObject({ items: 3, images: 1, missingImages: 1, status: 'partial' })
        expect(await readFile(path.join(dirB, 'image', 'p.png'))).toEqual(image)
        await transferBox('box-pack', [dirB], testPath('copy'))
        expect(await readFile(testPath('copy/manifest'))).toEqual(orig)
        await expect(transferBox('box-pack', [dirB], dirA)).rejects.toThrow('已经存在')
        await expect(transferBox('box-unpack', [dirA], testPath('a/new'))).rejects.toThrow('源目录')
        const two = sample()
        two.items[0].modifiedTime++
        two.items[0].title = '更新'
        await writeFile(path.join(dirB, 'box.json'), JSON.stringify(two))
        await writeFile(path.join(dirB, 'image', 'p.png'), 'new')
        await transferBox('box-pack', [dirB], testPath('new'))
        await transferBox('box-merge', [dirA, testPath('new')], testPath('merged'))
        expect(await readFile(testPath('merged/image/p.png'), 'utf8')).toBe('new')
        expect(readManifest(await readFile(testPath('merged/manifest')), true).items[0].title).toBe(
          '更新'
        )
        expect(await readFile(path.join(dirA, 'manifest'))).toEqual(orig)
        const bad = testPath('bad')
        await mkdir(bad)
        await writeFile(path.join(bad, 'manifest'), orig)
        await symlink(path.join(dirA, 'image'), path.join(bad, 'image'), 'junction')
        await expect(transferBox('box-unpack', [bad], testPath('no'))).rejects.toThrow('普通目录')
      } finally {
        if (path.dirname(root) === parent && path.basename(root).startsWith('nikki-box-test-'))
          await rm(root, { recursive: true, force: true })
      }
    })
  }
)
