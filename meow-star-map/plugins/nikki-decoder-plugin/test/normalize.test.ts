import { describe, expect, it } from 'vitest'
import { normalizeShareCodeText } from '../src/share/normalize'

describe('normalizeShareCodeText', () => {
  it('纯码原样作为首个候选（正常）', () => {
    const result = normalizeShareCodeText('AbCdEf123456+/=')
    expect(result.candidates[0]).toBe('AbCdEf123456+/=')
    expect(result.inputLength).toBe(15)
    expect(result.truncated).toBe(false)
  })

  it('首尾空白、引号、书名式括号被剥离（正常）', () => {
    for (const raw of ['  "AbCd123456"  ', '「AbCd123456」', "'AbCd123456'", '(AbCd123456)']) {
      const result = normalizeShareCodeText(raw)
      expect(result.candidates).toContain('AbCd123456')
    }
    const bracket = normalizeShareCodeText('【AbCd123456】')
    expect(bracket.candidates).toContain('AbCd123456')
  })

  it('零宽字符、全角空格、CRLF 归一（边界）', () => {
    const result = normalizeShareCodeText('Ab\u200BCd\uFEFF123456\u3000 ')
    expect(result.candidates[0]).toBe('AbCd123456')
    const multiline = normalizeShareCodeText('第一行说明\r\n  AbCd123456  \r\n第三行')
    expect(multiline.candidates).toContain('AbCd123456')
  })

  it('多行文本夹带码 / 单行说明文字夹带 token（边界）', () => {
    const result = normalizeShareCodeText('我的搭配码：AbCd123456+/= 快来复制')
    expect(result.candidates).toContain('AbCd123456+/=')
    const withSpace = normalizeShareCodeText('AbCd 123456')
    expect(withSpace.candidates).toContain('AbCd123456')
  })

  it('空串 / 仅空白 / 仅零宽字符 → 无候选（边界）', () => {
    expect(normalizeShareCodeText('').candidates).toEqual([])
    expect(normalizeShareCodeText('   \n\t ').candidates).toEqual([])
    expect(normalizeShareCodeText('\u200B\uFEFF').candidates).toEqual([])
  })

  it('超长候选被丢弃并标记 truncated；候选数量封顶 64（边界）', () => {
    const long = normalizeShareCodeText('A'.repeat(5000))
    expect(long.candidates).toEqual([])
    expect(long.truncated).toBe(true)

    const manyLines = Array.from({ length: 100 }, (_, i) => `CodeToken${String(i).padStart(4, '0')}`).join('\n')
    const many = normalizeShareCodeText(manyLines)
    expect(many.candidates.length).toBeLessThanOrEqual(64)
    expect(many.truncated).toBe(true)
  })

  it('重复候选去重保序；随机字符不抛错（异常）', () => {
    const dup = normalizeShareCodeText('AbCd123456\n\nAbCd123456\n"AbCd123456"')
    expect(dup.candidates.filter((v) => v === 'AbCd123456')).toHaveLength(1)
    expect(() => normalizeShareCodeText('🙂🙂🙂 !!! ???')).not.toThrow()
    expect(Array.isArray(normalizeShareCodeText('🙂🙂🙂 !!! ???').candidates)).toBe(true)
  })
})