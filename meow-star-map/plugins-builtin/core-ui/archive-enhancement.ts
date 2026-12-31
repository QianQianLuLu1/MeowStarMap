// @core-change: 工作台消费暖暖档案插件返回的增强数据，插件缺失或失败时静默隐藏。
import { invoke } from '@shared/plugin-sdk'

export const ARCHIVE_PLUGIN = 'meowstarmap.archive'

const MAX_METRICS = 12
const MAX_HIGHLIGHTS = 8

export interface ArchiveMetric {
  key: string
  label: string
  value: string
  unit?: string
}

export interface ArchiveHighlight {
  label: string
  value: string
  count?: number
  unit?: string
}

export interface ArchiveSummary {
  schemaVersion: 1
  loggedIn: true
  uid: string | null
  title: string | null
  level: number | null
  syncedAt: string
  stale: boolean
  metrics: ArchiveMetric[]
  highlights: ArchiveHighlight[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength)
}

function parseMetric(value: unknown, index: number): ArchiveMetric | null {
  if (!isRecord(value)) return null
  const label = cleanText(value.label, 24)
  const metricValue = cleanText(value.value, 32)
  if (!label || !metricValue) return null
  const rawKey = cleanText(value.key, 64)
  const key = /^[a-zA-Z0-9._-]+$/.test(rawKey) ? rawKey : `metric-${index}`
  const unit = cleanText(value.unit, 8)
  return { key, label, value: metricValue, ...(unit ? { unit } : {}) }
}

function parseHighlight(value: unknown): ArchiveHighlight | null {
  if (!isRecord(value)) return null
  const label = cleanText(value.label, 24)
  const text = cleanText(value.value, 40)
  if (!label || !text) return null
  const count =
    typeof value.count === 'number' && Number.isFinite(value.count) && value.count >= 0
      ? Math.trunc(value.count)
      : undefined
  const unit = cleanText(value.unit, 4)
  return { label, value: text, ...(count !== undefined ? { count } : {}), ...(unit ? { unit } : {}) }
}

export function parseArchiveSummary(value: unknown): ArchiveSummary | null {
  if (!isRecord(value) || value.loggedIn !== true || value.schemaVersion !== 1) return null
  const syncedAt = cleanText(value.syncedAt, 64)
  if (!syncedAt || Number.isNaN(Date.parse(syncedAt))) return null
  const uid = cleanText(value.uid, 64) || null
  const title = cleanText(value.title, 40) || null
  const level =
    typeof value.level === 'number' && Number.isFinite(value.level) && value.level >= 0
      ? Math.trunc(value.level)
      : null
  const metrics = Array.isArray(value.metrics)
    ? value.metrics
        .slice(0, MAX_METRICS)
        .map((item, index) => parseMetric(item, index))
        .filter((item): item is ArchiveMetric => item !== null)
    : []
  if (metrics.length === 0) return null
  const highlights = Array.isArray(value.highlights)
    ? value.highlights
        .slice(0, MAX_HIGHLIGHTS)
        .map(parseHighlight)
        .filter((item): item is ArchiveHighlight => item !== null)
    : []
  return {
    schemaVersion: 1,
    loggedIn: true,
    uid,
    title,
    level,
    syncedAt,
    stale: value.stale === true,
    metrics,
    highlights
  }
}

export async function loadArchiveSummary(options: {
  refresh?: boolean
  uid?: string
} = {}): Promise<ArchiveSummary | null> {
  try {
    const { value } = await invoke('plugins:handler-call', {
      plugin: ARCHIVE_PLUGIN,
      name: options.refresh ? 'refresh' : 'summary',
      ...(options.uid ? { payload: { uid: options.uid } } : {})
    })
    return parseArchiveSummary(value)
  } catch {
    // 插件未安装、禁用或查询失败都不影响宿主工作台
    return null
  }
}
