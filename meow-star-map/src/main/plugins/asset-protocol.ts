import path from 'node:path'
import { net, protocol } from 'electron'
import { pathToFileURL } from 'node:url'

export const PLUGIN_SCHEME = 'plugin'

/** 插件静态资源（图片）本地协议；须在 app ready 前注册特权 */
export function registerPluginSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PLUGIN_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

const ASSET_EXT = new Set(['.webp', '.png', '.jpg', '.jpeg'])
/** 保留段：plugin://<name>/__files__/<相对路径> 指向 plugin-files/<name>，仅图片 */
const FILES_SEGMENT = '__files__'

/**
 * plugin://<plugin-name>/<相对路径> —— 只读插件安装目录内的图片资源；
 * 前缀 `__files__/` 时读取该插件的 plugin-files 私有目录（缩略图等运行时缓存），
 * 均只放行图片，避免联网与 CSP 放开外部域名。
 */
export function registerPluginProtocol(deps: {
  rootDir: string
  hasPlugin: (name: string) => boolean
  /** 解析 plugin-files 内路径（越界会抛错）；未提供时禁用 __files__ */
  resolvePluginFile?: (name: string, relative: string) => string
  log: (message: string) => void
}): void {
  protocol.handle(PLUGIN_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const name = url.hostname
      if (!name || !deps.hasPlugin(name)) return new Response('', { status: 404 })
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      if (!relative || relative.includes('\0')) return new Response('', { status: 404 })
      let target: string
      if (relative === FILES_SEGMENT || relative.startsWith(`${FILES_SEGMENT}/`)) {
        if (!deps.resolvePluginFile) return new Response('', { status: 404 })
        const fileRelative = relative.slice(FILES_SEGMENT.length).replace(/^\/+/, '')
        if (!fileRelative) return new Response('', { status: 404 })
        target = deps.resolvePluginFile(name, fileRelative)
      } else {
        const pluginDir = path.join(deps.rootDir, name)
        target = path.resolve(pluginDir, relative)
        const prefix = `${path.resolve(pluginDir)}${path.sep}`
        if (!target.toLowerCase().startsWith(prefix.toLowerCase())) {
          return new Response('', { status: 404 })
        }
      }
      if (!ASSET_EXT.has(path.extname(target).toLowerCase())) {
        return new Response('', { status: 404 })
      }
      const response = await net.fetch(pathToFileURL(target).toString())
      const body = await response.arrayBuffer()
      return new Response(body, {
        status: response.status,
        headers: {
          'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
          // 插件资源随版本更新，禁用缓存避免读到旧底图
          'cache-control': 'no-store'
        }
      })
    } catch (error) {
      deps.log(`[plugin] 资源请求失败 ${request.url}: ${String(error)}`)
      return new Response('', { status: 404 })
    }
  })
}
