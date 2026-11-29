/**
 * 打包前产物时序与修复点校验脚本
 *
 * 防止"dist/main 过时导致打包基于旧代码"问题再次发生。
 * 在 npm run dist:win 前自动执行，任一校验失败则退出码 1 阻止打包。
 *
 * 用法：npx tsx scripts/pre-dist-check.ts
 */
import * as fs from 'fs'
import * as path from 'path'
import { execSync } from 'child_process'
import { fileURLToPath } from 'url'

import {
  CHAIN_REQUIRED_ARTIFACTS,
  LOAD_CHAIN_ROOTS,
  METADATA_REQUIRED_ARTIFACTS,
  NIKKISYNC_CAPABILITY_ARTIFACTS,
  SYNC_SERVER_REQUIRED_ARTIFACTS,
  closureLoadChain
} from './verify-nikkisync-link'
import {
  collectNikkiSyncExternalDeps,
  collectRuntimeDepClosure,
  isRuntimeScanSkippedDir,
  type NikkiSyncSourceFile,
  type RuntimePackagePort
} from './nikkisync-external-deps'
import { PHOTO_FILTER_ICON_IDS } from './stage-nikkisync-pc-assets'
import { checkHotlinkPolicy } from './hotlink-policy'
import { verifyAsarContent } from './verify-asar-content'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')

const DIST_MAIN = path.join(ROOT, 'dist', 'main', 'main')
const DIST_RENDERER = path.join(ROOT, 'dist', 'renderer')
const SRC_MAIN = path.join(ROOT, 'src', 'main')
const SRC_SHARED = path.join(ROOT, 'src', 'shared')
const SRC_RENDERER = path.join(ROOT, 'src', 'renderer')

/**
 * 产物修复点标记（第 4/5 项）的检索作用域：整个 main 输出根，不是 app/ 子树。
 *
 * main 产物由 electron-vite 写入这棵树：preload 落在 dist/main/main/preload.js，
 * main 的 rollup 多入口与动态 chunk 落在其 app/ 子树（见 electron.vite.config.ts 的 main.outDir）。
 * 历史上 `tsc -b`（.husky/pre-commit 与 npm run verify 都会跑）也写同一棵树，会把 app/ 下的同名
 * chunk 覆成 per-file 产物、把 `.min(0)` 等标记的所在处推到 app/ 之外；2026-10-19 起类型检查的
 * emit 已隔离到 .cache/tsmain（见 docs/plans/2026-10-19-fix-e2e-smoke-dist-pollution.md）。
 * 作用域仍取整个 main 输出根：收窄回 app/ 会随产物布局变化反复无谓转红并阻断 dist:win。
 */
export const MAIN_MARKER_SCOPE = DIST_MAIN

/** 注入用的产物树节点：path 为绝对路径，content 为文件文本 */
export type JsTreeFile = { path: string; content: string }

function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}

/**
 * 纯函数：scope 子树内是否存在含 pattern 的 .js 产物。
 * 目录缺失或树为空一律返回 false（与原 dirContains 一致的 fail-safe，不抛错）。
 */
export function treeContainsMarker(scope: string, files: JsTreeFile[], pattern: string): boolean {
  const scopePrefix = toPosix(scope).replace(/\/+$/, '') + '/'
  return files.some(
    (f) =>
      toPosix(f.path).startsWith(scopePrefix) &&
      toPosix(f.path).endsWith('.js') &&
      f.content.includes(pattern)
  )
}

let failed = false

function fail(msg: string): void {
  console.error(`  ✖ ${msg}`)
  failed = true
}

function pass(msg: string): void {
  console.log(`  ✔ ${msg}`)
}

/** 跳过行：不影响退出码，用于“当前环境不适用”的断言（不把未建链伪装成已验证）。 */
function skip(msg: string): void {
  console.log(`  ⊘ ${msg}`)
}

function getMtime(filePath: string): Date | null {
  try {
    const stat = fs.statSync(filePath)
    return stat.mtime
  } catch {
    return null
  }
}

function getLatestSourceMtime(dirs: string[], extensions: string[]): Date | null {
  let latest: Date | null = null
  const walk = (d: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) continue
        if (!extensions.some((ext) => entry.name.endsWith(ext))) continue
        const m = getMtime(full)
        if (m && (!latest || m.getTime() > latest.getTime())) latest = m
      }
    }
  }
  for (const dir of dirs) walk(dir)
  return latest
}

function fileContains(filePath: string, pattern: string): boolean {
  try {
    const content = fs.readFileSync(filePath, 'utf-8')
    return content.includes(pattern)
  } catch {
    return false
  }
}

/** 磁盘适配器：递归读出 dir 下所有 .js 产物，交给纯函数 treeContainsMarker 判定 */
function readJsTree(dir: string): JsTreeFile[] {
  const out: JsTreeFile[] = []
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      out.push(...readJsTree(full))
    } else if (e.isFile() && e.name.endsWith('.js')) {
      let content = ''
      try {
        content = fs.readFileSync(full, 'utf-8')
      } catch {
        content = ''
      }
      out.push({ path: full, content })
    }
  }
  return out
}

// 在目录内递归检索所有 .js 产物是否含 pattern。main 产物同时存在 rollup 多 chunk 与 tsc per-file
// 两种布局，标记可能落在任一模块文件里，故既不能只 grep index.js，也不能只查 app/ 子树
// （作用域取值理由见 MAIN_MARKER_SCOPE）。
export function dirContains(dir: string, pattern: string): boolean {
  return treeContainsMarker(dir, readJsTree(dir), pattern)
}

