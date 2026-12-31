// @core-change: 工作台模式首页：叠纸账号登录、收集进度同步与图库快捷入口。
// @core-change: 工作台消费暖暖档案插件数据（插件缺失或失败时静默隐藏）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import type { MapOverview, PaperProfile } from '@shared/contracts/domains/paper'
import {
  DEFAULT_WORKSPACE_SHORTCUTS,
  type WorkspaceShortcutId
} from '@shared/contracts/domains/settings'
import { invoke } from '@shared/plugin-sdk'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import { IconRefresh, IconSettings, IconSparkles } from '@shared/plugin-ui/icons'
import { Button } from './components/ui'
import { ConfirmDialog } from './gallery/ConfirmDialog'
import { Feedback, MotionPresence } from './motion'
import { thumbnailUrl } from '@shared/media/media-url'
import { getAllWorkspaceShortcutOptions } from './workspace-shortcuts'
import { loadArchiveSummary, type ArchiveSummary } from './archive-enhancement'

interface RecentMedia {
  files: MediaFileDto[]
  total?: number
  typeCounts?: { image: number; video: number }
}

function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN')
}

function formatArchiveTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 6) return '夜深了'
  if (hour < 12) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

function ProfileAvatar({ profile }: { profile: PaperProfile }) {
  const [failed, setFailed] = useState(false)
  const initial = [...(profile.nickname || profile.uid || '搭')].slice(0, 1).join('').toUpperCase()
  if (profile.avatar && !failed) {
    return (
      <img
        src={profile.avatar}
        alt=""
        className="h-10 w-10 shrink-0 rounded-xl border border-line object-cover"
        onError={() => setFailed(true)}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-sm font-semibold text-accent-deep"
    >
      {initial}
    </span>
  )
}

export function HomeWorkspace({
  shortcuts = DEFAULT_WORKSPACE_SHORTCUTS
}: {
  shortcuts?: WorkspaceShortcutId[]
}) {
  const { openPage, menu, pages } = useShellChrome()
  const [overview, setOverview] = useState<MapOverview | null>(null)
  const [recent, setRecent] = useState<RecentMedia | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<'login' | 'sync' | 'refresh' | null>(null)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [archive, setArchive] = useState<ArchiveSummary | null>(null)
  const archiveSeq = useRef(0)

  const loadArchive = useCallback(async (refresh: boolean, uid: string | null): Promise<void> => {
    const seq = ++archiveSeq.current
    if (!uid) {
      setArchive(null)
      return
    }
    const summary = await loadArchiveSummary({ refresh, uid })
    if (archiveSeq.current === seq) setArchive(summary)
  }, [])

  const loadAll = useCallback(async (refresh = false): Promise<void> => {
    const [mapResult, mediaResult] = await Promise.allSettled([
      invoke('map:overview', refresh ? { refresh: true } : undefined),
      invoke('media:list', {
        page: 0,
        pageSize: 6,
        scope: 'all',
        mediaSource: 'gallery',
        sortBy: 'createdAt',
        sortOrder: 'desc'
      })
    ])
    if (mapResult.status === 'fulfilled') {
      setOverview(mapResult.value)
      const account = mapResult.value
      void loadArchive(refresh, account.loggedIn ? (account.profile?.uid ?? null) : null)
    } else {
      setError(mapResult.reason instanceof Error ? mapResult.reason.message : String(mapResult.reason))
    }
    if (mediaResult.status === 'fulfilled') {
      setRecent({
        files: mediaResult.value.files,
        total: mediaResult.value.total,
        typeCounts: mediaResult.value.typeCounts
      })
    }
  }, [loadArchive])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void loadAll(false).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [loadAll])

  const login = async (): Promise<void> => {
    if (busy) return
    setBusy('login')
    setError(null)
    setNotice(null)
    try {
      const result = await invoke('paper:login', undefined)
      if (result.ok) {
        setNotice('已登录叠纸账号，正在读取收集进度…')
        await loadAll(true)
        setNotice('已登录叠纸账号')
      } else if (!result.cancelled) {
        setError(result.error ?? '登录未完成')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const logout = async (): Promise<void> => {
    setConfirmLogout(false)
    setBusy('refresh')
    setError(null)
    setNotice(null)
    try {
      await invoke('paper:logout', undefined)
      await loadAll(true)
      setNotice('已退出叠纸账号')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const sync = async (): Promise<void> => {
    if (busy) return
    setBusy('sync')
    setError(null)
    setNotice(null)
    try {
      const result = await invoke('map:sync', undefined)
      setNotice(result.message ?? '已发起游戏数据同步')
      await loadAll(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const refresh = async (): Promise<void> => {
    if (busy) return
    setBusy('refresh')
    setError(null)
    try {
      await loadAll(true)
    } finally {
      setBusy(null)
    }
  }

  const profile = overview?.loggedIn ? overview.profile : null
  const tracked = overview?.tracked ?? []
  const archiveForProfile =
    archive && profile && (!archive.uid || archive.uid === profile.uid) ? archive : null
  const archiveTime = archiveForProfile ? formatArchiveTime(archiveForProfile.syncedAt) : ''
  const shortcutItems = useMemo(() => {
    const byId = new Map(getAllWorkspaceShortcutOptions(pages, menu).map((option) => [option.id, option]))
    return shortcuts
      .map((id) => byId.get(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
  }, [shortcuts, pages, menu])

  return (
    <section className="h-full overflow-y-auto p-5 md:p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-deep">
              <IconSparkles size={18} />
            </span>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-ink">工作台</h1>
              <span className="rounded-full bg-hover-strong px-2.5 py-0.5 text-[11px] text-ink-2">
                {greeting()}
              </span>
              <span className="hidden truncate text-xs text-ink-3 md:inline">
                叠纸账号、收集进度与常用工具
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void refresh()}>
              <IconRefresh size={14} />
              {busy === 'refresh' ? '刷新中…' : '刷新'}
            </Button>
            <Button variant="tonal" size="sm" onClick={() => openPage('core:settings.general')}>
              <IconSettings size={14} />
              首页样式
            </Button>
          </div>
        </header>

        {error && <Feedback kind="error">{error}</Feedback>}
        {notice && <Feedback kind="success">{notice}</Feedback>}
        {loading && !overview && !recent && <Feedback kind="info">正在读取工作台数据…</Feedback>}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {profile && overview?.loggedIn ? (
            <section className="msm-panel flex flex-wrap items-center gap-3 px-4 py-3 lg:col-span-12">
              <ProfileAvatar profile={profile} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-base font-semibold text-ink">{profile.nickname}</p>
                  {profile.level !== null && (
                    <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium tabular-nums text-accent-deep">
                      Lv.{profile.level}
                    </span>
                  )}
                  {archiveForProfile?.title && (
                    <span className="max-w-full truncate rounded-full bg-hover px-2.5 py-0.5 text-[10px] text-ink-2">
                      称号 · {archiveForProfile.title}
                    </span>
                  )}
                </div>
                <p className="mt-1 truncate font-mono text-[11px] tabular-nums text-ink-3">
                  UID {profile.uid}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => void sync()}>
                  {busy === 'sync' ? '同步中…' : '同步游戏数据'}
                </Button>
                <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setConfirmLogout(true)}>
                  退出
                </Button>
              </div>
            </section>
          ) : (
            <section className="msm-panel flex flex-wrap items-center gap-3 border-dashed px-4 py-3 lg:col-span-12">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-hover text-ink-3">
                <IconSparkles size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">登录叠纸账号</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">
                  在官方授权页面完成登录；本应用只读取会话令牌同步收集进度，不保存账号密码。
                </p>
              </div>
              <Button variant="primary" size="md" disabled={busy !== null} onClick={() => void login()}>
                {busy === 'login' ? '请在登录窗口完成登录…' : '登录叠纸账号'}
              </Button>
            </section>
          )}

          <section className={`msm-panel min-w-0 p-4 ${archiveForProfile ? 'lg:col-span-5' : 'lg:col-span-12'}`}>
            <div className="flex h-full flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink-2">收集进度</span>
                <span className="text-[11px] text-ink-3">
                  {overview?.syncStatus === 'enabled'
                    ? '来自游戏数据同步'
                    : '登录并同步后显示已收集数量'}
                </span>
              </div>
              <div
                className={`grid gap-2.5 ${
                  archiveForProfile ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {tracked.map((item) => {
                  const percent =
                    item.collected === null || item.total <= 0
                      ? 0
                      : Math.min(100, Math.round((item.collected / item.total) * 100))
                  return (
                    <div
                      key={item.key}
                      className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface px-3 py-2"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs font-medium text-ink">{item.label}</span>
                        <span className="shrink-0 text-[11px] tabular-nums text-ink-3">
                          {item.collected === null ? (
                            <>共 {formatNumber(item.total)}</>
                          ) : (
                            <>
                              <span className="font-medium text-ink-2">{formatNumber(item.collected)}</span>
                              {' / '}
                              {formatNumber(item.total)}
                            </>
                          )}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-hover-strong">
                          <div
                            className="h-full rounded-full bg-accent transition-[width]"
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-ink-3">
                          {item.collected === null ? '待同步' : `${percent}%`}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          {archiveForProfile && (
            <section className="msm-panel min-w-0 p-4 lg:col-span-7">
              <div className="flex h-full flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-2">暖暖档案</span>
                  {(archiveTime || archiveForProfile.stale) && (
                    <span className="text-[11px] tabular-nums text-ink-3">
                      {archiveTime ? `更新于 ${archiveTime}` : ''}
                      {archiveForProfile.stale ? `${archiveTime ? ' · ' : ''}上次数据` : ''}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {archiveForProfile.metrics.map((metric) => (
                    <div
                      key={metric.key}
                      className="min-w-0 rounded-2xl border border-line bg-surface px-3 py-2"
                    >
                      <p className="truncate text-[11px] text-ink-3">{metric.label}</p>
                      <p className="mt-1 flex min-w-0 items-baseline gap-1">
                        <span className="truncate text-base font-semibold tabular-nums text-ink">
                          {metric.value}
                        </span>
                        {metric.unit && (
                          <span className="shrink-0 text-[10px] text-ink-3">{metric.unit}</span>
                        )}
                      </p>
                    </div>
                  ))}
                </div>
                {archiveForProfile.highlights.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {archiveForProfile.highlights.map((highlight, index) => (
                      <span
                        key={`${highlight.label}-${index}`}
                        className="inline-flex max-w-full items-center gap-1 rounded-full bg-hover px-2.5 py-1 text-[11px] text-ink-2"
                      >
                        <span className="shrink-0 text-ink-3">{highlight.label}</span>
                        <span className="truncate font-medium text-ink">{highlight.value}</span>
                        {highlight.count !== undefined && (
                          <span className="shrink-0 tabular-nums text-ink-3">
                            {highlight.unit
                              ? `${highlight.count.toLocaleString('zh-CN')}${highlight.unit}`
                              : `×${highlight.count.toLocaleString('zh-CN')}`}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          <section className="msm-panel min-w-0 p-4 lg:col-span-5">
            <div className="flex h-full flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink-2">快捷入口</span>
                <Button variant="ghost" size="xs" onClick={() => openPage('core:settings.general')}>
                  自定义
                </Button>
              </div>
              {shortcutItems.length > 0 ? (
                <div className="grid grid-cols-2 gap-2">
                  {shortcutItems.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => openPage(id)}
                      className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface px-3 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-hover"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-deep">
                        <Icon size={14} />
                      </span>
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ink-3">还没有添加快捷入口，可以在首页样式设置中配置。</p>
              )}
            </div>
          </section>

          <section className="msm-panel min-w-0 p-4 lg:col-span-7">
            <div className="flex h-full flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-xs font-medium text-ink-2">最近照片</span>
                  {recent?.total !== undefined && (
                    <span className="text-[11px] tabular-nums text-ink-3">共 {formatNumber(recent.total)} 项</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {recent?.typeCounts && (
                    <span className="text-[11px] tabular-nums text-ink-3">
                      图片 {formatNumber(recent.typeCounts.image)} · 视频 {formatNumber(recent.typeCounts.video)}
                    </span>
                  )}
                  <Button variant="ghost" size="xs" onClick={() => openPage('core:gallery')}>
                    查看全部
                  </Button>
                </div>
              </div>
              {recent && recent.files.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {recent.files.slice(0, 6).map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      title={file.fileName}
                      onClick={() => openPage('core:gallery')}
                      className="aspect-square overflow-hidden rounded-xl bg-hover"
                    >
                      <img
                        loading="lazy"
                        alt=""
                        src={thumbnailUrl(file.filePath, 'standard')}
                        className="h-full w-full object-cover transition-transform duration-300 hover:scale-105"
                      />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ink-3">
                  {recent ? '图库里还没有照片，去导入或扫描目录吧。' : '正在读取最近照片…'}
                </p>
              )}
            </div>
          </section>
        </div>
      </div>

      <MotionPresence>
        {confirmLogout && (
          <ConfirmDialog
            title="退出叠纸账号"
            description="退出后将清除本机保存的叠纸会话，收集进度需要重新登录并同步后才会显示。"
            confirmLabel="退出登录"
            busy={busy === 'refresh'}
            onConfirm={() => void logout()}
            onCancel={() => setConfirmLogout(false)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
