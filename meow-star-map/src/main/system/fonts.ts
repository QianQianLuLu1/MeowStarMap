import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const FONT_EXT = /\.(ttf|otf|ttc)$/i
const USER_FONT_KEY = 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'
const SYSTEM_FONT_KEYS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
  USER_FONT_KEY
]
const LIST_CACHE_MS = 30_000

export function systemFontsDir(): string {
  return path.join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts')
}

export function userFontsDir(): string {
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
  return path.join(local, 'Microsoft', 'Windows', 'Fonts')
}

const familyCache = new Map<string, { family: string; mtimeMs: number; size: number }>()
let listCache: { at: number; fonts: string[] } | null = null

export interface InstalledFont {
  file: string
  family: string
  path: string
  replaced: boolean
}

/** reg query 输出中每行格式：`    值名    REG_SZ    C:\...\font.ttf` */
export function parseRegFontValues(stdout: string): string[] {
  const values: string[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s{4}.+?\s+REG_SZ\s+(.+?)\s*$/.exec(line)
    if (match?.[1]) values.push(match[1])
  }
  return values
}

function decodeUtf16Be(raw: Buffer): string {
  let out = ''
  for (let index = 0; index + 1 < raw.length; index += 2) {
    out += String.fromCharCode(raw.readUInt16BE(index))
  }
  return out
}

/** 从 sfnt name 表中挑出字体族名（优先排版族名、英文 Windows 名称） */
export function familyFromNameTable(table: Buffer): string | null {
  if (table.length < 6) return null
  const count = table.readUInt16BE(2)
  const stringOffset = table.readUInt16BE(4)
  if (count === 0 || count > 4096 || stringOffset > table.length) return null
  let best: { score: number; family: string } | null = null
  for (let index = 0; index < count; index += 1) {
    const record = 6 + index * 12
    if (record + 12 > table.length) break
    const platformId = table.readUInt16BE(record)
    const languageId = table.readUInt16BE(record + 4)
    const nameId = table.readUInt16BE(record + 6)
    if (nameId !== 1 && nameId !== 16) continue
    const length = table.readUInt16BE(record + 8)
    const offset = table.readUInt16BE(record + 10)
    const start = stringOffset + offset
    if (length === 0 || length > 512 || start + length > table.length) continue
    const raw = table.subarray(start, start + length)
    const family = (
      platformId === 0 || platformId === 3 ? decodeUtf16Be(raw) : raw.toString('latin1')
    ).trim()
    if (!family) continue
    let score = nameId === 16 ? 4 : 3
    if (platformId === 3) score += 2
    if (languageId === 0x0409) score += 2
    else if (platformId === 3) score += 1
    // 老字体把风格写进家族名（如 “Arial Bold”），压低分避免变成独立字体族
    if (nameId === 1 && / (bold|italic|light|medium|regular)$/i.test(family)) score -= 3
    if (!best || score > best.score) best = { score, family }
  }
  return best?.family ?? null
}

/** 解析完整字体数据（TTF/OTF/TTC，TTC 取第一张 face）；测试与内存解析共用 */
export function familyFromFontData(data: Buffer): string | null {
  if (data.length < 12) return null
  let face = 0
  if (data.toString('latin1', 0, 4) === 'ttcf') {
    if (data.length < 16) return null
    if (data.readUInt32BE(8) === 0) return null
    face = data.readUInt32BE(12)
  }
  if (face + 12 > data.length) return null
  const numTables = data.readUInt16BE(face + 4)
  if (numTables === 0 || numTables > 512 || face + 12 + numTables * 16 > data.length) return null
  for (let index = 0; index < numTables; index += 1) {
    const record = face + 12 + index * 16
    if (data.toString('latin1', record, record + 4) !== 'name') continue
    const offset = data.readUInt32BE(record + 8)
    const length = data.readUInt32BE(record + 12)
    if (length < 6 || offset + length > data.length) return null
    return familyFromNameTable(data.subarray(offset, offset + length))
  }
  return null
}