// 6/7. renderer 入口 chunk：从 dist/renderer/index.html 的 <script type=module src> 解析，
// 不再硬编码 main-*.js（electron-vite renderer 块产出 index-*.js，旧 root vite.config.ts 产出 main-*.js）。
function findRendererMainJs(): string | null {
  try {
    const html = fs.readFileSync(path.join(DIST_RENDERER, 'index.html'), 'utf-8')
    const moduleScript =
      html.match(/<script[^>]*type=["']module["'][^>]*\ssrc=["']([^"']+\.js)["']/i) ||
      html.match(/<script[^>]*\ssrc=["']([^"']+\.js)["'][^>]*type=["']module["']/i)
    const src = moduleScript ? moduleScript[1] : null
    if (!src) return null
    return path.join(DIST_RENDERER, src.replace(/^\.?\//, ''))
  } catch {
    return null
  }
}

// 9. renderer 产物 index.html 不含 crossorigin（含则该 script 标签会被 CORS 拦截，打包后白屏）
function checkNoCrossoriginInRendererHtml(): void {
  const rendererHtml = path.join(DIST_RENDERER, 'index.html')
  if (!getMtime(rendererHtml)) {
    fail('dist/renderer/index.html 不存在，无法校验 crossorigin，请先执行 npm run build')
    return
  }
  if (fileContains(rendererHtml, 'crossorigin')) {
    fail(
      'renderer 产物 index.html 含 crossorigin，将导致打包后白屏，请先修复 electron.vite.config.ts 并重新 npm run build'
    )
  } else {
    pass('renderer 产物 index.html 不含 crossorigin')
  }
}

// 10. 主进程窗口路径回退层数正确（指向 ../../../renderer，层数不对则加载不到 renderer 白屏）
//     该项刻意仍收窄到 app/：字面量住在 app/index.js 与 app/renderer-protocol.js 自身模块内，
//     rollup 与 tsc 两种布局都留在 app/，收窄可避免产物树里其他同名回退串造成假绿。
function checkWindowManagerPathBacktrack(): void {
  if (!getMtime(path.join(DIST_MAIN, 'app'))) {
    fail('dist/main/main/app 目录不存在，请先执行 npm run build')
    return
  }
  if (dirContains(path.join(DIST_MAIN, 'app'), '../../../renderer')) {
    pass('主进程窗口路径回退层数正确')
  } else {
    fail('主进程窗口路径回退层数错误，白屏风险')
  }
}

// 11. pluggable-electron 仅允许动态 import()，静态 import 会导致打包后白屏
function checkPluggableElectronDynamicOnly(): void {
  const assetsDir = path.join(DIST_RENDERER, 'assets')
  let staticImportedFile: string | null = null
  try {
    const files = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'))
    for (const f of files) {
      const content = fs.readFileSync(path.join(assetsDir, f), 'utf-8')
      const staticImported =
        content.includes("from'pluggable-electron/renderer'") ||
        content.includes('from "pluggable-electron/renderer"')
      if (staticImported) {
        staticImportedFile = f
        break
      }
    }
  } catch {
    fail('读取 dist/renderer/assets 失败，请先执行 npm run build')
    return
  }
  if (staticImportedFile) {
    fail('pluggable-electron 被静态 import，白屏风险')
  } else {
    pass('pluggable-electron 仅动态 import（无静态 import）')
  }
}

/**
 * 11.6 app:// 协议处理器使用 fs.readFile + Response，且显式设置 Content-Length
 *
 * 防止回归（两版历史缺陷都要防）：
 * - 旧实现 1：fs.readFile + new Response(Buffer) 缺 Content-Length → ERR_FAILED (-2)；
 * - 旧实现 2：net.fetch(pathToFileURL(filePath)) 走 Chromium 网络栈，主进程读
 *   app.asar 内文件无官方背书 → 线上实测 ERR_FAILED (-2) 白屏。
 * 当前实现：fs.readFile（fs 是官方明确支持 asar 的 Node API）+ Response，显式
 * Content-Type/Content-Length，两版缺陷均免疫。
 *
 * 校验方法：renderer-protocol 静态打入 dist/main/main/app/index.js。
 * 判据：index.js 含 'readFile'（fs 读取路径）且不含 'pathToFileURL'（net.fetch 方案
 * 标记，全库仅 renderer-protocol.ts 使用，其消失即 net.fetch 方案移除）。
 */
function checkRendererProtocolUsesFileResponse(): void {
  const mainIndexJs = path.join(DIST_MAIN, 'app', 'index.js')
  if (!getMtime(mainIndexJs)) {
    fail('dist/main/main/app/index.js 不存在，无法校验 app:// 协议实现，请先执行 npm run build')
    return
  }

  let content: string
  try {
    content = fs.readFileSync(mainIndexJs, 'utf-8')
  } catch {
    fail('读取 dist/main/main/app/index.js 失败，无法校验 app:// 协议实现')
    return
  }

  if (content.includes('readFile') && !content.includes('pathToFileURL')) {
    pass('app:// 协议处理器使用 fs.readFile + Response（显式 Content-Type/Content-Length）')
  } else {
    fail(
      'app:// 协议处理器未使用 fs.readFile 方案（index.js 无 readFile 或仍含 pathToFileURL），' +
        '可能存在 net.fetch 读 asar 失败或无 Content-Length 的 ERR_FAILED (-2) 白屏，' +
        '请检查 src/main/app/renderer-protocol.ts 并重新 npm run build'
    )
  }
}

// 11.5 主进程 index 产物：registerRendererProtocol() 调用必须位于 whenReady 回调内。
//     若它在模块顶层（whenReady 之前）被调用，protocol.handle 会访问 session.defaultSession
//     并同步抛 "Session can only be received when app is ready"，Electron 弹阻塞式模态框
//     导致打包产物启动挂起（本次修复的核心回归点）。按调用作用域断言，勿依赖精确行号。
function checkMainIndexProtocolInsideWhenReady(): void {
  const mainIndexJs = path.join(DIST_MAIN, 'app', 'index.js')
  let content: string
  try {
    content = fs.readFileSync(mainIndexJs, 'utf-8')
  } catch {
    fail('dist/main/main/app/index.js 不存在，无法校验 renderer 协议时序，请先执行 npm run build')
    return
  }
  // 定位 whenReady 回调起点（rollup 产物中 app.whenReady().then(...) 的 then 位置）
  const thenIdx = content.indexOf('.whenReady().then')
  if (thenIdx === -1) {
    fail('main 产物未找到 whenReady().then，renderer 协议时序无法确认，请先执行 npm run build')
    return
  }
  // 逐个排查 registerRendererProtocol() 调用：排除函数定义（function registerRendererProtocol()）
  const callRe = /registerRendererProtocol\(\)/g
  let m: RegExpExecArray | null
  let callInsideWhenReady = false
  while ((m = callRe.exec(content)) !== null) {
    const before = content.slice(Math.max(0, m.index - 12), m.index)
    if (/function\s*$/.test(before)) continue // 函数定义，非调用
    // 回调内的调用必然位于 whenReady().then 之后；顶层（whenReady 前）调用在其前
    if (m.index > thenIdx) callInsideWhenReady = true
  }
  if (callInsideWhenReady) {
    pass('registerRendererProtocol() 调用位于 whenReady 回调内')
  } else {
    fail(
      'main 产物中 registerRendererProtocol() 在模块顶层调用（whenReady 之前），启动会挂起，请检查 src/main/index.ts 并重新 npm run build'
    )
  }
}

function findGit(): string | null {
  // 优先使用 PATH 中的 git
  try {
    execSync('git --version', { stdio: 'pipe' })
    return 'git'
  } catch {
    // 回退到常见安装路径
    const candidates = [
      'C:\\Program Files\\Git\\cmd\\git.exe',
      'C:\\Program Files\\Git\\bin\\git.exe',
      `${process.env.LOCALAPPDATA}\\Programs\\Git\\cmd\\git.exe`
    ]
    for (const p of candidates) {
      if (p && fs.existsSync(p)) return p
    }
    return null
  }
}

function checkGitClean(): boolean {
  const git = findGit()
  if (!git) {
    console.warn('  ⚠ 未找到 git，跳过 git clean 检查')
    return true
  }
  try {
    const output = execSync(`"${git}" status --porcelain`, {
      cwd: ROOT,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe']
    })
    return output.trim().length === 0
  } catch {
    return false
  }
}

// ===== 新增：产物内容禁串校验（旧仓库链接与失效占位）=====
// 存在理由：旧名终扫守卫（scripts/__tests__/old-name-ledger.test.ts）的扫描域按设计排除 dist 与
// release，它只管源码。于是「npm test 全绿」与「安装包里仍是旧地址」能同时成立——2026-10-23 16:01
// 出的包正是这样带着 4 处旧仓库链接与 24 处失效 issues 占位出厂的（源码到 17:21 的 18723e4 才改掉）。
// 本闸门把判据落到出货产物本身，接在 --verify-asar 分支尾部，即 npm run dist:win 的终点。
// fail-closed：解析不到待审 asar 一律判失败，不降级为 skip——skip 等于把「静默发布过期包」的口子重开
// （与 44ab983 把 nikkiSyncPackedVerdict 的降级改成 fail 同一口径）。
// 禁串清单的唯一出处是台账 JSON 的 patterns + artifactBanned：旧名不落在本文件里，否则本守卫会因
// 「未登记文件 + 总数漂移」转红（scripts 属扫描域，而本文件不在 skipPaths 内）。

/** 产物禁串命中：needle 为禁串本身，count 为非重叠出现次数 */
export type BannedHit = { needle: string; count: number }

const nonEmptyStrings = (values: string[]): string[] =>
  values.filter((v) => typeof v === 'string' && v.trim() !== '')

/**
 * 纯函数：由台账旧名 patterns 逐条拼出 owner 命名空间下的旧仓库 URL 形态，再并入显式占位禁串。
 * owner 为空 ⇒ 只返回 extra（「清单为空」由调用方判失败，纯函数不抛错）。去重是因为不同 patterns
 * 拼出的 URL 可能同形。
 */
export function artifactBannedStrings(
  patterns: string[],
  owner: string,
  extra: string[]
): string[] {
  const trimmedOwner = typeof owner === 'string' ? owner.trim() : ''
  const urls =
    trimmedOwner === ''
      ? []
      : nonEmptyStrings(patterns).map((p) => `github.com/${trimmedOwner}/${p}`)
  return [...new Set([...urls, ...nonEmptyStrings(extra)])]
}

/**
 * 纯函数：在产物字节流里逐禁串做字面量计数（不做正则、不解码）。
 * asar 归档内各文件体是连续字节，故与 grep -a 等价（同一棵树两侧读数已实测对齐）。
 * 空 Buffer 或空清单一律 []——绝不把「无判据」当成「全命中」。
 */
export function scanBufferForBanned(bytes: Buffer, banned: string[]): BannedHit[] {
  const hits: BannedHit[] = []
  if (bytes.length === 0) return hits
  for (const needle of nonEmptyStrings(banned)) {
    let count = 0
    let from = 0
    let at = bytes.indexOf(needle, from, 'utf8')
    while (at >= 0) {
      count += 1
      from = at + needle.length
      at = bytes.indexOf(needle, from, 'utf8')
    }
    if (count > 0) hits.push({ needle, count })
  }
  return hits.sort((a, b) => b.count - a.count)
}

/**
 * DEBT-054 收口：待审 app.asar 的选取（resolveVerifyAsarTarget）与解包根派生
 * （deriveUnpackedTarget / UnpackedTarget）已上移到共享模块 scripts/verify-asar-target.ts，
 * 供 pre-dist-check 与 verify-nikkisync-link 两侧同源复用。此处 re-export 维持既有
 * import 面（含 pre-dist-check.test.ts）不变。
 */
import { deriveUnpackedTarget, resolveVerifyAsarTarget } from './verify-asar-target'
export {
  deriveUnpackedTarget,
  resolveVerifyAsarTarget,
  type UnpackedTarget
} from './verify-asar-target'

interface ArtifactBannedLedger {
  patterns?: string[]
  artifactBanned?: { owner?: string; extra?: string[] }
}

/** 产物内容闸门：包内出现旧仓库链接或失效占位即禁止发布 */
function checkArtifactOldNames(): void {
  const ledgerPath = path.join(ROOT, 'scripts', '__tests__', 'old-name-ledger.json')
  let ledger: ArtifactBannedLedger
  try {
    ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf-8')) as ArtifactBannedLedger
  } catch (err) {
    fail(`无法读取旧名台账（禁串清单的唯一出处）：${(err as Error).message}`)
    return
  }
  const banned = artifactBannedStrings(
    ledger.patterns ?? [],
    ledger.artifactBanned?.owner ?? '',
    ledger.artifactBanned?.extra ?? []
  )
  if (banned.length === 0) {
    fail('产物禁串清单为空：台账缺 patterns 或 artifactBanned.owner，闸门形同虚设')
    return
  }
  const releaseDir = path.join(ROOT, 'release')
  const { asarPath, reason } = resolveVerifyAsarTarget(process.argv, releaseDir)
  if (!asarPath) {
    fail(reason)
    return
  }
  let bytes: Buffer
  try {
    bytes = fs.readFileSync(asarPath)
  } catch (err) {
    fail(`无法读取待审产物 ${asarPath}：${(err as Error).message}`)
    return
  }
  const hits = scanBufferForBanned(bytes, banned)
  if (hits.length === 0) {
    pass(
      `产物无旧仓库链接与失效占位：${path.relative(ROOT, asarPath)}（${banned.length} 条禁串、${bytes.length} 字节）`
    )
    return
  }
  const total = hits.reduce((sum, h) => sum + h.count, 0)
  const preview = hits
    .slice(0, 5)
    .map((h) => `"${h.needle}"×${h.count}`)
    .join('、')
  fail(
    `产物 ${path.relative(ROOT, asarPath)} 含 ${hits.length} 类禁串共 ${total} 处：${preview}` +
      `${hits.length > 5 ? ' 等' : ''} —— 源码改了而包没重建就是这个形状，必须重新执行打包`
  )
}

// ===== 更新元数据自洽闸门（2026-11-05「检查更新误报网络繁忙」修复新增）=====
// 取证结论：GitHub 上现存 Release 全部只带 .exe、没有 latest.yml（实测
// `.../releases/download/MeowStarMap-Setup-2.5.6/latest.yml` → 404，而 `releases.atom` → 200，
// 网络本来就有）。electron-updater 取不到 channel 文件必然抛错，客户端又把任何失败都显示成
// 「当前网络繁忙」，于是**发布问题被误报成用户的网络问题**。electron-builder 每次构建都会在
// release/ 生成 latest.yml，但 `dist:win` 走 `--publish never`，元数据一直留在开发机。
// 本闸门在打包终点校验「这份产物配不配被上传成更新源」，并打印该由发布人执行的动作
// （上传这一步代码无法代做：CI 的 Publish GitHub Release 步骤只在 push v* tag 时触发）。

/** 更新元数据的缺陷分类（判定核与 fail 文案、单测共用一套码） */
export type UpdateFeedProblem =
  'missing-feed' | 'bad-app-version' | 'feed-unparsable' | 'version-mismatch' | 'missing-payload'

export interface UpdateFeedArtifactsInput {
  /** release/ 目录下的文件名清单（不含子路径） */
  files: string[]
  /** latest.yml 正文；文件不存在时为 null */
  feedYml: string | null
  /** package.json 的 version */
  appVersion: string
}

/** 语义化版本（允许 -beta 一类预发布后缀），与客户端 app.getVersion() 的形态一致 */
const FEED_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/

/**
 * 取 YAML 顶层标量（只匹配不缩进的键，避免误吃 files[] 里的同名字段），去引号与行尾空白。
 * 只做本闸门需要的最小解析，不为此引入 YAML 依赖。
 */
function feedScalar(yml: string, key: string): string | null {
  const matched = new RegExp(`^${key}:[ \\t]*["']?([^"'\\r\\n]+?)["']?[ \\t]*$`, 'm').exec(yml)
  return matched ? matched[1].trim() : null
}

/** 取 files: 列表里各条 url（electron-builder 会把多文件都列上） */
function feedFileUrls(yml: string): string[] {
  const urls: string[] = []
  for (const matched of yml.matchAll(
    /^[ \t]*-[ \t]*url:[ \t]*["']?([^"'\\\r\n]+?)["']?[ \t]*$/gm
  )) {
    urls.push(matched[1].trim())
  }
  return urls
}

/**
 * 判定 release 产物能否作为更新源上传（纯函数：不触磁盘、不改入参）。
 * 顺序即判据：appVersion 合法性 → 元数据存在 → 可解析（version/path + files[] + 顶层 sha512）
 * → 版本自洽 → 安装包在列。
 */
export function verifyUpdateFeedArtifacts(input: UpdateFeedArtifactsInput): UpdateFeedProblem[] {
  if (!FEED_SEMVER_RE.test(input.appVersion)) return ['bad-app-version']
  if (input.feedYml === null) return ['missing-feed']
  const version = feedScalar(input.feedYml, 'version')
  const payload = feedScalar(input.feedYml, 'path')
  if (version === null || payload === null) return ['feed-unparsable']
  const fileUrls = feedFileUrls(input.feedYml)
  // 完整 channel 文件必须列出 files[]（下载目标）并带顶层 sha512（整包校验和）：
  // 缺任一项都不是 electron-builder 产物，客户端取到版本也下载/校验不了，不得判可发布。
  if (fileUrls.length === 0 || feedScalar(input.feedYml, 'sha512') === null)
    return ['feed-unparsable']
  const problems: UpdateFeedProblem[] = []
  if (version !== input.appVersion) problems.push('version-mismatch')
  const listed = new Set(input.files)
  const needed = [payload, ...fileUrls]
  if (needed.some((name) => !listed.has(name))) problems.push('missing-payload')
  return problems
}

/** 缺陷码 → 发布人可直接执行的修复指引 */
function updateFeedProblemText(problem: UpdateFeedProblem, appVersion: string): string {
  const action =
    '修法：把 release/latest.yml 随安装包一起上传到本次 GitHub Release（编辑 Release 直接拖入），' +
    '或推 v<semver> 形式的 tag 走 CI —— .github/workflows/build.yml 的 Publish GitHub Release 步骤' +
    '已按 release/*.exe + release/latest*.yml 上传，但手工建的 Release 不会经过它'
  switch (problem) {
    case 'missing-feed':
      return (
        '更新元数据缺失：release/latest.yml 不存在 ⇒ 客户端 electron-updater 取不到 channel 文件，' +
        '检查更新必然失败（当前会被显示成「当前网络繁忙」）'
      )
    case 'bad-app-version':
      return (
        `更新元数据校验中止：package.json 的 version=${JSON.stringify(appVersion)} 不是合法语义化版本` +
        ' ⇒ electron-updater 构造期即抛 ERR_UPDATER_INVALID_VERSION'
      )
    case 'feed-unparsable':
      return (
        '更新元数据无法解析：latest.yml 缺 version / path / files[] / 顶层 sha512 任一字段 ⇒ ' +
        `不是 electron-builder 产出的 channel 文件，不能拿去发布。${action}`
      )
    case 'version-mismatch':
      return (
        `更新元数据与本次构建不一致：latest.yml 的 version 不是 package.json 的 ${appVersion}` +
        ' ⇒ 陈旧元数据会把客户端指向上一版安装包'
      )
    case 'missing-payload':
      return (
        '更新元数据指向的安装包不在 release/ 清单内 ⇒ 客户端读得到版本却下载不到包，' +
        '确认 .exe / .blockmap 与 latest.yml 是同一次构建的产物'
      )
  }
}

/** 更新元数据自洽校验（打包终点硬性闸门，接在 --verify-asar 分支尾部） */
function checkUpdateFeedArtifacts(): void {
  const releaseDir = path.join(ROOT, 'release')
  let files: string[]
  try {
    files = fs.readdirSync(releaseDir)
  } catch (err) {
    fail(`无法读取 release/ 目录：${(err as Error).message}`)
    return
  }
  const feedPath = path.join(releaseDir, 'latest.yml')
  let feedYml: string | null = null
  if (fs.existsSync(feedPath)) {
    try {
      feedYml = fs.readFileSync(feedPath, 'utf-8')
    } catch (err) {
      fail(`无法读取 ${path.relative(ROOT, feedPath)}：${(err as Error).message}`)
      return
    }
  }
  let appVersion = ''
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as {
      version?: string
    }
    appVersion = String(pkg.version ?? '')
  } catch (err) {
    fail(`无法读取 package.json 的 version：${(err as Error).message}`)
    return
  }
  const problems = verifyUpdateFeedArtifacts({ files, feedYml, appVersion })
  if (problems.length === 0) {
    pass(
      `更新元数据自洽：latest.yml version=${appVersion} 且安装包在列 ⇒ 随 Release 上传后客户端才能真检查到版本`
    )
    return
  }
  for (const problem of problems) {
    fail(updateFeedProblemText(problem, appVersion))
  }
}

// ===== 新增：解包后原生二进制存在性校验 =====
// 在 electron-builder 产出 release 后执行，确认三大原生模块的运行时二进制
// 确实被解包进安装产物。仅做"存在性 + 路径"校验（R5：不在 Node 里 require，
// 否则 better-sqlite3 会因 ABI 差异误报失败）。
// 用法：tsx scripts/pre-dist-check.ts --verify-asar
// 被校验的解包根**由待审 app.asar 派生**（deriveUnpackedTarget），与本文件的禁串步
// 共用同一个选择器；不再递归扫 release/ 取首个命中——那会验到陈旧树上（见其头注）。

/** 在 base 下的固定子路径中递归匹配文件名正则，返回首个命中（含 relative 路径用于日志） */
function findFirstFile(base: string, subDirs: string[], nameRe: RegExp): string | null {
  const dir = path.join(base, ...subDirs)
  let found: string | null = null
  const walk = (d: string): void => {
    if (found) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = path.join(d, e.name)
      if (e.isDirectory()) {
        walk(full)
      } else if (nameRe.test(e.name)) {
        found = full
        return
      }
    }
  }
  walk(dir)
  return found
}

/** 解包后原生二进制存在性校验（发布前硬性闸门） */
/**
 * 打包态 @nikkisync 缺失时的判定（纯函数，供 checkUnpackedNativeBinaries 与单测共用）。
 *
 * 回归背景（2026-10-15 实测）：electron-builder 的过滤器对**根 node_modules 有硬排除**
 * （`app-builder-lib/out/util/filter.js`：`relative === "node_modules"` 直接 return false），
 * `build.files` 里的字符串模式 `node_modules/@nikkisync` 通配项永远命中不了任何文件——
 * node_modules 内容只由「按 package.json 依赖图收集」的 collector 产出，而 `@nikkisync/*`
 * 按阶段 9 自包含决策已不是声明依赖。修 build.files（改对象式 from/to）之前，
 * 「已建链但产物没带上」会被 SKIP 放行，安装包缺整个内嵌运行时。故：
 * - 产物已有 ⇒ 'assert'（走逐项存在性断言）
 * - 产物没有 + 项目已建链 ⇒ 'fail'（打包回归，必须响亮失败）
 * - 产物没有 + 项目未建链（CI 只 checkout 本仓）⇒ 'skip'（环境性缺失，不伪装成失败）
 */
export type NikkiSyncPackedVerdict = 'assert' | 'fail' | 'skip'

export function isReleaseBuild(): boolean {
  return (
    process.env.MEOW_RELEASE_BUILD === '1' || !!process.env.GITHUB_REF?.startsWith('refs/tags/')
  )
}

export function nikkiSyncPackedVerdict(input: {
  packedNikkiSyncExists: boolean
  projectNikkiSyncLinkExists: boolean
  releaseMode?: boolean
}): NikkiSyncPackedVerdict {
  if (input.packedNikkiSyncExists) return 'assert'
  if (input.releaseMode === true || input.projectNikkiSyncLinkExists) return 'fail'
  return 'skip'
}

/**
 * @nikkisync 未随包时的原因分档（纯函数，供 checkUnpackedNativeBinaries 与单测共用）。
 *
 * 判定语义不变：两种形态都仍是 fail——「缺整个内嵌运行时的安装包」绝不能静默发布
 * （2026-10-23 实测那条 182,722,373 字节的包正是靠本项 fail 拦下的）。这里只修**原因文案**：
 * `npm install` 按锁文件收敛 node_modules 时，会把 `npm run link:nikkisync` 建的 4 条
 * junction 清掉、只留一个空的 `node_modules/@nikkisync` scope 目录；这种形态与 build.files
 * 入包项无关（对象式 from/to 项一直有效，由 self-contained-deps.test.ts 钉住），
 * 误指配置会把排查带偏——本次就被带偏过一次。
 */
export function nikkiSyncMissingDiagnosis(input: {
  scopeDirExists: boolean
  scopeEntryCount: number
}): string {
  if (input.scopeDirExists && input.scopeEntryCount === 0) {
    return (
      '@nikkisync 已建链但未随包：node_modules/@nikkisync 只剩空 scope 目录' +
      '（npm install 会按锁文件收敛 node_modules，清掉 link:nikkisync 建的 junction）；' +
      '先重跑 npm run link:nikkisync 与 npm run verify:nikkisync 确认 4 条链接在位，再重新执行 electron-builder'
    )
  }
  return (
    '@nikkisync 已建链但未随包：build.files 的 node_modules/@nikkisync 入包项失效' +
    '（electron-builder 硬排除根 node_modules，须用对象式 from/to 显式拷贝）；' +
    '修复 package.json build.files 后重新执行 electron-builder'
  )
}

/**
 * 兼容层 C2-3：能力深入口产物在解包树内的缺失清单（纯判定核）。
 * 清单单一真相源为 verify-nikkisync-link 的 `NIKKISYNC_CAPABILITY_ARTIFACTS`
 * （开发态链接检查与打包态断言共用一表，两侧不得各自抄录）；存在性由调用方
 * 以探针注入，解包树布局因此可在单测中虚拟化。空清单 = 逐项断言全过。
 */
export function missingPackedCapabilityArtifacts(
  artifacts: readonly string[],
  exists: (relativeToPcCompanion: string) => boolean
): string[] {
  return artifacts.filter((relative) => !exists(relative))
}

/**
 * a49764bb：暂存态本地图标包的缺失清单（纯判定核，存在性由调用方注入）。
 *
 * 与 `missingPackedCapabilityArtifacts` 的分工：那张表管 `@nikkisync` 解包树里的
 * 深入口产物；这里管 `resources/nikkisync/pc/` 下由 stage / 资产门禁落位的静态包
 * （服装主包 + 1.0.40 滤镜补充包）。`build.extraResources` 把该目录整树搬到
 * `nikkisync/pc`，因此缺 manifest 或任一效果图标都意味着装机后图标能力不可用。
 */
export function missingStagedIconPackAssets(
  pcAssetsDir: string,
  effectFiles: readonly string[],
  exists: (absolutePath: string) => boolean
): string[] {
  const required = [
    path.join(pcAssetsDir, 'clothing-icons', 'manifest.json'),
    path.join(pcAssetsDir, 'photo-filter-icons', 'manifest.json'),
    ...effectFiles.map((file) => path.join(pcAssetsDir, 'photo-filter-icons', 'effects', file))
  ]
  return required.filter((file) => !exists(file))
}

/**
 * F2：暂存图标包闸门的统一判定核（纯函数，探针由调用方注入）。
 *
 * `skip` 供单测的「真实仓库」用例做产物门控；`missing` 供打包前闸门逐项 fail。
 * 入参非法一律抛 TypeError，绝不静默返回空清单让闸门假绿。
 */
export interface StagedIconPackGateResult {
  skip: boolean
  missing: string[]
}

export function stagedIconPackGate(
  pcAssetsDir: string,
  effectFiles: readonly string[],
  exists: (absolutePath: string) => boolean
): StagedIconPackGateResult {
  if (typeof pcAssetsDir !== 'string' || pcAssetsDir.length === 0) {
    throw new TypeError('pcAssetsDir must be a non-empty string')
  }
  if (!Array.isArray(effectFiles)) {
    throw new TypeError('effectFiles must be an array')
  }
  if (typeof exists !== 'function') {
    throw new TypeError('exists must be a function')
  }
  const missing = missingStagedIconPackAssets(pcAssetsDir, effectFiles, exists)
  return { skip: missing.length > 0, missing }
}

/**
 * F2 闸门的 CI 环境判定核（纯函数，入参为调用方探测出的布尔事实）。
 *
 * 回归背景（2026-11-21 CI 红灯根治，runs #40~#43）：暂存图标包由 stage:nikkisync-pc
 * 从本地 NikkiSync 检出生成，2026-11-13（eda2464）起不入库（约 74MiB + 许可约束）；
 * CI 干净克隆既无检出也无 @nikkisync 链 ⇒ stage 按设计优雅跳过 ⇒ 资产必然缺席，
 * 而原闸门不分环境一律 fail ⇒ Windows job 全部死于 pre-dist-check（开发机因资产在位
 * 全绿，形成「本地绿、CI 必红」盲区）。判定语义镜像同文件 nikkiSyncPackedVerdict：
 * - 资产齐备 ⇒ 'pass'（照常逐项放行）
 * - 资产缺失 + 已建链 ⇒ 'fail'（开发机真实打包回归，绝不放行）
 * - 资产缺失 + 未建链 ⇒ 'skip'（CI/干净克隆的受支持默认态；preview 包本就不含
 *   @nikkisync 运行时，图标能力由 mergeIconPacks 的 try/catch 回落在线模式）
 */
export type StagedIconPackVerdict = 'pass' | 'fail' | 'skip'

export function stagedIconPackVerdict(input: {
  stagedMissing: boolean
  nikkiSyncLinked: boolean
  releaseMode?: boolean
}): StagedIconPackVerdict {
  if (typeof input?.stagedMissing !== 'boolean' || typeof input?.nikkiSyncLinked !== 'boolean') {
    throw new TypeError('stagedIconPackVerdict requires boolean stagedMissing and nikkiSyncLinked')
  }
  if (!input.stagedMissing) return 'pass'
  return input.releaseMode === true || input.nikkiSyncLinked ? 'fail' : 'skip'
}

/**
 * F2：打包前闸门接线点。extraResources 会把 resources/nikkisync/pc 整树搬进安装包，
 * 缺 manifest 或任一效果图标都意味着装机后图标能力不可用，必须计入 blocking。
 * 2026-11-21 起按 stagedIconPackVerdict 分流：未建链环境（CI/干净克隆）skip——
 * 与 @nikkisync 打包态判定的既有 skip 语义同口径；已建链缺件仍是 blocking。
 */
function checkStagedIconPackAssets(): void {
  const pcAssetsDir = path.join(ROOT, 'resources', 'nikkisync', 'pc')
  const effectFiles = PHOTO_FILTER_ICON_IDS.map((id) => `filter-${id}.webp`)
  const { missing } = stagedIconPackGate(pcAssetsDir, effectFiles, (file) => fs.existsSync(file))
  if (missing.length === 0) {
    pass(`暂存图标包齐备：两个 manifest + ${effectFiles.length} 张效果图`)
    return
  }
  // 「已建链」判据与 nikkiSyncMissingDiagnosis 同口径：scope 目录存在且条目数 ≠ 0
  // （npm install 会把 link:nikkisync 的 junction 剪成空 scope 目录）；读不动（-1）
  // 按已建链处理，fail-closed。
  const scopeDir = path.join(ROOT, 'node_modules', '@nikkisync')
  const scopeDirExists = fs.existsSync(scopeDir)
  const nikkiSyncLinked = countNikkiSyncScopeEntries(scopeDir, scopeDirExists) !== 0
  const verdict = stagedIconPackVerdict({
    stagedMissing: missing.length > 0,
    nikkiSyncLinked,
    releaseMode: isReleaseBuild()
  })
  if (verdict === 'skip') {
    skip(
      '暂存图标包缺席（未建链环境属预期）：CI/干净克隆无 NikkiSync 检出，stage:nikkisync-pc 已按设计跳过；' +
        '发布包请在已建链开发机执行 npm run link:nikkisync && npm run stage:nikkisync-pc 后重新打包'
    )
    return
  }
  for (const file of missing) {
    fail(`暂存图标包缺失: ${file}（请先执行 npm run stage:nikkisync-pc）`)
  }
}

/**
 * 第三方许可证声明的「提交前配置 / 文件」判定核（纯函数，探针由调用方注入）。
 *
 * nikki_albums MIT 条款要求版权声明与许可全文随所有副本保留；本轮复用其热更
 * 管线、解密库与语言资源，故 `build.files` 必须显式列入 LICENSE 与
 * THIRD_PARTY_NOTICES，且声明文件须逐字包含 `Copyright (c) 2025 Ran` 与 MIT 全文。
 *
 * 注意：这里只校验仓库侧配置与文件（提交前可判定），不构建、不读取 asar，
 * 因此**不能**当作「实际分发物已验证」的证据。
 */
export type PackedLegalNoticesProblem =
  | 'missing-license-entry'
  | 'missing-third-party-entry'
  | 'missing-license-file'
  | 'missing-third-party-file'
  | 'missing-upstream-copyright'
  | 'missing-mit-permission-notice'
  | 'missing-mit-full-text'

export const UPSTREAM_COPYRIGHT_LINE = 'Copyright (c) 2025 Ran'
export const MIT_PERMISSION_LINE =
  'Permission is hereby granted, free of charge, to any person obtaining a copy'

/**
 * MIT 许可正文（条件段 + 担保免责声明段，与 THIRD_PARTY_NOTICES §1 逐字同形）。
 * 审查修复（2026-11-11）：原判定只钉 Permission 首行，删掉条件/免责声明段落仍通过，
 * 与「MIT 全文逐字保留」的声明不符；改为整段全文比对。
 */
export const MIT_LICENSE_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

export function checkPackedLegalNotices(input: {
  files: readonly unknown[]
  readText: (relativePath: string) => string | null
}): PackedLegalNoticesProblem[] {
  const problems: PackedLegalNoticesProblem[] = []
  const entries = Array.isArray(input.files) ? input.files : []
  const names = entries.filter((e): e is string => typeof e === 'string')

  if (!names.includes('LICENSE')) problems.push('missing-license-entry')
  if (!names.includes('THIRD_PARTY_NOTICES')) problems.push('missing-third-party-entry')

  const licenseText = input.readText('LICENSE')
  if (licenseText === null) problems.push('missing-license-file')
  const noticesText = input.readText('THIRD_PARTY_NOTICES')
  if (noticesText === null) {
    problems.push('missing-third-party-file')
    problems.push('missing-upstream-copyright')
    problems.push('missing-mit-permission-notice')
    problems.push('missing-mit-full-text')
    return problems
  }
  // 行尾归一只为比较（Windows 工作区 autocrlf 呈 CRLF，index 恒 LF），不改变文件内容
  const normalized = noticesText.replace(/\r\n/g, '\n')
  if (!normalized.includes(UPSTREAM_COPYRIGHT_LINE)) problems.push('missing-upstream-copyright')
  if (!normalized.includes(MIT_PERMISSION_LINE)) problems.push('missing-mit-permission-notice')
  if (!normalized.includes(MIT_LICENSE_BODY)) problems.push('missing-mit-full-text')
  return problems
}

/** 打包前闸门接线：把纯判定核的结果转成 fail()/pass()，出错一律阻断打包。 */
function checkPackedLegalNoticesConfigured(): void {
  let files: readonly unknown[] = []
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as {
      build?: { files?: unknown[] }
    }
    files = Array.isArray(pkg.build?.files) ? pkg.build.files : []
  } catch {
    fail('无法读取 package.json，第三方许可证声明闸门跳过')
    return
  }
  const problems = checkPackedLegalNotices({
    files,
    readText: (rel) => {
      try {
        return fs.readFileSync(path.join(ROOT, rel), 'utf-8')
      } catch {
        return null
      }
    }
  })
  if (problems.length > 0) {
    fail(`第三方许可证声明未随包配置：${problems.join(', ')}（见 THIRD_PARTY_NOTICES）`)
    return
  }
  pass('第三方许可证声明随包配置：LICENSE + THIRD_PARTY_NOTICES + 上游 MIT 版权行')
}

/**
 * 读 @nikkisync scope 目录条目数。读不动时返回 -1 交由调用侧按「已建链」处理——
 * I/O 异常不许被误报成「链被清掉的空壳」。
 */
function countNikkiSyncScopeEntries(scopeDir: string, scopeDirExists: boolean): number {
  if (!scopeDirExists) return 0
  try {
    return fs.readdirSync(scopeDir).length
  } catch {
    return -1
  }
}

function checkUnpackedNativeBinaries(): void {
  const releaseDir = path.join(ROOT, 'release')
  const { asarPath, reason: asarReason } = resolveVerifyAsarTarget(process.argv, releaseDir)
  const target = deriveUnpackedTarget(asarPath, (p) => fs.existsSync(p))
  if (!target.unpackedRoot || !target.appOutDir) {
    fail(asarPath ? target.reason : `无法定位待审 app.asar，故无从校验其解包目录：${asarReason}`)
    return
  }
  const unpackedRoot = target.unpackedRoot
  const appOutDir = target.appOutDir
  const nm = path.join(unpackedRoot, 'node_modules')

  // 1) better-sqlite3：node-gyp 重建产物（由 npmRebuild 编译）
  const sqlite3 = path.join(nm, 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node')
  if (fs.existsSync(sqlite3)) pass('better-sqlite3 二进制存在: ' + path.relative(ROOT, sqlite3))
  else fail('better-sqlite3 二进制缺失（npmRebuild 未重建？）: ' + path.relative(ROOT, sqlite3))

  // 2) sharp 运行时（N-API 预编译，平台包 @img/sharp-win32-x64）
  const sharpRuntime = findFirstFile(nm, ['@img', 'sharp-win32-x64', 'lib'], /\.node$/)
  if (sharpRuntime) pass('sharp 运行时二进制存在: ' + path.relative(ROOT, sharpRuntime))
  else fail('sharp 运行时二进制缺失（@img/sharp-win32-x64 未安装或被 asar 吞掉）')

  // 3) sharp libvips（sharp 运行时依赖，缺失则 sharp 加载失败）
  //    注意：libvips 提供的是原生 DLL（libvips-42.dll），不是 N-API 的 .node 文件
  const libvips = findFirstFile(
    nm,
    ['@img', 'sharp-libvips-win32-x64', 'lib'],
    /libvips.*\.(dll|so|dylib)$/
  )
  if (libvips) pass('sharp libvips 二进制存在: ' + path.relative(ROOT, libvips))
  else fail('sharp libvips 二进制缺失（@img/sharp-libvips-win32-x64 未安装）')

  // 4) koffi 预编译二进制（平台包 @koromix/koffi-win32-x64）
  const koffi = findFirstFile(nm, ['@koromix', 'koffi-win32-x64'], /koffi\.node$/)
  if (koffi) pass('koffi 二进制存在: ' + path.relative(ROOT, koffi))
  else fail('koffi 二进制缺失（@koromix/koffi-win32-x64 未安装，检查 npm 是否带 --no-optional）')

  // 5) VC++ 2015-2022 运行库 DLL（better-sqlite3/koffi/sharp/libvips 动态链接，干净 Windows 缺之即静默崩溃）
  //    afterPack 钩子已将这 4 个 DLL 复制到与 electron.exe 同级的 appOutDir 根。
  //    appOutDir 由派生函数给出（.../resources/app.asar.unpacked 的上两级 → .../appName-x64）。
  const vcDlls = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll', 'concrt140.dll']
  for (const dll of vcDlls) {
    const p = path.join(appOutDir, dll)
    if (fs.existsSync(p)) pass('VC++ 运行库随包: ' + dll)
    else fail('VC++ 运行库缺失（afterPack 未复制？）: ' + path.relative(ROOT, p))
  }

  // 6) @nikkisync（阶段 9 · 问题 3）：自包含方案后它不是声明依赖，只能靠
  //    build.files 的**对象式** from/to 项显式入包（字符串模式命中不了根 node_modules，
  //    见 nikkiSyncPackedVerdict 注释），再经 asarUnpack 解出。
  //    未建链的开发机不会命中本项；已建链而产物缺失是打包回归，必须 fail。
  const nikkisyncRoot = path.join(nm, '@nikkisync')
  const scopeDir = path.join(ROOT, 'node_modules', '@nikkisync')
  const scopeDirExists = fs.existsSync(scopeDir)
  const verdict = nikkiSyncPackedVerdict({
    packedNikkiSyncExists: fs.existsSync(nikkisyncRoot),
    projectNikkiSyncLinkExists: scopeDirExists,
    releaseMode: isReleaseBuild()
  })
  if (verdict === 'skip') {
    skip('@nikkisync 未随包（开发机未 `npm run link:nikkisync` 时属预期）')
    skip(
      '要复验打包态 ESM/migrations：先 npm run link:nikkisync + NikkiSync npm run build，再 npx electron-builder --dir'
    )
    return
  }
  if (verdict === 'fail') {
    fail(
      nikkiSyncMissingDiagnosis({
        scopeDirExists,
        scopeEntryCount: countNikkiSyncScopeEntries(scopeDir, scopeDirExists)
      })
    )
    return
  }
  const nikkiSchema = path.join(nikkisyncRoot, 'database', 'migrations', '0001_initial.sql')
  if (fs.existsSync(nikkiSchema)) {
    pass('@nikkisync 迁移 SQL 已解包: ' + path.relative(ROOT, nikkiSchema))
  } else {
    fail(
      '@nikkisync 已入包但缺 migrations/0001_initial.sql（asarUnpack 未覆盖或 NikkiSync 未 build）: ' +
        path.relative(ROOT, nikkiSchema)
    )
  }
  for (const pkgName of ['core', 'database', 'protocol', 'pc-companion']) {
    const entry = path.join(nikkisyncRoot, pkgName, 'dist', 'src', 'index.js')
    if (fs.existsSync(entry)) pass(`@nikkisync/${pkgName} 入口已解包`)
    else
      fail(
        `@nikkisync/${pkgName} 缺 dist/src/index.js（装载缝会在此抛 ERR_MODULE_NOT_FOUND）: ` +
          path.relative(ROOT, entry)
      )
  }
  // 阶段 2 深入口：内嵌层的协议 DTO 映射不在上游桶导出内，靠 file:// URL 直接装载，
  // 打包态必须确认该产物真的随包解出（缺它则 nikkisync:get-assets 等查询全部不可用）。
  const rowMappers = path.join(
    nikkisyncRoot,
    'pc-companion',
    'dist',
    'src',
    'server',
    'row-mappers.js'
  )
  if (fs.existsSync(rowMappers)) pass('@nikkisync/pc-companion 深入口 row-mappers.js 已解包')
  else
    fail(
      '@nikkisync/pc-companion 缺 dist/src/server/row-mappers.js（内嵌查询面无法产出协议 DTO）: ' +
        path.relative(ROOT, rowMappers)
    )

  const pcCompanionRoot = path.join(nikkisyncRoot, 'pc-companion')

  // 阶段 3：同步服务器（nikkisync:start-server）依赖的产物。清单与开发态 verify:nikkisync 共用
  // SYNC_SERVER_REQUIRED_ARTIFACTS，判定核复用 missingPackedCapabilityArtifacts（两侧不得各自抄录）。
  // 其中 wechat/GalleryRuntime.mjs 由 esbuild 步骤生成、被上游 gitignore，`tsc` 单跑不会产出它 ——
  // 缺它则 LocalSyncServer 装载即失败，只有产物级断言能拦住。
  const syncServerMissing = missingPackedCapabilityArtifacts(
    SYNC_SERVER_REQUIRED_ARTIFACTS,
    (relative) => fs.existsSync(path.join(pcCompanionRoot, relative))
  )
  if (syncServerMissing.length === 0) {
    pass(
      `@nikkisync/pc-companion 同步服务器产物 ${SYNC_SERVER_REQUIRED_ARTIFACTS.length} 项已全部解包`
    )
  } else {
    for (const relative of syncServerMissing) {
      fail(
        `@nikkisync/pc-companion 缺同步服务器产物 ${relative}` +
          '（局域网同步服务将无法启动；在 NikkiSync 跑完整 npm run build 后重新打包）: ' +
          path.relative(ROOT, path.join(pcCompanionRoot, relative))
      )
    }
  }

  // 阶段 6：元数据解析依赖的深入口产物（不在上游桶导出内，NIKKISYNC_REQUIRED_EXPORTS 探针管不到，
  // 只能由产物存在性断言承担）。清单与开发态共用 METADATA_REQUIRED_ARTIFACTS，判定核同上。
  const metadataMissing = missingPackedCapabilityArtifacts(
    METADATA_REQUIRED_ARTIFACTS,
    (relative) => fs.existsSync(path.join(pcCompanionRoot, relative))
  )
  if (metadataMissing.length === 0) {
    pass(
      `@nikkisync/pc-companion 元数据解析深入口产物 ${METADATA_REQUIRED_ARTIFACTS.length} 项已全部解包`
    )
  } else {
    for (const relative of metadataMissing) {
      fail(
        `@nikkisync/pc-companion 缺元数据解析产物 ${relative}` +
          '（元数据解析将 ERR_MODULE_NOT_FOUND；在 NikkiSync 跑完整 npm run build 后重新打包）: ' +
          path.relative(ROOT, path.join(pcCompanionRoot, relative))
      )
    }
  }

  // 兼容层 C2-3：能力层节点将消费的 7 个深入口产物（清单与 verify:nikkisync 共用，
  // 见 NIKKISYNC_CAPABILITY_ARTIFACTS）。缺件 ⇒ 对应能力节点装载期 ERR_MODULE_NOT_FOUND；
  // 已随包就逐项放行，缺任一即 fail 并点名（缺失清单经纯函数核判定，供单测虚拟化解包树）。
  const capabilityMissing = missingPackedCapabilityArtifacts(
    NIKKISYNC_CAPABILITY_ARTIFACTS,
    (relative) => fs.existsSync(path.join(pcCompanionRoot, relative))
  )
  if (capabilityMissing.length === 0) {
    pass(
      `@nikkisync/pc-companion 能力深入口产物 ${NIKKISYNC_CAPABILITY_ARTIFACTS.length} 项已全部解包`
    )
  } else {
    for (const relative of capabilityMissing) {
      fail(
        `@nikkisync/pc-companion 缺能力深入口产物 ${relative}` +
          '（能力节点装载期将 ERR_MODULE_NOT_FOUND；在 NikkiSync 跑完整 npm run build 后重新打包）: ' +
          path.relative(ROOT, path.join(pcCompanionRoot, relative))
      )
    }
  }

  // 上游 b397e0e 同步：本轮被新增静态 import 边推入装载链的 3 个上游自有模块（清单与
  // verify:nikkisync 共用 CHAIN_REQUIRED_ARTIFACTS，两侧不得各自抄录）。判定核也复用同一个
  // missingPackedCapabilityArtifacts——它与清单内容无关，再开一份就是两套真相源。
  // 缺件坏的是已交付查询面：row-mappers.js 静态依赖 MediaFingerprint.js，装载即抛
  // ERR_MODULE_NOT_FOUND；runtime.js 依赖 NativeMediaOperations.js，在桶导出闭包里。
  const chainMissing = missingPackedCapabilityArtifacts(CHAIN_REQUIRED_ARTIFACTS, (relative) =>
    fs.existsSync(path.join(pcCompanionRoot, relative))
  )
  if (chainMissing.length === 0) {
    pass(`@nikkisync/pc-companion 装载链传递依赖 ${CHAIN_REQUIRED_ARTIFACTS.length} 项已全部解包`)
  } else {
    for (const relative of chainMissing) {
      fail(
        `@nikkisync/pc-companion 缺装载链产物 ${relative}` +
          '（上游新增静态 import 边的目标文件；缺它时深入口装载期将 ERR_MODULE_NOT_FOUND；' +
          '在 NikkiSync 跑完整 npm run build 后重新打包）: ' +
          path.relative(ROOT, path.join(pcCompanionRoot, relative))
      )
    }
  }

  // DEBT-040 收口：人工点名只能覆盖「已知的那几条边」，上游再加边就得回来补表。这里改用
  // verify-nikkisync-link 的同一判定核按 import 图派生闭包，逐条相对边验目标文件在不在；
  // 两侧（开发态链接树 / 打包态解包树）共用一函数，再写一份就是两套真相源。
  // 如实限定：build.files 整树搬运使「打包时单文件漏解包」今天结构上不可能发生，本判据拦的是
  // 上游构建产物本身就缺件（只跑 tsc 没跑 esbuild、增量构建掉件等）。
  const packedClosure = closureLoadChain(
    LOAD_CHAIN_ROOTS,
    (relative) => {
      try {
        return fs.readFileSync(path.join(pcCompanionRoot, relative), 'utf8')
      } catch {
        return null
      }
    },
    (from, specifier) => path.normalize(path.join(path.dirname(from), specifier)),
    (relative) => fs.existsSync(path.join(pcCompanionRoot, relative))
  )
  if (packedClosure.dangling.length === 0 && packedClosure.unreadable.length === 0) {
    pass(
      `@nikkisync/pc-companion 装载链闭包 ${packedClosure.visited} 个模块、每条相对边的目标文件都已解包` +
        `（根 ${LOAD_CHAIN_ROOTS.length} 个：桶导出 + 全部 *_DEEP_ENTRY）`
    )
  } else {
    for (const edge of packedClosure.dangling) {
      fail(
        `@nikkisync/pc-companion 装载链闭包缺件：${edge.from} 相对引用 ${edge.specifier} 的目标不存在` +
          '（装载期将 ERR_MODULE_NOT_FOUND；在 NikkiSync 跑完整 npm run build 后重新打包）: ' +
          path.relative(
            ROOT,
            path.join(
              pcCompanionRoot,
              path.normalize(path.join(path.dirname(edge.from), edge.specifier))
            )
          )
      )
    }
    for (const relative of packedClosure.unreadable) {
      fail(
        `@nikkisync/pc-companion 装载链闭包里的模块读不动：${relative}` +
          '（存在但读不出文本，不能当成「没有出边」放行）: ' +
          path.relative(ROOT, path.join(pcCompanionRoot, relative))
      )
    }
  }

  // ===== @nikkisync 外部依赖在解包树内可解析（2026-11-04 qrcode 装机缺陷的产物级闸门）=====
  // 背景：@nikkisync 与其外部纯 JS 依赖（qrcode 及其传递依赖）都在 app.asar.unpacked 分支，
  // Node 从该分支向上走真实目录树、够不到 asar 内部的 node_modules——任何一个 bare import
  // 目标包缺失，内嵌 Runtime 装配即抛 `Cannot find package 'qrcode'`（同步图库扫描、照片目录
  // 保存全瘫；2026-11-04 装机日志实锤）。开发态的 asarUnpack 覆盖守护在
  // scripts/__tests__/nikkisync-unpacked-external-deps.test.ts；本闸门把判据落到出货产物：
  // 扫解包树内 @nikkisync 产物（及其外部依赖的主入口可达图）里的 bare import，逐包断言
  // `app.asar.unpacked/node_modules/<pkg>` 真实存在。判定核复用 missingPackedCapabilityArtifacts
  // （清单与存在性探针分离，两侧不得各自抄录）。
  const nikkisyncDistSources: NikkiSyncSourceFile[] = []
  const collectModuleTree = (dir: string): void => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (isRuntimeScanSkippedDir(e.name)) continue
        collectModuleTree(full)
      } else if (e.isFile() && /\.(js|mjs|cjs)$/.test(e.name)) {
        try {
          nikkisyncDistSources.push({ path: full, content: fs.readFileSync(full, 'utf8') })
        } catch {
          // 读不动的文件如实跳过；bare import 提取是「多扫更严」方向，不静默放行缺失包
        }
      }
    }
  }
  for (const pkgName of ['core', 'database', 'protocol', 'pc-companion']) {
    collectModuleTree(path.join(nikkisyncRoot, pkgName, 'dist'))
  }
  const externalSeed = collectNikkiSyncExternalDeps(nikkisyncDistSources)
  const unpackedPort: RuntimePackagePort = {
    readPackageFile(pkg, relative) {
      const abs = path.join(nm, ...pkg.split('/'), ...relative.split('/'))
      try {
        return { path: relative, content: fs.readFileSync(abs, 'utf8') }
      } catch {
        return undefined
      }
    }
  }
  const externalClosure = collectRuntimeDepClosure(externalSeed, unpackedPort)
  const externalMissing = missingPackedCapabilityArtifacts(externalClosure, (pkg) =>
    fs.existsSync(path.join(nm, ...pkg.split('/')))
  )
  if (externalMissing.length === 0) {
    if (nikkisyncDistSources.length === 0) {
      skip('@nikkisync 外部依赖闭包为空（解包树无 dist 可扫，环境性缺失不伪装成已验证）')
    } else if (externalClosure.length === 0) {
      pass(
        `@nikkisync 产物无外部 bare 依赖（已扫 ${nikkisyncDistSources.length} 个 dist 产物，闭包为空）`
      )
    } else {
      pass(
        `@nikkisync 外部依赖闭包 ${externalClosure.length} 包已在解包树内可解析` +
          `（${externalClosure.join(', ')}）`
      )
    }
  } else {
    for (const pkg of externalMissing) {
      fail(
        `@nikkisync 外部依赖 ${pkg} 未随包解到 app.asar.unpacked/node_modules` +
          `（Node 从 unpacked 分支向上解析够不到 asar 内部的 node_modules，内嵌 Runtime 装配将抛 ` +
          `Cannot find package '${pkg}'，同步图库扫描/照片目录全瘫）；` +
          '请在 package.json build.asarUnpack 追加对应包条目后重新打包: ' +
          path.relative(ROOT, path.join(nm, ...pkg.split('/')))
      )
    }
  }
}

// ===== 原生模块 ABI 一致性闸门（防 NODE_MODULE_VERSION 错位）=====
// 原生模块的 NODE_MODULE_VERSION(ABI) 是 Electron 版本的确定函数（1:1 映射）。
// 因此"构建产物 ABI == 运行时 Electron ABI"等价于"打包所用 Electron == package.json 声明的精确版本"。
// 本闸门在打包前（Node 环境）校验：声明版本与已安装版本恒等、npmRebuild 开启、asarUnpack 覆盖关键原生模块。
// 注：pre-dist-check 以 tsx(Node) 运行，此时 process.versions.modules 是构建 Node 的 ABI，并非 Electron ABI，
// 故不能在此直接比较 process.versions.modules 与 Electron ABI（否则必误报）；改用 Electron 版本恒等作为等价断言。
// dist 脚本先运行 rebuild:electron（--force）处理 better-sqlite3，再由 electron-builder 打包并解包原生模块。
function unpackedCovers(unpack: unknown, mod: string): boolean {
  if (!Array.isArray(unpack)) return false
  return (unpack as string[]).some((p) => typeof p === 'string' && p.includes(mod))
}

function checkNativeAbiConsistency(): void {
  const pkgPath = path.join(ROOT, 'package.json')
  let pkg: {
    devDependencies?: Record<string, string>
    dependencies?: Record<string, string>
    build?: { npmRebuild?: boolean; asarUnpack?: unknown[] }
  }
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'))
  } catch {
    fail('无法读取 package.json，ABI 闸门跳过')
    return
  }
  const declared: string | undefined = pkg.devDependencies?.electron ?? pkg.dependencies?.electron
  if (!declared) {
    fail('package.json 未声明 electron 版本，原生模块 ABI 无法锁定')
    return
  }
  // 精确版本：禁止 ^ ~ > < 范围 / x 通配，否则安装到的 electron 可能与运行时不一致 → ABI 错位
  if (declared !== declared.replace(/[\^~><=*x\s]/g, '')) {
    fail(
      `electron 必须为精确版本（禁止 ^ ~ > < 范围/x），当前 "${declared}"。否则原生模块 ABI 可能错位，请改为如 "40.10.6" 的精确值`
    )
    return
  }

  const installedPkgPath = path.join(ROOT, 'node_modules', 'electron', 'package.json')
  let installed: string | null = null
  try {
    installed = JSON.parse(fs.readFileSync(installedPkgPath, 'utf-8')).version
  } catch {
    installed = null
  }
  if (!installed) {
    fail('node_modules/electron/package.json 不存在，请先执行 npm install 再打包')
    return
  }
  if (installed !== declared) {
    fail(
      `electron 版本不一致导致 ABI 错位风险：package.json 声明 "${declared}"，node_modules 实际 "${installed}"。请先 npm install 或统一版本后再打包`
    )
    return
  }

  if (pkg.build?.npmRebuild !== true) {
    fail('build.npmRebuild 不为 true，原生模块不会被按 Electron ABI 重建，ABI 错位风险')
    return
  }

  const need = ['better-sqlite3', 'koffi', 'sharp', '@img']
  const unpack = pkg.build?.asarUnpack ?? []
  const missing = need.filter((m) => !unpackedCovers(unpack, m))
  if (missing.length) {
    fail(
      `build.asarUnpack 未覆盖原生模块 ${missing.join(', ')}：asar 会吞掉 .node 二进制，运行时加载报 NODE_MODULE_VERSION 错`
    )
    return
  }

  pass(
    `原生模块 ABI 闸门通过：electron=${declared}，npmRebuild=true，asarUnpack 已覆盖 ${need.join('/')}`
  )
}

// ===== VC++ 运行库随包配置闸门（防“漏带运行库被发版”）=====
// afterPack 钩子把 VC++ 2015-2022 x64 运行库 DLL 复制到与 electron.exe 同级；
// 此处校验配置已接线且钩子脚本存在，把“干净 Windows 双击无响应”的前置条件在打包前卡住。
function checkVcRuntimeAfterPackConfigured(): void {
  const pkgPath = path.join(ROOT, 'package.json')
  let pkg: { build?: { afterPack?: string } }
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'))
  } catch {
    fail('无法读取 package.json，VC++ 随包配置闸门跳过')
    return
  }
  const afterPack = pkg.build?.afterPack
  if (typeof afterPack !== 'string' || afterPack.length === 0) {
    fail(
      'build.afterPack 未配置，VC++ 运行库不会随包，干净 Windows 将静默崩溃，请配置 scripts/after-pack-vc-runtime.cjs'
    )
    return
  }
  const hookPath = path.join(ROOT, afterPack)
  if (!fs.existsSync(hookPath)) {
    fail(`build.afterPack 指向的钩子脚本不存在: ${afterPack}`)
    return
  }
  pass(`VC++ 运行库随包钩子已接线: ${afterPack}`)
}

