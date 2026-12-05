/**
 * 扫描路径分类纯函数（迁移自旧版 scanner/path-classifier.ts）。
 *
 * 这些函数决定每张媒体入库时的 account_uid / album_key / media_source / 场景分类，
 * 必须无副作用、不依赖 electron/sharp，便于主进程、扫描 worker 与单测共用。
 */
import path from 'node:path'
import { albumKeyFromDirName, CUSTOM_ALBUM_PREFIX, albumLabel } from './album-types'

export type MediaSource = 'game' | 'launcher' | 'cloud' | 'local_screenshot'

export type SceneCategory =
  | 'thumbnail'
  | 'screenshot'
  | 'travel_journal'
  | 'world_tour'
  | 'collage'
  | 'other'

// 非官方相册路径的旧行为兜底：6-12 位纯数字段
const UID_FALLBACK_REGEX = /[\\/](\d{6,12})[\\/]/
// 官方相册锚点：GamePlayPhotos 目录段后的任意位数纯数字一级子目录
const GPP_ANCHOR_DIR = /[\\/]gameplayphotos[\\/]/i
const GPP_ANCHOR_UID = /[\\/]gameplayphotos[\\/](\d+)[\\/]/i

function toWinLower(filePath: string): string {
  return filePath.replace(/\//g, '\\').toLowerCase()
}

/**
 * 从文件路径提取账号 UID。官方相册子树内只认 GamePlayPhotos 后紧随的纯数字目录，
 * 避免用户名/年份/时间戳等数字段抢先命中；其余路径沿用 6-12 位数字回退规则。
 */
export function extractUidFromPath(filePath: string): string {
  if (!filePath) return 'default'
  if (GPP_ANCHOR_DIR.test(filePath)) {
    const anchored = filePath.match(GPP_ANCHOR_UID)
    return anchored?.[1] ?? 'default'
  }
  return filePath.match(UID_FALLBACK_REGEX)?.[1] ?? 'default'
}

/** 是否位于官方相册（GamePlayPhotos）子树内（含无 Saved 的兼容变体） */
export function isGamePlayPhotosTree(filePath: string): boolean {
  if (!filePath) return false
  const normalized = toWinLower(filePath)
  return (
    normalized.includes('\\x6game\\saved\\gameplayphotos\\') ||
    normalized.includes('\\x6game\\gameplayphotos\\')
  )
}

/** 严格官方相册路径（必须含 Saved 段，用于原生低清缩略图推导） */
export function isGamePlayPhotosPath(filePath: string): boolean {
  if (!filePath) return false
  return toWinLower(filePath).includes('\\x6game\\saved\\gameplayphotos\\')
}

/**
 * 由文件所在父目录名解析稳定相册键。
 * 官方相册子树内未收录的目录保留原名（custom:<原名>），其余未命中统一归 unknown。
 */
export function albumKeyFromPath(filePath: string): string {
  const parentDir = path.win32.basename(path.win32.dirname(filePath))
  const key = albumKeyFromDirName(parentDir)
  if (key.startsWith(CUSTOM_ALBUM_PREFIX) && !isGamePlayPhotosTree(filePath)) return 'unknown'
  return key
}

/** 旧版应用读取的中文相册标签（album_type 列，保持旧版展示不变） */
export function legacyAlbumLabelFromKey(key: string): string {
  return albumLabel(key)
}

/**
 * 媒体来源判定（顺序敏感，与旧版逐条对齐）：
 * launcher\cache → mallpic → x6game\saved\screenshot → 无 Saved 的 x6game\screenshot
 * → cloudphotos\temp → cloudphotos → 其余 game。
 */
export function mediaSourceFromPath(filePath: string): MediaSource {
  const normalized = toWinLower(filePath)
  if (normalized.includes('launcher\\cache')) return 'launcher'
  if (normalized.includes('\\mallpic\\')) return 'launcher'
  if (normalized.includes('\\x6game\\saved\\screenshot\\')) return 'launcher'
  if (
    normalized.includes('\\x6game\\screenshot\\') &&
    !normalized.includes('\\x6game\\saved\\screenshot\\')
  ) {
    return 'local_screenshot'
  }
  if (normalized.includes('\\cloudphotos\\temp\\')) return 'launcher'
  if (normalized.includes('\\cloudphotos\\')) return 'cloud'
  return 'game'
}

/**
 * 由 HQ 路径推导游戏原生 LQ 缩略图路径；非官方相册或非 HQ 目录返回 null。
 * 保留原路径的大小写与分隔符形态。
 */
export function resolveNativeThumbnailPath(hqPath: string): string | null {
  if (!hqPath) return null
  const normalized = toWinLower(hqPath)
  if (!normalized.includes('\\x6game\\saved\\gameplayphotos\\')) return null
  const hqSegment = '\\nikkiphotos_highquality\\'
  const index = normalized.indexOf(hqSegment)
  if (index === -1) return null
  const leadingSep = hqPath.charAt(index)
  const trailingSep = hqPath.charAt(index + hqSegment.length - 1)
  const before = hqPath.slice(0, index)
  const after = hqPath.slice(index + hqSegment.length)
  return `${before}${leadingSep}NikkiPhotos_LowQuality${trailingSep}${after}`
}

/** 官方相册 HQ 子树锚点与 HQ 目录段（用于衍生副本路径推导） */
const GPP_TREE_ANCHOR = '\\x6game\\saved\\gameplayphotos\\'
const HQ_DIR_SEGMENT = '\\nikkiphotos_highquality\\'
const X6GAME_SEGMENT = '\\x6game'

/**
 * 由 HQ 原图路径推导同图衍生副本路径：兄弟目录原生 LQ、`X6Game\ScreenShot` 与
 * 兼容变体 `X6Game\Saved\ScreenShot` 下的同名截图。
 *
 * 仅在标准布局（`GamePlayPhotos\{纯数字 UID}\NikkiPhotos_HighQuality\文件名`）下返回结果，
 * 避免把用户自定义目录里的相似命名误判为副本；返回路径保留原路径的大小写与分隔符形态。
 * 彻底删除原图时须一并处理这些副本，否则残留指向已删除文件的悬空记录。
 */
export function resolveGamePhotoVariantPaths(filePath: string): string[] {
  if (!filePath) return []
  const normalized = toWinLower(filePath)
  const anchorIndex = normalized.indexOf(GPP_TREE_ANCHOR)
  if (anchorIndex === -1) return []
  const hqIndex = normalized.indexOf(HQ_DIR_SEGMENT, anchorIndex)
  if (hqIndex === -1) return []
  const uidSegment = normalized.slice(anchorIndex + GPP_TREE_ANCHOR.length, hqIndex)
  if (!/^\d+$/.test(uidSegment)) return []
  const fileName = filePath.slice(hqIndex + HQ_DIR_SEGMENT.length)
  if (!fileName || /[\\/]/.test(fileName)) return []

  const separator = filePath.charAt(anchorIndex)
  const gameRoot = filePath.slice(0, anchorIndex + X6GAME_SEGMENT.length)
  const candidates = [
    resolveNativeThumbnailPath(filePath),
    `${gameRoot}${separator}ScreenShot${separator}${fileName}`,
    `${gameRoot}${separator}Saved${separator}ScreenShot${separator}${fileName}`
  ]

  const unique: string[] = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate) continue
    const key = candidate.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(candidate)
  }
  return unique
}

