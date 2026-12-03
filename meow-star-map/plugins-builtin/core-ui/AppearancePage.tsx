import { useTheme } from '@shared/theme/theme-controller'
import { IconPalette } from '@shared/plugin-ui/icons'

interface ThemePreview {
  canvas: string
  surface: string
  accent: string
  ink: string
}

const FALLBACK_PREVIEW: ThemePreview = {
  canvas: '#f5f5f5',
  surface: '#ffffff',
  accent: '#0078d4',
  ink: '#1a1a1a'
}

const PREVIEWS: Record<string, ThemePreview> = {
  default: FALLBACK_PREVIEW,
  'soft-pink-luxury': {
    canvas: '#fdf9fb',
    surface: '#fffdfe',
    accent: '#e2a4bc',
    ink: '#2d2a2e'
  }
}

export function AppearancePage() {
  const { themeId, themes, setTheme } = useTheme()

  return (
    <section className="h-full overflow-y-auto">
      <header className="mb-5">
        <h1 className="text-xl font-semibold text-ink">外观</h1>
        <p className="mt-1 text-sm text-ink-2">
          主题基于设计令牌，后续将以插件形式扩展更多主题。
        </p>
      </header>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-3">
        {themes.map((theme) => {
          const preview = PREVIEWS[theme.id] ?? FALLBACK_PREVIEW
          const active = theme.id === themeId
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => setTheme(theme.id)}
              className={`overflow-hidden rounded-lg border text-left transition-shadow ${
                active
                  ? 'border-accent shadow-[var(--focus-ring)]'
                  : 'border-[var(--border-subtle)] hover:shadow-md'
              }`}
            >
              <div
                className="flex h-28 flex-col justify-end gap-2 p-3"
                style={{ background: preview.canvas, color: preview.ink }}
              >
                <div className="flex gap-2">
                  <span
                    className="h-6 w-6 rounded-full"
                    style={{ background: preview.accent }}
                  />
                  <span
                    className="h-6 flex-1 rounded"
                    style={{ background: preview.surface, border: '1px solid rgba(0,0,0,0.06)' }}
                  />
                  <span
                    className="h-6 w-10 rounded"
                    style={{ background: preview.accent, opacity: 0.25 }}
                  />
                </div>
                <div className="space-y-1">
                  <div className="h-2 w-2/3 rounded" style={{ background: preview.ink, opacity: 0.7 }} />
                  <div className="h-2 w-1/2 rounded" style={{ background: preview.ink, opacity: 0.35 }} />
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
                  <IconPalette size={14} />
                  {theme.label}
                  {active && <span className="ml-auto text-xs text-accent">使用中</span>}
                </div>
                {theme.description && (
                  <div className="mt-1 text-xs text-ink-3">{theme.description}</div>
                )}
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
