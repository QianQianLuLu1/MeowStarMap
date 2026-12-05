/**
 * 喵星图插件示例：Hello Plugin
 *
 * 这个文件演示一个第三方 renderer 扩展插件最常用的四件事：
 *   1. 注册页面 + 侧边栏入口（registerPage / registerSidebarEntry）
 *   2. 通过 ctx.invoke 调用宿主契约（app:get-info / plugins:list）
 *   3. 注册一个自定义图库布局（registerGalleryView）
 *   4. 用语义令牌写样式，使页面在日间/夜间主题下都正确
 *
 * 宿主加载约定（改代码前先看这里）：
 *   - 入口必须导出 activate(ctx)；deactivate 可导出，但当前仅在整窗重载时失效
 *   - 产物必须是 IIFE，全局名固定 MSM_PLUGIN（见 scripts/build.mjs）
 *   - React 与 jsx-runtime 不打进包，由宿主通过 MSM_HOST.React / MSM_HOST.jsxRuntime 注入
 *   - 宿主 SDK 通过 MSM_HOST.sdk 使用（不要 import 宿主的源码路径）
 *
 * 构建 / 打包 / 安装步骤见同目录 README.md。
 */
import { useEffect, useState } from 'react'

// MSM_HOST 是宿主求值插件 IIFE 时传入的对象，不是 import 进来的模块。
// 这里取图库缩略图地址生成函数：media://thumb/?path=...&q=standard
const { thumbnailUrl } = MSM_HOST.sdk

// ---------------------------------------------------------------------------
// 1) 页面：展示应用信息 + 契约调用
// ---------------------------------------------------------------------------

/**
 * 页面组件本身由宿主渲染，拿不到额外 props；这里用闭包把 ctx 传进来，
 * 保证 invoke 走的是当前插件实例的上下文。
 */
