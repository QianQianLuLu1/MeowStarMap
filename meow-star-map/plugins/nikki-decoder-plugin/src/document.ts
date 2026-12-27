import { convertJson } from './dll'

export type Document = Record<string, unknown>

export function isObject(input: unknown): input is Document {
  return !!input && typeof input === 'object' && !Array.isArray(input)
}

export function property(input: unknown, ...keys: string[]): unknown {
  if (!isObject(input)) return undefined
  for (const key of keys) {
    if (Object.hasOwn(input, key)) return input[key]
  }
  return undefined
}

// The game's [:id:value,...] maps may contain arrays, more maps or quoted brackets.
export function normalizeIdMaps(source: string): string {
  if (!/\[\s*:/.test(source)) return source
  const stack: string[] = []
  const chunks: string[] = []
  let i = 0
  let start = 0
  let key = false
  let quoted = false
  const flush = (to: number) => chunks.push(source.slice(start, to))
  while (i < source.length) {
    const c = source[i]
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
    } else if (key && !/\s/.test(c)) {
      if (c === ']' && source.slice(start, i).trim() === '' && chunks.at(-1) === '{') {
        chunks.push('}')
        stack.pop()
        start = ++i
        key = false
        continue
      }
      const match = /^(?:"(-?\d+)"|(-?\d+))\s*:/.exec(source.slice(i, i + 80))
      if (!match) return source
      chunks.push('"' + (match[1] ?? match[2]) + '":')
      start = i += match[0].length
      key = false
      continue
    } else if (c === '"') quoted = true
    else if (c === '[' || c === '{') {
      if (stack.length >= 96) return source
      let p = i + 1
      while (p < source.length && /\s/.test(source[p])) p++
      if (c === '[' && source[p] === ':') {
        flush(i)
        chunks.push('{')
        stack.push(':')
        start = p + 1
        i = p
        key = true
      } else stack.push(c)
    } else if (c === ',' && stack.at(-1) === ':') {
      flush(i + 1)
      start = i + 1
      key = true
    } else if (c === ']' || c === '}') {
      if (stack.pop() === ':') {
        if (c !== ']') return source
        flush(i)
        chunks.push('}')
        start = i + 1
      }
    }
    i++
  }
  if (stack.length || quoted || key) return source
  flush(i)
  return chunks.join('')
}

export function parseDocument(input: string): unknown {
  const source = input.replace(/[\s\0]+$/, '').trim()
  if (/\[\s*:|\d{16,}/.test(source)) {
    const native = convertJson<unknown>('document', source)
    if (native !== null) return native
  }
  try {
    return JSON.parse(
      normalizeIdMaps(source),
      (_key: string, value: unknown, ctx?: { source?: string }) =>
        typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
          ? (ctx?.source ?? null)
          : value
    ) as unknown
  } catch {
    return null
  }
}

export function decodeBase64(data: unknown, maxBytes: number): Buffer | null {
  if (
    typeof data !== 'string' ||
    data.length > Math.ceil(maxBytes / 3) * 4 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)
  )
    return null
  const bytes = Buffer.from(data, 'base64')
  return bytes.length <= maxBytes && bytes.toString('base64') === data ? bytes : null
}
