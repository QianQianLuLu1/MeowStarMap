import { describe, expect, it } from 'vitest'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import type { RegisteredMediaAction } from '@shared/plugin-sdk'
import { availableSelectionActions } from './selection-actions'

function file(fileType: MediaFileDto['fileType']): MediaFileDto {
  return { fileType } as MediaFileDto
}

function action(
  id: string,
  plugin: string,
  overrides: Partial<RegisteredMediaAction> = {}
): RegisteredMediaAction {
  return {
    id,
    label: id,
    plugin,
    run: () => {},
    ...overrides
  }
}

describe('多选操作栏动作筛选', () => {
  it('屏蔽相册查重与 FlashGaze 的注入，其余插件动作按条件保留', () => {
    const actions = [
      action('album-dedupe:compare', 'meow.album-dedupe', { when: { minFiles: 2, maxFiles: 10 } }),
      action('flashgaze:score', 'flashgaze', { order: 30, when: { fileTypes: ['image'], minFiles: 1, maxFiles: 50 } }),
      action('editor:open', 'meow.editor', { order: 5, when: { fileTypes: ['image', 'video'], minFiles: 1, maxFiles: 50 } }),
      action('photostudio:open', 'nikki.photostudio', { order: 10, when: { fileTypes: ['image'], minFiles: 1, maxFiles: 36 } })
    ]
    const files = [file('image'), file('image')]

    expect(availableSelectionActions(actions, files).map((item) => item.id)).toEqual([
      'editor:open',
      'photostudio:open'
    ])
  })

  it('继续按文件类型与数量过滤', () => {
    const actions = [
      action('editor:open', 'meow.editor', { when: { fileTypes: ['image', 'video'], minFiles: 1, maxFiles: 2 } }),
      action('studio:open', 'nikki.photostudio', { when: { fileTypes: ['image'], minFiles: 1, maxFiles: 2 } })
    ]

    expect(availableSelectionActions(actions, [file('video')]).map((item) => item.id)).toEqual([
      'editor:open'
    ])
    expect(availableSelectionActions(actions, [file('image'), file('image'), file('image')])).toEqual([])
  })
})