/** 虚拟 UID 闸门：允许集为空时保留旧行为；不在允许集内的数字段归 default */
export function gateAccountUid(rawUid: string, validUids?: Set<string> | null): string {
  if (!validUids || validUids.size === 0) return rawUid
  if (rawUid === 'default') return 'default'
  return validUids.has(rawUid) ? rawUid : 'default'
}

const SCENE_RULES: Array<[SceneCategory, string]> = [
  ['thumbnail', 'nikkiphotos_lowquality'],
  ['screenshot', 'screenshot'],
  ['travel_journal', 'magazinephotos'],
  ['world_tour', 'clockinphoto'],
  ['collage', 'collage_collagephoto']
]

/** 基于父目录名的场景分类（与旧版 shared/scene-category 对齐） */
export function sceneCategoryFromPath(filePath: string): SceneCategory {
  if (!filePath) return 'other'
  const normalized = filePath.replace(/\\/g, '/').toLowerCase()
  for (const [key, pattern] of SCENE_RULES) {
    if (normalized.includes(`/${pattern}/`) || normalized.endsWith(`/${pattern}`)) return key
  }
  return 'other'
}

/** 用于写库的完整分类结果 */
export interface PathClassification {
  accountUid: string
  albumKey: string
  albumLabel: string
  mediaSource: MediaSource
  sceneCategory: SceneCategory
}

export function classifyMediaPath(filePath: string, validUids?: Set<string> | null): PathClassification {
  const albumKey = albumKeyFromPath(filePath)
  return {
    accountUid: gateAccountUid(extractUidFromPath(filePath), validUids),
    albumKey,
    albumLabel: legacyAlbumLabelFromKey(albumKey),
    mediaSource: mediaSourceFromPath(filePath),
    sceneCategory: sceneCategoryFromPath(filePath)
  }
}
