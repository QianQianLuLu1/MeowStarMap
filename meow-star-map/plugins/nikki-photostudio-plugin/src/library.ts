import type { PluginContext } from './shared'
import {
  ALL_PRESETS,
  DEFAULT_CAPTION_FIELDS,
  DEFAULT_EDIT,
  type CaptionField,
  type FrameOptions,
  type FrameStyle,
  type PhotoEdit
} from './photo-edit'
import { EFFECT_TYPES, newEffect, MAX_EFFECTS, type EffectLayer } from './photo-effects'

export type TemplateKind = 'tone' | 'frame' | 'effects' | 'workbench'

export interface LibraryTemplate {
  id: string
  name: string
  kind: TemplateKind
  builtin?: boolean
  favorite?: boolean
  params: Record<string, unknown>
}

export interface WorkbenchTemplateParams {
  layoutId?: string
  gap?: number
  padding?: number
  radius?: number
  background?: string
  templateKind?: 'template' | 'info'
  templateId?: string
  infoStyle?: 'frame' | 'watermark' | 'polaroid'
  infoTheme?: 'light' | 'dark'
  show?: { date: boolean; location: boolean; camera: boolean; device: boolean; weather: boolean }
  cameraParts?: Record<string, boolean>
  watermarks?: Array<Record<string, unknown>>
}

export const TEMPLATE_KIND_LABELS: Record<TemplateKind, string> = {
  tone: '调色',
  frame: '边框',
  effects: '特效',
  workbench: '拼图 / 信息卡'
}

const TEMPLATES_KEY = 'library.templates.v1'
const FAVORITE_FILTERS_KEY = 'library.favoriteFilters.v1'

const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

const TONE_FIELDS = [
  'exposure',
  'contrast',
  'saturation',
  'temperature',
  'sharpen',
  'denoise',
  'preset',
  'presetStrength',
  'hsl',
  'curves'
] as const

export function makeToneParams(edit: PhotoEdit): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  for (const key of TONE_FIELDS) params[key] = structuredClone(edit[key])
  return params
}

export function applyToneParams(edit: PhotoEdit, params: Record<string, unknown>): Partial<PhotoEdit> {
  const next: Partial<PhotoEdit> = {}
  if (typeof params.preset === 'string') next.preset = params.preset
  if (typeof params.presetStrength === 'number') next.presetStrength = params.presetStrength
  for (const key of ['exposure', 'contrast', 'saturation', 'temperature', 'sharpen', 'denoise'] as const) {
    if (typeof params[key] === 'number') next[key] = params[key] as number
  }
  if (params.hsl && typeof params.hsl === 'object') next.hsl = structuredClone(params.hsl as PhotoEdit['hsl'])
  if (params.curves && typeof params.curves === 'object') {
    next.curves = structuredClone(params.curves as PhotoEdit['curves'])
  }
  void edit
  return next
}

export function makeFrameParams(edit: PhotoEdit): Record<string, unknown> {
  return structuredClone({
    frame: edit.frame,
    frameWidth: edit.frameWidth,
    frameColor: edit.frameColor,
    frameOptions: edit.frameOptions,
    captionFields: edit.captionFields,
    outline: edit.outline,
    outlineColor: edit.outlineColor
  })
}

export function applyFrameParams(params: Record<string, unknown>): Partial<PhotoEdit> {
  const next: Partial<PhotoEdit> = {}
  const frame = params.frame
  if (frame === 'none' || frame === 'solid' || frame === 'glass' || frame === 'card') {
    next.frame = frame as FrameStyle
  }
  if (typeof params.frameWidth === 'number') next.frameWidth = Math.max(0, Math.min(30, params.frameWidth))
  if (typeof params.frameColor === 'string' && /^#[0-9a-f]{6}$/i.test(params.frameColor)) {
    next.frameColor = params.frameColor
  }
  if (params.frameOptions && typeof params.frameOptions === 'object') {
    next.frameOptions = structuredClone(params.frameOptions as FrameOptions)
  }
  if (Array.isArray(params.captionFields)) {
    next.captionFields = params.captionFields.filter((field): field is CaptionField =>
      ['date', 'place', 'camera', 'device', 'weather', 'filter', 'light'].includes(String(field))
    )
  }
  if (typeof params.outline === 'number') next.outline = Math.max(0, Math.min(30, params.outline))
  if (typeof params.outlineColor === 'string' && /^#[0-9a-f]{6}$/i.test(params.outlineColor)) {
    next.outlineColor = params.outlineColor
  }
  return next
}

export function makeEffectsParams(edit: PhotoEdit): Record<string, unknown> {
  return { effects: structuredClone(edit.effects).slice(0, MAX_EFFECTS) }
}

