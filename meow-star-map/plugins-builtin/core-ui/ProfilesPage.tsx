import { useState } from 'react'
import { invoke } from '@shared/plugin-sdk'
import { useProfiles } from './use-profiles'

export function ProfilesPage() {
  const { profiles, reload } = useProfiles()
  const [uid, setUid] = useState('')
  const [nickname, setNickname] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirmUid, setConfirmUid] = useState<string | null>(null)
  const [editingUid, setEditingUid] = useState<string | null>(null)
  const [editNickname, setEditNickname] = useState('')

  const save = async (targetUid: string, targetNickname: string): Promise<void> => {
    setError(null)
    try {
      await invoke('profiles:upsert', { uid: targetUid, nickname: targetNickname })
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const add = (): void => {
    const id = uid.trim()
    if (!id) return
    void save(id, nickname.trim()).then(() => {
      setUid('')
      setNickname('')
    })
  }

  const remove = async (target: string): Promise<void> => {
    setError(null)
    try {
      await invoke('profiles:remove', { uid: target })
      setConfirmUid(null)
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">游戏档案</h1>
        <p className="mt-1 text-xs text-ink-2">
          按游戏内 UID 分档；这里只管理昵称与分档，不移动磁盘文件。图库工具栏可按账号筛选。
        </p>
      </header>

      {error && (
        <div className="rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface p-3">
        <label className="text-[11px] text-ink-3">
          UID
          <input
            value={uid}
            onChange={(event) => setUid(event.target.value)}
            placeholder="如 10086"
            spellCheck={false}
            className="mt-1 block h-7 w-40 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
          />
        </label>
        <label className="text-[11px] text-ink-3">
          昵称
          <input
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            placeholder="可选"
            className="mt-1 block h-7 w-40 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
          />
        </label>
        <button
          type="button"
          disabled={!uid.trim()}
          onClick={add}
          className="h-7 rounded-md bg-accent px-3 text-[11px] text-white disabled:opacity-50"
        >
          添加/保存
        </button>
      </div>

      <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {profiles.map((profile) => (
          <div key={profile.uid} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
            <div className="min-w-0 flex-1">
              <p className="text-ink">
                {profile.nickname || profile.uid}
                <span className="ml-2 text-[11px] text-ink-3">{profile.uid}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-ink-3">{profile.mediaCount} 项媒体</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingUid(profile.uid)
                setEditNickname(profile.nickname)
              }}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-ink-2 hover:bg-hover"
            >
              改名
            </button>
            {confirmUid === profile.uid ? (
              <>
                <button
                  type="button"
                  onClick={() => void remove(profile.uid)}
                  className="h-7 rounded-md border border-danger/50 px-2 text-[11px] text-danger"
                >
                  确认删除昵称
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmUid(null)}
                  className="h-7 rounded-md px-2 text-[11px] text-ink-3"
                >
                  取消
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmUid(profile.uid)}
                className="h-7 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-ink-3 hover:bg-hover"
              >
                删除
              </button>
            )}
            {editingUid === profile.uid && (
              <div className="flex w-full items-center gap-2 border-t border-line pt-2">
                <input
                  autoFocus
                  value={editNickname}
                  onChange={(event) => setEditNickname(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      void save(profile.uid, editNickname.trim()).then(() => setEditingUid(null))
                    } else if (event.key === 'Escape') {
                      setEditingUid(null)
                    }
                  }}
                  className="h-7 min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    void save(profile.uid, editNickname.trim()).then(() => setEditingUid(null))
                  }}
                  className="h-7 rounded-md bg-accent px-2 text-[11px] text-white"
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setEditingUid(null)}
                  className="h-7 rounded-md px-2 text-[11px] text-ink-3"
                >
                  取消
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
