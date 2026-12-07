import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginMediaService } from './media-service'
import type { BackgroundLibraryItem } from './protocol'

const dirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-media-service-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function item(thumbnail: string | null): BackgroundLibraryItem {
  return {
    id: 1,
    filePath: 'E:/photos/original.jpg',
    fileName: 'original.jpg',
    fileType: 'image',
    fileExt: '.jpg',
    fileSize: 1024,
    width: 1920,
    height: 1080,
    duration: null,
    createdAt: '',
    modifiedAt: '',
    updatedAt: '',
    indexedAt: '',
    sha256: null,
    favorite: false,
    rating: 0,
    tags: [],
    notes: '',
    albumKey: '',
    sceneCategory: null,
    accountUid: 'default',
    mediaSource: 'game',
    isDuplicate: false,
    isMissing: false,
    isCorrupted: false,
    deleted: false,
    deletedAt: null,
    editorMetadata: null,
    thumbnail
  }
}

function service(media: BackgroundLibraryItem, getThumbnail: (file: string, q: string) => Promise<string>) {
  return new PluginMediaService({
    library: { get: () => media } as never,
    media: {} as never,
    files: {} as never,
    lifecycle: {} as never,
    thumbnails: { getThumbnail } as never,
    onChanged: () => {}
  })
}

describe('PluginMediaService.thumbnail', () => {
  it('优先返回已有原生缩略图，命中时不调生成服务', async () => {
    const dir = tempDir()
    const native = path.join(dir, 'native.jpg')
    fs.writeFileSync(native, 'native')
    const generate = vi.fn(async () => '/generated.jpg')
    const result = await service(item(native), generate).thumbnail(1, 'standard')
    expect(result.filePath).toBe(native)
    expect(result.contentType).toBe('image/jpeg')
    expect(generate).not.toHaveBeenCalled()
  })

  it('高清档或原生缩略图缺失时走 ThumbnailService', async () => {
    const dir = tempDir()
    const native = path.join(dir, 'native.jpg')
    fs.writeFileSync(native, 'native')
    const generate = vi.fn(async () => '/generated.jpg')
    const high = await service(item(native), generate).thumbnail(1, 'high')
    expect(high.filePath).toBe('/generated.jpg')
    expect(generate).toHaveBeenCalledWith('E:/photos/original.jpg', 'high')

    const missing = await service(item(path.join(dir, 'missing.jpg')), generate).thumbnail(
      1,
      'standard'
    )
    expect(missing.filePath).toBe('/generated.jpg')
  })
})
