import { useSyncExternalStore } from 'react'
import {
  defaults, groups, motionMs, parsePreferences, resolveMotion, FrameBudget,
  type Conditions, type Preferences
} from './policy'

export const storageKey = 'msm.ui.motion.v1'
const listeners = new Set<() => void>()
const conditions: Conditions = { systemReduced: false }
let preferences = defaults
let persistent = true
const makeSnapshot = () => ({ ...resolveMotion(preferences, conditions), persistent })
let snapshot = makeSnapshot()
let frame = 0
let budget = new FrameBudget()
let extendSample = false

// 调度预算独立于视觉偏好。负载变化不重绘根节点，也不打断任何在途动画。
let minimumPressure = 0
export function getWorkPressure(): number {
  return Math.max(minimumPressure, budget.pressure)
}

function publish() {
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  extendSample = false
  budget = new FrameBudget()
  snapshot = makeSnapshot()
  const root = document.documentElement
  root.dataset.motion = snapshot.effective
  for (const group of groups) root.setAttribute('data-motion-' + group, snapshot.level(group))
  for (const listener of listeners) listener()
}

export function setMotionSettings(next: Preferences) {
  preferences = next
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next))
    persistent = true
  } catch {
    persistent = false
  }
  publish()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** 给宿主/插件桥接层读取当前快照，不依赖 React */
export function getMotionSettings() {
  return snapshot
}

export function subscribeMotion(listener: () => void): () => void {
  return subscribe(listener)
}

export function useMotionSettings() {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
}

// 测量原生帧时间，不用经过动画引擎限幅的 delta。输入停止后不保留常驻循环。
export function sampleMotion() {
  if (document.hidden || snapshot.effective === 'off') return
  if (frame) {
    extendSample = true
    return
  }
  const intervals: number[] = []
  let start = 0
  let last = 0
  function measure(now: number) {
    frame = 0
    if (document.hidden) return
    if (last) intervals.push(now - last)
    else {
      start = now
      extendSample = false
    }
    last = now
    if (now - start >= 200 && intervals.length >= 4) {
      const keep = extendSample
      extendSample = false
      budget.record(intervals, now)
      if (!keep) return
      intervals.length = 0
      start = now
    }
    frame = requestAnimationFrame(measure)
  }
  frame = requestAnimationFrame(measure)
}

export function initMotion(accelerated: boolean) {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)')
  const cores = navigator.hardwareConcurrency
  minimumPressure = !accelerated || (cores > 0 && cores <= 4) ? 1 : 0
  conditions.systemReduced = query.matches
  try {
    preferences = parsePreferences(window.localStorage.getItem(storageKey))
  } catch {
    persistent = false
  }
  const root = document.documentElement
  for (const [key, value] of Object.entries(motionMs)) root.style.setProperty('--msm-' + key, value + 'ms')
  publish()

  const systemChanged = () => {
    conditions.systemReduced = query.matches
    if (preferences.mode === 'auto') publish()
  }
  const storageChanged = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return
    preferences = parsePreferences(event.newValue)
    publish()
  }
  const transition = (event: Event) => {
    const target = event.target
    if (target instanceof HTMLElement && target.matches('[data-msm-sample]')) sampleMotion()
  }
  const interaction = (event: Event) => {
    if (!(event.target instanceof Element)) return
    if (event.target.closest('[data-msm-extension]')) return
    if (event.target.closest('[data-msm-scope]')) sampleMotion()
  }
  const visibility = () => {
    if (!document.hidden) return
    cancelAnimationFrame(frame)
    frame = 0
    extendSample = false
  }
  query.addEventListener('change', systemChanged)
  window.addEventListener('resize', sampleMotion)
  document.addEventListener('visibilitychange', visibility)
  document.addEventListener('scroll', interaction, true)
  document.addEventListener('pointerdown', interaction, true)
  document.addEventListener('keydown', interaction, true)
  window.addEventListener('storage', storageChanged)
  document.addEventListener('animationstart', transition)
  document.addEventListener('transitionstart', transition)
  return () => {
    query.removeEventListener('change', systemChanged)
    window.removeEventListener('resize', sampleMotion)
    document.removeEventListener('visibilitychange', visibility)
    document.removeEventListener('scroll', interaction, true)
    document.removeEventListener('pointerdown', interaction, true)
    document.removeEventListener('keydown', interaction, true)
    window.removeEventListener('storage', storageChanged)
    document.removeEventListener('animationstart', transition)
    document.removeEventListener('transitionstart', transition)
    if (frame) cancelAnimationFrame(frame)
    frame = 0
  }
}
