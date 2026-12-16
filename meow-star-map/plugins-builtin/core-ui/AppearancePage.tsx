// @core-change: 在外观页预览材质，让用户能在同一张图上比较三档透色。
import { MotionSettings } from './components/MotionSettings'
import { MaterialSettings } from './components/MaterialSettings'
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
  accent: '#cc4d83',
  ink: '#1a1a1a'
}

const PREVIEWS: Record<string, ThemePreview> = {
  default: { canvas: '#f3eef8', surface: '#ffffff', accent: '#cc4d83', ink: '#141417' },
  night: { canvas: '#17121f', surface: '#231c30', accent: '#b3a3ff', ink: '#f3eff9' }
}

const DAY_PREVIEW = PREVIEWS.default ?? FALLBACK_PREVIEW
const NIGHT_PREVIEW = PREVIEWS.night ?? FALLBACK_PREVIEW

export function AppearancePage() {
  const { themeId, preference, themes, setTheme, setSystemTheme } = useTheme()
  const followingSystem = preference === 'system'

  return (
    <section className="h-full overflow-y-auto p-5">
      <header className="mb-5">
        <h1 className="text-xl font-semibold text-ink">外观</h1>
        <p className="mt-1 text-sm text-ink-2">
          选择界面主题，或跟随系统在日间与夜间之间切换。
        </p>
      </header>
      <div className="msm-theme-options grid grid-cols-2 gap-4 xl:grid-cols-3">
        <button
          type="button"
          aria-pressed={followingSystem}
          onClick={() => setSystemTheme()}
          className={`overflow-hidden rounded-lg border text-left transition-shadow ${
            followingSystem
              ? 'border-accent shadow-[var(--focus-ring)]'
              : 'border-[var(--border-subtle)] hover:shadow-md'
          }`}
        >
          <div className="flex h-28">
            {[DAY_PREVIEW, NIGHT_PREVIEW].map((preview, index) => (
              <div
                key={index}
                className="flex flex-1 flex-col justify-end gap-2 p-3"
                style={{ background: preview.canvas, color: preview.ink }}
              >
                <div className="flex gap-2">
                  <span className="h-6 w-6 rounded-full" style={{ background: preview.accent }} />
                  <span
                    className="h-6 flex-1 rounded"
                    style={{ background: preview.surface, border: '1px solid rgba(0,0,0,0.06)' }}
                  />
                </div>
                <div className="space-y-1">
                  <div className="h-2 w-2/3 rounded" style={{ background: preview.ink, opacity: 0.7 }} />
                  <div className="h-2 w-1/2 rounded" style={{ background: preview.ink, opacity: 0.35 }} />
                </div>
              </div>
            ))}
          </div>
          <div className="bg-surface px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
              <IconPalette size={14} />
              跟随系统
              {followingSystem && <span className="ml-auto text-xs text-accent">使用中</span>}
            </div>
            <div className="mt-1 text-xs text-ink-3">
              根据 Windows 的浅色/深色设置自动切换日间与夜间主题
            </div>
          </div>
        </button>
        {themes.map((theme) => {
          const preview = PREVIEWS[theme.id] ?? FALLBACK_PREVIEW
          const active = theme.id === preference || (preference === null && theme.id === themeId)
          return (
            <button
              key={theme.id}
              type="button"
              aria-pressed={active}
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
      <MaterialSettings />
      <MotionSettings />
    </section>
  )
}