// ===== 热链合规一致性闸门（#218 / #20 授权条款的打包阶段固化）=====
// 事实来源与判据链见 scripts/hotlink-policy.ts 头注与根 AGENTS.md「热链与外部资源请求规范」。
// 核验：CSP img-src 外部主机 == 渲染层直连注册表并集（不多不少）；versioned-ua 主机不入 CSP；
// 两处 CSP（响应头/meta）产物级逐字一致；固定 UA 串完好；src 无硬编码版本 UA；AGENTS.md 规范章节在场。
// 新增/变更热链若未同批同步注册表 + CSP 两处 + UA 策略 + 文档，本闸门在打包时阻断。
function readTextOrNull(relativePath: string): string | null {
  try {
    return fs.readFileSync(path.join(ROOT, relativePath), 'utf-8')
  } catch {
    return null
  }
}

/** 硬编码版本 UA 扫描域：src/main + src/shared + src/renderer 的非测试源文件（测试/Storybook 不随包） */
function collectUaScanSources(): {
  sources: { path: string; content: string }[]
  unreadable: string[]
} {
  const sources: { path: string; content: string }[] = []
  const unreadable: string[] = []
  for (const base of [SRC_MAIN, SRC_SHARED, SRC_RENDERER]) {
    const walk = (dir: string): void => {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        unreadable.push(path.relative(ROOT, dir).replace(/\\/g, '/'))
        return
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === '__tests__') continue
          walk(full)
        } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
          if (/\.test\.|\.stories\./.test(entry.name)) continue
          const content = readTextOrNull(path.relative(ROOT, full))
          if (content !== null) {
            sources.push({ path: path.relative(ROOT, full).replace(/\\/g, '/'), content })
          } else {
            unreadable.push(path.relative(ROOT, full).replace(/\\/g, '/'))
          }
        }
      }
    }
    walk(base)
  }
  return { sources, unreadable }
}

