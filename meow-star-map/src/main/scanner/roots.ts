import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { ScanRootCandidate } from './types'

const execFileAsync = promisify(execFile)

interface RegistryProbe {
  key: string
  /** 省略 = 读注册表默认值 (/ve) */
  value?: string
  view64?: boolean
  /** DisplayIcon 指向 exe：取其所在目录再归一到游戏根 */
  executable?: boolean
}

const REGISTRY_PROBES: RegistryProbe[] = [
  { key: 'HKCU\\Software\\InfinityNikki Launcher' },
  { key: 'HKCU\\Software\\InfinityNikki Launcher', value: 'InstallPath' },
  { key: 'HKLM\\SOFTWARE\\InfinityNikki Launcher', value: 'InstallPath', view64: true },
  { key: 'HKLM\\SOFTWARE\\Wow6432Node\\InfinityNikki Launcher', value: 'InstallPath' },
  { key: 'HKCU\\Software\\InfinityNikkiGlobal Launcher' },
  { key: 'HKCU\\Software\\InfinityNikkiGlobal Launcher', value: 'InstallPath' },
  { key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\InfinityNikki', value: 'InstallLocation' },
  { key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\InfinityNikki', value: 'DisplayIcon', executable: true },
  { key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\InfinityNikki Launcher', value: 'DisplayIcon', executable: true },
  { key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\InfinityNikki', value: 'InstallLocation', view64: true },
  { key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\InfinityNikki', value: 'DisplayIcon', executable: true, view64: true },
  { key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\InfinityNikki Launcher', value: 'DisplayIcon', executable: true, view64: true }
]

function existsSync(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false
  }
}

/**
 * 注册表是主通道（旧版同口径），失败/非 Windows 时静默返回空，由自定义根兜底。
 */
export async function queryRegistryInstalls(): Promise<string[]> {
  if (process.platform !== 'win32') return []
  const found: string[] = []
  await Promise.all(
    REGISTRY_PROBES.map(async (probe) => {
      const args = probe.value
        ? ['query', probe.key, '/v', probe.value]
        : ['query', probe.key, '/ve']
      if (probe.view64) args.push('/reg:64')
      try {
        const { stdout } = await execFileAsync('reg', args, {
          timeout: 3000,
          windowsHide: true
        })
        const match = stdout.match(/REG_SZ\s+(.+)/i)
        let value = match?.[1]?.trim().replace(/^"|"$/g, '')
        if (!value) return
        if (probe.executable) {
          const executablePath = value.split(',')[0]?.replace(/^"|"$/g, '').trim()
          if (!executablePath) return
          value = path.dirname(executablePath)
        }
        found.push(value)
      } catch {
        // 键不存在或查询被拒：继续探测其它键
      }
    })
  )
  return found
}

/** 安装路径可能是启动器目录、InfinityNikki 子目录或 X6Game 本身，统一归一到含 X6Game 的游戏根 */
export function normalizeGameRoot(candidate: string): string | null {
  if (!candidate) return null
  if (path.basename(candidate).toLowerCase() === 'x6game') return path.dirname(candidate)
  if (existsSync(path.join(candidate, 'X6Game'))) return candidate
  const nested = path.join(candidate, 'InfinityNikki')
  if (existsSync(path.join(nested, 'X6Game'))) return nested
  try {
    for (const entry of fs.readdirSync(candidate, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const child = path.join(candidate, entry.name)
      if (existsSync(path.join(child, 'X6Game'))) return child
    }
  } catch {
    // 路径不可读时交给其它探测项
  }
  return null
}

export function isGameRoot(candidate: string): boolean {
  return normalizeGameRoot(candidate) !== null
}

/** 合并自定义根与注册表发现结果（大小写不敏感去重，自定义优先） */
export async function detectRootCandidates(
  customRoots: string[] = [],
  options: { includeRegistry?: boolean } = {}
): Promise<ScanRootCandidate[]> {
  const seen = new Set<string>()
  const candidates: ScanRootCandidate[] = []
  const push = (raw: string, source: ScanRootCandidate['source']): void => {
    const normalized = normalizeGameRoot(raw) ?? raw
    if (!normalized) return
    const key = normalized.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    // 自定义根允许非游戏目录（用户导入的照片目录）；注册表结论必须是有效游戏根
    const exists =
      isGameRoot(normalized) || (source === 'custom' && existsSync(normalized))
    candidates.push({ path: normalized, source, exists })
  }

  for (const root of customRoots) push(root, 'custom')
  if (options.includeRegistry !== false) {
    for (const root of await queryRegistryInstalls()) push(root, 'registry')
  }
  return candidates
}

/**
 * 扫描通道：官方相册（GamePlayPhotos，豁免过滤、UID 闸门、复用原生 LQ）与
 * 次级通道（ScreenShot/Video，保留缓存目录与小图过滤）。非游戏自定义根整体按用户文件扫描。
 */
export interface ScanChannel {
  path: string
  kind: 'official' | 'secondary' | 'custom'
  /** 官方相册子树：不跳过缓存目录、不过滤小图 */
  exempt: boolean
  /** 是否应用缓存目录/小图过滤（仅次级通道为 true） */
  applyFilters: boolean
}

export interface ResolvedScanChannels {
  channels: ScanChannel[]
  /** 官方相册根，用于发现真实 UID 集合 */
  officialRoots: string[]
  missingRoots: string[]
}

/** 探测游戏安装根并返回实际图片目录（官方相册优先，其次截图/视频），供“导入”页预填 */
export async function detectSuggestedImportPath(): Promise<string | null> {
  const candidates = await detectRootCandidates([], { includeRegistry: true })
  const existing = candidates.filter((candidate) => candidate.exists).map((candidate) => candidate.path)
  const { channels } = resolveScanChannels(existing)
  const preferred =
    channels.find((channel) => channel.kind === 'official') ??
    channels.find((channel) => channel.kind === 'secondary')
  return preferred?.path ?? null
}

export function resolveScanChannels(roots: string[]): ResolvedScanChannels {
  const channels: ScanChannel[] = []
  const officialRoots: string[] = []
  const missingRoots: string[] = []
  const seen = new Set<string>()

  const pushChannel = (channelPath: string, kind: ScanChannel['kind']): void => {
    const key = channelPath.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    const exempt = kind === 'official'
    channels.push({ path: channelPath, kind, exempt, applyFilters: kind === 'secondary' })
    if (kind === 'official') officialRoots.push(channelPath)
  }

  for (const root of roots) {
    if (path.basename(root).toLowerCase() === 'gameplayphotos') {
      pushChannel(root, 'official')
      continue
    }
    if (!isGameRoot(root)) {
      if (existsSync(root)) pushChannel(root, 'custom')
      else missingRoots.push(root)
      continue
    }

    const officialCandidates = [
      path.join(root, 'X6Game', 'Saved', 'GamePlayPhotos'),
      path.join(root, 'X6Game', 'GamePlayPhotos')
    ]
    const official = officialCandidates.find(existsSync)
    if (official) pushChannel(official, 'official')
    else missingRoots.push(root)

    const secondaryCandidates = [
      path.join(root, 'X6Game', 'ScreenShot'),
      path.join(root, 'X6Game', 'Saved', 'ScreenShot'),
      path.join(root, 'X6Game', 'Video')
    ]
    for (const candidate of secondaryCandidates) {
      if (existsSync(candidate)) pushChannel(candidate, 'secondary')
    }
  }

  return { channels, officialRoots, missingRoots }
}
