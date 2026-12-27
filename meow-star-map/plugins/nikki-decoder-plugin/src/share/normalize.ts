import { LIMITS } from '../contract'

export interface NormalizeResult {
  candidates: string[]
  inputLength: number
  truncated: boolean
}

const WRAPPER_PAIRS: Array<[string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
  ['『', '』'],
  ['[', ']'],
  ['(', ')'],
  ['（', '）'],
  ['【', '】'],
  ['<', '>']
]

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
const TOKEN_PATTERN = /[A-Za-z0-9+/=_-]{8,}#?/g

function stripOneWrapperLayer(text: string): string {
  const trimmed = text.trim()
  for (const [open, close] of WRAPPER_PAIRS) {
    if (
      trimmed.length > open.length + close.length &&
      trimmed.startsWith(open) &&
      trimmed.endsWith(close)
    ) {
      return trimmed.slice(open.length, trimmed.length - close.length).trim()
    }
  }
  return trimmed
}

function sanitize(input: string): string {
  return input
    .normalize('NFKC')
    .replace(ZERO_WIDTH, '')
    .replace(/\u00A0|\u3000/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .trim()
}

/**
 * 分享码识别前的规范化（纯函数，不判定类型，不触 DLL）。
 * 产出有序候选，最终由 DLL 本地解析是否接受决定 normalized；不在这里臆造码。
 */
export function normalizeShareCodeText(text: string): NormalizeResult {
  const inputLength = text.length
  const cleaned = sanitize(text)
  if (!cleaned) return { candidates: [], inputLength, truncated: false }

  let truncated = false
  const ordered: string[] = []
  const add = (value: string): void => {
    const trimmed = value.trim()
    if (!trimmed) return
    if (trimmed.length > LIMITS.maxCandidateLength) {
      truncated = true
      return
    }
    if (ordered.length >= LIMITS.maxCandidates) {
      truncated = true
      return
    }
    if (!ordered.includes(trimmed)) ordered.push(trimmed)
  }

  add(cleaned)
  add(stripOneWrapperLayer(cleaned))

  for (const rawLine of cleaned.split('\n')) {
    const line = stripOneWrapperLayer(rawLine)
    if (!line) continue
    add(line)
    if (/\s/.test(line)) {
      const compact = line.replace(/\s+/g, '')
      add(compact)
    }
    // 行内夹带说明文字时，提取类码 token 作为候选
    const tokens = line.match(TOKEN_PATTERN) ?? []
    for (const token of tokens) add(token)
  }

  if (/\s/.test(cleaned)) add(cleaned.replace(/\s+/g, ''))

  if (ordered.length > LIMITS.maxCandidates) {
    truncated = true
  }
  return {
    candidates: ordered.slice(0, LIMITS.maxCandidates),
    inputLength,
    truncated
  }
}