/** 打包前热链一致性闸门接线：任何源文件读不动都 fail-closed，绝不把缺证据当合规 */
function checkHotlinkConsistency(): void {
  const sourceFiles = {
    cdnImageUrlSrc: 'src/renderer/utils/resonance/cdnImageUrl.ts',
    tileHostSrc: 'src/renderer/utils/world-map-tile-host.ts',
    imageUrlRegistrySrc: 'src/main/services/reference-data/image-url.ts',
    windowManagerSrc: 'src/main/app/window-manager.ts',
    cdnUserAgentSrc: 'src/main/app/cdn-user-agent.ts',
    agentsDocSrc: 'AGENTS.md'
  }
  const contents: Record<string, string> = {}
  for (const [key, relative] of Object.entries(sourceFiles)) {
    const text = readTextOrNull(relative)
    if (text === null) {
      fail(`热链闸门无法读取注册表/规范文件 ${relative}（文件缺失或不可读），fail-closed 阻断打包`)
      return
    }
    contents[key] = text
  }
  const distHtml = readTextOrNull(path.relative(ROOT, path.join(DIST_RENDERER, 'index.html')))
  const { sources: uaScanSources, unreadable } = collectUaScanSources()
  if (unreadable.length > 0) {
    // 扫描域文件读不动 = 覆盖面缺口，按静默失败禁区处理（fail-closed，不降级放行）
    fail(`热链闸门无法读取 UA 扫描域文件（覆盖面缺口）：${unreadable.join(', ')}`)
    return
  }
  const problems = checkHotlinkPolicy({
    cdnImageUrlSrc: contents.cdnImageUrlSrc,
    tileHostSrc: contents.tileHostSrc,
    imageUrlRegistrySrc: contents.imageUrlRegistrySrc,
    windowManagerSrc: contents.windowManagerSrc,
    cdnUserAgentSrc: contents.cdnUserAgentSrc,
    agentsDocSrc: contents.agentsDocSrc,
    distRendererHtml: distHtml,
    uaScanSources
  })
  if (problems.length > 0) {
    for (const problem of problems) {
      fail(`热链合规（${problem.code}）：${problem.detail}`)
    }
    return
  }
  pass('热链合规一致性：CSP 与直连注册表对齐、versioned-ua 主机不直连、UA 策略与规范文档在位')
}

