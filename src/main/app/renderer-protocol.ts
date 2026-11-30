import { protocol, app } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { diagLog, logStartupError } from '../utils/startup-diagnostic'
import { t } from '../i18n'
import { currentBootLevel } from './gpu-fallback'

// 编译后本文件 __dirname === dist/main/main/app
// 回退 3 层到达 dist/renderer（与 window-manager.ts 现有路径计算一致）
// WXNN_RENDERER_DIR 仅供集成测试指定临时渲染目录，生产环境不设置，保持原路径计算
const RENDERER_DIR = process.env.WXNN_RENDERER_DIR
  ? path.resolve(process.env.WXNN_RENDERER_DIR)
  : path.resolve(__dirname, '../../../renderer')

/** 渲染产物扩展名（含点号、小写）→ MIME。未知类型回退 application/octet-stream */
const RENDERER_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json'
}

let registered = false

/**
 * GPU 兼容模式（软件渲染）首帧预降级（2026-11-25 视图闪屏修复）：
 * 软件渲染下液态玻璃 SVG 折射 + 氛围层动画在纯 CPU 合成下逐帧全量重光栅，
 * 是故障机滚动白闪/黑闪的头号负载源（2026-11-19 level2 取证）。既有
 * glass-degradation N1 修复在渲染层**异步**探测（getGpuStatus IPC 往返，
 * 故障机实测 1207ms），首帧仍按 rich 渲染 → rich→lite 切换窗口本身即闪屏。
 * 本注入在协议层把主进程启动早期已确定性的兼容档位（currentBootLevel ≥ 1）
 * 同步写进 <html> class，首帧 CSS 即生效，切换窗口归零。
 *
 * 为什么用 class 属性而不是 inline <script>：index.html CSP 为 script-src 'self'，
 * inline script 会被拦；class 属性无 CSP 限制。渲染层 applyGlassMode 后续
 * toggle 同一类，探针确认软件渲染时保持、硬件健康时移除，语义不冲突。
 */
const GLASS_LITE_CLASS = 'glass-lite'

/**
 * 给 <html> 开标签注入 glass-lite 类。
 * @returns 注入后的新 Buffer；无需注入（无 <html> 标签 / 已含该类）返回 null
 */
