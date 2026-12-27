import { win32 as path } from 'node:path'
import type { BackgroundContext, LibraryCursor } from '../context'

export type CopyFinder = (file: string, uid: string | null) => Promise<string | null>

// 一个批次只按需查询一次图库。用目录和文件名同时匹配，避免多个账号截图同名时串图。
async function indexCopies(library: BackgroundContext['library']) {
  const index = new Map<string, string[]>()
  if (!library.list) return index
  const deadline = Date.now() + 5000
  let cursor: LibraryCursor | undefined
  do {
    const page = await library.list({ limit: 250, cursor })
    for (const item of page.items) {
      if (item.fileType !== 'image' || item.deleted || item.isMissing) continue
      const file = path.normalize(item.filePath).toLowerCase()
      if (path.basename(path.dirname(file)) !== 'nikkiphotos_highquality') continue
      const name = path.basename(file)
      const paths = index.get(name) ?? []
      paths.push(item.filePath)
      index.set(name, paths)
    }
    if (page.nextCursor && (Date.now() > deadline || page.nextCursor.id === cursor?.id)) {
      // 索引未查完时不能断定无账号的同名截图只属于一个人。
      return null
    }
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return index
}

export function createCopyFinder(library: BackgroundContext['library']): CopyFinder {
  let lookup: ReturnType<typeof indexCopies> | undefined
  return async (file, uid) => {
    const dir = path.dirname(path.normalize(file)).toLowerCase()
    const album = path.basename(dir)
    const screenshot = album === 'screenshot'
    if (!screenshot && (album === 'nikkiphotos_highquality' || !album.startsWith('nikkiphotos_')))
      return null
    const parent = path.dirname(dir)
    const root = screenshot ? path.join(parent, 'saved', 'gameplayphotos') : parent
    lookup ??= indexCopies(library).catch(() => null)
    const candidates = (await lookup)?.get(path.basename(file).toLowerCase()) ?? []
    const matches = candidates.filter((candidate) => {
      const account = path.dirname(path.dirname(path.normalize(candidate).toLowerCase()))
      if (!screenshot) return account === root
      const id = path.basename(account)
      return path.dirname(account) === root && /^\d{9,16}$/.test(id) && (!uid || id === uid)
    })
    return matches.length === 1 ? matches[0] : null
  }
}
