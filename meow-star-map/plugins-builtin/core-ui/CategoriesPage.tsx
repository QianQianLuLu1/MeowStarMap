import { useState } from 'react'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { invoke } from '@shared/plugin-sdk'
import { ConfirmDialog } from './gallery/ConfirmDialog'
import { useCategories } from './gallery/use-categories'
import { Select } from './components/Select'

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
  const flat = buildFlat(categories)
  const [name, setName] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingName, setEditingName] = useState('')
  const [pendingDelete, setPendingDelete] = useState<CategoryDto | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await action()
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

  const handleMove = (index: number, delta: -1 | 1): void => {
    const target = index + delta
    if (target < 0 || target >= flat.length) return
    const ordered = flat.map((item) => item.category)
    const [item] = ordered.splice(index, 1)
    if (!item) return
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
      <h1 className="text-lg font-semibold text-ink">分类管理</h1>
      <p className="mt-1 text-xs text-ink-3">
        分类只用于组织和筛选，不改动磁盘文件；删除分类会清除媒体上的分类标记。
      </p>

      <div className="mt-4 flex max-w-md items-center gap-2">
        <input
          type="text"
          value={name}
          placeholder="新分类名称"
          maxLength={64}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') handleCreate()
          }}
          className="h-8 flex-1 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none focus:shadow-[var(--focus-ring)]"
        />
        <button
          type="button"
          disabled={busy || name.trim() === ''}
          onClick={handleCreate}
          className="h-8 rounded-md bg-accent px-3 text-xs text-white disabled:opacity-40"
        >
          新建分类
        </button>
      </div>

      {(loadError ?? error) && (
        <div className="mt-3 rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          {loadError ?? error}
        </div>
      )}

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <p className="text-xs text-ink-3">加载中…</p>
        ) : categories.length === 0 ? (
          <p className="text-xs text-ink-3">还没有分类，先在上方新建一个。</p>
        ) : (
          <ul className="max-w-2xl space-y-1.5">
            {flat.map(({ category, depth }, index) => (
              <li
                key={category.id}
                style={{ marginLeft: depth * 20 }}
                className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2"
              >
                <span className="flex shrink-0 gap-1">
                  {COLOR_PRESETS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      title={color}
                      disabled={busy}
                      onClick={() => handleColor(category, color)}
                      className={`h-4 w-4 rounded-full border transition-transform hover:scale-110 ${
                        category.color === color ? 'border-ink' : 'border-transparent'
                      }`}
                      style={{ background: color }}
                    />
                  ))}
                  <button
                    type="button"
                    title="无颜色"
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
                  <input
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
                    className="h-7 min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate text-xs text-ink">{category.name}</span>
                )}

                <button
                  type="button"
                  disabled={busy || index === 0}
                  onClick={() => handleMove(index, -1)}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-3 hover:bg-hover disabled:opacity-30"
                >
                  上移
                </button>
                <button
                  type="button"
                  disabled={busy || index === flat.length - 1}
                  onClick={() => handleMove(index, 1)}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-3 hover:bg-hover disabled:opacity-30"
                >
                  下移
                </button>
                <Select
                  aria-label={`${category.name} 的父分类`}
                  value={category.parentId ?? ''}
                  disabled={busy}
                  onChange={(event) =>
                    handleParent(category, event.target.value === '' ? null : Number(event.target.value))
                  }
                  className="h-6 max-w-36 rounded border border-[var(--border-strong)] bg-surface px-1 text-[11px] text-ink-2 outline-none"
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
                </Select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(category.id)
                    setEditingName(category.name)
                  }}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-2 hover:bg-hover"
                >
                  改名
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingDelete(category)}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-2 hover:bg-hover hover:text-danger"
                >
                  删除
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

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
    </section>
  )
}