// ===== 管理员清单闸门（降杀软误杀 + 去 UAC 摩擦）=====
// requireAdministrator 清单是杀软强力启发式特征，且强制每次启动弹 UAC，
// 既增加误杀概率又造成"权限不足"错觉。本闸门在打包前 / 解包后均拦截该回归，
// 确保产物以 asInvoker 运行（默认当前用户身份，userData 属其可写位置）。
function checkNoAdminManifest(): void {
  const pkgPath = path.join(ROOT, 'package.json')
  let pkg: { build?: { win?: { requestedExecutionLevel?: string } } }
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'))
  } catch {
    fail('无法读取 package.json，管理员清单闸门跳过')
    return
  }
  const level = pkg.build?.win?.requestedExecutionLevel
  if (level === 'requireAdministrator') {
    fail(
      'build.win.requestedExecutionLevel 为 requireAdministrator：该清单是杀软强力启发式特征且强制 UAC，' +
        '请改为 "asInvoker"（默认当前用户身份运行，兼容多用户权限体系）。'
    )
    return
  }
  pass(`管理员清单闸门通过：requestedExecutionLevel=${level ?? '(缺省 asInvoker)'}`)
}

function main(): void {
  // 解包后校验模式：原生二进制存在性 + 管理员清单 + 产物内容禁串 + 更新元数据自洽，不跑打包前 11 项
  if (process.argv.includes('--verify-asar')) {
    console.log('\n[pre-dist-check] 解包后产物校验（原生二进制 + 内容禁串 + 更新元数据）\n')
    checkUnpackedNativeBinaries()
    checkNoAdminManifest()
    checkArtifactOldNames()
    checkUpdateFeedArtifacts()
    const asarTarget = resolveVerifyAsarTarget(process.argv, path.join(ROOT, 'release'))
    if (!asarTarget.asarPath) {
      fail(asarTarget.reason)
    } else {
      for (const problem of verifyAsarContent({ root: ROOT, asarPath: asarTarget.asarPath })) {
        fail(problem)
      }
      if (!failed) pass(`应用内容与 dist 逐字节一致：${path.relative(ROOT, asarTarget.asarPath)}`)
    }
    console.log('')
    if (failed) {
      console.error('[pre-dist-check] ❌ 解包产物校验失败，禁止发布。\n')
      process.exit(1)
    }
    console.log('[pre-dist-check] ✅ 解包产物校验通过。\n')
    process.exit(0)
  }

  console.log('\n[pre-dist-check] 打包前产物校验\n')

  // 1. dist/main/main/app/index.js 存在（electron-vite main 单 bundle，原 per-file 布局已消失）
  const mainIndexJs = path.join(DIST_MAIN, 'app', 'index.js')
  const mainMtime = getMtime(mainIndexJs)
  if (!mainMtime) {
    fail(`dist/main/main/app/index.js 不存在，请先执行 npm run build`)
  } else {
    pass(`dist/main/main/app/index.js 存在 (mtime: ${mainMtime.toISOString()})`)
  }

  // 1.5 dist/main/main/preload.js 存在（electron-vite preload 块产出，window-manager.ts 硬编码引用）
  const preloadJs = path.join(DIST_MAIN, 'preload.js')
  const preloadMtime = getMtime(preloadJs)
  if (!preloadMtime) {
    fail(
      `dist/main/main/preload.js 不存在，请先执行 npm run build（preload 现由 electron-vite 产出）`
    )
  } else {
    pass(`dist/main/main/preload.js 存在 (mtime: ${preloadMtime.toISOString()})`)
  }

  // 1.6 各 utilityProcess worker 入口存在（打包后由 electron-vite 单独产出到 dist/main/main/app/，
  //     6 个 bridge 均用区分性文件名 fork；任一缺失 → worker 无法启动，扫描/缩略图/视频/解码等功能失效）
  const workerEntries = [
    'scanner-worker.js',
    'media-worker.js',
    'thumbnail-worker.js',
    'video-worker.js',
    'database-worker.js',
    'decryption-worker.js'
  ]
  for (const w of workerEntries) {
    const wp = path.join(DIST_MAIN, 'app', w)
    if (getMtime(wp)) {
      pass(`dist/main/main/app/${w} 存在`)
    } else {
      fail(
        `dist/main/main/app/${w} 不存在，worker 将无法 fork，请检查 electron.vite.config.ts 的 main entry 配置`
      )
    }
  }

  // 2. dist/renderer/index.html 存在
  const rendererHtml = path.join(DIST_RENDERER, 'index.html')
  const rendererMtime = getMtime(rendererHtml)
  if (!rendererMtime) {
    fail(`dist/renderer/index.html 不存在，请先执行 npm run build`)
  } else {
    pass(`dist/renderer/index.html 存在 (mtime: ${rendererMtime.toISOString()})`)
  }

  // 3. 产物比源码新（确保不是过时产物，替代旧的 main vs renderer 时间戳比较）
  if (mainMtime) {
    const mainSrcMtime = getLatestSourceMtime([SRC_MAIN, SRC_SHARED], ['.ts'])
    if (mainSrcMtime && mainMtime.getTime() >= mainSrcMtime.getTime()) {
      pass(`main 产物比源码新 (src latest: ${mainSrcMtime.toISOString()})`)
    } else if (mainSrcMtime) {
      fail(
        `main 产物比源码旧，需重新执行 npm run build (src: ${mainSrcMtime.toISOString()}, dist: ${mainMtime.toISOString()})`
      )
    }
  }
  if (rendererMtime) {
    const rendererSrcMtime = getLatestSourceMtime([SRC_RENDERER], ['.ts', '.tsx'])
    if (rendererSrcMtime && rendererMtime.getTime() >= rendererSrcMtime.getTime()) {
      pass(`renderer 产物比源码新 (src latest: ${rendererSrcMtime.toISOString()})`)
    } else if (rendererSrcMtime) {
      fail(
        `renderer 产物比源码旧，需重新执行 npm run build (src: ${rendererSrcMtime.toISOString()}, dist: ${rendererMtime.toISOString()})`
      )
    }
  }

  // 4. main 产物含 page min(0) 修复（zod 校验入参的非负边界；标记所在模块随构建布局漂移）
  if (dirContains(MAIN_MARKER_SCOPE, '.min(0)')) {
    pass('main 产物含 page min(0) 修复')
  } else {
    fail('main 产物不含 page min(0) 修复，需重新执行 npm run build')
  }

  // 5. main 产物含 repairLegacyDataV2 修复（scanner/worker-entry 现为独立入口 scanner-worker.js）
  if (dirContains(MAIN_MARKER_SCOPE, 'repairLegacyDataV2')) {
    pass('main 产物含 repairLegacyDataV2 修复')
  } else {
    fail('main 产物不含 repairLegacyDataV2 修复，需重新执行 npm run build')
  }

  // 6. renderer 产物 main-*.js 存在
  const rendererMainJs = findRendererMainJs()
  if (!rendererMainJs) {
    fail('dist/renderer/assets/main-*.js 不存在，需重新执行 npm run build')
  } else {
    pass(`renderer 产物存在: ${path.basename(rendererMainJs)}`)

    // 7. renderer 产物比 search-index.ts 源码新（确保含 recreateSearchIndex 修复）
    const searchIndexTs = path.join(SRC_RENDERER, 'search', 'search-index.ts')
    const srcMtime = getMtime(searchIndexTs)
    const distMtime = getMtime(rendererMainJs)
    if (srcMtime && distMtime && distMtime.getTime() >= srcMtime.getTime()) {
      pass('renderer 产物比 search-index.ts 源码新（含 recreateSearchIndex 修复）')
    } else if (srcMtime && distMtime) {
      fail(
        `renderer 产物比 search-index.ts 源码旧，需重新执行 npm run build (src: ${srcMtime.toISOString()}, dist: ${distMtime.toISOString()})`
      )
    }
  }

  // 8. git status clean（非阻断：仅警告，不调用 fail()）
  if (checkGitClean()) {
    pass('git status clean')
  } else {
    console.warn(
      '[pre-dist-check] ⚠️ git 工作区存在未提交改动，建议先提交再打包（仅警告，不阻断）。'
    )
  }

  // 9. renderer 产物 index.html 不含 crossorigin（白屏回归防护）
  checkNoCrossoriginInRendererHtml()

  // 10. 主进程窗口路径回退层数正确（白屏风险）
  checkWindowManagerPathBacktrack()

  // 11. pluggable-electron 仅动态 import（白屏风险）
  checkPluggableElectronDynamicOnly()

  // 11.5. renderer 协议注册必须在 whenReady 回调内（启动挂起回归防护）
  checkMainIndexProtocolInsideWhenReady()

  // 11.6. app:// 协议处理器使用 fs.readFile + Response（防 ERR_FAILED (-2) 回归）
  checkRendererProtocolUsesFileResponse()

  // 12. 原生模块 ABI 一致性闸门（防 NODE_MODULE_VERSION 错位）
  checkNativeAbiConsistency()

  // 12.5 VC++ 运行库随包钩子接线闸门（防“漏带运行库被发版”）
  checkVcRuntimeAfterPackConfigured()

  // 12.7 管理员清单闸门（降杀软误杀 + 去 UAC 摩擦，防 requireAdministrator 回归）
  checkNoAdminManifest()

  // 12.8 第三方许可证声明闸门（MIT 版权声明与许可全文须随包保留）
  checkPackedLegalNoticesConfigured()

  // 12.9 暂存图标包闸门（服装主包 + 滤镜补充包，缺件阻断打包）
  checkStagedIconPackAssets()

  // 12.10 热链合规一致性闸门（#218 / #20 授权条款，注册表↔CSP↔UA↔文档漂移阻断打包）
  checkHotlinkConsistency()

  // 结果
  console.log('')
  if (failed) {
    console.error('[pre-dist-check] ❌ 校验失败，禁止打包。请修复上述问题后重试。\n')
    process.exit(1)
  } else {
    console.log('[pre-dist-check] ✅ 全部校验通过，可以执行打包。\n')
    process.exit(0)
  }
}

// 仅在以脚本方式直接运行（tsx scripts/pre-dist-check.ts）时启动校验；被测试导入时不执行
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('pre-dist-check.ts')) {
  main()
}