export function injectGlassLiteClass(html: Buffer): Buffer<ArrayBuffer> | null {
  const text = html.toString('utf8')
  const openTagMatch = /<html\b[^>]*>/i.exec(text)
  if (!openTagMatch) return null
  const openTag = openTagMatch[0]
  let nextTag: string
  const classMatch = /(^|\s)class\s*=\s*(["'])(.*?)\2/i.exec(openTag)
  if (classMatch) {
    const existing = classMatch[3]
    // 幂等：已含 glass-lite 不再重复注入
    if (existing.split(/\s+/).includes(GLASS_LITE_CLASS)) return null
    const start = classMatch.index ?? 0
    nextTag =
      openTag.slice(0, start) +
      `${classMatch[1]}class=${classMatch[2]}${existing} ${GLASS_LITE_CLASS}${classMatch[2]}` +
      openTag.slice(start + classMatch[0].length)
  } else {
    nextTag = openTag.replace(/>$/, ` class="${GLASS_LITE_CLASS}">`)
  }
  // Buffer.from(string) 新建缓冲必为非共享 ArrayBuffer 背书（与 fs.readFile 的
  // NonSharedBuffer 同型），断言仅收窄类型层面，满足 Response BodyInit
  return Buffer.from(
    text.replace(openTag, () => nextTag),
    'utf8'
  ) as Buffer<ArrayBuffer>
}

/**
 * 注册 app:// 协议处理器：把 app://renderer/<path> 映射到 dist/renderer/<path>。
 *
 * 为什么用 fs.readFile 而不是 net.fetch(file://...app.asar/...)：
 * - fs 是 Electron 官方明确支持 asar 虚拟文件系统的 Node API；
 * - net.fetch 走 Chromium 网络栈，主进程经它读 asar 内文件无官方背书，
 *   线上（2.3.5）实测触发 ERR_FAILED (-2) 白屏。
 *
 * 为什么显式设置 Content-Length：协议响应按该头校验，缺失同样会触发
 * ERR_FAILED (-2)（历史上 fs.readFile + Response(Buffer) 无该头即踩此坑）。
 * 取两者之长：asar 安全读取 + 完整响应头。
 *
 * 必须在 app.whenReady() 之后调用（protocol.handle 内部访问 session.defaultSession，
 * 提前调用会抛 "Session can only be received when app is ready"）。scheme 特权声明
 * registerSchemesAsPrivileged 才需在 whenReady 之前完成。
 */
export function registerRendererProtocol(): void {
  if (registered) return

  // 纵深防御：protocol.handle 内部会访问 session.defaultSession，必须在
  // app.whenReady() 之后调用。未就绪时记日志并返回，避免抛未捕获异常阻塞进程。
  if (!app.isReady()) {
    logStartupError(
      'renderer-protocol',
      new Error(t('main.rendererProtocol.error.calledBeforeReady'))
    )
    // 未就绪时不得置位 registered：否则就绪后合法调用被 if(registered) return 拦截，
    // app:// 永久未注册，窗口加载死协议导致白屏且无法自愈
    return
  }
  registered = true

  protocol.handle('app', async (request) => {
    try {
      const requestUrl = new URL(request.url)
      const rel = decodeURIComponent(requestUrl.pathname) // 忽略 hostname('renderer')，仅取 pathname 作为相对路径
      const filePath = path.normalize(path.join(RENDERER_DIR, rel))

      // 防目录穿越：解析后的真实路径必须仍在 RENDERER_DIR 内
      if (filePath !== RENDERER_DIR && !filePath.startsWith(RENDERER_DIR + path.sep)) {
        diagLog('PROTO', `403 ${request.url} -> ${filePath}`)
        return new Response('Forbidden', { status: 403 })
      }

      // 文件不存在返回 404（避免把 ENOENT 交给网络栈转成 Chromium 错误）
      if (!fs.existsSync(filePath)) {
        diagLog('PROTO', `404 ${request.url} -> ${filePath} (missing)`)
        return new Response('Not Found', { status: 404 })
      }

      const data = await fs.promises.readFile(filePath)
      const ext = path.extname(filePath).toLowerCase()

      // GPU 兼容模式首帧预降级：仅 index.html、仅档位 ≥1 时注入 glass-lite。
      // Content-Length 必须按注入后的 body 重算——协议响应按该头校验，
      // 沿用读取时的旧值会触发 ERR_FAILED (-2) 白屏（见上方头注释）。
      const gpuCompatLevel = currentBootLevel()
      const injected =
        path.basename(filePath).toLowerCase() === 'index.html' && gpuCompatLevel >= 1
          ? injectGlassLiteClass(data)
          : null
      const body = injected ?? data
      if (injected) {
        // 诊断留痕：真机取证可检索「首帧是否预降级」（闪屏时间线闭环用）
        diagLog(
          'PROTO',
          `glass-lite pre-injected into index.html (gpu compat level=${gpuCompatLevel}, software rendering)`
        )
      }

      const headers: Record<string, string> = {
        'Content-Type': RENDERER_MIME[ext] ?? 'application/octet-stream',
        // 显式 Content-Length：协议响应按此头校验，缺失可能触发 ERR_FAILED (-2)
        'Content-Length': String(body.byteLength)
      }
      diagLog(
        'PROTO',
        `200 ${request.url} -> ${filePath} (${body.byteLength}B ${headers['Content-Type']})`
      )
      return new Response(body, { headers })
    } catch (error) {
      // 兜底：非法 % 转义 / readFile ENOENT/EISDIR 等一律 404，绝不向外抛
      const msg = error instanceof Error ? error.message : String(error)
      diagLog('PROTO', `ERR->404 ${request.url}: ${msg}`)
      return new Response('Not Found', { status: 404 })
    }
  })
}