function HelloPage({ ctx }) {
  const [appInfo, setAppInfo] = useState(null)
  const [pluginCount, setPluginCount] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    // activate 返回后组件才挂载，耗时的数据请求放在这里，别阻塞 20s 健康窗口
    let cancelled = false
    setLoading(true)
    setError('')

    Promise.all([
      ctx.invoke('app:get-info', undefined),
      ctx.invoke('plugins:list', undefined)
    ])
      .then(([info, plugins]) => {
        if (cancelled) return
        setAppInfo(info)
        setPluginCount(plugins.length)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    // 组件卸载/重载后不再 setState，避免更新已卸载组件
    return () => {
      cancelled = true
    }
  }, [ctx, reloadTick])

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">Hello Plugin</h1>
        <p className="mt-1 text-xs leading-relaxed text-ink-2">
          这是一个第三方扩展示例：侧边栏入口、页面、契约调用与自定义图库视图都在这里演示。
          在「设置 → 插件管理」里禁用后，入口会随应用重载消失。
        </p>
      </header>

      {error && (
        <div className="rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          契约调用失败：{error}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-3 text-xs">
        <div className="rounded-lg border border-line bg-surface p-3">
          <dt className="text-ink-3">应用版本</dt>
          <dd className="mt-1 font-medium text-ink">
            {appInfo ? `v${appInfo.version} · ${appInfo.platform} ${appInfo.arch}` : loading ? '读取中…' : '—'}
          </dd>
        </div>
        <div className="rounded-lg border border-line bg-surface p-3">
          <dt className="text-ink-3">已装配插件数</dt>
          <dd className="mt-1 font-medium text-ink">
            {pluginCount ?? (loading ? '读取中…' : '—')}
          </dd>
        </div>
      </dl>

      <div>
        <button
          type="button"
          onClick={() => setReloadTick((tick) => tick + 1)}
          disabled={loading}
          className="h-8 rounded-md border border-[var(--border-strong)] px-3 text-xs text-ink transition-colors hover:bg-hover disabled:opacity-60"
        >
          {loading ? '刷新中…' : '重新读取'}
        </button>
      </div>

      <p className="text-[11px] leading-relaxed text-ink-3">
        提示：页面与图库视图都只用语义令牌（text-ink / bg-surface / border-line …），
        所以切到「夜间 · 暖暖」时无需额外适配。不要写死白底黑字。
      </p>
    </section>
  )
}

// ---------------------------------------------------------------------------
// 2) 自定义图库视图：只负责渲染，数据与分页由宿主提供
// ---------------------------------------------------------------------------

/**
 * 宿主传给图库视图的 props（与插件 SDK 的 GalleryViewProps 对齐）：
 *   files / onOpen / onToggleFavorite / onLoadMore / loadingMore / density / selection
 *
 * - density：用户可调的卡片密度（sm | md | lg），不支持的视图可以忽略
 * - selection：宿主批量选择模式（内置网格支持），示例给出一个最小实现
 */
function HelloGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  density = 'md',
  selection
}) {
  const cardHeight = density === 'sm' ? 'h-24' : density === 'lg' ? 'h-56' : 'h-40'
  const minWidth = density === 'sm' ? 120 : density === 'lg' ? 220 : 160
  const quality = density === 'lg' ? 'high' : 'standard'

  const openOrSelect = (file) => {
    if (selection?.enabled) selection.onToggle(file.id)
    else onOpen(file)
  }

  if (files.length === 0) {
    return <p className="p-6 text-center text-xs text-ink-3">图库里还没有照片，先扫描/导入一组目录吧。</p>
  }

  return (
    <div className="p-4">
      <p className="mb-3 text-xs text-ink-3">
        自定义图库视图示例：卡片布局、密度、批量选择与加载更多都由宿主数据驱动。
      </p>

      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${minWidth}px, 1fr))` }}
      >
        {files.map((file) => {
          const selected = Boolean(selection?.selectedIds?.includes(file.id))
          return (
            <article
              key={file.id}
              className={`overflow-hidden rounded-lg border bg-surface transition-shadow hover:shadow-sm ${
                selected ? 'border-accent ring-2 ring-accent' : 'border-line'
              }`}
            >
              <button
                type="button"
                onClick={() => openOrSelect(file)}
                title={file.fileName}
                className="block w-full"
              >
                <img
                  src={thumbnailUrl(file.filePath, quality)}
                  alt={file.fileName}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  className={`${cardHeight} w-full bg-surface-strong object-cover`}
                />
              </button>

              <div className="flex items-center justify-between gap-2 px-2 py-1.5">
                <span className="truncate text-[11px] text-ink-2">{file.fileName}</span>
                <div className="flex shrink-0 items-center gap-2">
                  {selection?.enabled && (
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => selection.onToggle(file.id)}
                      aria-label={`选择 ${file.fileName}`}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(file)}
                    aria-pressed={file.isFavorite}
                    className={`text-sm leading-none transition-colors ${
                      file.isFavorite ? 'text-[var(--favorite)]' : 'text-ink-3 hover:text-ink'
                    }`}
                  >
                    {file.isFavorite ? '★' : '☆'}
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>

      <div className="mt-4 text-center">
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          className="h-8 rounded-md border border-[var(--border-strong)] px-3 text-xs text-ink transition-colors hover:bg-hover disabled:opacity-60"
        >
          {loadingMore ? '加载中…' : '加载更多'}
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3) 插件入口：所有贡献在 activate 里注册（宿主暂存后统一提交）
// ---------------------------------------------------------------------------

export function activate(ctx) {
  // 页面组件保持无 props 的 ComponentType；ctx 用闭包传入
  const BoundHelloPage = () => <HelloPage ctx={ctx} />

  // 页面 id 不得以保留前缀 core: 开头
  ctx.registerPage({
    id: 'hello:main',
    title: 'Hello Plugin',
    component: BoundHelloPage
    // edgeToEdge: true // 需要整窗自绘（沉浸首屏类页面）时打开，壳层不再注入内边距
  })

  // order 越小越靠前；不传默认 100
  ctx.registerSidebarEntry({
    pageId: 'hello:main',
    label: 'Hello 插件',
    order: 200
  })

  // 图库视图需要清单 slots 里声明 gallery.view；id 同样不得占用 core:
  ctx.registerGalleryView({
    id: 'hello:list',
    label: '列表（示例）',
    component: HelloGalleryView,
    order: 300
  })

  // 本示例不注册主题。若要注册：ctx.registerTheme({ id, label, isDark })，
  // 并在 activate 里注入对应 html[data-theme='<id>'] 的样式；详见插件开发指南。
  // 注意 activate 只做轻量注册，重活放组件挂载后异步执行，避免拖过健康监测窗口。
}

// deactivate 当前不会被调用（启停/卸载通过整窗重载生效），可省略。