export function applyEffectsParams(params: Record<string, unknown>): Partial<PhotoEdit> {
  if (!Array.isArray(params.effects)) return {}
  const effects = params.effects
    .filter((item): item is EffectLayer => Boolean(item && typeof item === 'object' && typeof (item as EffectLayer).type === 'string' && Object.hasOwn(EFFECT_TYPES, (item as EffectLayer).type)))
    .slice(0, MAX_EFFECTS)
    .map((item) => ({ ...item, start: 0, end: null }))
  return { effects }
}

export function builtinTemplates(): LibraryTemplate[] {
  const rows: LibraryTemplate[] = []
  for (const [id, name] of ALL_PRESETS) {
    if (id === 'none') continue
    rows.push({
      id: `builtin:tone:${id}`,
      name,
      kind: 'tone',
      builtin: true,
      params: { ...makeToneParams(DEFAULT_EDIT), preset: id, presetStrength: 100 }
    })
  }
  const frameRows: Array<[string, string, Partial<PhotoEdit>]> = [
    ['solid', '白色画框', { frame: 'solid', frameColor: '#ffffff', frameWidth: 6 }],
    ['glass', '磨砂边框', { frame: 'glass', frameColor: '#ffffff', frameWidth: 6 }],
    ['card', '照片信息卡', { frame: 'card', frameColor: '#ffffff', frameWidth: 6, captionFields: DEFAULT_CAPTION_FIELDS }]
  ]
  for (const [id, name, partial] of frameRows) {
    const base: PhotoEdit = { ...DEFAULT_EDIT, ...partial }
    rows.push({
      id: `builtin:frame:${id}`,
      name,
      kind: 'frame',
      builtin: true,
      params: makeFrameParams(base)
    })
  }
  for (const [type, [name]] of Object.entries(EFFECT_TYPES)) {
    rows.push({
      id: `builtin:effects:${type}`,
      name,
      kind: 'effects',
      builtin: true,
      params: { effects: [newEffect(type)] }
    })
  }
  return rows
}

export async function loadTemplates(ctx: PluginContext): Promise<LibraryTemplate[]> {
  const raw = await ctx.storage.get<unknown>(TEMPLATES_KEY)
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is LibraryTemplate => {
    if (!item || typeof item !== 'object') return false
    const row = item as Partial<LibraryTemplate>
    return (
      typeof row.id === 'string' &&
      typeof row.name === 'string' &&
      typeof row.kind === 'string' &&
      ['tone', 'frame', 'effects', 'workbench'].includes(row.kind) &&
      Boolean(row.params && typeof row.params === 'object')
    )
  })
}

export async function saveTemplates(ctx: PluginContext, rows: LibraryTemplate[]): Promise<void> {
  await ctx.storage.set(TEMPLATES_KEY, rows)
}

export function createTemplate(
  kind: TemplateKind,
  name: string,
  params: Record<string, unknown>
): LibraryTemplate {
  return {
    id: uid(),
    name: name.trim().slice(0, 48) || TEMPLATE_KIND_LABELS[kind],
    kind,
    params: structuredClone(params)
  }
}

export function portableTemplate(item: LibraryTemplate): Record<string, unknown> {
  const params = structuredClone(item.params)
  if (item.kind === 'workbench' && Array.isArray(params.watermarks)) {
    params.watermarks = (params.watermarks as Array<Record<string, unknown>>).map((mark) =>
      mark.kind === 'image' ? { ...mark, src: undefined } : mark
    )
  }
  return {
    type: 'msm.photostudio.template',
    version: 1,
    name: item.name,
    kind: item.kind,
    params
  }
}

export function parseTemplateText(text: string): LibraryTemplate[] {
  if (text.length > 2 * 1024 * 1024) throw new Error('模板文件不能超过 2 MiB')
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('模板文件不是有效的 JSON')
  }
  const rows = Array.isArray(data) ? data : [data]
  const result: LibraryTemplate[] = []
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') throw new Error('模板格式无效')
    const row = raw as Record<string, unknown>
    if (row.type !== 'msm.photostudio.template' || row.version !== 1) throw new Error('不是喵星图大喵相机工坊模板')
    const kind = row.kind
    const name = row.name
    const params = row.params
    if (!['tone', 'frame', 'effects', 'workbench'].includes(String(kind))) throw new Error('未知模板类型')
    if (typeof name !== 'string' || !name.trim() || name.length > 48) throw new Error('模板名称无效')
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('模板参数无效')
    result.push(createTemplate(kind as TemplateKind, name, params as Record<string, unknown>))
  }
  return result
}

export async function loadFavoriteFilters(ctx: PluginContext): Promise<string[]> {
  const raw = await ctx.storage.get<unknown>(FAVORITE_FILTERS_KEY)
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
}

export async function saveFavoriteFilters(ctx: PluginContext, ids: string[]): Promise<void> {
  await ctx.storage.set(FAVORITE_FILTERS_KEY, [...new Set(ids)])
}
