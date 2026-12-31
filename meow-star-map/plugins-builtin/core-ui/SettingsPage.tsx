// @core-change: 控件聚焦时同时突出设置项名称，方便键盘用户辨认当前操作。
import { useBriefNotice, Feedback, MotionSurface } from './motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@shared/plugin-sdk'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import {
  DEFAULT_WORKSPACE_SHORTCUTS,
  type WorkspaceShortcutId
} from '@shared/contracts/domains/settings'
import { thumbnailUrl } from '@shared/media/media-url'
import { IconChevronLeft, IconClose, IconGallery, IconHome, IconMapPin, IconSparkles } from '@shared/plugin-ui/icons'
import { Button, SelectField, Switch, TextInput } from './components/ui'
import { DialogLayer, DialogPortal } from './gallery/DialogPortal'
import {
  WORKSPACE_SHORTCUT_OPTIONS,
  getPluginWorkspaceShortcutOptions,
  getAllWorkspaceShortcutOptions,
  type WorkspaceShortcutOption
} from './workspace-shortcuts'

type FontSize = 'small' | 'normal' | 'large' | 'xlarge'

interface Settings {
  autoScanOnLaunch: boolean
  launchAtLogin: boolean
  incrementalScan: boolean
  exportDir: string
  exportNamingPattern: string
  fontSize: FontSize
  homeMode: 'bigscreen' | 'workspace'
  heroSource: 'default' | 'random' | 'custom'
  heroCustomIds: number[]
  workspaceShortcuts: WorkspaceShortcutId[]
}

const FONT_OPTIONS: Array<{ value: FontSize; label: string }> = [
  { value: 'small', label: '小' },
  { value: 'normal', label: '标准' },
  { value: 'large', label: '大' },
  { value: 'xlarge', label: '特大' }
]

