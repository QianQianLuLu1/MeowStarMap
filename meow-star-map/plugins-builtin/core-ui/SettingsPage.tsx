import { useEffect, useState, type ReactNode } from 'react'
import { invoke } from '@shared/plugin-sdk'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import { Select } from './components/Select'

type FontSize = 'small' | 'normal' | 'large' | 'xlarge'

interface Settings {
  autoScanOnLaunch: boolean
  launchAtLogin: boolean
  incrementalScan: boolean
  exportDir: string
  exportNamingPattern: string
  fontSize: FontSize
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
    <div className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-xs text-ink">{label}</p>
        {description && <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

const inputClass =
  'h-7 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none'

export function SettingsPage() {
  const { settingsSections } = useShellChrome()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pattern, setPattern] = useState('')

  useEffect(() => {
    invoke('settings:get', undefined)
      .then((value) => {
        setSettings(value)
        setPattern(value.exportNamingPattern)
        document.documentElement.dataset.fontSize = value.fontSize
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  const update = (patch: Partial<Settings>): void => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev))
    if (patch.fontSize) document.documentElement.dataset.fontSize = patch.fontSize
    setError(null)
    setNotice(null)
    invoke('settings:update', patch)
      .then((value) => {
        setSettings(value)
        document.documentElement.dataset.fontSize = value.fontSize
        setNotice('已保存')
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const pickExportDir = async (): Promise<void> => {
    try {
      const picked = await invoke('import:pick-directory', undefined)
      if (picked.path) update({ exportDir: picked.path })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  if (!settings) {
    return (
      <section className="p-5 text-xs text-ink-3">
        {error ?? '读取设置中…'}
      </section>
    )
  }

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">通用设置</h1>
        <p className="mt-1 text-xs text-ink-2">扫描、启动、导出与界面字号；修改即时保存。</p>
      </header>

      {error && (
        <div className="rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}
      {notice && <p className="text-[11px] text-accent-deep">{notice}</p>}

      <div className="rounded-xl border border-line bg-surface px-4">
        <Row label="启动时自动扫描" description="打开应用后立即按默认增量扫描已启用的根目录。">
          <input
            type="checkbox"
            checked={settings.autoScanOnLaunch}
            onChange={(event) => update({ autoScanOnLaunch: event.target.checked })}
          />
        </Row>
        <Row label="开机自启" description="仅安装版生效；开发实例不改系统启动项。">
          <input
            type="checkbox"
            checked={settings.launchAtLogin}
            onChange={(event) => update({ launchAtLogin: event.target.checked })}
          />
        </Row>
        <Row label="扫描默认使用增量" description="扫描弹层初始选中的模式。">
          <input
            type="checkbox"
            checked={settings.incrementalScan}
            onChange={(event) => update({ incrementalScan: event.target.checked })}
          />
        </Row>
      </div>

      <div className="rounded-xl border border-line bg-surface px-4">
        <Row label="导出默认目录" description="批量/单张导出未显式选择目录时使用；留空则每次询问。">
          <div className="flex items-center gap-2">
            <span className="max-w-52 truncate text-[11px] text-ink-3" title={settings.exportDir}>
              {settings.exportDir || '未设置'}
            </span>
            <button
              type="button"
              onClick={() => void pickExportDir()}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-ink-2 hover:bg-hover"
            >
              选择…
            </button>
            {settings.exportDir && (
              <button
                type="button"
                onClick={() => update({ exportDir: '' })}
                className="h-7 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-ink-3 hover:bg-hover"
              >
                清除
              </button>
            )}
          </div>
        </Row>
        <Row label="导出命名规则" description="支持 {name} {ext} {date} {album}。">
          <div className="flex items-center gap-2">
            <input
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
              onBlur={() => {
                if (pattern.trim() && pattern !== settings.exportNamingPattern) {
                  update({ exportNamingPattern: pattern.trim() })
                }
              }}
              className={`${inputClass} w-52`}
              spellCheck={false}
            />
          </div>
        </Row>
      </div>

      <div className="rounded-xl border border-line bg-surface px-4">
        <Row label="界面字号" description="基于 rem 缩放全局文字。">
          <Select
            value={settings.fontSize}
            onChange={(event) => update({ fontSize: event.target.value as FontSize })}
            className={inputClass}
          >
            {FONT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Row>
      </div>

      {settingsSections.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-xs font-medium text-ink-2">插件设置</h2>
          {settingsSections.map((section) => {
            const SectionComponent = section.component
            return (
              <section
                key={section.id}
                className="rounded-xl border border-line bg-surface px-4 py-3"
              >
                <div className="mb-2">
                  <h3 className="text-xs font-medium text-ink">{section.title}</h3>
                  {section.description && (
                    <p className="mt-0.5 text-[11px] text-ink-3">{section.description}</p>
                  )}
                </div>
                <SectionComponent />
              </section>
            )
          })}
        </div>
      )}
    </section>
  )
}
