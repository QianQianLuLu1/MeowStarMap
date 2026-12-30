// @core-change: 插件设置只渲染清单声明项，旧版自绘设置界面由宿主接管并以占位提示。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import {
  PLUGIN_SETTINGS_STORAGE_KEY,
  type PluginSettingItem,
  type PluginSettingsDeclaration
} from '@shared/plugin-kernel/manifest'
import { invoke, type RegisteredSettingsSection } from '@shared/plugin-sdk'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import { SelectField, Switch, TextInput } from './components/ui'
import { Feedback, useBriefNotice } from './motion'

type SettingValues = Record<string, unknown>

interface LegacyPlaceholder {
  title: string
  description?: string
}

interface PluginGroup {
  plugin: string
  title: string
  description?: string
  order: number
  declaration?: PluginSettingsDeclaration
  legacy?: LegacyPlaceholder
}

function defaultsOf(declaration: PluginSettingsDeclaration): SettingValues {
  const values: SettingValues = {}
  for (const item of declaration.items) {
    if (item.type === 'switch') values[item.key] = item.default
    else if (item.type === 'select') values[item.key] = item.default ?? item.options[0]?.value
    else if (item.type === 'text') values[item.key] = item.default
    else if (item.default !== undefined) values[item.key] = item.default
  }
  return values
}

function mergeSaved(declaration: PluginSettingsDeclaration, saved: unknown): SettingValues {
  const merged = defaultsOf(declaration)
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return merged
  const record = saved as Record<string, unknown>
  for (const item of declaration.items) {
    const value = record[item.key]
    if (item.type === 'switch' && typeof value === 'boolean') merged[item.key] = value
    else if (item.type === 'select' && typeof value === 'string' &&
      item.options.some((option) => option.value === value)) merged[item.key] = value
    else if (item.type === 'text' && typeof value === 'string') merged[item.key] = value
    else if (item.type === 'number' && typeof value === 'number' && Number.isFinite(value)) merged[item.key] = value
  }
  return merged
}

