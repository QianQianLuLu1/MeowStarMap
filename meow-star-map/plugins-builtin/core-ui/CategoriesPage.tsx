// @core-change: 让色块的按下状态与分类配色一致，清空分类时提供状态反馈。
import { useBriefNotice, Feedback, MotionPresence } from './motion'
import { useLayoutEffect, useRef, useState } from 'react'
import { useListMotion } from './motion/use-list-motion'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { invoke } from '@shared/plugin-sdk'
import { ConfirmDialog } from './gallery/ConfirmDialog'
import { useCategories } from './gallery/use-categories'
import { Button, SelectField, TextInput } from './components/ui'

const COLOR_PRESETS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899']

interface FlatCategory {
  category: CategoryDto
  depth: number
}

/** 按 parentId 展开成树序（根与同级按 sortOrder） */
function buildFlat(categories: CategoryDto[]): FlatCategory[] {
  const byParent = new Map<number | null, CategoryDto[]>()
  for (const category of categories) {
    const key = category.parentId ?? null
    byParent.set(key, [...(byParent.get(key) ?? []), category])
  }
  for (const list of byParent.values()) list.sort((a, b) => a.sortOrder - b.sortOrder)
  const out: FlatCategory[] = []
  const walk = (parentId: number | null, depth: number): void => {
    for (const category of byParent.get(parentId) ?? []) {
      out.push({ category, depth })
      walk(category.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

function descendantIds(categories: CategoryDto[], id: number): Set<number> {
  const result = new Set<number>()
  const walk = (parentId: number): void => {
    for (const category of categories) {
      if (category.parentId === parentId && !result.has(category.id)) {
        result.add(category.id)
        walk(category.id)
      }
    }
  }
  walk(id)
  return result
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function CategoriesPage() {
  const { categories, loading, error: loadError, reload } = useCategories()
  const list = useListMotion<HTMLUListElement>(categories)
  const moveTrigger = useRef<HTMLButtonElement | null>(null)
  const flat = buildFlat(categories)
  const [name, setName] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingName, setEditingName] = useState('')
  const [pendingDelete, setPendingDelete] = useState<CategoryDto | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useBriefNotice()
  const [error, setError] = useState<string | null>(null)

  // @core-change: 重排期间禁用旧数据，返回时只在用户没有移走焦点的情况下续接键盘操作。
  useLayoutEffect(() => {
    const trigger = moveTrigger.current
    if (!trigger || loading || busy) return
    moveTrigger.current = null
    if (document.activeElement !== document.body || !trigger.isConnected) return
    const next = trigger.disabled ? trigger.parentElement?.querySelector<HTMLButtonElement>('[data-move]:enabled') : trigger
    next?.focus({ preventScroll: true })
  }, [busy, loading, categories])

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setNotice()
    setBusy(true)
    setError(null)
    try {
      await action()
      setNotice('已更新分类')
      reload()
    } catch (err: unknown) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCreate = (): void => {
    const value = name.trim()
    if (!value) return
    void run(async () => {
      await invoke('categories:create', { name: value })
      setName('')
    })
  }

  const handleRename = (category: CategoryDto): void => {
    const value = editingName.trim()
    setEditingId(null)
    if (!value || value === category.name) return
    void run(() => invoke('categories:update', { id: category.id, name: value }))
  }

  const handleColor = (category: CategoryDto, color: string | null): void => {
    void run(() => invoke('categories:update', { id: category.id, color }))
  }

  const handleMove = (index: number, delta: -1 | 1, trigger: HTMLButtonElement): void => {
    const target = index + delta
    if (target < 0 || target >= flat.length) return
    const ordered = flat.map((item) => item.category)
    const [item] = ordered.splice(index, 1)
    if (!item) return
    moveTrigger.current = trigger
    ordered.splice(target, 0, item)
    void run(() =>
      invoke('categories:reorder', {
        items: ordered.map((category, order) => ({
          id: category.id,
          sortOrder: order + 1,
          parentId: category.parentId
        }))
      })
    )
  }

  const handleParent = (category: CategoryDto, parentId: number | null): void => {
    if (parentId === category.parentId) return
    if (parentId !== null && parentId === category.id) return
    if (parentId !== null && descendantIds(categories, category.id).has(parentId)) return
    void run(() => invoke('categories:update', { id: category.id, parentId }))
  }

  const handleDelete = (): void => {
    if (!pendingDelete) return
    const id = pendingDelete.id
    setPendingDelete(null)
    void run(() => invoke('categories:delete', { id }))
  }

  return (
    <section className="flex h-full flex-col p-5">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold text-ink">分类管理</h1>
        {notice && !error && <Feedback kind="success">{notice}</Feedback>}
      </div>
      <p className="mt-1 text-xs text-ink-3">
        分类只用于组织和筛选，不改动磁盘文件；删除分类会清除媒体上的分类标记。
      </p>

      <div className="mt-4 flex max-w-md items-center gap-2">
        <TextInput
          type="text"
          value={name}
          aria-label="新分类名称"
          placeholder="新分类名称"
          maxLength={64}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !busy && !event.nativeEvent.isComposing) handleCreate()
          }}
          className="flex-1"
        />
        <Button variant="primary" disabled={busy || name.trim() === ''} onClick={handleCreate}>
          新建分类
        </Button>
      </div>

      {(loadError ?? error) && (
        <Feedback kind="error" className="mt-3 rounded-md bg-[var(--danger-bg)] px-3 py-2">{loadError ?? error}</Feedback>
      )}

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {loading && !categories.length ? (
          <p role="status" data-msm-motion="feedback" className="msm-loading text-xs text-ink-3">加载中…</p>
        ) : categories.length === 0 ? (
          <p role="status" className="msm-empty text-xs text-ink-3">还没有分类，先在上方新建一个。</p>
        ) : (
          <ul ref={list} aria-busy={loading || busy} inert={loading} className="relative max-w-2xl space-y-1.5">
            {flat.map(({ category, depth }, index) => (
              <li
                key={category.id}
                style={{ marginLeft: depth * 20 }}
                className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2"
              >
                <span className="msm-swatches flex shrink-0 gap-1">
                  {COLOR_PRESETS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      title={color}
                      aria-pressed={category.color === color}
                      disabled={busy}
                      onClick={() => handleColor(category, color)}
                      className={`h-4 w-4 rounded-full border ${
                        category.color === color ? 'border-ink' : 'border-transparent'
                      }`}
                      style={{ background: color }}
                    />
                  ))}
                  <button
                    type="button"
                    title="无颜色"
                    aria-pressed={category.color === null}
                    disabled={busy}
                    onClick={() => handleColor(category, null)}
                    className={`h-4 w-4 rounded-full border bg-transparent text-[9px] leading-none text-ink-3 ${
                      category.color === null ? 'border-ink' : 'border-[var(--border-strong)]'
                    }`}
                  >
                    ×
                  </button>
                </span>

                {editingId === category.id ? (
                  <TextInput
                    autoFocus
                    type="text"
                    value={editingName}
                    maxLength={64}
                    onChange={(event) => setEditingName(event.target.value)}
                    onBlur={() => handleRename(category)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') handleRename(category)
                      if (event.key === 'Escape') setEditingId(null)
                    }}
                    size="sm"
                    className="flex-1"
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate text-xs text-ink">{category.name}</span>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || index === 0}
                  data-move=""
                  onClick={event => handleMove(index, -1, event.currentTarget)}
                >
                  上移
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || index === flat.length - 1}
                  data-move=""
                  onClick={event => handleMove(index, 1, event.currentTarget)}
                >
                  下移
                </Button>
                <SelectField
                  aria-label={`${category.name} 的父分类`}
                  value={category.parentId ?? ''}
                  disabled={busy}
                  size="xs"
                  onChange={(event) =>
                    handleParent(category, event.target.value === '' ? null : Number(event.target.value))
                  }
                  className="max-w-36"
                >
                  <option value="">顶级分类</option>
                  {categories
                    .filter(
                      (candidate) =>
                        candidate.id !== category.id &&
                        !descendantIds(categories, category.id).has(candidate.id)
                    )
                    .map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </option>
                    ))}
                </SelectField>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(category.id)
                    setEditingName(category.name)
                  }}
                >
                  改名
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setPendingDelete(category)}
                  className="hover:text-danger"
                >
                  删除
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <MotionPresence>
        {pendingDelete && (
          <ConfirmDialog
            title={`删除分类「${pendingDelete.name}」`}
            confirmLabel="确认删除"
            busy={busy}
            description="删除后，属于该分类的媒体会变为未分类（文件和回收站记录不受影响）。该操作不可撤销。"
            onConfirm={handleDelete}
            onCancel={() => setPendingDelete(null)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
