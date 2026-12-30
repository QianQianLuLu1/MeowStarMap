// @core-change: 分类页改为左侧列表 + 右侧编辑的双栏布局，色块与排序操作收进选中分类的编辑面板。
import { useBriefNotice, Feedback, MotionPresence } from './motion'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useListMotion } from './motion/use-list-motion'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { invoke } from '@shared/plugin-sdk'
import { IconCheck, IconChevronDown, IconTag, IconTrash } from '@shared/plugin-ui/icons'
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

function categoryPath(categories: CategoryDto[], category: CategoryDto): string {
  const names: string[] = []
  let cursor: CategoryDto | undefined = category
  const seen = new Set<number>()
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    names.unshift(cursor.name)
    cursor = cursor.parentId != null ? categories.find((item) => item.id === cursor?.parentId) : undefined
  }
  return names.join(' / ')
}

export function CategoriesPage() {
  const { categories, loading, error: loadError, reload } = useCategories()
  const list = useListMotion<HTMLUListElement>(categories)
  const moveTrigger = useRef<HTMLButtonElement | null>(null)
  const flat = buildFlat(categories)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [draftName, setDraftName] = useState('')
  const [pendingDelete, setPendingDelete] = useState<CategoryDto | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useBriefNotice()
  const [error, setError] = useState<string | null>(null)

  const selected =
    categories.find((category) => category.id === selectedId) ?? categories[0] ?? null
  const flatIndex = selected ? flat.findIndex((item) => item.category.id === selected.id) : -1
  const childCount = selected
    ? categories.filter((category) => category.parentId === selected.id).length
    : 0
  const parentOptions = useMemo(() => {
    if (!selected) return []
    const blocked = descendantIds(categories, selected.id)
    return categories.filter(
      (candidate) => candidate.id !== selected.id && !blocked.has(candidate.id)
    )
  }, [categories, selected])
  const palette = useMemo(() => {
    if (selected?.color && !COLOR_PRESETS.includes(selected.color)) {
      return [...COLOR_PRESETS, selected.color]
    }
    return COLOR_PRESETS
  }, [selected?.color])

  useEffect(() => {
    if (selectedId == null || !categories.some((category) => category.id === selectedId)) {
      setSelectedId(categories[0]?.id ?? null)
    }
  }, [categories, selectedId])

  useEffect(() => {
    setDraftName(selected?.name ?? '')
  }, [selected?.id, selected?.name])

  // @core-change: 重排期间禁用旧数据，返回时只在用户没有移走焦点的情况下续接键盘操作。
  useLayoutEffect(() => {
    const trigger = moveTrigger.current
    if (!trigger || loading || busy) return
    moveTrigger.current = null
    if (document.activeElement !== document.body || !trigger.isConnected) return
    const next = trigger.disabled ? trigger.parentElement?.querySelector<HTMLButtonElement>('[data-move]:enabled') : trigger
    next?.focus({ preventScroll: true })
  }, [busy, loading, categories])

  const run = async (action: () => Promise<unknown>, success = '已更新分类'): Promise<void> => {
    setNotice()
    setBusy(true)
    setError(null)
    try {
      await action()
      setNotice(success)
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
      const created = await invoke('categories:create', { name: value })
      setSelectedId(created.id)
      setName('')
    }, '已新建分类')
  }

  const handleRename = (): void => {
    if (!selected) return
    const value = draftName.trim()
    if (!value || value === selected.name) return
    void run(() => invoke('categories:update', { id: selected.id, name: value }))
  }

  const handleColor = (color: string | null): void => {
    if (!selected || selected.color === color) return
    void run(() => invoke('categories:update', { id: selected.id, color }))
  }

  const handleMove = (delta: -1 | 1, trigger: HTMLButtonElement): void => {
    if (!selected || flatIndex < 0) return
    const target = flatIndex + delta
    if (target < 0 || target >= flat.length) return
    const ordered = flat.map((item) => item.category)
    const [item] = ordered.splice(flatIndex, 1)
    if (!item) return
    moveTrigger.current = trigger
    ordered.splice(target, 0, item)
    void run(() =>
      invoke('categories:reorder', {
        items: ordered.map((category, index) => ({
          id: category.id,
          sortOrder: index + 1,
          parentId: category.parentId
        }))
      })
    )
  }

  const handleParent = (parentId: number | null): void => {
    if (!selected || parentId === selected.parentId) return
    if (parentId !== null && parentId === selected.id) return
    if (parentId !== null && descendantIds(categories, selected.id).has(parentId)) return
    void run(() => invoke('categories:update', { id: selected.id, parentId }))
  }

  const handleDelete = (): void => {
    if (!pendingDelete) return
    const id = pendingDelete.id
    setPendingDelete(null)
    void run(() => invoke('categories:delete', { id }), '已删除分类')
  }

  return (
    <section className="flex h-full flex-col overflow-y-auto p-5 md:p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-deep">
              <IconTag size={20} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight text-ink">分类管理</h1>
                <span className="rounded-full bg-hover-strong px-2.5 py-0.5 text-[11px] tabular-nums text-ink-2">
                  {categories.length} 个分类
                </span>
              </div>
              <p className="mt-1 text-sm leading-relaxed text-ink-2">
                分类只用于图库里的组织和筛选，不改动磁盘文件；删除分类会清除媒体上的分类标记。
              </p>
            </div>
          </div>
          {notice && !error && <Feedback kind="success">{notice}</Feedback>}
        </header>

        {(loadError ?? error) && (
          <Feedback kind="error" className="rounded-xl bg-[var(--danger-bg)] px-3.5 py-2.5">
            {loadError ?? error}
          </Feedback>
        )}

        <div className="grid min-h-0 flex-1 items-start gap-4 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
          <aside className="flex min-h-0 flex-col gap-3">
            <div className="msm-panel p-4">
              <label className="text-xs font-medium text-ink-2" htmlFor="category-create-name">
                新建分类
              </label>
              <div className="mt-2 flex items-center gap-2">
                <TextInput
                  id="category-create-name"
                  type="text"
                  value={name}
                  aria-label="新分类名称"
                  placeholder="例如：剧情截图"
                  maxLength={64}
                  size="lg"
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !busy && !event.nativeEvent.isComposing) handleCreate()
                  }}
                  className="flex-1"
                />
                <Button
                  variant="primary"
                  size="lg"
                  disabled={busy || name.trim() === ''}
                  onClick={handleCreate}
                >
                  新建
                </Button>
              </div>
              <p className="mt-2 text-[11px] text-ink-3">创建后可在右侧调整颜色、层级和排序。</p>
            </div>

            <div className="msm-panel flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <span className="text-xs font-medium text-ink-2">分类列表</span>
                <span className="text-[11px] tabular-nums text-ink-3">{categories.length} 项</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {loading && !categories.length ? (
                  <p role="status" data-msm-motion="feedback" className="msm-loading px-3 py-6 text-center text-xs text-ink-3">
                    加载中…
                  </p>
                ) : categories.length === 0 ? (
                  <p role="status" className="msm-empty px-4 py-8 text-center text-xs leading-relaxed text-ink-3">
                    还没有分类
                    <br />
                    在左侧上方新建第一个分类
                  </p>
                ) : (
                  <ul ref={list} aria-busy={loading || busy} inert={loading} className="relative flex flex-col gap-1">
                    {flat.map(({ category, depth }) => {
                      const active = selected?.id === category.id
                      const color = category.color ?? null
                      return (
                        <li key={category.id}>
                          <button
                            type="button"
                            aria-current={active ? 'true' : undefined}
                            onClick={() => setSelectedId(category.id)}
                            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                              active
                                ? 'bg-accent-soft text-ink'
                                : 'text-ink-2 hover:bg-hover hover:text-ink'
                            }`}
                            style={{ paddingLeft: 12 + Math.min(depth, 5) * 16 }}
                          >
                            {depth > 0 && (
                              <span className="h-5 w-px shrink-0 bg-[var(--border-strong)]" aria-hidden="true" />
                            )}
                            <span
                              aria-hidden="true"
                              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                color ? '' : 'border border-[var(--border-strong)] bg-transparent'
                              } ${active ? 'ring-2 ring-accent/30' : ''}`}
                              style={color ? { background: color } : undefined}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">{category.name}</span>
                              {depth > 0 && (
                                <span className="mt-0.5 block truncate text-[11px] text-ink-3">
                                  {categoryPath(categories, category)}
                                </span>
                              )}
                            </span>
                            {active && <IconCheck size={14} className="shrink-0 text-accent-deep" />}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>
          </aside>

          <main className="min-h-0">
            {selected ? (
              <div className="msm-panel flex flex-col gap-5 p-5 lg:p-6">
                <div className="flex flex-wrap items-center gap-4">
                  <span
                    aria-hidden="true"
                    className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-line ${
                      selected.color ? '' : 'bg-hover'
                    }`}
                    style={
                      selected.color
                        ? { background: `color-mix(in srgb, ${selected.color} 22%, var(--bg-secondary))` }
                        : undefined
                    }
                  >
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                        selected.color ? '' : 'border border-dashed border-[var(--border-strong)] text-ink-3'
                      }`}
                      style={selected.color ? { background: selected.color } : undefined}
                    >
                      {!selected.color && <IconTag size={15} />}
                    </span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-lg font-semibold text-ink">{selected.name}</h2>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                      <span className="truncate">{categoryPath(categories, selected)}</span>
                      <span className="rounded-full bg-hover px-2 py-0.5 text-[11px] text-ink-2">
                        {childCount > 0 ? `${childCount} 个子分类` : '末级分类'}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <label className="text-xs font-medium text-ink-2" htmlFor="category-edit-name">
                    名称
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <TextInput
                      id="category-edit-name"
                      type="text"
                      value={draftName}
                      maxLength={64}
                      size="lg"
                      disabled={busy}
                      onChange={(event) => setDraftName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) handleRename()
                      }}
                      className="min-w-52 flex-1"
                    />
                    <Button
                      variant="primary"
                      size="lg"
                      disabled={busy || !draftName.trim() || draftName.trim() === selected.name}
                      onClick={handleRename}
                    >
                      保存名称
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-ink-2">颜色</span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {palette.map((color) => {
                      const active = selected.color === color
                      return (
                        <button
                          key={color}
                          type="button"
                          title={color}
                          aria-label={`分类颜色 ${color}`}
                          aria-pressed={active}
                          disabled={busy}
                          onClick={() => handleColor(color)}
                          className={`flex h-9 w-9 items-center justify-center rounded-full text-white transition-transform hover:scale-105 disabled:opacity-50 ${
                            active ? 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--bg-secondary)]' : ''
                          }`}
                          style={{ background: color }}
                        >
                          {active && <IconCheck size={15} />}
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      title="无颜色"
                      aria-label="无颜色"
                      aria-pressed={selected.color === null}
                      disabled={busy}
                      onClick={() => handleColor(null)}
                      className={`flex h-9 items-center gap-1.5 rounded-full border border-dashed border-[var(--border-strong)] px-3 text-xs text-ink-2 transition-colors hover:bg-hover disabled:opacity-50 ${
                        selected.color === null ? 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--bg-secondary)]' : ''
                      }`}
                    >
                      <span className="text-ink-3">×</span>
                      无颜色
                    </button>
                  </div>
                  <p className="text-[11px] text-ink-3">颜色用于图库筛选与卡片标记，不会改变媒体文件。</p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3.5">
                    <span className="text-xs font-medium text-ink-2">父分类</span>
                    <SelectField
                      aria-label={`${selected.name} 的父分类`}
                      value={selected.parentId ?? ''}
                      disabled={busy}
                      size="md"
                      onChange={(event) =>
                        handleParent(event.target.value === '' ? null : Number(event.target.value))
                      }
                      className="w-full"
                    >
                      <option value="">顶级分类</option>
                      {parentOptions.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {categoryPath(categories, candidate)}
                        </option>
                      ))}
                    </SelectField>
                    <span className="text-[11px] text-ink-3">放入其他分类下时，仍保留可独立选择的子分类。</span>
                  </div>
                  <div className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3.5">
                    <span className="text-xs font-medium text-ink-2">排序</span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={busy || flatIndex <= 0}
                        data-move=""
                        onClick={(event) => handleMove(-1, event.currentTarget)}
                      >
                        <IconChevronDown size={13} className="rotate-180" />
                        上移
                      </Button>
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={busy || flatIndex < 0 || flatIndex >= flat.length - 1}
                        data-move=""
                        onClick={(event) => handleMove(1, event.currentTarget)}
                      >
                        <IconChevronDown size={13} />
                        下移
                      </Button>
                      <span className="ml-auto text-[11px] tabular-nums text-ink-3">
                        {flatIndex + 1} / {flat.length}
                      </span>
                    </div>
                    <span className="text-[11px] text-ink-3">同层级内调整显示顺序，图库筛选栏同步生效。</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line p-4">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-ink">删除分类</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
                      删除后，属于该分类的媒体会变为未分类；文件与回收站记录不受影响，操作不可撤销。
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => setPendingDelete(selected)}
                    className="shrink-0 hover:border-danger/40 hover:text-danger"
                  >
                    <IconTrash size={13} />
                    删除分类
                  </Button>
                </div>
              </div>
            ) : (
              <div className="msm-panel flex min-h-60 flex-col items-center justify-center gap-3 p-8 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-hover text-ink-3">
                  <IconTag size={20} />
                </span>
                <p className="text-sm font-medium text-ink-2">还没有分类</p>
                <p className="max-w-xs text-xs leading-relaxed text-ink-3">
                  在左侧输入名称新建分类，之后可以在这里调整颜色、层级和排序。
                </p>
              </div>
            )}
          </main>
        </div>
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
