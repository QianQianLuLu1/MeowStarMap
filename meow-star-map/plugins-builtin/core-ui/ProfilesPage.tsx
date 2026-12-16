// @core-change: 档案增删复用行补位，保留其余档案的编辑状态。
import { useBriefNotice, Feedback } from './motion'
import { useListMotion } from './motion/use-list-motion'
import { useState } from 'react'
import { invoke } from '@shared/plugin-sdk'
import { Button, TextInput } from './components/ui'
import { useProfiles } from './use-profiles'

export function ProfilesPage() {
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
      setNotice('昵称已删除')
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-ink">游戏档案</h1>
          {notice && !error && <Feedback kind="success">{notice}</Feedback>}
        </div>
        <p className="mt-1 text-xs text-ink-2">
          按游戏内 UID 分档；这里只管理昵称与分档，不移动磁盘文件。图库工具栏可按账号筛选。
        </p>
      </header>

      {(error ?? loadError) && (
        <Feedback kind="error" className="rounded-md bg-[var(--danger-bg)] px-3 py-2">{error ?? loadError}</Feedback>
      )}

      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface p-3">
        <label className="text-[11px] text-ink-3">
          UID
          <TextInput
            size="sm"
            value={uid}
            onChange={(event) => setUid(event.target.value)}
            placeholder="如 10086"
            className="mt-1 block w-40"
          />
        </label>
        <label className="text-[11px] text-ink-3">
          昵称
          <TextInput
            size="sm"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            placeholder="可选"
            className="mt-1 block w-40"
          />
        </label>
        <Button variant="primary" size="sm" disabled={saving || !uid.trim()} aria-busy={saving} onClick={add}>
          添加/保存
        </Button>
      </div>

      {loading && <Feedback kind="info">正在读取档案…</Feedback>}
      {!loading && !loadError && !profiles.length && <Feedback kind="info">还没有游戏档案。</Feedback>}
      <div ref={list} className="relative divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {profiles.map((profile) => (
          <div key={profile.uid} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
            <div className="min-w-0 flex-1">
              <p className="text-ink">
                {profile.nickname || profile.uid}
                <span className="ml-2 text-[11px] text-ink-3">{profile.uid}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-ink-3">{profile.mediaCount} 项媒体</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEditingUid(profile.uid)
                setEditNickname(profile.nickname)
              }}
            >
              改名
            </Button>
            {confirmUid === profile.uid ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void remove(profile.uid)}
                  className="text-danger hover:text-danger"
                >
                  确认删除昵称
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmUid(null)}>
                  取消
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setConfirmUid(profile.uid)}>
                删除
              </Button>
            )}
            {editingUid === profile.uid && (
              <div className="flex w-full items-center gap-2 border-t border-line pt-2">
                <TextInput
                  autoFocus
                  size="sm"
                  value={editNickname}
                  onChange={(event) => setEditNickname(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      void save(profile.uid, editNickname.trim()).then(ok => { if (ok) setEditingUid(null) })
                    } else if (event.key === 'Escape') {
                      setEditingUid(null)
                    }
                  }}
                  className="flex-1"
                />
                <Button
                  variant="primary"
                  aria-busy={saving}
                  disabled={saving}
                  size="sm"
                  onClick={() => {
                    void save(profile.uid, editNickname.trim()).then(ok => { if (ok) setEditingUid(null) })
                  }}
                >
                  保存
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setEditingUid(null)}>
                  取消
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
