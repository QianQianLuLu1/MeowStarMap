export const modes = ['auto', 'full', 'reduced', 'off'] as const
export type MotionMode = typeof modes[number]
export type MotionLevel = Exclude<MotionMode, 'auto'>
export const groups = ['controls', 'navigation', 'overlays', 'feedback', 'gallery'] as const
export type MotionGroup = typeof groups[number]

export interface Preferences {
  mode: MotionMode
  groups: Record<MotionGroup, boolean>
}

export const defaults: Preferences = {
  mode: 'auto',
  groups: { controls: true, navigation: true, overlays: true, feedback: true, gallery: true }
}

export function parsePreferences(raw: string | null): Preferences {
  if (!raw) return defaults
  try {
    const stored = JSON.parse(raw)
    const result: Preferences = {
      mode: modes.find(value => value === stored?.mode) ?? 'auto',
      groups: { ...defaults.groups }
    }
    for (const key of groups) {
      if (typeof stored?.groups?.[key] === 'boolean') result.groups[key] = stored.groups[key]
    }
    return result
  } catch {
    return defaults
  }
}

export interface Conditions {
  systemReduced: boolean
}

export function resolveMotion(preferences: Preferences, env: Conditions) {
  const { mode, groups } = preferences
  const followSystem = mode === 'auto' && env.systemReduced
  const effective: MotionLevel = mode === 'auto' ? (followSystem ? 'reduced' : 'full') : mode
  const reason = followSystem ? '系统已开启减少动态效果' : ''
  return {
    ...preferences, effective, reason,
    level: (group: MotionGroup): MotionLevel => groups[group] ? effective : 'off'
  }
}

export const motionMs = {
  press: 80, quick: 120, release: 180, switch: 200, nav: 250, panel: 240, exit: 150, load: 180
} as const

// 取近期活跃帧间隔的低分位，避免把偶发长帧当成刷新周期。
export function slowSample(intervals: number[], period = 1000 / 60): boolean {
  return intervals.length >= 4 && intervals.filter(ms => ms > period * 1.65).length > intervals.length / 4
}

export class FrameBudget {
  private periods: number[] = []
  private slow = 0
  private stable = 0
  private changedAt = -Infinity
  pressure = 0

  record(intervals: number[], now: number) {
    if (intervals.length < 4) return false
    const sorted = [...intervals].sort((a, b) => a - b)
    const typical = sorted[Math.floor(sorted.length / 5)]!
    this.periods.push(Math.max(1000 / 240, Math.min(1000 / 60, typical)))
    if (this.periods.length > 8) this.periods.shift()
    const slow = slowSample(intervals, Math.min(...this.periods))
    this.slow = slow ? this.slow + 1 : 0
    this.stable = slow ? 0 : this.stable + 1
    if (this.slow >= 2 && this.pressure < 2) this.pressure++
    else if (this.stable >= 5 && this.pressure && now - this.changedAt >= 3000) this.pressure--
    else return false
    this.changedAt = now
    this.stable = this.slow = 0
    return true
  }
}
