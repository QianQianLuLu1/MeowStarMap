// @core-change: 集中管理材质偏好与触点高光，避免为每个玻璃控件单独注册监听。
import { useSyncExternalStore } from 'react'
import { contactPoint, defaultMaterial, parseMaterial, type Material } from './material'
import { getMotionSettings, subscribeMotion } from './settings'

const key = 'msm.ui.material.v1'
const listeners = new Set<() => void>()
let snapshot = { ...defaultMaterial, persistent: true, opaque: false }

function publish(value: Material, persistent: boolean) {
  const { level, light } = value
  const root = document.documentElement
  if (root.dataset.msmMaterial !== level) root.dataset.msmMaterial = level
  const opaque = root.dataset.glass === 'opaque' || matchMedia('(forced-colors: active)').matches
  snapshot = { level, light, persistent, opaque }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useMaterial() {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export function setMaterial({ level, light }: Material) {
  const value = { level, light }
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    publish(value, false)
    return
  }
  publish(value, true)
}

const interactiveGlass = [
  'button.msm-immersive-glass', '.msm-immersive-glass button',
  '.msm-titlebar button', '.msm-sidebar button', '.msm-statusbar button', '.msm-select-menu [role="option"]',
  '.msm-video-controls button', '[data-msm-glass-panel] button', '.msm-toast-glass button',
  '[data-msm-preset="toast"] button'
].join(',')

function bindContactLight() {
  let stop: (() => void) | undefined
  const clear = () => stop?.()
  const illuminate = (event: PointerEvent | KeyboardEvent) => {
    if (event instanceof PointerEvent) {
      if (event.button !== 0 || !event.isPrimary) return
    } else if (event.repeat || event.isComposing || ![' ', 'Enter'].includes(event.key)) return
    const level = getMotionSettings().level('controls')
    if (level === 'off' || !snapshot.light || snapshot.opaque || document.hidden) return
    const target = event.target
    if (!(target instanceof Element) || target.closest('[data-msm-extension], [inert], :disabled, [aria-disabled="true"]')) return
    const control = target.matches('.msm-video-controls input[type="range"]')
      ? target.closest<HTMLElement>('.msm-video-controls')
      : target.closest<HTMLElement>(interactiveGlass)
    if (!control?.closest('[data-msm-scope]')) return
    const rect = control.getBoundingClientRect()
    const point = event instanceof PointerEvent
      ? contactPoint(rect, event.clientX, event.clientY)
      : { x: 50, y: 50 }
    if (!point) return
    clear()
    const radius = Math.max(24, Math.min(100, rect.width * 0.42 + rect.height * 0.38))
    control.dataset.msmGlint = getComputedStyle(control).position === 'static' ? 'relative' : ''
    control.style.setProperty('--msm-contact', point.x + '% ' + point.y + '%')
    const animation = control.animate(
      level === 'full'
        ? [
            { opacity: 0.55, '--msm-glow': radius * 0.32 + 'px' },
            { opacity: 1, '--msm-glow': radius * 0.78 + 'px', offset: 0.2 },
            { opacity: 0, '--msm-glow': radius * 1.35 + 'px' }
          ]
        : [{ opacity: 0.5 }, { opacity: 0 }],
      { id: 'msm-contact-light', pseudoElement: '::after', duration: level === 'full' ? 340 : 100, easing: 'ease-out' }
    )
    const cleanup = () => {
      animation.onfinish = animation.oncancel = null
      animation.cancel()
      control.style.removeProperty('--msm-contact')
      delete control.dataset.msmGlint
      stop = undefined
    }
    stop = animation.onfinish = animation.oncancel = cleanup
  }
  document.addEventListener('pointerdown', illuminate, { capture: true, passive: true })
  document.addEventListener('keydown', illuminate, true)
  document.addEventListener('pointercancel', clear, true)
  document.addEventListener('visibilitychange', clear)
  const offMaterial = subscribe(clear)
  const offMotion = subscribeMotion(clear)
  return () => {
    document.removeEventListener('pointerdown', illuminate, true)
    document.removeEventListener('keydown', illuminate, true)
    document.removeEventListener('pointercancel', clear, true)
    document.removeEventListener('visibilitychange', clear)
    offMaterial()
    offMotion()
    clear()
  }
}

export function initMaterial() {
  try {
    publish(parseMaterial(window.localStorage.getItem(key)), true)
  } catch {
    publish(defaultMaterial, false)
  }
  const changed = (event: StorageEvent) => {
    if (event.key === key || event.key === null) publish(parseMaterial(event.newValue), true)
  }
  const colors = matchMedia('(forced-colors: active)')
  const update = () => publish(snapshot, snapshot.persistent)
  const observer = new MutationObserver(update)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-glass'] })
  colors.addEventListener('change', update)
  window.addEventListener('storage', changed)
  const unbind = bindContactLight()
  return () => {
    observer.disconnect()
    colors.removeEventListener('change', update)
    window.removeEventListener('storage', changed)
    unbind()
  }
}
