import { _electron as electron, type ElectronApplication } from '@playwright/test'
import fsSync from 'node:fs'
import { glob } from 'tinyglobby'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import type { Dirent } from 'node:fs'
import path from 'node:path'
import { detectTscOverwrittenDist } from './dist-guard'
import { sanitizeLaunchEnv, ELECTRON_RUN_AS_NODE } from './launch-env'

/** 工程根目录（e2e/ 的上一级；项目 type=module，用 import.meta.url 定位而非 __dirname） */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 装配交给 Electron 子进程的环境：NODE_ENV 固定 production，extra 可覆盖既有语义不变，
 * 最后过闸门剥离宿主泄漏项（放在合并之后 ⇒ 调用方无法重新注入）。
 */
function launchEnv(extra: Record<string, string> = {}): Record<string, string> {
  const merged: Record<string, string> = { ...process.env, NODE_ENV: 'production', ...extra }
  if (ELECTRON_RUN_AS_NODE in merged) {
    // 排障线索：静默剥离会让「同一命令在不同终端结论不同」难以归因，故留一行可读痕迹
    process.stdout.write(
      `[e2e] stripped ${ELECTRON_RUN_AS_NODE}=${merged[ELECTRON_RUN_AS_NODE]}（宿主 shell 泄漏，` +
        '保留会让被测 exe 按纯 Node 启动并把 Chromium 开关判为 bad option）\n'
    )
  }
  return sanitizeLaunchEnv(merged)
}

/**
 * 打包产物目录（`npm run dist:win` 的落点 `release/win-unpacked`）。
 * 部分开发机/CI 的 `release/` 被外部句柄占用而无法重打包，此时可用
 * `MEOWSTARMAP_E2E_PACKAGED_DIR` 指向另一个 electron-builder 输出目录；
 * 相对路径按仓库根解析，缺省仍是 `release/win-unpacked`。
 */
export function packagedAppDir(): string {
  const override = process.env.MEOWSTARMAP_E2E_PACKAGED_DIR?.trim()
  if (!override) return path.join(ROOT_DIR, 'release', 'win-unpacked')
  return path.isAbsolute(override) ? override : path.join(ROOT_DIR, override)
}

function newestMtime(root: string): number {
  let newest = 0
  const visit = (current: string): void => {
    const stat = fsSync.statSync(current)
    newest = Math.max(newest, stat.mtimeMs)
    if (!stat.isDirectory()) return
    for (const entry of fsSync.readdirSync(current, { withFileTypes: true }) as Dirent[]) {
      if (entry.isSymbolicLink()) continue
      visit(path.join(current, entry.name))
    }
  }
  visit(root)
  return newest
}

function currentSourceMtime(): number {
  let newest = 0
  for (const relative of [
    'src',
    'resources',
    'scripts',
    'package.json',
    'electron.vite.config.ts'
  ]) {
    newest = Math.max(newest, newestMtime(path.join(ROOT_DIR, relative)))
  }
  return newest
}

export function assertPackagedArtifactFreshness(artifactMtime: number, sourceMtime: number): void {
  if (!Number.isFinite(artifactMtime) || !Number.isFinite(sourceMtime) || sourceMtime <= 0) {
    throw new Error('无法验证打包产物新鲜度：产物或源码时间戳无效')
  }
  if (artifactMtime + 2_000 < sourceMtime) {
    throw new Error('打包产物陈旧：请先执行 npm run dist:win，再运行 e2e:smoke')
  }
}

/**
 * 定位 win-unpacked 产物 exe。
 * exe 名跟随 productName（"喵星图"，含中文），禁止硬编码文件名；
 * 统一用 glob 结果的绝对路径传给 executablePath，避免 PowerShell/编码拼接问题。
 */
export async function findUnpackedExe(): Promise<string> {
  const dir = packagedAppDir()
  const [exe] = await glob(['*.exe'], { absolute: true, cwd: dir })
  if (!exe) {
    throw new Error(
      `未找到 ${path.relative(ROOT_DIR, dir)}/*.exe，请先执行 npm run dist:win 产出打包产物`
    )
  }
  assertPackagedArtifactFreshness(newestMtime(path.join(dir, 'resources')), currentSourceMtime())
  return exe
}

/**
 * 版本期望值运行时读取 package.json，不硬编码（避免版本号演进后断言失效）。
 */
export function readExpectedVersion(): string {
  const require_ = createRequire(import.meta.url)
  const pkg = require_(path.join(ROOT_DIR, 'package.json')) as { version: string }
  return pkg.version
}

export interface LaunchedApp {
  app: ElectronApplication
  /** 本次冒烟独占的临时 userData 目录（全新用户 → 覆盖首启建库/迁移路径） */
  userDataDir: string
  /** 启动用可执行文件绝对路径（打包态取证根 = exe 同目录 Diagnostics，e2e 断言用） */
  exePath: string
  /** true=打包产物（取证根=exe 同目录）；false=launchBuiltApp dev 态（取证根=用户面候选链） */
  packaged: boolean
}

