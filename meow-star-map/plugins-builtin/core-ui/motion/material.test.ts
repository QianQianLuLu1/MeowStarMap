import { describe, expect, it } from 'vitest'
import { contactPoint, parseMaterial } from './material'

describe('高级材质偏好', () => {
  it('按缩放后的可见尺寸定位，边缘触点不会越界，隐藏控件不发光', () => {
    const box = { left: 80, top: 30, width: 160, height: 40 }
    expect(contactPoint(box, 120, 60)).toEqual({ x: 25, y: 75 })
    expect(contactPoint(box, 75, 71)).toEqual({ x: 0, y: 100 })
    expect(contactPoint({ ...box, width: 0 }, 90, 35)).toBeNull()
  })

  it('首次使用自然档并开启光感，损坏或旧数据不影响可用字段', () => {
    for (const raw of [null, 'not-json', 'null', '{"level":"unknown","light":1}']) {
      expect(parseMaterial(raw)).toEqual({ level: 'natural', light: true })
    }
    expect(parseMaterial('{"level":"soft","light":false}')).toEqual({ level: 'soft', light: false })
    expect(parseMaterial('{"level":"real"}')).toEqual({ level: 'real', light: true })
    expect(parseMaterial('{"level":false,"light":false}')).toEqual({ level: 'natural', light: false })
  })
})
