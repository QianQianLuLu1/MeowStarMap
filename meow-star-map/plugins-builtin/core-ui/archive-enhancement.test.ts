import { describe, expect, it } from 'vitest'
import { parseArchiveSummary } from './archive-enhancement'

const valid = {
  schemaVersion: 1,
  loggedIn: true,
  uid: '10086',
  title: '云间拾歌的旅人',
  level: 98,
  syncedAt: '2026-12-31T08:00:00.000Z',
  metrics: [
    { key: 'loginDays', label: '登录天数', value: '411', unit: '天' },
    { key: 'fiveStar', label: '五星', value: '243', unit: '次' }
  ],
  highlights: [{ label: '采集最多的植物', value: '小绵菊', count: 721, unit: '次' }]
}

describe('parseArchiveSummary', () => {
  it('解析插件增强数据并保留合法字段', () => {
    expect(parseArchiveSummary(valid)).toEqual({ ...valid, stale: false })
  })

  it('过滤非法指标与控制字符', () => {
    const parsed = parseArchiveSummary({
      ...valid,
      metrics: [
        { key: 'a b', label: '  登录\u0000天数 ', value: ' 411 ', unit: ' 天 ' },
        { label: '', value: '1' },
        { label: '无值' }
      ],
      highlights: [
        { label: '植物', value: '小绵菊', count: 721.9, unit: ' 次 ' },
        { label: '无效', value: '', count: 1 },
        { label: '坏计数', value: '鱼', count: -1 }
      ]
    })
    expect(parsed?.metrics).toEqual([
      { key: 'metric-0', label: '登录 天数', value: '411', unit: '天' }
    ])
    expect(parsed?.highlights).toEqual([
      { label: '植物', value: '小绵菊', count: 721, unit: '次' },
      { label: '坏计数', value: '鱼' }
    ])
  })

  it('拒绝未登录、错误版本或无有效指标的数据', () => {
    expect(parseArchiveSummary({ ...valid, loggedIn: false })).toBeNull()
    expect(parseArchiveSummary({ ...valid, schemaVersion: 2 })).toBeNull()
    expect(parseArchiveSummary({ ...valid, syncedAt: 'bad' })).toBeNull()
    expect(parseArchiveSummary({ ...valid, metrics: [] })).toBeNull()
    expect(parseArchiveSummary(null)).toBeNull()
  })
})
