// Unified motion design tokens for the editor plugin.
// Sources: docs/UI-MOTION.md, docs/MATERIAL-MOTION-PLUGIN-GUIDE.md and the host
// motion policy (plugins-builtin/core-ui/motion/policy.ts). Runtime durations
// prefer ctx.ui.motion.durations (same source as CSS var(--msm-*)); fallbacks
// below are the documented values so tests and fallback mode stay deterministic.
export const GROUPS = ['controls', 'navigation', 'overlays', 'feedback', 'gallery']
export const MODES = ['auto', 'full', 'reduced', 'off']
export const GROUP_LABELS = {
  controls: '控件与表单', navigation: '页面与导航', overlays: '弹窗与浮层',
  feedback: '加载与操作结果', gallery: '图库与媒体'
}
export const GROUP_DESCRIPTIONS = {
  controls: '按钮按压、开关滑动与输入框聚焦',
  navigation: '页面切换、侧栏展开与导航选中',
  overlays: '菜单、对话框与媒体详情的展开和收起',
  feedback: '加载提示、进度更新和操作结果',
  gallery: '媒体回顾、平滑滚动、缩略图与视图切换'
}
export const MODE_LABELS = { auto: '自动', full: '完整', reduced: '精简', off: '关闭' }
export const MODE_DESCRIPTIONS = {
  auto: '跟随系统的减少动态偏好。设备负载仅影响非必要装饰动效。',
  full: '始终保留移动、缩放和弹性过渡，忽略系统的减少动态偏好。',
  reduced: '保留短暂淡入和颜色变化，暂停自动轮播。',
  off: '直接显示最终状态，保留焦点、选中态、进度数值和操作结果。'
}
export const DEFAULT_GROUPS = Object.freeze({
  controls: true, navigation: true, overlays: true, feedback: true, gallery: true
})

export const BASE_DURATIONS = Object.freeze({
  press: 80, quick: 120, release: 180, switch: 200, nav: 250,
  panel: 240, exit: 150, load: 180
})
export const REDUCED_MS = 100

const extraMs = (ms) => ({
  reduced: REDUCED_MS,
  page: ms.switch,
  menu: ms.release,
  toast: ms.release,
  result: ms.load,
  refine: Math.min(ms.load, 55),
  reflow: ms.panel,
  handoff: ms.nav,
  returnCard: ms.switch + ms.quick,
  thumb: 300,
  indicator: 300,
  jelly: 300
})
export const DURATIONS = Object.freeze({ ...BASE_DURATIONS, ...extraMs(BASE_DURATIONS) })

// Concrete CSS easing strings: valid both in CSS declarations and WAAPI options
// (WAAPI easing strings cannot contain var()).
export const EASE = Object.freeze({
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  spring: 'cubic-bezier(0.22, 1.15, 0.36, 1)',
  jelly: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  rise: 'cubic-bezier(0.22, 1, 0.36, 1)'
})
// Motion (JS) accepts cubic-bezier control points as 4-tuples.
/** @type {{ standard: [number, number, number, number] }} */
export const EASE_POINTS = Object.freeze({
  standard: /** @type {[number, number, number, number]} */ ([0.2, 0, 0, 1])
})

export const AMPLITUDE = Object.freeze({
  pressScale: 0.97, pressOpacity: 0.78,
  panelScale: 0.96, panelShift: 8,
  pageShift: 6, pageFadeStart: 0.65,
  thumbHover: 1.03, thumbFadeScale: 0.98,
  menuScale: 0.985, menuShift: -5,
  toastScale: 1, toastShift: -6,
  indicatorPeak: 1.28, indicatorRebound: 0.96,
  indicatorStretchAt: 0.45, indicatorReboundAt: 0.78,
  switchStretch: 1.32, switchRebound: 0.96,
  dragThreshold: 70, dragRelease: 52, cardReturnShift: 42
})

// Continuous cycle periods (not business delays).
export const CYCLE_MS = Object.freeze({ spin: 1000, shimmer: 1400, indeterminate: 1200 })

// Business display cadence, debounce and dwell timers. These never stand in for
// API completion and are separate from transition timing tokens.
export const TIMERS = Object.freeze({
  toast: 2600, errorToast: 4300, autoplay: 4500, tooltip: 300,
  slowPreview: 350, previewSettle: 145, histogram: 180, search: 250
})

