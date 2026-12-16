// @core-change: 刷新时保留已有目录和提示位置，增删目录只移动受影响的行。
import { Feedback, MotionPresence } from './motion'
import { useListMotion } from './motion/use-list-motion'
import { useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'
import { Button, TextInput } from './components/ui'
import { IconFolder } from '@shared/plugin-ui/icons'
import { ConfirmDialog } from './gallery/ConfirmDialog'
import { useImportRoots } from './gallery/use-import-roots'
import { useScanner } from './gallery/use-scanner'

const HIDDEN_DEFAULT_KEY = 'msm.import.hidden-default'

function readHiddenDefault(): string | null {
  try {
    return window.localStorage.getItem(HIDDEN_DEFAULT_KEY)
  } catch {
    return null
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function ImportPage() {
  const { roots, suggestedPath, loading, error: loadError, reload } = useImportRoots()
  const scanner = useScanner()
  const [manualPath, setManualPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingRemove, setPendingRemove] = useState<string | null>(null)
  const [hiddenDefault, setHiddenDefault] = useState<string | null>(() => readHiddenDefault())

  useEffect(() => {
    const result = scanner.lastResult
    if (!result) return
    if (result.success) setNotice(result.message || `扫描完成，已保存 ${result.saved} 项`)
    else {
      setNotice(null)
      setError(result.message || '扫描失败')
    }
  }, [scanner.lastResult])

  const run = async (action: () => Promise<string | null>): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const message = await action()
      if (message) setNotice(message)
      reload()
    } catch (err: unknown) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  const addRoot = (rootPath: string): void => {
    const value = rootPath.trim()
    if (!value) return
    void run(async () => {
      const result = await invoke('import:add-root', { rootPath: value })
      setManualPath('')
      if (!scanner.running) scanner.start({ roots: [value] })
      const parts = [result.added ? '已添加目录' : '该目录已登记']
      if (result.restored > 0) parts.push(`恢复 ${result.restored} 项`)
      return parts.join('，')
    })
  }

  const pickDirectory = (): void => {
    void run(async () => {
      const picked = await invoke('import:pick-directory', undefined)
      if (!picked.path) return null
      setManualPath(picked.path)
      const result = await invoke('import:add-root', { rootPath: picked.path })
      if (!scanner.running) scanner.start({ roots: [picked.path] })
      const parts = [result.added ? '已添加目录' : '该目录已登记']
      if (result.restored > 0) parts.push(`恢复 ${result.restored} 项`)
      return parts.join('，')
    })
  }

  const toggleRoot = (rootPath: string, enabled: boolean): void => {
    void run(async () => {
      await invoke('import:set-root-enabled', { rootPath, enabled })
      return enabled ? '已启用，下次扫描纳入该目录' : '已停用，该目录不再参与扫描'
    })
  }

  const hideDefault = (): void => {
    if (!suggestedPath) return
    setHiddenDefault(suggestedPath)
    try {
      window.localStorage.setItem(HIDDEN_DEFAULT_KEY, suggestedPath)
    } catch {
      // 存储不可用仅当前会话隐藏
    }
  }

  const restoreDefault = (): void => {
    setHiddenDefault(null)
    try {
      window.localStorage.removeItem(HIDDEN_DEFAULT_KEY)
    } catch {
      // 忽略
    }
  }

  const removeRoot = (): void => {
    if (!pendingRemove) return
    const rootPath = pendingRemove
    setPendingRemove(null)
    void run(async () => {
      const result = await invoke('import:remove-root', { rootPath, purgeRecords: true })
      return result.softDeleted > 0
        ? `已移除目录，${result.softDeleted} 项进入回收站「因移除导入源而隐藏」`
        : '已移除目录'
    })
  }

  const defaultRegistered =
    suggestedPath !== null && roots.some((root) => root.rootPath === suggestedPath)
  const showDefault =
    suggestedPath !== null && !defaultRegistered && hiddenDefault !== suggestedPath
  const list = useListMotion<HTMLUListElement>(roots, showDefault)
  const canRestoreDefault =
    suggestedPath !== null && !defaultRegistered && hiddenDefault === suggestedPath

  return (
    <section className="h-full overflow-y-auto p-5">
      <header className="mb-5">
        <h1 className="text-xl font-semibold text-ink">导入</h1>
        <p className="mt-1 text-sm text-ink-2">
          登记本地目录并纳入扫描；文件留在原位置，不做复制。
          {scanner.running && <span data-msm-motion="feedback" role="status" className="msm-loading ml-2 text-xs text-accent-deep">扫描进行中…</span>}
        </p>
        {(!loading || roots.length > 0) && !suggestedPath && (
          <p className="mt-1 text-xs text-warning-text">
            未探测到游戏图片目录，可手动选择目录。
          </p>
        )}
      </header>

      <div className="flex items-center gap-2">
        <TextInput
          type="text"
          aria-label="导入目录"
          value={manualPath}
          placeholder="粘贴目录路径，或点右侧按钮选择"
          onChange={(event) => setManualPath(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !busy && !event.nativeEvent.isComposing) addRoot(manualPath)
          }}
          className="flex-1"
        />
        <Button
          variant="primary"
          disabled={busy || manualPath.trim() === ''}
          onClick={() => addRoot(manualPath)}
        >
          添加
        </Button>
        <Button variant="outline" disabled={busy} onClick={pickDirectory}>
          <IconFolder size={14} />
          选择目录
        </Button>
      </div>

      {(loadError ?? error) && (
        <Feedback kind="error" className="mt-3 rounded-md bg-[var(--danger-bg)] px-3 py-2">{loadError ?? error}</Feedback>
      )}
      {notice && <Feedback kind="info" className="mt-3">{notice}</Feedback>}

      <div className="mt-4 space-y-2">
        {loading && !roots.length && !showDefault ? (
          <p role="status" data-msm-motion="feedback" className="msm-loading text-sm text-ink-3">加载中…</p>
        ) : roots.length === 0 && !showDefault ? (
          <p className="text-sm text-ink-3">尚未登记任何目录。</p>
        ) : (
          <ul ref={list} inert={loading} aria-busy={loading || busy} className="relative space-y-2">
            {showDefault && suggestedPath && (
              <li className="flex items-center gap-2 rounded-md border border-accent/30 bg-accent-soft/40 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm text-ink">
                    <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] text-accent-deep">
                      默认
                    </span>
                    游戏图片目录
                  </div>
                  <div className="mt-0.5 break-all text-xs text-ink-3">{suggestedPath}</div>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  title="仅从列表移除；游戏目录仍由扫描器自动发现"
                  onClick={hideDefault}
                  className="hover:text-danger"
                >
                  移除
                </Button>
              </li>
            )}
            {roots.map((root) => (
              <li
                key={root.rootPath}
                className="flex items-center gap-2 rounded-md border border-line px-3 py-2.5"
              >
                <span className="min-w-0 flex-1 break-all text-sm text-ink-2">
                  {root.rootPath}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  onClick={() => toggleRoot(root.rootPath, !root.enabled)}
                  className={root.enabled ? 'text-accent-deep' : 'text-ink-3'}
                >
                  {root.enabled ? '已启用' : '已停用'}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  onClick={() => setPendingRemove(root.rootPath)}
                  className="hover:text-danger"
                >
                  移除
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canRestoreDefault && (
        <Button variant="outline" size="sm" className="mt-2" onClick={restoreDefault}>
          恢复默认游戏目录
        </Button>
      )}

      <p className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-ink-3">
        移除目录不会删除磁盘文件；属于该目录的媒体会进入回收站「因移除导入源而隐藏」分区，
        清空回收站不会删除它们。重新添加同一目录会自动恢复。
      </p>

      <MotionPresence>
        {pendingRemove && (
          <ConfirmDialog
            title="移除导入"
            confirmLabel="移除并隐藏媒体"
            busy={busy}
            description={
              <>
                <p className="break-all">{pendingRemove}</p>
                <p className="mt-1.5">
                  该目录下的媒体将整批进入回收站「因移除导入源而隐藏」分区；磁盘文件保持不变，
                  清空回收站不会删除它们，重新添加同一目录会自动恢复。
                </p>
              </>
            }
            onConfirm={removeRoot}
            onCancel={() => setPendingRemove(null)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
