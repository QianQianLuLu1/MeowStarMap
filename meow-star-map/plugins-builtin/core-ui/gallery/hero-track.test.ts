import { describe, expect, it } from 'vitest'
import { heroDuration, retargetHero } from './HeroCarousel'

const slide = (key: string) => ({ key, kind: 'image' as const, src: key, poster: key })
const a = slide('A')
const b = slide('B')
const c = slide('C')
const d = slide('D')
const initial = { slides: [a], start: 0, end: 0 }

describe('首页轮播连续切换', () => {
  it('手动切图立即响应，反向只走剩余距离，自动播放保留原有节奏', () => {
    expect(heroDuration(false, 1)).toBe(3000)
    expect(heroDuration(true, 1)).toBe(420)
    expect(heroDuration(true, -0.25)).toBe(210)
    expect(heroDuration(true, 1.9)).toBeLessThanOrEqual(480)
  })

  it('中途返回时从已呈现位置逆向滑回', () => {
    const next = retargetHero(initial, 1, b)
    const back = retargetHero(next, 0.4, a)
    expect(back).toEqual({ slides: [a, b], start: 0.4, end: 0 })
    expect(retargetHero(back, 0.5, b)).toEqual({ slides: [a, b], start: 0.2, end: 1 })
  })

  it('手动选择前一张向右滑，未停稳再向前仍保留当前两块画面', () => {
    const back = retargetHero({ slides: [c], start: 0, end: 0 }, 1, b, -1)
    expect(back).toEqual({ slides: [b, c], start: 1, end: 0 })
    const earlier = retargetHero(back, 0.25, a, -1)
    expect(earlier).toEqual({ slides: [a, b, c], start: 1.75, end: 0 })
    expect(retargetHero(earlier, 0, c)).toEqual({ slides: [b, c], start: .75, end: 1 })
  })

  it('仅保留当前屏幕上可见的两块和最新目标', () => {
    const next = retargetHero(initial, 1, b)
    const third = retargetHero(next, 0.5, c)
    expect(third).toEqual({ slides: [a, b, c], start: 0.5, end: 2 })
    expect(retargetHero(third, 0.25, d)).toEqual({ slides: [a, b, d], start: 0.875, end: 2 })
    expect(retargetHero(third, 0.5, d)).toEqual({ slides: [b, c, d], start: 0.25, end: 2 })
  })

  it('同帧改目标、完成后重定向都不复用离屏旧图', () => {
    const next = retargetHero(initial, 1, b)
    expect(retargetHero(next, 0, a)).toEqual(initial)
    expect(retargetHero(next, 0, c)).toEqual({ slides: [a, c], start: 0, end: 1 })
    expect(retargetHero(next, 1, c)).toEqual({ slides: [b, c], start: 0, end: 1 })
  })
})
