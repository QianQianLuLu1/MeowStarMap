import { describe, expect, it, vi } from 'vitest'
import { runAutoDecode, selectAutoDecodeIds } from '../src/image/auto-decode'
import type { LibraryItem } from '../src/context'

function item(overrides: Partial<LibraryItem> & { id: number }): LibraryItem {
  return {
    filePath: 'D:/X6Game/Saved/GamePlayPhotos/123456789/NikkiPhotos_HighQuality/a.jpg',
    fileType: 'image',
    modifiedAt: '2026-12-30T00:00:00.000Z',
    ...overrides
  }
}

describe('启动后自动解码', () => {
  it('只挑选有载荷可能的高清游戏照片', () => {
    const ids = selectAutoDecodeIds([
      item({ id: 1 }),
      item({ id: 2, filePath: 'D:/X6Game/Saved/GamePlayPhotos/123/NikkiPhotos_LowQuality/a.jpg' }),
      item({ id: 3, filePath: 'D:/X6Game/ScreenShot/a.jpg' }),
      item({ id: 4, fileType: 'video' }),
      item({ id: 5, deleted: true }),
      item({ id: 6, isMissing: true })
    ])
    expect(ids).toEqual([1])
  })

  it('通知开始解码数量并按批次调用 decode-many', async () => {
    const notify = vi.fn()
    const decodeMany = vi.fn(async () => ({ summary: { processed: 2, failed: 0 } }))
    const items = [item({ id: 1 }), item({ id: 2 })]
    const result = await runAutoDecode(
      {
        notify,
        library: {
          get: async () => null,
          list: async () => ({ items, nextCursor: null })
        }
      },
      decodeMany,
      () => {}
    )
    expect(notify).toHaveBeenCalledWith('开始解码 2 张照片')
    expect(decodeMany).toHaveBeenCalledWith({
      ids: [1, 2],
      includeDetails: false,
      includeExif: false
    })
    expect(result).toEqual({ ok: true, status: 'ok', total: 2, processed: 2, failed: 0 })
  })

  it('增量模式跳过已缓存照片，仅解码新增或变更项', async () => {
    const notify = vi.fn()
    const decodeMany = vi.fn(async () => ({ summary: { processed: 1, failed: 0 } }))
    const items = [item({ id: 1 }), item({ id: 2 })]
    const result = await runAutoDecode(
      {
        notify,
        library: {
          get: async () => null,
          list: async () => ({ items, nextCursor: null })
        }
      },
      decodeMany,
      () => {},
      (candidate) => candidate.id === 1
    )
    expect(notify).toHaveBeenCalledWith('开始解码 1 张照片')
    expect(decodeMany).toHaveBeenCalledWith({
      ids: [2],
      includeDetails: false,
      includeExif: false
    })
    expect(result).toEqual({ ok: true, status: 'ok', total: 1, processed: 1, failed: 0 })
  })


  it('向宿主任务页上报解码进度并在完成后结束', async () => {
    const report = vi.fn()
    const items = [item({ id: 1 }), item({ id: 2 })]
    const result = await runAutoDecode(
      {
        notify: vi.fn(),
        task: { report },
        library: {
          get: async () => null,
          list: async () => ({ items, nextCursor: null })
        }
      },
      vi.fn(async () => ({ summary: { processed: 2, failed: 0 } })),
      () => {}
    )
    expect(result.status).toBe('ok')
    expect(report.mock.calls.map((call) => call[0])).toEqual([
      { label: '解码游戏照片', percent: 0, message: '0 / 2', state: 'running' },
      { label: '解码游戏照片', percent: 100, message: '2 / 2', state: 'running' },
      { label: '解码游戏照片', percent: 100, message: '已完成 2 张', state: 'done' }
    ])
  })

  it('收到取消信号后停止后续批次并上报已取消', async () => {
    const report = vi.fn()
    let cancelled = false
    const items = [item({ id: 1 }), item({ id: 2 })]
    const result = await runAutoDecode(
      {
        notify: vi.fn(),
        task: { report, isCancelled: () => cancelled },
        library: {
          get: async () => null,
          list: async () => ({ items, nextCursor: null })
        }
      },
      vi.fn(async () => {
        cancelled = true
        return { summary: { processed: 1, failed: 0 } }
      }),
      () => {}
    )
    expect(result).toMatchObject({ status: 'cancelled', total: 2, processed: 1 })
    expect(report).toHaveBeenLastCalledWith({
      label: '解码游戏照片',
      percent: 50,
      message: '已取消',
      state: 'cancelled'
    })
  })

  it('没有可解码照片时不通知', async () => {
    const notify = vi.fn()
    const decodeMany = vi.fn()
    const result = await runAutoDecode(
      {
        notify,
        library: {
          get: async () => null,
          list: async () => ({ items: [item({ id: 1, fileType: 'video' })], nextCursor: null })
        }
      },
      decodeMany,
      () => {}
    )
    expect(notify).not.toHaveBeenCalled()
    expect(decodeMany).not.toHaveBeenCalled()
    expect(result.total).toBe(0)
  })
})