// Non-essential concurrency and preload budgets by pressure (0 / 1 / 2).
export const LIMITS = Object.freeze({
  decorativeConcurrent: [16, 8, 0],
  thumbHistory: 128,
  posterEdge: 768,
  backdropEdge: 112,
  videoDecode: 4,
  decodeBatch: [16, 8, 4],
  staggerMaxDelay: 80,
  staggerStep: 10
})

// Switch geometry from host jelly-switch.css (travel = width - height).
export const SWITCH_SIZES = Object.freeze({
  sm: { width: 32, height: 18 },
  md: { width: 40, height: 24 },
  lg: { width: 48, height: 28 }
})
export const SWITCH_PAD = 2

/** @param {Partial<typeof BASE_DURATIONS>|null|undefined} input */
export function normalizeDurations(input) {
  const result = { ...BASE_DURATIONS }
  if (input && typeof input === 'object') {
    for (const key of Object.keys(BASE_DURATIONS)) {
      const value = Number(input[key])
      if (Number.isFinite(value) && value > 0) result[key] = value
    }
  }
  return result
}

/** @param {Partial<typeof BASE_DURATIONS>|null|undefined} durations */
export function buildTokens(durations = BASE_DURATIONS) {
  const base = normalizeDurations(durations)
  return {
    base,
    ms: { ...base, ...extraMs(base) },
    cycleMs: CYCLE_MS,
    ease: EASE,
    easePoints: EASE_POINTS,
    amplitude: AMPLITUDE,
    limits: LIMITS,
    timers: TIMERS,
    media: { emblaDuration: 23 }
  }
}

export const DEFAULT_TOKENS = buildTokens(BASE_DURATIONS)

/**
 * Preset geometry and timing consumed directly by MotionSurface.
 * `hidden` is progress=0, `visible` is progress=1. Full enter uses `bounce`
 * spring for spatial presets; exit is always a faster tween back to `hidden`.
 */
export function surfaceSpec(preset = 'panel', menuSide = 'below', tokens = DEFAULT_TOKENS) {
  const ms = tokens.ms, a = tokens.amplitude
  switch (preset) {
    case 'panel':
      return { hidden: { opacity: 0, x: 0, y: a.panelShift, scale: a.panelScale }, enterMs: ms.panel, bounce: 0.16, spatial: true, origin: 'center' }
    case 'inspector':
      return { hidden: { opacity: 0, x: a.pageShift * 2.6667, y: 0, scale: 1 }, enterMs: ms.panel, bounce: 0, spatial: true, origin: 'center' }
    case 'shade':
      return { hidden: { opacity: 0, x: 0, y: 0, scale: 1 }, enterMs: ms.panel, bounce: 0, spatial: false, origin: 'center' }
    case 'menu': {
      const y = menuSide === 'above' ? -a.menuShift : a.menuShift
      return { hidden: { opacity: 0, x: 0, y, scale: a.menuScale }, enterMs: ms.menu, bounce: 0.08, spatial: true, origin: menuSide === 'above' ? 'center bottom' : 'center top' }
    }
    case 'toast':
      return { hidden: { opacity: 0, x: 0, y: a.toastShift, scale: a.toastScale }, enterMs: ms.toast, bounce: 0.12, spatial: true, origin: 'center' }
    case 'rise':
      return { hidden: { opacity: 0, x: 0, y: a.pageShift, scale: 1 }, enterMs: ms.switch, bounce: 0, spatial: true, origin: 'center' }
    case 'fade':
    default:
      return { hidden: { opacity: 0, x: 0, y: 0, scale: 1 }, enterMs: ms.load, bounce: 0, spatial: false, origin: 'center' }
  }
}

/** Preload margin (px) and max screens for virtual lists per gallery level and pressure. */
export function preloadRange(level, pressure, viewportHeight = 800) {
  const h = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800
  if (level !== 'full' || pressure >= 2) return { px: Math.max(150, Math.round(h * 0.3)), maxScreens: 1 }
  if (pressure === 1) return { px: Math.max(240, Math.round(h * 0.5)), maxScreens: 1.5 }
  return { px: Math.max(480, Math.round(h * 0.75)), maxScreens: 2 }
}