function Row({
  label,
  description,
  children
}: {
  label: string
  description?: string
  children: ReactNode
}) {
  return (
    <div className="msm-setting-row flex items-start justify-between gap-4 border-b border-line py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-xs text-ink">{label}</p>
        {description && <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function SettingsPage() {
  const { menu, pages } = useShellChrome()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useBriefNotice()
  const [pattern, setPattern] = useState('')
  const [heroPickerOpen, setHeroPickerOpen] = useState(false)
  const [pickerFiles, setPickerFiles] = useState<MediaFileDto[]>([])
  const [pickerPage, setPickerPage] = useState(0)
  const [pickerHasMore, setPickerHasMore] = useState(false)
  const [pickerLoading, setPickerLoading] = useState(false)
  const [pickerError, setPickerError] = useState<string | null>(null)
  const [pickerSelected, setPickerSelected] = useState<number[]>([])
  const latestSave = useRef(0)
  const confirmed = useRef<Settings | null>(null)

  useEffect(() => {
    invoke('settings:get', undefined)
      .then((value) => {
        confirmed.current = value
        setSettings(value)
        setPattern(value.exportNamingPattern)
        document.documentElement.dataset.fontSize = value.fontSize
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  const update = (patch: Partial<Settings>): void => {
    const request = ++latestSave.current
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev))
    if (patch.fontSize) document.documentElement.dataset.fontSize = patch.fontSize
    setError(null)
    setNotice()
    invoke('settings:update', patch)
      .then((value) => {
        if (request !== latestSave.current) return
        confirmed.current = value
        setSettings(value)
        document.documentElement.dataset.fontSize = value.fontSize
        setNotice('已保存')
      })
      .catch((err: unknown) => {
        if (request !== latestSave.current) return
        setError(err instanceof Error ? err.message : String(err))
        const saved = confirmed.current
        if (saved) {
          setSettings(saved)
          document.documentElement.dataset.fontSize = saved.fontSize
        }
        // 并行保存时重新读取最终生效值，保留用户的命名草稿以便重试。
        void invoke('settings:get', undefined).then(value => {
          if (request !== latestSave.current) return
          confirmed.current = value
          setSettings(value)
          document.documentElement.dataset.fontSize = value.fontSize
        }).catch(() => {})
      })
  }

  const pickExportDir = async (): Promise<void> => {
    try {
      const picked = await invoke('import:pick-directory', undefined)
      if (picked.path) update({ exportDir: picked.path })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const loadHeroPicker = async (page: number, append: boolean): Promise<void> => {
    setPickerLoading(true)
    setPickerError(null)
    try {
      const result = await invoke('media:list', {
        page,
        pageSize: 120,
        scope: 'all',
        mediaSource: 'gallery',
        sortBy: 'createdAt',
        sortOrder: 'desc'
      })
      const images = result.files.filter((file) => file.fileType === 'image')
      setPickerFiles((prev) => (append ? [...prev, ...images.filter((file) => !prev.some((item) => item.id === file.id))] : images))
      setPickerPage(page)
      setPickerHasMore(result.hasMore)
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : String(err))
    } finally {
      setPickerLoading(false)
    }
  }

  const openHeroPicker = (currentIds: number[]): void => {
    setPickerSelected(currentIds)
    setPickerFiles([])
    setPickerPage(0)
    setPickerHasMore(false)
    setHeroPickerOpen(true)
    void loadHeroPicker(0, false)
  }

  const toggleHeroId = (id: number): void => {
    setPickerSelected((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id)
      if (prev.length >= 8) return prev
      return [...prev, id]
    })
  }

  const toggleWorkspaceShortcut = (id: WorkspaceShortcutId): void => {
    if (!settings) return
    const selected = settings.workspaceShortcuts
    if (selected.includes(id)) {
      update({ workspaceShortcuts: selected.filter((item) => item !== id) })
    } else if (selected.length < 8) {
      update({ workspaceShortcuts: [...selected, id] })
    }
  }

  const moveWorkspaceShortcut = (id: WorkspaceShortcutId, delta: -1 | 1): void => {
    if (!settings) return
    const selected = [...settings.workspaceShortcuts]
    const index = selected.indexOf(id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= selected.length) return
    ;[selected[index], selected[target]] = [selected[target]!, selected[index]!]
    update({ workspaceShortcuts: selected })
  }

  if (!settings) {
    return (
      <section className="p-5 text-xs text-ink-3">
        {error ? <Feedback kind="error">{error}</Feedback>
          : <span data-msm-motion="feedback" role="status" className="msm-loading">读取设置中…</span>}
      </section>
    )
  }

  const pluginShortcutOptions = getPluginWorkspaceShortcutOptions(pages, menu)
  const shortcutById = new Map(
    getAllWorkspaceShortcutOptions(pages, menu).map((option) => [option.id, option])
  )
  const renderShortcutToggle = ({ id, label, Icon }: WorkspaceShortcutOption) => {
    const active = settings.workspaceShortcuts.includes(id)
    const full = !active && settings.workspaceShortcuts.length >= 8
    return (
      <button
        key={id}
        type="button"
        aria-pressed={active}
        disabled={full}
        onClick={() => toggleWorkspaceShortcut(id)}
        className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-xs transition-colors ${
          active
            ? 'bg-accent text-white'
            : full
              ? 'cursor-not-allowed bg-surface text-ink-3 opacity-45'
              : 'bg-surface text-ink-2 hover:bg-hover-strong'
        }`}
      >
        <Icon size={13} />
        {label}
      </button>
    )
  }

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-ink">通用设置</h1>
          {notice && <Feedback kind="success">{notice}</Feedback>}
        </div>
        <p className="mt-1 text-xs text-ink-2">扫描、启动、导出与界面字号；修改即时保存。</p>
      </header>

      {error && (
        <Feedback kind="error" className="rounded-md bg-[var(--danger-bg)] px-3 py-2">{error}</Feedback>
      )}

      <div className="rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">首页样式</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-2">
              大屏模式以全屏轮播图展示首页并保留下滑进入画廊；工作台模式展示叠纸账号、收集进度与图库快捷入口。
            </p>
          </div>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <button
            type="button"
            aria-pressed={settings.homeMode === 'bigscreen'}
            onClick={() => update({ homeMode: 'bigscreen' })}
            className={`flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-colors ${
              settings.homeMode === 'bigscreen'
                ? 'border-accent bg-accent-soft/50'
                : 'border-line bg-surface hover:bg-hover'
            }`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-hover-strong text-ink-2">
              <IconGallery size={18} />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-sm font-medium text-ink">
                大屏模式
                {settings.homeMode === 'bigscreen' && (
                  <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-white">使用中</span>
                )}
              </span>
              <span className="mt-1 block text-xs leading-relaxed text-ink-3">
                全屏轮播照片与内置壁纸，沉浸展示，下滑进入画廊。
              </span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={settings.homeMode === 'workspace'}
            onClick={() => update({ homeMode: 'workspace' })}
            className={`flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-colors ${
              settings.homeMode === 'workspace'
                ? 'border-accent bg-accent-soft/50'
                : 'border-line bg-surface hover:bg-hover'
            }`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-hover-strong text-ink-2">
              <IconHome size={18} />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-sm font-medium text-ink">
                工作台模式
                {settings.homeMode === 'workspace' && (
                  <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-white">使用中</span>
                )}
              </span>
              <span className="mt-1 block text-xs leading-relaxed text-ink-3">
                账号同步、收集进度、最近照片与快捷入口。
              </span>
            </span>
          </button>
        </div>

        {settings.homeMode === 'bigscreen' && (
          <div className="mt-3 flex flex-col gap-2.5 rounded-2xl border border-line bg-hover/40 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-ink">大屏轮播图</p>
                <p className="mt-0.5 text-[11px] text-ink-3">
                  {settings.heroSource === 'default'
                    ? '优先展示收藏与最近照片；图库为空时使用内置壁纸。'
                    : settings.heroSource === 'random'
                      ? '每次进入首页从图库随机挑选最多 8 张照片。'
                      : '使用你从图库中挑选的照片（最多 8 张），未选择时回退默认轮播。'}
                </p>
              </div>
              {settings.heroSource === 'custom' && (
                <Button variant="outline" size="sm" onClick={() => openHeroPicker(settings.heroCustomIds)}>
                  <IconSparkles size={13} />
                  {settings.heroCustomIds.length > 0
                    ? `选择图片（已选 ${settings.heroCustomIds.length}/8）`
                    : '选择图片'}
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['default', '默认'],
                  ['random', '随机'],
                  ['custom', '自定义轮播图']
                ] as Array<['default' | 'random' | 'custom', string]>
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={settings.heroSource === value}
                  onClick={() => update({ heroSource: value })}
                  className={`h-8 rounded-full px-3.5 text-xs transition-colors ${
                    settings.heroSource === value
                      ? 'bg-accent text-white'
                      : 'bg-[var(--hover-bg)] text-ink-2 hover:bg-[var(--hover-bg-strong)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {settings.heroSource === 'custom' && settings.heroCustomIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-ink-3">已选 {settings.heroCustomIds.length} 张</span>
                <button
                  type="button"
                  className="text-[11px] text-accent-deep hover:underline"
                  onClick={() => update({ heroCustomIds: [] })}
                >
                  清空选择
                </button>
              </div>
            )}
          </div>
        )}
        {settings.homeMode === 'workspace' && (
          <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-line bg-hover/40 p-3.5">
            <div className="flex items-start gap-2 text-[11px] leading-relaxed text-ink-3">
              <IconMapPin size={14} className="mt-0.5 shrink-0 text-accent-deep" />
              <span>工作台可登录叠纸账号并同步游戏收集进度；登录在官方页面完成。</span>
            </div>
            <div className="border-t border-line pt-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-ink">快捷入口</p>
                  <p className="mt-0.5 text-[11px] text-ink-3">
                    选择工作台显示的入口（最多 8 个），可调整显示顺序。
                  </p>
                </div>
                <button
                  type="button"
                  className="text-[11px] text-accent-deep hover:underline"
                  onClick={() => update({ workspaceShortcuts: [...DEFAULT_WORKSPACE_SHORTCUTS] })}
                >
                  恢复默认
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {WORKSPACE_SHORTCUT_OPTIONS.map(renderShortcutToggle)}
              </div>
              {pluginShortcutOptions.length > 0 && (
                <>
                  <p className="mt-3 text-[11px] text-ink-3">插件页面</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {pluginShortcutOptions.map(renderShortcutToggle)}
                  </div>
                </>
              )}
              {settings.workspaceShortcuts.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] text-ink-3">显示顺序</span>
                  {settings.workspaceShortcuts.map((id, index) => {
                    const label = shortcutById.get(id)?.label ?? id
                    return (
                      <span
                        key={id}
                        className="inline-flex items-center gap-0.5 rounded-full border border-line bg-surface py-0.5 pl-2.5 pr-1 text-[11px] text-ink-2"
                      >
                        {label}
                        <button
                          type="button"
                          title="上移"
                          aria-label={`上移 ${label}`}
                          disabled={index === 0}
                          onClick={() => moveWorkspaceShortcut(id, -1)}
                          className="flex h-5 w-5 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
                        >
                          <IconChevronLeft size={11} className="rotate-90" />
                        </button>
                        <button
                          type="button"
                          title="下移"
                          aria-label={`下移 ${label}`}
                          disabled={index === settings.workspaceShortcuts.length - 1}
                          onClick={() => moveWorkspaceShortcut(id, 1)}
                          className="flex h-5 w-5 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
                        >
                          <IconChevronLeft size={11} className="-rotate-90" />
                        </button>
                        <button
                          type="button"
                          title="移除"
                          aria-label={`移除 ${label}`}
                          onClick={() => toggleWorkspaceShortcut(id)}
                          className="flex h-5 w-5 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink"
                        >
                          <IconClose size={10} />
                        </button>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-line bg-surface px-4">
        <Row label="启动时自动扫描" description="打开应用后立即按默认增量扫描已启用的根目录。">
          <Switch
            aria-label="启动时自动扫描"
            checked={settings.autoScanOnLaunch}
            onChange={(checked) => update({ autoScanOnLaunch: checked })}
          />
        </Row>
        <Row label="开机自启" description="仅安装版生效；开发实例不改系统启动项。">
          <Switch
            aria-label="开机自启"
            checked={settings.launchAtLogin}
            onChange={(checked) => update({ launchAtLogin: checked })}
          />
        </Row>
        <Row label="扫描默认使用增量" description="扫描弹层初始选中的模式。">
          <Switch
            aria-label="扫描默认使用增量"
            checked={settings.incrementalScan}
            onChange={(checked) => update({ incrementalScan: checked })}
          />
        </Row>
      </div>

      <div className="rounded-xl border border-line bg-surface px-4">
        <Row label="导出默认目录" description="批量/单张导出未显式选择目录时使用；留空则每次询问。">
          <div className="flex items-center gap-2">
            <span className="max-w-52 truncate text-[11px] text-ink-3" title={settings.exportDir}>
              {settings.exportDir || '未设置'}
            </span>
            <Button variant="outline" size="sm" onClick={() => void pickExportDir()}>
              选择…
            </Button>
            {settings.exportDir && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => update({ exportDir: '' })}
                className="text-ink-3"
              >
                清除
              </Button>
            )}
          </div>
        </Row>
        <Row label="导出命名规则" description="支持 {name} {ext} {date} {album}。">
          <div className="flex items-center gap-2">
            <TextInput
              size="sm"
              aria-label="导出命名规则"
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
              onBlur={() => {
                if (pattern.trim() && pattern !== settings.exportNamingPattern) {
                  update({ exportNamingPattern: pattern.trim() })
                }
              }}
              className="w-52"
            />
          </div>
        </Row>
      </div>

      <div className="rounded-xl border border-line bg-surface px-4">
        <Row label="界面字号" description="基于 rem 缩放全局文字。">
          <SelectField
            size="sm"
            value={settings.fontSize}
            onChange={(event) => update({ fontSize: event.target.value as FontSize })}
            className="w-28"
          >
            {FONT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </Row>
      </div>

      {heroPickerOpen && (
        <DialogPortal>
          <DialogLayer
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
            aria-label="选择自定义轮播图"
            onDismiss={() => setHeroPickerOpen(false)}
            onClick={() => setHeroPickerOpen(false)}
          >
            <MotionSurface
              group="overlays"
              preset="panel"
              className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[28px] border border-line bg-surface shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
            <div className="flex items-center gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-ink">选择自定义轮播图</h2>
                <p className="mt-0.5 text-xs text-ink-3">
                  从图库选择最多 8 张图片，按选择顺序轮播；已选 {pickerSelected.length}/8
                </p>
              </div>
              <Button data-dialog-initial variant="ghost" size="sm" onClick={() => setHeroPickerOpen(false)}>
                关闭
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {pickerError && <Feedback kind="error">{pickerError}</Feedback>}
              {pickerFiles.length === 0 && !pickerLoading ? (
                <p className="msm-empty py-12 text-center text-sm text-ink-3">图库中还没有可选的图片。</p>
              ) : (
                <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
                  {pickerFiles.map((file) => {
                    const order = pickerSelected.indexOf(file.id)
                    const active = order >= 0
                    const full = !active && pickerSelected.length >= 8
                    return (
                      <button
                        key={file.id}
                        type="button"
                        title={file.fileName}
                        aria-pressed={active}
                        disabled={full}
                        onClick={() => toggleHeroId(file.id)}
                        className={`relative aspect-square overflow-hidden rounded-xl border-2 bg-hover transition-all ${
                          active
                            ? 'border-accent ring-2 ring-accent/30'
                            : 'border-transparent hover:border-[var(--border-strong)]'
                        } ${full ? 'cursor-not-allowed opacity-45' : ''}`}
                      >
                        <img
                          loading="lazy"
                          alt=""
                          src={thumbnailUrl(file.filePath, 'standard')}
                          className="h-full w-full object-cover"
                        />
                        {active && (
                          <span className="absolute right-1.5 top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold tabular-nums text-white shadow">
                            {order + 1}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
              {pickerHasMore && (
                <div className="mt-4 flex justify-center">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pickerLoading}
                    onClick={() => void loadHeroPicker(pickerPage + 1, true)}
                  >
                    {pickerLoading ? '加载中…' : '加载更多图片'}
                  </Button>
                </div>
              )}
              {pickerLoading && pickerFiles.length === 0 && (
                <p role="status" data-msm-motion="feedback" className="msm-loading py-10 text-center text-xs text-ink-3">
                  正在读取图库…
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3.5">
              <span className="text-xs text-ink-3">已选 {pickerSelected.length} 张</span>
              {pickerSelected.length > 0 && (
                <Button variant="ghost" size="sm" onClick={() => setPickerSelected([])}>
                  清空
                </Button>
              )}
              <span className="flex-1" />
              <Button variant="outline" size="sm" onClick={() => setHeroPickerOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  update({ heroCustomIds: pickerSelected })
                  setHeroPickerOpen(false)
                }}
              >
                保存选择
              </Button>
            </div>
            </MotionSurface>
          </DialogLayer>
        </DialogPortal>
      )}
    </section>
  )
}