export interface LaunchOptions {
  /**
   * 复用指定 userData 目录（默认每次新建 .cache/e2e-smoke-<ts>）。
   * 用途：同一份库做「二次启动」测量——只有复用目录才能看出跨会话是否重复生成。
   */
  userDataDir?: string
}

/**
 * 用产物自带 Electron 启动应用（Playwright 官方 _electron.launch，无需下载浏览器二进制）。
 * --user-data-dir 指向临时目录：隔离 CI 残留/本机数据，并验证首启建库迁移路径。
 */
export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const exe = await findUnpackedExe()
  // userData 放工程内 .cache/：兼容受限沙箱（仅允许写工作区）；CI 上同样可用
  const userDataDir =
    options.userDataDir ?? path.join(ROOT_DIR, '.cache', `e2e-smoke-${Date.now()}`)
  // 排障线索：打印解析到的 exe 与 userData（中文路径风险项，见计划 §7.2）
  process.stdout.write(`[e2e] executable: ${exe}\n`)
  process.stdout.write(`[e2e] userData:   ${userDataDir}\n`)

  const app = await electron.launch({
    executablePath: exe,
    // 必须用 --user-data-dir=<path> 等号形式：Electron 的 app.getPath('userData')
    // 只解析等号形式的 switch 值，空格分隔形式（--user-data-dir <path>）会被忽略，
    // 导致 userData 落回默认 Roaming、隔离失效（含空格路径仍正确保留）。
    args: [`--user-data-dir=${userDataDir}`],
    env: launchEnv(),
    // 2026-12-02 实测：全新 --dir 产物首启受 Defender 云查杀影响，进程到窗口可达 70s，
    // 30s 会在 electron.launch 阶段就超时（输家甚至已自行退出，测试却拿不到句柄）。
    timeout: 90_000
  })
  return { app, userDataDir, exePath: exe, packaged: true }
}

/**
 * 失败现场采集：把临时 userData 下的主进程日志拷入 Playwright 结果目录，
 * 随失败 artifact 一并上传（计划 §4.1 / §5）。
 * 采集范围覆盖三类现场：
 * 1. userDataDir/logs/*.log|*.jsonl（electron-log 正常落盘）
 * 2. userDataDir/diag.log、startup-errors.log（启动早期诊断日志，whenReady 后落盘）
 * 3. %APPDATA%/meow-star-map/diag.log（whenReady 前 diagLog 的 APPDATA fallback，
 *    INDEX loaded 等早期行落在那里；仅保留最近 5 分钟行，避免混入历史运行）
 */
/** 打包态取证根日志目录（exe 同目录 Diagnostics/logs，forensics-dir install 分支）。
 * 取证统一收口后主进程日志不再落 userData/logs；e2e 读日志必须走这里。 */
export function forensicsLogsDirOf(exePath: string): string {
  return path.join(path.dirname(exePath), 'Diagnostics', 'logs')
}

/** dev 态（launchBuiltApp）取证根日志目录：与 user-diag-path 候选链同序
 * （Documents/喵星图/Diagnostics → homedir/喵星图/Diagnostics → tmpdir/喵星图-Diagnostics），
 * 取首个存在者；均不存在时回落 Documents 候选（首启写盘前的读侧口径）。 */
export function devForensicsLogsDir(): string {
  // Documents 是 Windows 已知文件夹，可能被重定向（本机实测 D:Users...Documents）；
  // os.homedir()/Documents 猜测会读错根。经 Shell API 取真实路径，失败回落 homedir 猜测。
  let realDocs = path.join(os.homedir(), 'Documents')
  try {
    const out = execFileSync(
      'powershell',
      ['-NoProfile', '-Command', "[Environment]::GetFolderPath('MyDocuments')"],
      { encoding: 'utf8', timeout: 10_000, windowsHide: true }
    ).trim()
    if (out) realDocs = out
  } catch {
    // 回落 homedir 猜测
  }
  const candidates = [
    path.join(realDocs, '喵星图', 'Diagnostics'),
    path.join(os.homedir(), '喵星图', 'Diagnostics'),
    path.join(os.tmpdir(), '喵星图-Diagnostics')
  ]
  for (const c of candidates) {
    if (fsSync.existsSync(c)) return path.join(c, 'logs')
  }
  return path.join(candidates[0], 'logs')
}

