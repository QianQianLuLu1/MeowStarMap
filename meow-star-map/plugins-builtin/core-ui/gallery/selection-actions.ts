import type { MediaFileDto } from '@shared/contracts/domains/media'
import type { RegisteredMediaAction } from '@shared/plugin-sdk'

/** 这些插件的媒体动作保留给独立页面或详情页，不注入图库底部多选操作栏 */
export const BLOCKED_SELECTION_ACTION_PLUGINS: ReadonlySet<string> = new Set([
  'meow.album-dedupe',
  'flashgaze'
])

function appliesTo(action: RegisteredMediaAction, files: MediaFileDto[]): boolean {
  const when = action.when
  if (when?.fileTypes) {
    const allowed = when.fileTypes
    if (!files.every((file) => allowed.includes(file.fileType))) return false
  }
  const min = when?.minFiles ?? 1
  const max = when?.maxFiles ?? 1
  return files.length >= min && files.length <= max
}

export function availableSelectionActions(
  actions: RegisteredMediaAction[],
  files: MediaFileDto[]
): RegisteredMediaAction[] {
  return actions
    .filter((action) => !BLOCKED_SELECTION_ACTION_PLUGINS.has(action.plugin))
    .filter((action) => appliesTo(action, files))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}
