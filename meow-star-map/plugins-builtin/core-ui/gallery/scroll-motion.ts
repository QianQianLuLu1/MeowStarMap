import { inertia } from 'motion'

// 触控板和高精度滚轮可能自带惯性。只平滑独立的大步长垂直滚轮事件。
export function isWheelStep(delta: number, unit: number, horizontal: number) {
  if (horizontal || !Number.isFinite(delta) || !delta) return false
  return unit !== 0 || (Number.isInteger(delta) && Math.abs(delta) >= 60)
}

export function scrollImpulse(position: number, previous: number, distance: number, max: number) {
  const base = Math.sign(previous - position) === Math.sign(distance) ? previous : position
  const target = Math.min(max, Math.max(0, base + distance))
  const curve = inertia({
    keyframes: [position], velocity: target - position, power: 1,
    timeConstant: 82, restDelta: 0.45
  })
  return { target, curve }
}
