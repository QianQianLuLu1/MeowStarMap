import fs from 'node:fs'
import path from 'node:path'
import { validateManifest, type PluginManifest } from '../../shared/plugin-kernel/manifest'
import type { ExternalPluginStore } from './external-store'

/** 开发环境不预装的示例工程（示例插件按需手动安装） */
const SKIP_DIRS = new Set(['hello-plugin'])

const EXTRA_COPIES = ['assets', 'lib', 'NOTICE.txt']

interface ResolvedEntry {
  from: string
  to: string
}

function resolveEntry(pluginDir: string, declared: string | undefined): ResolvedEntry | null {
  if (!declared) return null
  const direct = path.join(pluginDir, ...declared.split('/'))
  if (fs.existsSync(direct)) return { from: direct, to: declared }
  // 打包脚本会把 dist/ 下的入口平铺到插件根目录（如 background.js / index.js）
  const flattened = path.join(pluginDir, 'dist', path.basename(declared))
  if (fs.existsSync(flattened)) return { from: flattened, to: declared }
  return null
}

function runtimeDependencies(pluginDir: string): string[] {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf-8')) as {
      dependencies?: Record<string, string>
    }
    return Object.keys(pkg.dependencies ?? {})
  } catch {
    return []
  }
}

/** 依赖包自身的 optionalDependencies（如 koffi 的 @koromix 预编译模块）也要随插件复制 */
function optionalDependenciesOf(pluginDir: string, dep: string): string[] {
  try {
    const pkgPath = path.join(pluginDir, 'node_modules', dep, 'package.json')
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
      optionalDependencies?: Record<string, string>
    }
    return Object.keys(pkg.optionalDependencies ?? {})
  } catch {
    return []
  }
}

function copyIfExists(from: string, to: string): void {
  if (!fs.existsSync(from)) return
  fs.cpSync(from, to, { recursive: true })
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * 开发环境默认装载仓库内所有已构建插件：把 plugins/<工程>/ 按安装后的目录结构
 * 同步进 userData/plugins 并写入注册表，避免每次手动拷贝 dist。
 * 只处理 manifest 声明的入口与运行时依赖，跳过示例工程。
 */
export function seedDevPlugins(
  sourceRoot: string,
  store: ExternalPluginStore,
  log: (message: string) => void,
  reservedNames: ReadonlySet<string> = new Set()
): void {
  let dirs: fs.Dirent[]
  try {
    dirs = fs.readdirSync(sourceRoot, { withFileTypes: true })
  } catch {
    return
  }
  let seeded = 0
  for (const dir of dirs) {
    if (!dir.isDirectory() || SKIP_DIRS.has(dir.name)) continue
    const pluginDir = path.join(sourceRoot, dir.name)
    let manifest: PluginManifest
    try {
      manifest = validateManifest(
        JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf-8'))
      )
    } catch {
      continue
    }
    // 内置插件直接走宿主装配，不再拷进 userData 注册表
    if (
      manifest.kind !== 'extension' ||
      manifest.name.startsWith('com.example.') ||
      reservedNames.has(manifest.name)
    ) {
      continue
    }
    const entry = resolveEntry(pluginDir, manifest.entry)
    const background = resolveEntry(pluginDir, manifest.background?.entry)
    if (!entry && !background) continue

    try {
      const target = store.pluginDir(manifest.name)
      fs.rmSync(target, { recursive: true, force: true })
      fs.mkdirSync(target, { recursive: true })
      fs.copyFileSync(path.join(pluginDir, 'manifest.json'), path.join(target, 'manifest.json'))
      for (const resolved of [entry, background]) {
        if (!resolved) continue
        const dest = path.join(target, ...resolved.to.split('/'))
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.copyFileSync(resolved.from, dest)
      }
      const distDir = path.join(pluginDir, 'dist')
      const entryUsesDist = [entry, background].some(
        (resolved) =>
          resolved !== null &&
          (resolved.to === 'dist' ||
            resolved.to.startsWith('dist/') ||
            isInside(distDir, resolved.from))
      )
      if (entryUsesDist) copyIfExists(distDir, path.join(target, 'dist'))
      for (const extra of EXTRA_COPIES) copyIfExists(path.join(pluginDir, extra), path.join(target, extra))
      if (manifest.icon) copyIfExists(path.join(pluginDir, ...manifest.icon.split('/')), path.join(target, ...manifest.icon.split('/')))
      const copied = new Set<string>()
      const addCopy = (dep: string): void => {
        const segments = dep.split('/')
        const rel = dep.startsWith('@') ? [segments[0] ?? dep] : segments
        const key = rel.join('/')
        if (copied.has(key)) return
        copied.add(key)
        const src = path.join(pluginDir, 'node_modules', ...rel)
        if (fs.existsSync(src)) copyIfExists(src, path.join(target, 'node_modules', ...rel))
      }
      const deps = runtimeDependencies(pluginDir)
      for (const dep of deps) addCopy(dep)
      for (const dep of deps) for (const optional of optionalDependenciesOf(pluginDir, dep)) addCopy(optional)
      store.add({
        manifest,
        installedAt: new Date().toISOString(),
        signature: { author: 'missing', marketplace: 'missing' }
      })
      seeded += 1
    } catch (error) {
      log(`开发插件同步失败：${manifest.name} · ${String(error)}`)
    }
  }
  if (seeded > 0) log(`开发环境已同步 ${seeded} 个插件`)
}
