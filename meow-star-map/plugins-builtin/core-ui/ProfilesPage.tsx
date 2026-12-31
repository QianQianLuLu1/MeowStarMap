// @core-change: 档案页改为响应式卡片网格，索引卡片内折叠改名/删除确认，避免整页拉成长列表。
// @core-change: 档案页支持点击账号进入详情，并渲染 core:profiles 页面小组件承载插件增强数据。
import { useBriefNotice, Feedback } from './motion'
import { useListMotion } from './motion/use-list-motion'
import { useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'
import {
  IconChevronLeft,
  IconChevronRight,
  IconFolder,
  IconPencil,
  IconTrash
} from '@shared/plugin-ui/icons'
import { Button, TextInput } from './components/ui'
import { useProfiles } from './use-profiles'
import { useShellChrome } from '@shared/plugin-ui/contexts'

function avatarHue(uid: string): number {
  let hash = 0
  for (let i = 0; i < uid.length; i++) hash = (hash * 31 + uid.charCodeAt(i)) % 360
  return Math.abs(hash) % 360
}

function ProfileAvatar({
  uid,
  nickname,
  avatar,
  className = 'h-11 w-11 rounded-2xl border border-line'
}: {
  uid: string
  nickname: string
  avatar?: string | null
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  if (avatar && !failed) {
    return (
      <img
        src={avatar}
        alt=""
        className={`${className} shrink-0 object-cover`}
        onError={() => setFailed(true)}
      />
    )
  }
  const trimmedNickname = nickname.trim()
  const source = trimmedNickname && trimmedNickname !== uid ? trimmedNickname : uid
  const label =
    (/^\d+$/.test(source) ? source.slice(-2) : [...source].slice(0, 1).join('')).toUpperCase() || '?'
  const hue = avatarHue(uid)
  return (
    <span
      aria-hidden="true"
      className={`${className} flex shrink-0 items-center justify-center text-sm font-semibold text-ink`}
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 65% 62% / 0.32), hsl(${(hue + 46) % 360} 70% 60% / 0.16))`,
        border: '1px solid hsl(${hue} 55% 55% / 0.28)'
      }}
    >
      {label}
    </span>
  )
}

export function ProfilesPage() {
  const { pageWidgets } = useShellChrome()
  const { profiles, reload, loading, error: loadError } = useProfiles()
  const list = useListMotion<HTMLDivElement>(profiles)
  const [saving, setSaving] = useState(false)
  const [uid, setUid] = useState('')
  const [nickname, setNickname] = useState('')
  const [notice, setNotice] = useBriefNotice()
  const [error, setError] = useState<string | null>(null)
  const [confirmUid, setConfirmUid] = useState<string | null>(null)
  const [editingUid, setEditingUid] = useState<string | null>(null)
  const [editNickname, setEditNickname] = useState('')
  const [selectedUid, setSelectedUid] = useState<string | null>(null)
  const [paperAvatar, setPaperAvatar] = useState<{ uid: string; avatar: string | null } | null>(null)
  const profileWidgets = pageWidgets.filter((widget) => widget.pageId === 'core:profiles')
  useEffect(() => {
    let cancelled = false
    invoke('paper:status', undefined)
      .then((status) => {
        if (cancelled) return
        if (status.loggedIn && status.profile) {
          setPaperAvatar({ uid: status.profile.uid, avatar: status.profile.avatar })
        }
      })
      .catch(() => {
        // 叠纸账号状态读取失败不影响游戏档案页
      })
    return () => {
      cancelled = true
    }
  }, [])
  const avatarFor = (uid: string): string | null =>
    paperAvatar && paperAvatar.uid === uid ? paperAvatar.avatar : null
  const selectedProfile = selectedUid
    ? (profiles.find((profile) => profile.uid === selectedUid) ?? null)
    : null

  const save = async (targetUid: string, targetNickname: string): Promise<boolean> => {
    if (saving) return false
    setSaving(true)
    setNotice()
    setError(null)
    try {
      await invoke('profiles:upsert', { uid: targetUid, nickname: targetNickname })
      reload()
      setNotice('档案已保存')
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setSaving(false)
    }
  }

  const add = (): void => {
    const id = uid.trim()
    if (!id) return
    void save(id, nickname.trim()).then(ok => {
      if (!ok) return
      setUid('')
      setNickname('')
    })
  }

  const remove = async (target: string): Promise<void> => {
    setError(null)
    try {
      await invoke('profiles:remove', { uid: target })
      setConfirmUid(null)
      if (selectedUid === target) setSelectedUid(null)
      setNotice('昵称已删除')
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  if (selectedUid && selectedProfile) {
    const detailTitle = selectedProfile.nickname || selectedProfile.uid
    const detailDefault = selectedProfile.uid === 'default'
    return (
      <section className="flex h-full flex-col overflow-y-auto p-5 md:p-6">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
          {profileWidgets.length > 0 ? (
            profileWidgets.map((widget) => {
              const WidgetComponent = widget.component
              return (
                <div key={widget.id} data-msm-extension="" className="min-w-0">
                  <WidgetComponent
                    profile={{
                      uid: selectedProfile.uid,
                      nickname: selectedProfile.nickname,
                      level: selectedProfile.level,
                      mediaCount: selectedProfile.mediaCount
                    }}
                    avatar={avatarFor(selectedProfile.uid)}
                    onBack={() => setSelectedUid(null)}
                  />
                </div>
              )
            })
          ) : (
            <>
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <Button
                variant="outline"
                size="md"
                square
                className="mt-1"
                aria-label="返回游戏档案"
                title="返回游戏档案"
                onClick={() => setSelectedUid(null)}
              >
                <IconChevronLeft size={16} />
              </Button>
              <span className="relative mt-0.5 block shrink-0">
                <ProfileAvatar
                  uid={selectedProfile.uid}
                  nickname={selectedProfile.nickname}
                  avatar={avatarFor(selectedProfile.uid)}
                  className="h-12 w-12 rounded-full border-2 border-[var(--avatar-frame)]"
                />
                {selectedProfile.level !== null && (
                  <span className="absolute -bottom-1 -right-1 rounded-full border border-[var(--avatar-frame)] bg-[var(--bg-tertiary)] px-1.5 text-[9px] font-semibold leading-4 tabular-nums text-ink-2">
                    {selectedProfile.level}
                  </span>
                )}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1
                    className="truncate text-2xl font-semibold tracking-tight text-ink"
                    title={detailTitle}
                  >
                    {detailTitle}
                  </h1>
                  {detailDefault && (
                    <span className="shrink-0 rounded-full bg-hover-strong px-2 py-0.5 text-[10px] text-ink-3">
                      默认
                    </span>
                  )}
                </div>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-ink-3">
                  UID {selectedProfile.uid} · {selectedProfile.mediaCount} 项媒体
                </p>
              </div>
            </div>
          </header>

            <section className="msm-panel msm-empty flex flex-col items-center justify-center gap-3 p-10 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-hover text-ink-3">
                <IconFolder size={20} />
              </span>
              <p className="text-sm font-medium text-ink-2">暂无扩展档案数据</p>
              <p className="max-w-sm text-xs leading-relaxed text-ink-3">
                安装「暖暖档案」等插件后，可以在账号详情中查看套装、抽数与收集记录。
              </p>
            </section>
            </>
          )}
        </div>
      </section>
    )
  }

  return (
    <section className="flex h-full flex-col overflow-y-auto p-5 md:p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-deep">
              <IconFolder size={20} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight text-ink">游戏档案</h1>
                <span className="rounded-full bg-hover-strong px-2.5 py-0.5 text-[11px] tabular-nums text-ink-2">
                  {profiles.length} 个档案
                </span>
              </div>
              <p className="mt-1 text-sm leading-relaxed text-ink-2">
                按游戏内 UID 分档；这里只管理昵称与分档，不移动磁盘文件。图库工具栏可按账号筛选。
              </p>
            </div>
          </div>
          {notice && !error && <Feedback kind="success">{notice}</Feedback>}
        </header>

        {(error ?? loadError) && (
          <Feedback kind="error" className="rounded-xl bg-[var(--danger-bg)] px-3.5 py-2.5">
            {error ?? loadError}
          </Feedback>
        )}

        <div className="msm-panel p-4 md:p-5">
          <label className="text-xs font-medium text-ink-2" htmlFor="profile-add-uid">
            添加或修改档案
          </label>
          <div className="mt-2.5 flex flex-col gap-2 md:flex-row md:items-center">
            <TextInput
              id="profile-add-uid"
              size="lg"
              value={uid}
              onChange={(event) => setUid(event.target.value)}
              placeholder="游戏内 UID，如 10086"
              aria-label="游戏内 UID"
              className="md:w-56"
            />
            <TextInput
              size="lg"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              placeholder="昵称（可选）"
              aria-label="昵称"
              className="flex-1"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) add()
              }}
            />
            <Button
              variant="primary"
              size="lg"
              disabled={saving || !uid.trim()}
              aria-busy={saving}
              onClick={add}
            >
              {saving ? '保存中…' : '添加 / 保存'}
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-ink-3">
            已有 UID 会更新昵称；新 UID 会创建档案，同名账号的照片与视频会归入该档案。
          </p>
        </div>

        {loading && !profiles.length && (
          <div className="msm-panel flex items-center justify-center p-8">
            <Feedback kind="info">正在读取档案…</Feedback>
          </div>
        )}
        {!loading && !loadError && !profiles.length && (
          <div className="msm-panel msm-empty flex flex-col items-center justify-center gap-3 p-10 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-hover text-ink-3">
              <IconFolder size={20} />
            </span>
            <p className="text-sm font-medium text-ink-2">还没有游戏档案</p>
            <p className="max-w-xs text-xs leading-relaxed text-ink-3">
              在上方输入游戏内 UID 创建第一个档案，之后可以在图库按账号筛选。
            </p>
          </div>
        )}

        <div
          ref={list}
          aria-busy={loading}
          inert={loading}
          className="relative grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
        >
          {profiles.map((profile) => {
            const editing = editingUid === profile.uid
            const confirming = confirmUid === profile.uid
            const title = profile.nickname || profile.uid
            const isDefault = profile.uid === 'default'
            return (
              <article
                key={profile.uid}
                className={`msm-panel flex min-w-0 flex-col gap-3 p-4 transition-colors hover:border-[var(--border-strong)] ${
                  editing || confirming ? 'border-[var(--border-strong)]' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedUid(profile.uid)}
                  className="flex min-w-0 items-start gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
                  aria-label={`查看 ${title} 的档案`}
                >
                  <ProfileAvatar
                    uid={profile.uid}
                    nickname={profile.nickname}
                    avatar={avatarFor(profile.uid)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <p className="truncate text-sm font-medium text-ink" title={title}>
                        {title}
                      </p>
                      {profile.level !== null && (
                        <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium tabular-nums text-accent-deep">
                          Lv.{profile.level}
                        </span>
                      )}
                      {isDefault && (
                        <span className="shrink-0 rounded-full bg-hover-strong px-2 py-0.5 text-[10px] text-ink-3">
                          默认
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-ink-3">
                      UID {profile.uid}
                    </p>
                    <p className="mt-1.5">
                      <span className="inline-flex items-center rounded-full bg-hover px-2.5 py-0.5 text-[11px] tabular-nums text-ink-2">
                        {profile.mediaCount} 项媒体
                      </span>
                    </p>
                  </div>
                  <IconChevronRight size={16} className="mt-0.5 shrink-0 text-ink-3" />
                </button>

                {editing ? (
                  <div className="flex flex-col gap-2 border-t border-line pt-3">
                    <TextInput
                      autoFocus
                      size="sm"
                      value={editNickname}
                      aria-label={`${title} 的昵称`}
                      maxLength={32}
                      placeholder="留空则仅显示 UID"
                      onChange={(event) => setEditNickname(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                          void save(profile.uid, editNickname.trim()).then(ok => {
                            if (ok) setEditingUid(null)
                          })
                        } else if (event.key === 'Escape') {
                          setEditingUid(null)
                        }
                      }}
                    />
                    <div className="flex items-center gap-2">
                      <Button
                        variant="primary"
                        aria-busy={saving}
                        disabled={saving}
                        size="sm"
                        onClick={() => {
                          void save(profile.uid, editNickname.trim()).then(ok => {
                            if (ok) setEditingUid(null)
                          })
                        }}
                      >
                        保存
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setEditingUid(null)}>
                        取消
                      </Button>
                    </div>
                  </div>
                ) : confirming ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <span className="text-[11px] text-ink-3">删除昵称后，该档案会退回显示 UID。</span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void remove(profile.uid)}
                        className="text-danger hover:text-danger"
                      >
                        确认删除昵称
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirmUid(null)}>
                        取消
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-auto flex items-center gap-1.5 border-t border-line pt-3">
                    <Button
                      variant="tonal"
                      size="sm"
                      onClick={() => {
                        setConfirmUid(null)
                        setEditingUid(profile.uid)
                        setEditNickname(profile.nickname)
                      }}
                    >
                      <IconPencil size={13} />
                      改名
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingUid(null)
                        setConfirmUid(profile.uid)
                      }}
                      className="ml-auto text-ink-3 hover:text-danger"
                    >
                      <IconTrash size={13} />
                      删除
                    </Button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      </div>
    </section>
  )
}