async function familyFromFile(file: string): Promise<string | null> {
  try {
    const stat = await fsp.stat(file)
    const cached = familyCache.get(file)
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.family
    const handle = await fsp.open(file, 'r')
    try {
      const faceHead = Buffer.alloc(12)
      let face = 0
      if ((await handle.read(faceHead, 0, 12, 0)).bytesRead < 12) return null
      if (faceHead.toString('latin1', 0, 4) === 'ttcf') {
        const offset = Buffer.alloc(4)
        if ((await handle.read(offset, 0, 4, 12)).bytesRead < 4) return null
        face = offset.readUInt32BE(0)
        if ((await handle.read(faceHead, 0, 12, face)).bytesRead < 12) return null
      }
      const numTables = faceHead.readUInt16BE(4)
      if (numTables === 0 || numTables > 512) return null
      const records = Buffer.alloc(numTables * 16)
      if ((await handle.read(records, 0, records.length, face + 12)).bytesRead < records.length) {
        return null
      }
      let nameOffset = -1
      let nameLength = 0
      for (let index = 0; index < numTables; index += 1) {
        const record = index * 16
        if (records.toString('latin1', record, record + 4) !== 'name') continue
        nameOffset = records.readUInt32BE(record + 8)
        nameLength = records.readUInt32BE(record + 12)
        break
      }
      if (nameOffset < 0 || nameLength < 6 || nameLength > 2 * 1024 * 1024) return null
      const nameTable = Buffer.alloc(nameLength)
      if ((await handle.read(nameTable, 0, nameLength, nameOffset)).bytesRead < nameLength) {
        return null
      }
      const family = familyFromNameTable(nameTable)
      if (family) familyCache.set(file, { family, mtimeMs: stat.mtimeMs, size: stat.size })
      return family
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

async function walkFontDir(dir: string, depth: number, out: Map<string, string>): Promise<void> {
  if (depth < 0) return
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await walkFontDir(full, depth - 1, out)
    } else if (FONT_EXT.test(entry.name)) {
      out.set(full.toLowerCase(), full)
    }
  }
}

async function registryFontFiles(): Promise<string[]> {
  const files: string[] = []
  for (const key of SYSTEM_FONT_KEYS) {
    try {
      const { stdout } = await execFileAsync('reg', ['query', key], {
        windowsHide: true,
        encoding: 'utf8'
      })
      for (const value of parseRegFontValues(stdout)) {
        const resolved = path.isAbsolute(value) ? value : path.join(systemFontsDir(), value)
        if (FONT_EXT.test(resolved)) files.push(resolved)
      }
    } catch {
      // 注册表键不存在（非 Windows 或极简系统）时跳过
    }
  }
  return files
}

export async function listFontFamilies(): Promise<string[]> {
  if (listCache && Date.now() - listCache.at < LIST_CACHE_MS) return listCache.fonts
  const files = new Map<string, string>()
  await walkFontDir(systemFontsDir(), 1, files)
  await walkFontDir(userFontsDir(), 1, files)
  for (const file of await registryFontFiles()) files.set(file.toLowerCase(), file)
  const families = new Set<string>()
  for (const file of files.values()) {
    const family = await familyFromFile(file)
    if (family) families.add(family)
  }
  const fonts = [...families].sort((a, b) =>
    a.localeCompare(b, 'zh-Hans-CN', { sensitivity: 'base' })
  )
  listCache = { at: Date.now(), fonts }
  return fonts
}

function broadcastFontChange(): void {
  const script =
    '[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);'
  const command = `Add-Type -Namespace MsmFont -Name Native -MemberDefinition '${script}'; [IntPtr]$result=[IntPtr]::Zero; [void][MsmFont.Native]::SendMessageTimeout([IntPtr]0xffff, 0x001d, [IntPtr]::Zero, [IntPtr]::Zero, 2, 1000, [ref]$result)`
  void execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true,
    timeout: 8000
  }).catch(() => {
    // 广播失败不影响安装结果，下次启动应用仍能读到注册表
  })
}

/** 安装到当前用户字库：复制到 %LOCALAPPDATA% + 写 HKCU 注册表，无需管理员权限 */
export async function installFonts(
  sources: string[]
): Promise<{ installed: InstalledFont[]; failed: Array<{ file: string; message: string }> }> {
  if (process.platform !== 'win32') throw new Error('仅支持 Windows 系统字库安装')
  const dir = userFontsDir()
  await fsp.mkdir(dir, { recursive: true })
  const installed: InstalledFont[] = []
  const failed: Array<{ file: string; message: string }> = []
  for (const source of sources.slice(0, 50)) {
    try {
      const ext = path.extname(source).toLowerCase()
      if (!FONT_EXT.test(ext)) throw new Error('仅支持 TTF / OTF / TTC 字体')
      const stat = await fsp.stat(source)
      if (!stat.isFile()) throw new Error('不是字体文件')
      if (stat.size > 128 * 1024 * 1024) throw new Error('字体文件超过 128MB')
      const family = (await familyFromFile(source)) ?? path.basename(source, ext)
      const safeName = family.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'font'
      const dest = path.join(dir, `${safeName}${ext}`)
      const replaced = fs.existsSync(dest)
      await fsp.copyFile(source, dest)
      const valueName = `${family} (${ext === '.otf' ? 'OpenType' : 'TrueType'})`
      await execFileAsync(
        'reg',
        ['add', USER_FONT_KEY, '/v', valueName, '/t', 'REG_SZ', '/d', dest, '/f'],
        { windowsHide: true }
      )
      familyCache.delete(dest)
      installed.push({ file: path.basename(source), family, path: dest, replaced })
    } catch (error) {
      failed.push({
        file: path.basename(source),
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  if (installed.length > 0) {
    listCache = null
    broadcastFontChange()
  }
  return { installed, failed }
}

/** 只允许读取系统/用户字体目录中的字体，防止被当作任意文件读取通道 */
export async function readFontData(
  target: string
): Promise<{ dataBase64: string; mimeType: string }> {
  const resolved = path.resolve(target)
  const allowed = [systemFontsDir(), userFontsDir()].map(
    (dir) => `${path.resolve(dir).toLowerCase()}${path.sep}`
  )
  if (!allowed.some((prefix) => resolved.toLowerCase().startsWith(prefix))) {
    throw new Error('只允许读取字体目录内的文件')
  }
  const ext = path.extname(resolved).toLowerCase()
  if (!FONT_EXT.test(ext)) throw new Error('不是字体文件')
  const stat = await fsp.stat(resolved)
  if (!stat.isFile()) throw new Error('不是字体文件')
  if (stat.size > 64 * 1024 * 1024) throw new Error('字体文件超过 64MB')
  const data = await fsp.readFile(resolved)
  const mimeType = ext === '.otf' ? 'font/otf' : ext === '.ttc' ? 'font/collection' : 'font/ttf'
  return { dataBase64: data.toString('base64'), mimeType }
}
