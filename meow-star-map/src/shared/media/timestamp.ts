/**
 * 时间列统一口径：库内一律存带 `Z` 的 ISO 字符串，渲染层 `new Date()` 才能按正确时区解析。
 *
 * 旧版用 `datetime('now')` 写入（UTC 但**不带时区标记**），渲染层按本地解析，
 * 显示值偏差一个 UTC 偏移（本机早 8 小时）。加法式迁移不改写历史行，
 * 因此在读取处把无标记串按 UTC 归一，行为与旧版写入语义一致。
 */
const NAIVE_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/

export function nowIso(): string {
  return new Date().toISOString()
}

/** 数据库时间列 → ISO；无时区标记的旧版串按 UTC 补齐 `Z`，其余原样返回 */
export function toIso(raw: string): string
export function toIso(raw: string | null | undefined): string | null
export function toIso(raw: string | null | undefined): string | null {
  if (!raw) return null
  const matched = NAIVE_TIMESTAMP.exec(raw.trim())
  return matched ? `${matched[1]}T${matched[2]}${matched[3] ?? ''}Z` : raw
}
