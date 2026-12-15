import { useSyncExternalStore, type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import type { OverlayDescriptor } from '@shared/plugin-sdk'
import { IconClose } from '@shared/plugin-ui/icons'
import { DialogLayer } from '@plugins/core-ui/gallery/DialogPortal'
import { MotionPresence, MotionSurface } from '@plugins/core-ui/motion'
import { PluginErrorBoundary } from './PluginErrorBoundary'

interface HostOverlay extends OverlayDescriptor {
  plugin: string
  key: string
}

let current: HostOverlay | null = null
let seq = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function openOverlay(plugin: string, descriptor: OverlayDescriptor): string {
  const id = descriptor.id ?? `overlay:${++seq}`
  current = { ...descriptor, id, plugin, key: `${plugin}:${id}` }
  emit()
  return id
}

export function closeOverlay(id?: string): void {
  if (!current) return
  if (id && current.id !== id) return
  current = null
  emit()
}

export function OverlayHost() {
  const overlay = useSyncExternalStore(subscribe, () => current, () => null)

  return createPortal(
    <MotionPresence>
      {overlay && <OverlayFrame overlay={overlay} />}
    </MotionPresence>,
    document.body
  )
}

function OverlayFrame({ overlay }: { overlay: HostOverlay }) {
  const Component = overlay.component as ComponentType<Record<string, unknown>>
  const width =
    overlay.size === 'sm' ? 'max-w-md' : overlay.size === 'lg' ? 'max-w-4xl' : 'max-w-2xl'

  return (
    <DialogLayer
      focusKey={overlay.key}
      onDismiss={() => closeOverlay(overlay.id)}
      aria-label={overlay.title}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-6"
      onClick={() => closeOverlay(overlay.id)}
    >
      <MotionSurface group="overlays" preset="panel"
        className={`flex max-h-[85vh] w-full ${width} flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-sm font-semibold text-ink">{overlay.title}</h2>
          <button
            type="button"
            data-dialog-initial=""
            title="关闭"
            onClick={() => closeOverlay(overlay.id)}
            className="flex h-8 w-8 items-center justify-center rounded text-ink-2 hover:bg-hover"
          >
            <IconClose size={16} />
          </button>
        </header>
        <div data-msm-extension="" className="min-h-0 flex-1 overflow-y-auto p-5">
          <PluginErrorBoundary
            key={overlay.key}
            plugin={overlay.plugin}
            onError={(plugin, error) => {
              console.error(`[overlay] ${plugin} 渲染失败`, error)
            }}
          >
            <Component {...(overlay.props ?? {})} />
          </PluginErrorBoundary>
        </div>
      </MotionSurface>
    </DialogLayer>
  )
}