export async function collectDiagLogs(
  userDataDir: string,
  destDir: string,
  exePath?: string
): Promise<void> {
  await fs.mkdir(destDir, { recursive: true })

  // 1) 主进程日志目录（取证统一后落取证根 logs；未提供 exePath 时回落旧 userData 口径）
  const logDir = exePath ? forensicsLogsDirOf(exePath) : path.join(userDataDir, 'logs')
  let entries: Dirent[] = []
  try {
    entries = await fs.readdir(logDir, { withFileTypes: true })
  } catch {
    // logs 目录不存在（可能启动即崩），继续采集其他现场
  }
  await Promise.all(
    entries
      .filter((e) => e.isFile() && (e.name.endsWith('.log') || e.name.endsWith('.jsonl')))
      .map(async (e) => {
        try {
          await fs.copyFile(path.join(logDir, e.name), path.join(destDir, e.name))
        } catch {
          // 单个日志拷贝失败（如被进程占用）不阻塞采集其余文件
        }
      })
  )

  // 2) 启动早期诊断日志（本次运行间隔内）
  const candidates: Array<[string, string]> = [
    [path.join(userDataDir, 'diag.log'), 'diag.log'],
    [path.join(userDataDir, 'startup-errors.log'), 'startup-errors.log'],
    [path.join(process.env.APPDATA ?? '', 'meow-star-map', 'diag.log'), 'appdata-diag.log']
  ]
  await Promise.all(
    candidates.map(async ([src, name]) => {
      try {
        const content = await fs.readFile(src, 'utf-8')
        if (!content.trim()) return
        // APPDATA 全局日志可能含历史运行行，仅保留最近 5 分钟内时间戳行避免串档；
        // 非时间戳行（异常堆栈续行）随前置行一并保留
        const cutoff = Date.now() - 5 * 60_000
        const kept = content
          .split('\n')
          .filter((line) => {
            const m = line.match(/^\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\]/)
            if (!m) return true
            return Date.parse(m[1]) >= cutoff
          })
          .join('\n')
        if (kept.trim()) await fs.writeFile(path.join(destDir, name), kept)
      } catch {
        // 文件不存在或读取失败 → 跳过该采集点
      }
    })
  )
}

/**
 * 用仓内 Electron 直接加载**未打包**但已 `npm run build` 的产物（dist/main + dist/renderer）。
 *
 * 为什么需要：`launchApp` 依赖 `release/win-unpacked/*.exe`（需 `npm run dist:win`），
 * 而部分开发机/CI 环境无法拉取 Electron 发行包完成打包。本函数跳过 asar 打包环节，
 * 仍走真实应用会话（`app://` 协议 + preload + 完整 before-quit 退出链），
 * 差异只在 `app.isPackaged=false`（装载缝因此走开发态 specifier，不取 asar.unpacked）。
 *
 * NODE_ENV 固定为 production：window-manager 据此走 `app://renderer/index.html` 而非 vite dev server。
 */
export async function launchBuiltApp(
  args: string[] = [],
  extraEnv: Record<string, string> = {},
  options: LaunchOptions = {}
): Promise<LaunchedApp> {
  const exe = path.join(ROOT_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
  if (!fsSync.existsSync(exe)) {
    throw new Error(`未找到 Electron 可执行文件：${exe}（请先 npm install）`)
  }
  if (!fsSync.existsSync(path.join(ROOT_DIR, 'dist', 'main', 'main', 'app', 'index.js'))) {
    throw new Error('未找到 dist/main/main/app/index.js，请先执行 npm run build')
  }
  // 产物形态守卫：dist/main 若被 tsc -b 覆写成 per-file CJS，这里直接给出原因，
  // 不要让「preload 桥整体缺失」伪装成被测代码的缺陷（判据与背景见 e2e/dist-guard.ts）
  const preloadPath = path.join(ROOT_DIR, 'dist', 'main', 'main', 'preload.js')
  const preloadHead = fsSync.existsSync(preloadPath)
    ? fsSync.readFileSync(preloadPath, 'utf-8')
    : ''
  const guard = detectTscOverwrittenDist(
    preloadHead,
    fsSync.existsSync(path.join(path.dirname(preloadPath), 'preload.d.ts'))
  )
  if (guard) {
    throw new Error(guard)
  }
  const userDataDir =
    options.userDataDir ?? path.join(ROOT_DIR, '.cache', `e2e-built-${Date.now()}`)
  process.stdout.write(`[e2e] executable (unpackaged): ${exe}\n`)
  process.stdout.write(`[e2e] userData:                ${userDataDir}\n`)

  const app = await electron.launch({
    executablePath: exe,
    // 第一个非 switch 参数即应用路径（仓根 package.json 的 main 指向 dist/main/main/app/index.js）
    args: [ROOT_DIR, `--user-data-dir=${userDataDir}`, ...args],
    env: launchEnv(extraEnv),
    timeout: 60_000
  })
  return { app, userDataDir, exePath: exe, packaged: false }
}

/**
 * 关闭兜底（计划 §5）：close 失败（如 8s 白屏诊断原生对话框阻塞）时 kill 进程，
 * 防止 CI 挂起；tempDir 清理失败容忍（Windows 文件锁）。
 */
export async function closeApp(
  launched: LaunchedApp | undefined,
  options: { keepUserData?: boolean } = {}
): Promise<void> {
  if (!launched) return
  try {
    await launched.app.close()
  } catch {
    try {
      launched.app.process().kill()
    } catch {
      // 进程已退出
    }
  }
  // keepUserData：二次启动测量需要保留同一份库与 Chromium 磁盘缓存，交由调用方清理
  if (options.keepUserData) return
  try {
    await fs.rm(launched.userDataDir, { recursive: true, force: true })
  } catch {
    // 临时目录清理失败不影响测试结果
  }
}