function buildGroups(plugins: PluginInfo[], legacySections: RegisteredSettingsSection[]): PluginGroup[] {
  const groups = new Map<string, PluginGroup>()
  const declared = new Set<string>()
  for (const plugin of plugins) {
    if (!plugin.enabled || !plugin.settings) continue
    declared.add(plugin.name)
    groups.set(plugin.name, {
      plugin: plugin.name,
      title: plugin.settings.title ?? plugin.name,
      description: plugin.settings.description ?? plugin.description,
      order: plugin.settings.order ?? 100,
      declaration: plugin.settings
    })
  }
  for (const section of legacySections) {
    if (declared.has(section.plugin)) continue
    const existing = groups.get(section.plugin)
    if (existing) {
      existing.order = Math.min(existing.order, section.order ?? 100)
      existing.title = section.title
      existing.description = section.description ?? existing.description
      existing.legacy = {
        title: section.title,
        description: section.description
      }
      continue
    }
    groups.set(section.plugin, {
      plugin: section.plugin,
      title: section.title,
      description: section.description,
      order: section.order ?? 100,
      legacy: { title: section.title, description: section.description }
    })
  }
  return [...groups.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
}

function ItemRow({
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

function TextSettingControl({
  value,
  ariaLabel,
  placeholder,
  maxLength,
  onCommit
}: {
  value: string
  ariaLabel: string
  placeholder?: string
  maxLength?: number
  onCommit(value: string): void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <TextInput
      size="sm"
      aria-label={ariaLabel}
      value={draft}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      className="w-52"
    />
  )
}

function NumberSettingControl({
  value,
  ariaLabel,
  min,
  max,
  step,
  onCommit
}: {
  value: number | undefined
  ariaLabel: string
  min?: number
  max?: number
  step?: number
  onCommit(value: number | undefined): void
}) {
  const display = typeof value === 'number' ? String(value) : ''
  const [draft, setDraft] = useState(display)
  useEffect(() => setDraft(display), [display])
  const commitDraft = (): void => {
    if (draft.trim() === '') {
      if (value !== undefined) onCommit(undefined)
      return
    }
    const parsed = Number(draft)
    if (!Number.isFinite(parsed)) {
      setDraft(display)
      return
    }
    let next = parsed
    if (min !== undefined && next < min) next = min
    if (max !== undefined && next > max) next = max
    if (next !== value) onCommit(next)
  }
  return (
    <div className="flex items-center gap-1.5">
      <TextInput
        size="sm"
        aria-label={ariaLabel}
        value={draft}
        inputMode="decimal"
        step={step}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        className="w-24 text-right"
      />
    </div>
  )
}

function SettingItemControl({
  item,
  value,
  onChange
}: {
  item: PluginSettingItem
  value: unknown
  onChange(value: unknown): void
}) {
  if (item.type === 'switch') {
    return (
      <Switch
        aria-label={item.label}
        checked={value === true}
        onChange={(checked) => onChange(checked)}
      />
    )
  }
  if (item.type === 'select') {
    const current = typeof value === 'string' ? value : item.options[0]?.value ?? ''
    return (
      <SelectField
        size="sm"
        aria-label={item.label}
        value={current}
        onChange={(event) => onChange(event.target.value)}
        className="w-36"
      >
        {item.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
    )
  }
  if (item.type === 'text') {
    return (
      <TextSettingControl
        value={typeof value === 'string' ? value : item.default}
        ariaLabel={item.label}
        placeholder={item.placeholder}
        maxLength={item.maxLength}
        onCommit={onChange}
      />
    )
  }
  return (
    <div className="flex items-center gap-1.5">
      <NumberSettingControl
        value={typeof value === 'number' ? value : undefined}
        ariaLabel={item.label}
        min={item.min}
        max={item.max}
        step={item.step}
        onCommit={onChange}
      />
      {item.unit && <span className="text-[11px] text-ink-3">{item.unit}</span>}
    </div>
  )
}

export function PluginSettingsPage() {
  const { settingsSections } = useShellChrome()
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [values, setValues] = useState<Record<string, SettingValues>>({})
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string | null>>({})
  const [notice, setNotice] = useBriefNotice()
  const confirmed = useRef<Record<string, SettingValues>>({})
  const latestSave = useRef<Record<string, number>>({})

  useEffect(() => {
    invoke('plugins:list', undefined)
      .then(setPlugins)
      .catch((err: unknown) => setLoadError(err instanceof Error ? err.message : String(err)))
  }, [])

  const groups = plugins ? buildGroups(plugins, settingsSections) : []

  const loadPluginSettings = async (group: PluginGroup): Promise<void> => {
    if (!group.declaration || values[group.plugin] !== undefined) return
    setLoading((prev) => ({ ...prev, [group.plugin]: true }))
    try {
      const { value } = await invoke('plugins:storage-get', {
        plugin: group.plugin,
        key: PLUGIN_SETTINGS_STORAGE_KEY
      })
      const merged = mergeSaved(group.declaration, value)
      confirmed.current[group.plugin] = merged
      setValues((prev) => ({ ...prev, [group.plugin]: merged }))
      setErrors((prev) => ({ ...prev, [group.plugin]: null }))
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [group.plugin]: err instanceof Error ? err.message : String(err)
      }))
    } finally {
      setLoading((prev) => ({ ...prev, [group.plugin]: false }))
    }
  }

  const toggle = (group: PluginGroup): void => {
    const open = expanded[group.plugin] !== true
    setExpanded((prev) => ({ ...prev, [group.plugin]: open }))
    if (open) void loadPluginSettings(group)
  }

  const saveValue = (group: PluginGroup, key: string, value: unknown): void => {
    const current = values[group.plugin]
    if (!current) return
    const next: SettingValues = { ...current, [key]: value }
    const request = (latestSave.current[group.plugin] ?? 0) + 1
    latestSave.current[group.plugin] = request
    setValues((prev) => ({ ...prev, [group.plugin]: next }))
    setErrors((prev) => ({ ...prev, [group.plugin]: null }))
    setNotice()
    invoke('plugins:storage-set', {
      plugin: group.plugin,
      key: PLUGIN_SETTINGS_STORAGE_KEY,
      value: next
    })
      .then(() => {
        if (latestSave.current[group.plugin] !== request) return
        confirmed.current[group.plugin] = next
        setNotice('已保存')
      })
      .catch((err: unknown) => {
        if (latestSave.current[group.plugin] !== request) return
        const saved = confirmed.current[group.plugin]
        if (saved) setValues((prev) => ({ ...prev, [group.plugin]: saved }))
        setErrors((prev) => ({
          ...prev,
          [group.plugin]: err instanceof Error ? err.message : String(err)
        }))
      })
  }

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-ink">插件设置</h1>
          {notice && <Feedback kind="success">{notice}</Feedback>}
        </div>
        <p className="mt-1 text-xs text-ink-2">
          插件设置项由插件清单声明，统一使用宿主界面渲染；修改即时保存。
        </p>
      </header>

      {loadError && (
        <Feedback kind="error" className="rounded-md bg-[var(--danger-bg)] px-3 py-2">
          {loadError}
        </Feedback>
      )}

      {!plugins && !loadError ? (
        <span data-msm-motion="feedback" role="status" className="text-xs text-ink-3 msm-loading">
          读取插件设置中…
        </span>
      ) : groups.length === 0 ? (
        <p className="text-xs text-ink-3">暂无插件设置。</p>
      ) : (
        <div className="space-y-2">
          {groups.map((group) => {
            const open = expanded[group.plugin] === true
            const bodyId = `plugin-settings-${group.plugin}`
            const items = group.declaration?.items ?? []
            const groupValues = values[group.plugin]
            const groupError = errors[group.plugin]
            return (
              <section key={group.plugin} className="rounded-xl border border-line bg-surface">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={bodyId}
                  onClick={() => toggle(group)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 shrink-0 text-ink-3 transition-transform ${open ? 'rotate-90' : ''}`}
                    >
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                    <span className="truncate text-xs font-medium text-ink">{group.title}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-3">
                    {items.length > 1 ? `${items.length} 项` : open ? '收起' : '展开'}
                  </span>
                </button>
                {open && (
                  <div id={bodyId} className="border-t border-line px-4 py-1">
                    {group.declaration ? (
                      <>
                        {groupError && (
                          <Feedback kind="error" className="py-2">
                            {groupError}
                          </Feedback>
                        )}
                        {loading[group.plugin] || !groupValues ? (
                          !groupError && (
                            <p className="py-3 text-[11px] text-ink-3">读取设置中…</p>
                          )
                        ) : (
                          items.map((item) => (
                            <ItemRow
                              key={item.key}
                              label={item.label}
                              description={item.description}
                            >
                              <SettingItemControl
                                item={item}
                                value={groupValues[item.key]}
                                onChange={(value) => saveValue(group, item.key, value)}
                              />
                            </ItemRow>
                          ))
                        )}
                      </>
                    ) : (
                      <div className="space-y-1 py-3">
                        {group.description && (
                          <p className="text-[11px] leading-relaxed text-ink-3">{group.description}</p>
                        )}
                        <p className="text-[11px] leading-relaxed text-ink-3">
                          {group.legacy?.title ? `${group.legacy.title}：` : ''}
                          该插件使用了旧版自绘设置界面，已被宿主接管覆盖；请更新插件以声明设置项。
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
    </section>
  )
}
