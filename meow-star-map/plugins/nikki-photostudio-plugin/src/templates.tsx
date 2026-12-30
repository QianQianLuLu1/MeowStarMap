import {
  ellipsis,
  formatDate,
  sourceHeight,
  sourceWidth,
  type DecodedPhoto,
  type MediaFile,
  type PhotoExif,
  type PhotoSource
} from './shared'
import { renderPolaroid, drawPaw } from './infocard'
import { GAME_TEMPLATES, renderGameCard, type GameCaption } from './game-templates'

type Aspect = 'landscape' | 'portrait' | 'square'

const ASPECT_LABEL: Record<Aspect, string> = {
  portrait: '竖幅',
  landscape: '横幅',
  square: '方图'
}

const ALBUM_LABEL: Record<string, string> = {
  screenshot: '游戏截图',
  nikkiphotos_highquality: '高质量照片',
  nikkiphotos_lowquality: '低质量照片',
  videos: '游戏视频',
  magazinephotos: '杂志照',
  clockinphoto: '打卡照',
  cloudphotos: '云照片',
  cloudphotos_lowquality: '低质量云照片',
  collage: '拼图',
  highquality: '高质量拼图',
  lowquality: '低质量拼图',
  collagephoto: '拼图照片',
  customavatar: '自定义头像',
  customcard: '自定义名片',
  customhomeboardphoto: '主页照片',
  hometemplate: '主页模板',
  plantdyeing: '植物染色',
  diy: 'DIY',
  xsdkqrcode: '二维码',
  mallpic: '商城图',
  video: '外部视频',
  movies: '游戏视频资源',
  profilephoto: '个人照',
  posephoto: '姿势照',
  groupphoto: '合影',
  storyphoto: '故事照',
  landscapephoto: '风景照',
  selfiephoto: '自拍',
  autophoto: '自动拍照',
  photostudio: '摄影棚',
  photoframe: '相框照',
  adventurephoto: '冒险照',
  diaryphoto: '日记照',
  activityphoto: '活动照',
  festivalphoto: '节日照',
  missionphoto: '任务照',
  videoclip: '视频剪辑',
  custom: '自定义',
  unknown: '其他'
}

/** 页面内展示再补一档用户自建相册（custom:xxx）与原值回退 */
function albumLabelOf(key: string | undefined): string {
  if (!key) return ''
  if (key.startsWith('custom:')) return key.slice('custom:'.length)
  return ALBUM_LABEL[key] ?? key
}

interface TemplateRules {
  aspects?: Aspect[]
  albums?: string[]
  tags?: string[]
  mediaSources?: string[]
  /** [start, end]；跨零点时 start > end */
  hours?: [number, number]
  minRating?: number
  favorite?: boolean
  minWidth?: number
  minAgeDays?: number
  video?: boolean
}

interface TemplateFrame {
  background: string
  /** 边距（相对照片宽度） */
  pad: number
  /** 圆角（相对照片宽度） */
  radius: number
  color: string
  caption?: string
  /** 照片细边框颜色 */
  hairline?: string
}

export interface TemplateDef {
  id: string
  name: string
  tagline: string
  frame: TemplateFrame
  rules: TemplateRules
  /** 需要的照片张数（多格模板）；缺省为 1 */
  slots?: number
  /** 张数必须与所需张数完全一致才参与推荐与套用 */
  exactSlots?: boolean
  /** 模板分组（来自工坊的游戏摄影卡） */
  group?: string
  /** 使用 meow-editor 工坊移植的整页画布渲染（自带多格排版与题字） */
  game?: boolean
}

const TEMPLATES: TemplateDef[] = [
  {
    id: 'daylight',
    name: '晴日留白',
    group: '边框装饰',
    tagline: '奶油底色 + 大留白，适合明亮、竖幅的日常与穿搭',
    frame: { background: '#f7f3ec', pad: 0.075, radius: 0.03, color: '#4a463f' },
    rules: {
      aspects: ['portrait', 'square'],
      albums: ['selfiephoto', 'profilephoto', 'posephoto', 'nikkiphotos_highquality'],
      tags: ['白天', '自拍', '穿搭', '日常', '阳光'],
      hours: [7, 16],
      minWidth: 1200
    }
  },
  {
    id: 'golden',
    name: '暮色金边',
    group: '边框装饰',
    tagline: '暖金细边，适合黄昏与逆光场景',
    frame: {
      background: '#2a1e15',
      pad: 0.05,
      radius: 0.012,
      color: '#e6c894',
      caption: 'GOLDEN HOUR',
      hairline: '#c9a25f'
    },
    rules: {
      aspects: ['portrait', 'landscape'],
      albums: ['landscapephoto', 'activityphoto', 'festivalphoto'],
      tags: ['黄昏', '日落', '金色', '夕阳', '逆光'],
      hours: [16, 20]
    }
  },
  {
    id: 'night',
    name: '夜色黑卡',
    group: '边框装饰',
    tagline: '深色卡纸收边，适合夜景、灯光与暗调照片',
    frame: { background: '#0b0d12', pad: 0.055, radius: 0.025, color: '#eef1f7', caption: 'NIGHT' },
    rules: {
      aspects: ['landscape', 'portrait'],
      albums: ['screenshot', 'adventurephoto'],
      tags: ['夜景', '夜', '灯光', '月亮', '霓虹'],
      hours: [20, 6]
    }
  },
  {
    id: 'magazine',
    name: '杂志横版',
    group: '时尚杂志',
    tagline: '白色宽边 + 横向构图，适合高清横幅与杂志照',
    frame: { background: '#ffffff', pad: 0.095, radius: 0.004, color: '#151515', caption: 'MEOW MAGAZINE' },
    rules: {
      aspects: ['landscape'],
      albums: ['magazinephotos', 'photostudio', 'highquality'],
      minRating: 3,
      minWidth: 2000
    }
  },
  {
    id: 'polaroid',
    name: '拍立得',
    group: '边框装饰',
    tagline: '偏白卡纸与手写边距，适合合影、纪念与收藏',
    frame: { background: '#fffdf8', pad: 0.03, radius: 0.01, color: '#3b3b3b' },
    rules: {
      aspects: ['square', 'portrait'],
      albums: ['groupphoto', 'diaryphoto', 'storyphoto'],
      tags: ['纪念', '合影', '故事', '日记'],
      favorite: true
    }
  },
  {
    id: 'post',
    name: '社交动态',
    group: '社交卡片',
    tagline: '白色帖子卡 + 模糊底图，适合头像、自拍与分享',
    frame: { background: '#eef4ff', pad: 0.03, radius: 0.01, color: '#ff8fb3' },
    rules: {
      aspects: ['portrait', 'square'],
      albums: ['selfiephoto', 'profilephoto', 'posephoto', 'groupphoto'],
      tags: ['自拍', '穿搭', '合影', '纪念', '日常'],
      minWidth: 1200
    }
  },
  {
    id: 'story',
    name: '纸间三联',
    group: '多图拼排',
    tagline: '米色纸页 + 金色三联框，像手账一样串起三张照片',
    frame: { background: '#f5f0e7', pad: 0.04, radius: 0.004, color: '#b88a3e' },
    slots: 3,
    rules: {
      aspects: ['portrait', 'landscape', 'square'],
      albums: ['groupphoto', 'diaryphoto', 'storyphoto'],
      tags: ['故事', '日记', '纪念', '合影'],
      favorite: true
    }
  },
  {
    id: 'duo',
    name: '并肩画报',
    group: '多图拼排',
    tagline: '两张照片左右并排，暖纸留白，适合双人合影',
    frame: { background: '#f5efe4', pad: 0.05, radius: 0.006, color: '#b9a888' },
    slots: 2,
    rules: {
      aspects: ['portrait', 'landscape', 'square'],
      albums: ['groupphoto', 'posephoto', 'diaryphoto'],
      tags: ['合影', '双人', '纪念', '陪伴']
    }
  },
  {
    id: 'duoStack',
    name: '上下双联',
    group: '多图拼排',
    tagline: '上下两格纸页排版，适合前后对比与连续故事',
    frame: { background: '#efe8dc', pad: 0.05, radius: 0.006, color: '#b88a3e' },
    slots: 2,
    rules: {
      aspects: ['landscape', 'portrait', 'square'],
      albums: ['storyphoto', 'diaryphoto', 'activityphoto'],
      tags: ['故事', '对比', '日记', '连续']
    }
  },
  {
    id: 'viewfinder',
    name: '相机取景',
    group: '社交卡片',
    tagline: '暖暖相机取景框：取景框角、拍摄参数与爪印快门',
    frame: { background: '#f5c84a', pad: 0.03, radius: 0.02, color: '#fff7e0' },
    rules: {
      aspects: ['portrait', 'square'],
      albums: ['selfiephoto', 'posephoto', 'profilephoto', 'groupphoto'],
      tags: ['自拍', '穿搭', '日常'],
      minWidth: 900
    }
  },
  {
    id: 'ink',
    name: '墨迹相纸',
    group: '边框装饰',
    tagline: '深墨质感与毛边相纸，适合故事感与旧照片',
    frame: { background: '#d6e9f6', pad: 0.03, radius: 0.01, color: '#12232e' },
    rules: {
      aspects: ['portrait', 'landscape'],
      tags: ['故事', '回忆', '纪念'],
      minAgeDays: 90
    }
  },
  {
    id: 'cloud',
    name: '云朵相框',
    group: '边框装饰',
    tagline: '淡紫渐变与云朵星星边角，适合自拍与日常',
    frame: { background: '#e9e4ff', pad: 0.03, radius: 0.02, color: '#ffffff' },
    rules: {
      aspects: ['portrait', 'square'],
      albums: ['selfiephoto', 'profilephoto', 'posephoto'],
      tags: ['自拍', '穿搭', '日常', '阳光']
    }
  },
  {
    id: 'original',
    name: '游戏原画',
    group: '边框装饰',
    tagline: '暗色窄边突出画面，适合游戏截图与高清原片',
    frame: {
      background: '#0f1418',
      pad: 0.028,
      radius: 0.012,
      color: '#9fd4ff',
      hairline: 'rgba(159,212,255,.45)'
    },
    rules: {
      aspects: ['landscape', 'portrait'],
      albums: ['screenshot', 'nikkiphotos_highquality', 'nikkiphotos_lowquality', 'photostudio'],
      mediaSources: ['game'],
      minWidth: 1600
    }
  },
  {
    id: 'memo',
    name: '手帐便签',
    group: '社交卡片',
    tagline: '暖纸色便签边，适合旧照片与回忆向内容',
    frame: { background: '#fbf3df', pad: 0.065, radius: 0.008, color: '#6b5a3e', caption: 'MEMO' },
    rules: {
      tags: ['回忆', '纪念', '故事'],
      minAgeDays: 90
    }
  },
  {
    id: 'clip',
    name: '视频封面',
    group: '社交卡片',
    tagline: '播放器样式：居中播放键、标题与日期，可直接当视频封面',
    frame: { background: '#141414', pad: 0.035, radius: 0.02, color: '#f5f5f5', caption: '' },
    rules: { aspects: ['landscape', 'portrait'], minWidth: 1200 }
  },
  ...GAME_TEMPLATES.map((item): TemplateDef => ({
    id: item.id,
    name: item.name,
    tagline: item.tagline,
    frame: { background: '#0b0d12', pad: 0, radius: 0, color: '#ffffff' },
    rules: {},
    slots: item.slots,
    exactSlots: true,
    group: item.group,
    game: true
  }))
]

export function templateById(id: string): TemplateDef {
  return TEMPLATES.find((template) => template.id === id) ?? TEMPLATES[0]
}

export interface MediaLike {
  width: number | null
  height: number | null
  createdAt: string
  albumKey?: string
  mediaSource?: string
  rating?: number
  isFavorite?: boolean
  tags?: string[]
  fileType?: string
}

function aspectOfRatio(width: number, height: number): Aspect | 'unknown' {
  if (!width || !height) return 'unknown'
  const ratio = width / height
  if (ratio >= 1.15) return 'landscape'
  if (ratio <= 0.87) return 'portrait'
  return 'square'
}

function aspectOf(media: MediaLike | null | undefined): Aspect | 'unknown' {
  return aspectOfRatio(media?.width ?? 0, media?.height ?? 0)
}

function hourOfCreatedAt(media: MediaLike | null | undefined): number | null {
  const time = Date.parse(media?.createdAt ?? '')
  return Number.isNaN(time) ? null : new Date(time).getHours()
}

function ageDaysOf(media: MediaLike | null | undefined): number | null {
  const time = Date.parse(media?.createdAt ?? '')
  if (Number.isNaN(time)) return null
  return Math.max(0, Math.floor((Date.now() - time) / 864e5))
}

function inHourRange(hour: number | null, range: [number, number]): boolean {
  if (hour === null) return false
  const [start, end] = range
  return start <= end ? hour >= start && hour <= end : hour >= start || hour <= end
}

export interface TemplateMatch {
  template: TemplateDef
  score: number
  reasons: string[]
}

function scoreTemplate(
  template: TemplateDef,
  media: MediaLike | null | undefined,
  hourHint: number | null,
  count: number,
  canvas: { width: number; height: number } | null
): TemplateMatch | null {
  const slots = template.slots ?? 1
  if (slots > count) return null
  if (template.exactSlots && count !== slots) return null
  const rules = template.rules
  // 多图时决定观感的是拼图合成后的画布比例，而不是单张原图
  const aspect = canvas ? aspectOfRatio(canvas.width, canvas.height) : aspectOf(media)
  if (rules.aspects?.length && aspect !== 'unknown' && !rules.aspects.includes(aspect)) return null
  const hour = hourHint ?? hourOfCreatedAt(media)
  const ageDays = ageDaysOf(media)
  const tags = (media?.tags ?? []).map((tag) => String(tag).toLowerCase())
  const video = media?.fileType === 'video'
  let points = 0
  const reasons: Array<{ delta: number; reason: string }> = []
  const add = (delta: number, reason?: string): void => {
    points += delta
    if (reason) reasons.push({ delta, reason })
  }

  if (slots > 1) {
    if (count === slots) add(34, `张数匹配（${count} 张）`)
    else add(18, `将使用前 ${slots} 张照片`)
  }

  if (rules.video === true) {
    if (video) add(32, '视频素材')
    else add(-60)
  } else if (video) {
    add(-45)
  }
  if (rules.aspects?.length && aspect !== 'unknown') {
    if (rules.aspects.includes(aspect)) add(24, `构图匹配（${ASPECT_LABEL[aspect]}）`)
    else add(-16)
  }
  if (rules.albums?.length) {
    const hit = rules.albums.find((key) => key === media?.albumKey)
    if (hit) add(20, `相册匹配「${albumLabelOf(hit)}」`)
  }
  if (rules.mediaSources?.length && media?.mediaSource && rules.mediaSources.includes(media.mediaSource)) {
    add(14, '来源匹配')
  }
  if (rules.tags?.length && tags.length > 0) {
    const hits = tags.filter((tag) => rules.tags?.some((keyword) => tag.includes(keyword)))
    if (hits.length > 0) add(Math.min(24, hits.length * 12), `标签命中：${hits.slice(0, 2).join('、')}`)
  }
  if (rules.hours && inHourRange(hour, rules.hours)) {
    add(14, `时段 ${rules.hours[0]}:00–${rules.hours[1]}:00`)
  }
  if (typeof rules.minRating === 'number') {
    const rating = media?.rating ?? 0
    if (rating >= rules.minRating) add(10 + rating * 2, `评分 ${rating}★`)
    else add(-8)
  }
  if (rules.favorite && media?.isFavorite) add(10, '已收藏')
  if (typeof rules.minWidth === 'number') {
    const width = media?.width ?? 0
    if (width >= rules.minWidth) add(10, `高分辨率 ${width}px`)
    else add(-6)
  }
  if (typeof rules.minAgeDays === 'number' && ageDays !== null) {
    if (ageDays >= rules.minAgeDays) add(12, `旧照片（${Math.floor(ageDays / 30)} 个月前）`)
    else add(-4)
  }

  const score = Math.min(99, Math.max(5, Math.round(32 + points)))
  if (reasons.length === 0) {
    reasons.push({ delta: 0, reason: slots > 1 ? `多图排版（${slots} 张）` : '可直接套用' })
  }
  return {
    template,
    score,
    reasons: reasons
      .sort((a, b) => b.delta - a.delta)
      .slice(0, 2)
      .map((entry) => entry.reason)
  }
}

export function matchTemplates(
  media: MediaLike | null | undefined,
  hourHint: number | null = null,
  count = 1,
  canvas: { width: number; height: number } | null = null
): TemplateMatch[] {
  return TEMPLATES.map((template) => scoreTemplate(template, media, hourHint, count, canvas))
    .filter((match): match is TemplateMatch => match !== null)
    .sort((a, b) => b.score - a.score || a.template.id.localeCompare(b.template.id))
}

function drawPlayBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, size, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255,255,255,.92)'
  ctx.shadowColor = 'rgba(0,0,0,.25)'
  ctx.shadowBlur = size * 0.4
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.beginPath()
  ctx.moveTo(cx - size * 0.32, cy - size * 0.42)
  ctx.lineTo(cx + size * 0.5, cy)
  ctx.lineTo(cx - size * 0.32, cy + size * 0.42)
  ctx.closePath()
  ctx.fillStyle = '#181818'
  ctx.fill()
  ctx.restore()
}

/** 视频封面：播放器观感——暗底、居中播放键、底部标题与日期 */
function renderVideoCover(image: PhotoSource, file: MediaFile): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const photoW = Math.min(1800, Math.max(720, sourceWidth(image)))
  const photoH = Math.round((photoW * sourceHeight(image)) / sourceWidth(image))
  const pad = Math.round(photoW * 0.028)
  const radius = Math.round(photoW * 0.022)
  canvas.width = photoW + pad * 2
  canvas.height = photoH + pad * 2

  const backdrop = ctx.createLinearGradient(0, 0, canvas.width, canvas.height)
  backdrop.addColorStop(0, '#1a171d')
  backdrop.addColorStop(1, '#0a090c')
  ctx.fillStyle = backdrop
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(pad, pad, photoW, photoH, radius)
  ctx.clip()
  const scale = Math.max(photoW / sourceWidth(image), photoH / sourceHeight(image))
  const dw = sourceWidth(image) * scale
  const dh = sourceHeight(image) * scale
  ctx.drawImage(image, pad + (photoW - dw) / 2, pad + (photoH - dh) / 2, dw, dh)

  const shade = ctx.createLinearGradient(0, pad + photoH * 0.55, 0, pad + photoH)
  shade.addColorStop(0, 'rgba(0,0,0,0)')
  shade.addColorStop(1, 'rgba(0,0,0,.74)')
  ctx.fillStyle = shade
  ctx.fillRect(pad, pad + photoH * 0.55, photoW, photoH * 0.45)

  const topShade = ctx.createLinearGradient(0, pad, 0, pad + photoH * 0.24)
  topShade.addColorStop(0, 'rgba(0,0,0,.5)')
  topShade.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = topShade
  ctx.fillRect(pad, pad, photoW, photoH * 0.24)
  ctx.restore()

  drawPlayBadge(ctx, pad + photoW / 2, pad + photoH / 2, Math.round(photoW * 0.058))

  const margin = Math.round(photoW * 0.045)
  const fMeta = Math.max(14, Math.round(photoW * 0.016))
  const fTitle = Math.max(20, Math.round(photoW * 0.032))
  const fBrand = Math.max(12, Math.round(photoW * 0.015))
  const font = (weight: number, size: number): string =>
    `${weight} ${size}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`

  ctx.save()
  ctx.textBaseline = 'alphabetic'
  const brandY = pad + margin + Math.round(fBrand * 0.5)
  drawPaw(ctx, pad + margin + fBrand * 0.4, brandY - fBrand * 0.45, fBrand * 1.1, -0.25, 'rgba(255,255,255,.88)')
  ctx.fillStyle = 'rgba(255,255,255,.88)'
  ctx.font = font(600, fBrand)
  ctx.fillText('INFINITY NIKKI · 喵星图', pad + margin + fBrand * 1.4, brandY)

  const bottom = pad + photoH - margin
  ctx.fillStyle = 'rgba(255,255,255,.66)'
  ctx.font = font(400, fMeta)
  const meta = `${Math.round(sourceWidth(image))} × ${Math.round(sourceHeight(image))}`
  ctx.fillText(ellipsis(ctx, meta, photoW - margin * 2), pad + margin, bottom)

  const title = formatDate(file.createdAt) || file.fileName
  ctx.fillStyle = '#ffffff'
  ctx.font = font(700, fTitle)
  ctx.fillText(
    ellipsis(ctx, title, photoW - margin * 2),
    pad + margin,
    bottom - Math.round(fMeta * 1.7)
  )
  ctx.restore()
  return canvas
}

function drawHeart(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(cx, cy + size * 0.72)
  ctx.bezierCurveTo(cx - size * 1.1, cy - size * 0.05, cx - size * 0.62, cy - size * 0.85, cx, cy - size * 0.35)
  ctx.bezierCurveTo(cx + size * 0.62, cy - size * 0.85, cx + size * 1.1, cy - size * 0.05, cx, cy + size * 0.72)
  ctx.fill()
  ctx.restore()
}

/** 社交帖子卡：模糊照片铺底，白色帖子卡内是头像行 + 大图 + 粉色文案与标签 */
function renderPostCard(image: PhotoSource, file: MediaFile): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')

  const width = Math.min(1400, Math.max(780, sourceWidth(image)))
  const margin = Math.round(width * 0.038)
  const top = Math.round(width * 0.09)
  const sheetW = width - margin * 2
  const headerH = Math.round(width * 0.185)
  const photoH = Math.round(sheetW * 1.34)
  const capH = Math.round(width * 0.32)
  const sheetH = headerH + photoH + capH
  canvas.width = width
  canvas.height = sheetH + top * 2

  ctx.save()
  ctx.filter = `blur(${Math.round(width * 0.035)}px)`
  const cover = Math.max(width / sourceWidth(image), canvas.height / sourceHeight(image)) * 1.1
  const dw = sourceWidth(image) * cover
  const dh = sourceHeight(image) * cover
  ctx.drawImage(image, (width - dw) / 2, (canvas.height - dh) / 2, dw, dh)
  ctx.restore()
  ctx.fillStyle = 'rgba(245,248,255,.18)'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.save()
  ctx.shadowColor = 'rgba(40,60,110,.28)'
  ctx.shadowBlur = Math.round(width * 0.025)
  ctx.shadowOffsetY = Math.round(width * 0.008)
  ctx.beginPath()
  ctx.roundRect(margin, top, sheetW, sheetH, Math.round(width * 0.006))
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.restore()

  const pad = Math.round(width * 0.04)
  const avatar = Math.round(width * 0.095)
  const ax = margin + pad + avatar / 2
  const ay = top + headerH / 2
  const grad = ctx.createLinearGradient(ax - avatar / 2, ay - avatar / 2, ax + avatar / 2, ay + avatar / 2)
  grad.addColorStop(0, '#ffd0df')
  grad.addColorStop(1, '#b9c8ff')
  ctx.beginPath()
  ctx.arc(ax, ay, avatar / 2, 0, Math.PI * 2)
  ctx.fillStyle = grad
  ctx.fill()
  drawPaw(ctx, ax, ay + avatar * 0.02, avatar * 0.34, 0, 'rgba(255,255,255,.95)')

  const nameX = ax + avatar / 2 + Math.round(width * 0.028)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#8f9399'
  ctx.font = `600 ${Math.round(width * 0.032)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText('喵星图', nameX, ay + Math.round(width * 0.004))
  const date = formatDate(file.createdAt).slice(5, 10).replace('.', '-')
  if (date) {
    ctx.fillStyle = '#b7bac0'
    ctx.font = `400 ${Math.round(width * 0.021)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(date, nameX, ay + Math.round(width * 0.038))
  }

  const photoY = top + headerH
  const scale = Math.max(sheetW / sourceWidth(image), photoH / sourceHeight(image))
  const pw = sourceWidth(image) * scale
  const ph = sourceHeight(image) * scale
  ctx.save()
  ctx.beginPath()
  ctx.rect(margin, photoY, sheetW, photoH)
  ctx.clip()
  ctx.drawImage(image, margin + (sheetW - pw) / 2, photoY + (photoH - ph) / 2, pw, ph)
  ctx.restore()

  const capX = margin + pad
  const cap1Y = photoY + photoH + Math.round(width * 0.06)
  ctx.fillStyle = '#ff8fb3'
  ctx.font = `600 ${Math.round(width * 0.028)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText('Cute Sweetheart, Shining Debut!', capX, cap1Y)
  ctx.fillStyle = '#3aa6bf'
  ctx.font = `500 ${Math.round(width * 0.025)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText('#Nikki #Infinity Nikki', capX, cap1Y + Math.round(width * 0.048))

  drawHeart(
    ctx,
    margin + sheetW - pad - Math.round(width * 0.012),
    cap1Y - Math.round(width * 0.008),
    Math.round(width * 0.026),
    '#ff7fa8'
  )
  return canvas
}

function pickImage(images: PhotoSource[], index: number): PhotoSource {
  return images[index % images.length] ?? images[0]
}

function drawCoverIn(
  ctx: CanvasRenderingContext2D,
  image: PhotoSource,
  x: number,
  y: number,
  width: number,
  height: number,
  radius = 0
): void {
  const scale = Math.max(width / sourceWidth(image), height / sourceHeight(image))
  const dw = sourceWidth(image) * scale
  const dh = sourceHeight(image) * scale
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, radius)
  ctx.clip()
  ctx.drawImage(image, x + (width - dw) / 2, y + (height - dh) / 2, dw, dh)
  ctx.restore()
}

function drawDashedArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number
): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.setLineDash([width * 4.5, width * 3])
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.bezierCurveTo(
    x1 + (x2 - x1) * 0.18,
    y1 + (y2 - y1) * 0.8,
    x2 - (x2 - x1) * 0.4,
    y2 - (y2 - y1) * 0.2,
    x2,
    y2
  )
  ctx.stroke()
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - width * 4.5, y2 - width * 2.2)
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - width * 1.4, y2 - width * 5)
  ctx.stroke()
  ctx.restore()
}

function drawSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(cx, cy - size)
  ctx.quadraticCurveTo(cx + size * 0.22, cy - size * 0.22, cx + size, cy)
  ctx.quadraticCurveTo(cx + size * 0.22, cy + size * 0.22, cx, cy + size)
  ctx.quadraticCurveTo(cx - size * 0.22, cy + size * 0.22, cx - size, cy)
  ctx.quadraticCurveTo(cx - size * 0.22, cy - size * 0.22, cx, cy - size)
  ctx.fill()
  ctx.restore()
}

/** 纸间三联：米色纸页上三张描金横图，用虚线箭头串联 */
function renderStoryPage(images: PhotoSource[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const W = 1000
  const pad = Math.round(W * 0.075)
  const frameW = Math.round(W * 0.8)
  const frameH = Math.round(frameW * 0.52)
  const gap = Math.round(W * 0.135)
  const footer = Math.round(W * 0.11)
  const H = pad * 2 + frameH * 3 + gap * 2 + footer
  canvas.width = W
  canvas.height = H
  ctx.fillStyle = '#f5f0e7'
  ctx.fillRect(0, 0, W, H)

  let seed = 424242
  const rand = (): number => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }
  ctx.fillStyle = 'rgba(150,120,86,.05)'
  for (let i = 0; i < 900; i++) {
    ctx.fillRect(rand() * W, rand() * H, 2, 2)
  }

  const fx = Math.round((W - frameW) / 2)
  const gold = '#b88a3e'
  for (let i = 0; i < 3; i++) {
    const y = pad + i * (frameH + gap)
    ctx.fillStyle = '#fbf8f1'
    ctx.fillRect(fx, y, frameW, frameH)
    ctx.strokeStyle = gold
    ctx.lineWidth = Math.max(2, Math.round(W * 0.003))
    ctx.strokeRect(fx, y, frameW, frameH)
    ctx.strokeStyle = '#cfae72'
    ctx.lineWidth = Math.max(1, Math.round(W * 0.0012))
    const inset = Math.round(W * 0.008)
    ctx.strokeRect(fx + inset, y + inset, frameW - inset * 2, frameH - inset * 2)
    const photoInset = Math.round(W * 0.014)
    drawCoverIn(
      ctx,
      pickImage(images, i),
      fx + photoInset,
      y + photoInset,
      frameW - photoInset * 2,
      frameH - photoInset * 2,
      2
    )
  }

  for (let i = 0; i < 2; i++) {
    const y = pad + i * (frameH + gap) + frameH
    drawDashedArrow(
      ctx,
      fx + frameW * 0.2,
      y + gap * 0.22,
      fx + frameW * 0.86,
      y + gap * 0.86,
      '#8d9084',
      Math.max(1.5, W * 0.002)
    )
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#b9a888'
  ctx.font = `500 ${Math.round(W * 0.016)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  if ('letterSpacing' in ctx) {
    ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(W * 0.008)}px`
  }
  ctx.fillText('INFINITY NIKKI', W / 2, H - footer * 0.62)
  ctx.font = `400 ${Math.round(W * 0.013)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillStyle = '#c9bda6'
  ctx.fillText('喵星图 · PHOTO DIARY', W / 2, H - footer * 0.32)
  return canvas
}

const PAPER_FONT = (size: number): string =>
  `500 ${Math.round(size)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`

function paperTexture(ctx: CanvasRenderingContext2D, W: number, H: number, seed: number): void {
  let state = seed
  const rand = (): number => {
    state = (state * 9301 + 49297) % 233280
    return state / 233280
  }
  ctx.fillStyle = 'rgba(150,120,86,.05)'
  for (let i = 0; i < 1200; i++) ctx.fillRect(rand() * W, rand() * H, 2, 2)
}

/** 并肩画报：两张照片左右并排，白色相纸 + 暖纸底 */
function renderDuoPage(images: PhotoSource[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const W = 1400
  const pad = Math.round(W * 0.055)
  const gap = Math.round(W * 0.04)
  const cellW = Math.round((W - pad * 2 - gap) / 2)
  const cellH = Math.round(cellW * 1.34)
  const footer = Math.round(W * 0.06)
  const H = pad * 2 + cellH + footer
  canvas.width = W
  canvas.height = H
  ctx.fillStyle = '#f5efe4'
  ctx.fillRect(0, 0, W, H)
  paperTexture(ctx, W, H, 7331)

  const matte = Math.round(W * 0.012)
  for (let i = 0; i < 2; i++) {
    const x = pad + i * (cellW + gap) + Math.round(cellW * 0.02)
    const y = pad + (i === 0 ? 0 : Math.round(W * 0.014))
    const w = Math.round(cellW * 0.96)
    ctx.save()
    ctx.shadowColor = 'rgba(70,50,30,.18)'
    ctx.shadowBlur = Math.round(W * 0.014)
    ctx.shadowOffsetY = Math.round(W * 0.004)
    ctx.fillStyle = '#fffdf8'
    ctx.fillRect(x - matte, y - matte, w + matte * 2, cellH + matte * 2)
    ctx.restore()
    drawCoverIn(ctx, pickImage(images, i), x, y, w, cellH, 2)
    ctx.strokeStyle = 'rgba(184,138,62,.5)'
    ctx.lineWidth = Math.max(1.5, W * 0.0013)
    ctx.strokeRect(x - matte, y - matte, w + matte * 2, cellH + matte * 2)
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#b9a888'
  ctx.font = PAPER_FONT(W * 0.014)
  if ('letterSpacing' in ctx) {
    ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(W * 0.005)}px`
  }
  ctx.fillText('INFINITY NIKKI · 喵星图', W / 2, H - footer * 0.42)
  return canvas
}

/** 上下双联：上下两格 + 金色细框纸页 */
function renderDuoStack(images: PhotoSource[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const W = 1200
  const pad = Math.round(W * 0.06)
  const gap = Math.round(W * 0.035)
  const frameW = W - pad * 2
  const frameH = Math.round(frameW * 0.56)
  const footer = Math.round(W * 0.06)
  const H = pad * 2 + frameH * 2 + gap + footer
  canvas.width = W
  canvas.height = H
  ctx.fillStyle = '#efe8dc'
  ctx.fillRect(0, 0, W, H)
  paperTexture(ctx, W, H, 5150)

  const inset = Math.round(W * 0.008)
  const photoInset = Math.round(W * 0.014)
  for (let i = 0; i < 2; i++) {
    const y = pad + i * (frameH + gap)
    ctx.fillStyle = '#fbf8f1'
    ctx.fillRect(pad, y, frameW, frameH)
    ctx.strokeStyle = '#b88a3e'
    ctx.lineWidth = Math.max(2, Math.round(W * 0.0025))
    ctx.strokeRect(pad, y, frameW, frameH)
    ctx.strokeStyle = '#cfae72'
    ctx.lineWidth = Math.max(1, Math.round(W * 0.0012))
    ctx.strokeRect(pad + inset, y + inset, frameW - inset * 2, frameH - inset * 2)
    drawCoverIn(
      ctx,
      pickImage(images, i),
      pad + photoInset,
      y + photoInset,
      frameW - photoInset * 2,
      frameH - photoInset * 2,
      2
    )
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#b9a888'
  ctx.font = PAPER_FONT(W * 0.015)
  if ('letterSpacing' in ctx) {
    ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(W * 0.006)}px`
  }
  ctx.fillText('TWO PAGES · 喵星图', W / 2, H - footer * 0.42)
  return canvas
}

function drawBracket(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  corner: 'tl' | 'tr' | 'bl' | 'br',
  color: string
): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(2, size * 0.06)
  ctx.beginPath()
  const dirX = corner === 'tl' || corner === 'bl' ? 1 : -1
  const dirY = corner === 'tl' || corner === 'tr' ? 1 : -1
  ctx.moveTo(x + dirX * size, y)
  ctx.lineTo(x, y)
  ctx.lineTo(x, y + dirY * size)
  ctx.stroke()
  ctx.restore()
}

/** 相机取景：黄色暖暖相机界面叠在照片上 */
function renderViewfinder(image: PhotoSource): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const W = Math.min(1200, Math.max(640, sourceWidth(image)))
  const H = Math.round(W * 1.93)
  canvas.width = W
  canvas.height = H
  drawCoverIn(ctx, image, 0, 0, W, H)

  const white = 'rgba(255,252,240,.92)'
  ctx.strokeStyle = 'rgba(255,252,240,.55)'
  ctx.lineWidth = 2
  ctx.setLineDash([6, 6])
  for (const y of [H * 0.078, H * 0.802]) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(W, y)
    ctx.stroke()
  }
  ctx.setLineDash([])

  const size = Math.round(W * 0.1)
  drawBracket(ctx, W * 0.06, H * 0.115, size, 'tl', white)
  drawBracket(ctx, W * 0.94, H * 0.115, size, 'tr', white)
  drawBracket(ctx, W * 0.06, H * 0.79, size, 'bl', white)
  drawBracket(ctx, W * 0.94, H * 0.79, size, 'br', white)

  ctx.fillStyle = white
  ctx.textAlign = 'right'
  ctx.font = `600 ${Math.round(W * 0.024)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText('ISO', W * 0.93, H * 0.14)
  ctx.fillText('HDR +', W * 0.93, H * 0.168)

  ctx.strokeStyle = white
  ctx.lineWidth = Math.max(2, W * 0.004)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(W * 0.045, H * 0.036)
  ctx.bezierCurveTo(W * 0.02, H * 0.02, W * 0.01, H * 0.05, W * 0.035, H * 0.058)
  ctx.moveTo(W * 0.055, H * 0.028)
  ctx.bezierCurveTo(W * 0.06, H * 0.01, W * 0.04, H * 0.012, W * 0.045, H * 0.03)
  ctx.stroke()
  ctx.beginPath()
  ctx.roundRect(W * 0.47, H * 0.032, W * 0.075, H * 0.026, H * 0.013)
  ctx.stroke()
  for (let i = 0; i < 3; i++) {
    ctx.beginPath()
    ctx.moveTo(W * 0.925, H * 0.036 + i * H * 0.011)
    ctx.lineTo(W * 0.965, H * 0.036 + i * H * 0.011)
    ctx.stroke()
  }

  const paws = [
    [0.14, 0.22],
    [0.86, 0.34],
    [0.22, 0.52],
    [0.8, 0.62],
    [0.3, 0.86],
    [0.72, 0.9]
  ]
  for (const [px, py] of paws) {
    drawPaw(ctx, W * px, H * py, W * 0.03, 0, 'rgba(180,130,40,.12)')
  }

  ctx.fillStyle = white
  ctx.textAlign = 'center'
  ctx.font = `500 ${Math.round(W * 0.022)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText('0.6     2     4', W / 2 + W * 0.02, H * 0.86)

  const iconY = H * 0.895
  ctx.strokeStyle = white
  ctx.lineWidth = Math.max(2, W * 0.0035)
  const icons = [0.25, 0.375, 0.5, 0.625]
  icons.forEach((fx, index) => {
    const x = W * fx
    ctx.beginPath()
    if (index === 0) {
      ctx.strokeRect(x - W * 0.02, iconY, W * 0.04, W * 0.04)
    } else if (index === 1) {
      ctx.roundRect(x - W * 0.03, iconY - W * 0.005, W * 0.06, W * 0.045, W * 0.01)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x, iconY + W * 0.018, W * 0.012, 0, Math.PI * 2)
    } else if (index === 2) {
      ctx.arc(x, iconY + W * 0.012, W * 0.016, 0, Math.PI * 2)
      ctx.moveTo(x - W * 0.03, iconY + W * 0.045)
      ctx.lineTo(x + W * 0.03, iconY + W * 0.045)
    } else {
      ctx.moveTo(x - W * 0.025, iconY + W * 0.04)
      ctx.lineTo(x + W * 0.025, iconY - W * 0.005)
      ctx.moveTo(x - W * 0.005, iconY + W * 0.04)
      ctx.lineTo(x + W * 0.02, iconY + W * 0.02)
    }
    ctx.stroke()
  })

  ctx.fillStyle = 'rgba(255,255,255,.22)'
  ctx.beginPath()
  ctx.roundRect(W * 0.07, H * 0.9, W * 0.13, W * 0.13, W * 0.02)
  ctx.fill()

  const shutterX = W / 2
  const shutterY = H * 0.94
  const shutterR = W * 0.088
  ctx.beginPath()
  ctx.arc(shutterX, shutterY, shutterR, 0, Math.PI * 2)
  ctx.fillStyle = '#f8dc95'
  ctx.fill()
  ctx.lineWidth = Math.max(4, W * 0.012)
  ctx.strokeStyle = '#e2a13a'
  ctx.stroke()
  drawPaw(ctx, shutterX, shutterY + shutterR * 0.06, shutterR * 0.62, 0, 'rgba(255,250,235,.95)')

  ctx.beginPath()
  ctx.arc(W * 0.85, H * 0.94, W * 0.06, 0, Math.PI * 2)
  ctx.lineWidth = Math.max(2, W * 0.004)
  ctx.strokeStyle = white
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(W * 0.85, H * 0.94, W * 0.032, Math.PI * 0.2, Math.PI * 1.4)
  ctx.stroke()
  return canvas
}

/** 墨迹相纸：深墨色照片、毛边与锯齿纸边 */
function renderInkPaper(image: PhotoSource): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const W = Math.min(1400, Math.max(760, sourceWidth(image)))
  const H = Math.round((W * sourceHeight(image)) / sourceWidth(image))
  canvas.width = W
  canvas.height = H
  ctx.fillStyle = '#d6e9f6'
  ctx.fillRect(0, 0, W, H)

  const margin = Math.round(W * 0.03)
  const band = Math.round(W * 0.05)
  const ink = '#12232e'
  drawCoverIn(ctx, image, margin, margin, W - margin * 2, H - margin * 2 - band, 0)

  let seed = 90210
  const rand = (): number => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }
  const blot = (x: number, y: number, r: number, color: string): void => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  for (let i = 0; i < 260; i++) {
    const along = rand()
    const depth = rand() * W * 0.018
    blot(margin + along * (W - margin * 2), margin + depth, 2 + rand() * 8, ink)
    blot(margin + along * (W - margin * 2), H - margin - band - depth, 2 + rand() * 8, ink)
  }
  for (let i = 0; i < 220; i++) {
    const along = rand()
    const depth = rand() * W * 0.018
    blot(margin + depth, margin + along * (H - margin * 2 - band), 2 + rand() * 7, ink)
    blot(W - margin - depth, margin + along * (H - margin * 2 - band), 2 + rand() * 7, ink)
  }

  const zigY = H - margin - band * 0.9
  const teeth = Math.max(16, Math.round(W / 28))
  const step = (W - margin * 2) / teeth
  ctx.beginPath()
  ctx.moveTo(margin, zigY)
  for (let i = 0; i < teeth; i++) {
    const x = margin + i * step
    ctx.lineTo(x + step / 2, zigY + band * 0.55)
    ctx.lineTo(x + step, zigY)
  }
  ctx.lineTo(W - margin, H - margin)
  ctx.lineTo(margin, H - margin)
  ctx.closePath()
  ctx.fillStyle = ink
  ctx.fill()

  ctx.fillStyle = '#d6e9f6'
  ctx.beginPath()
  ctx.moveTo(margin, zigY + band * 0.18)
  for (let i = 0; i < teeth; i++) {
    const x = margin + i * step
    ctx.lineTo(x + step / 2, zigY + band * 0.55)
    ctx.lineTo(x + step, zigY + band * 0.18)
  }
  ctx.strokeStyle = 'rgba(214,233,246,.85)'
  ctx.lineWidth = Math.max(1.5, W * 0.0016)
  ctx.stroke()
  return canvas
}

function drawCloud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  flipX: number,
  flipY: number
): void {
  ctx.save()
  ctx.fillStyle = '#ffffff'
  const puffs = [
    [0, 0, 0.52],
    [-0.45, 0.18, 0.36],
    [0.45, 0.16, 0.4],
    [-0.15, -0.28, 0.34],
    [0.2, -0.22, 0.3]
  ]
  for (const [dx, dy, r] of puffs) {
    ctx.beginPath()
    ctx.arc(cx + dx * size * flipX, cy + dy * size * flipY, r * size, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** 云朵相框：淡紫雾面边角 + 云朵星星，照片铺满 */
function renderCloudFrame(image: PhotoSource): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const W = Math.min(1400, Math.max(760, sourceWidth(image)))
  const H = Math.round((W * sourceHeight(image)) / sourceWidth(image))
  canvas.width = W
  canvas.height = H
  drawCoverIn(ctx, image, 0, 0, W, H)

  const veil = ctx.createLinearGradient(0, 0, W, H)
  veil.addColorStop(0, 'rgba(222,214,255,.16)')
  veil.addColorStop(1, 'rgba(190,214,255,.12)')
  ctx.fillStyle = veil
  ctx.fillRect(0, 0, W, H)

  const cloudSize = W * 0.16
  drawCloud(ctx, W * 0.02, H * 0.02, cloudSize * 0.8, 1, 1)
  drawCloud(ctx, W * 0.98, H * 0.02, cloudSize * 0.62, -1, 1)
  drawCloud(ctx, W * 0.03, H * 0.98, cloudSize * 0.66, 1, -1)
  drawCloud(ctx, W * 0.97, H * 0.98, cloudSize * 0.8, -1, -1)

  const starColors = ['#ffd6e8', '#fff3c4', '#cfeaff']
  const stars = [
    [0.09, 0.13, 0.022],
    [0.94, 0.1, 0.016],
    [0.13, 0.94, 0.018],
    [0.9, 0.93, 0.02],
    [0.06, 0.5, 0.012],
    [0.95, 0.55, 0.012]
  ]
  stars.forEach(([sx, sy, ss], index) => {
    drawSparkle(ctx, W * sx, H * sy, W * ss, starColors[index % starColors.length])
  })

  ctx.textAlign = 'right'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = 'rgba(255,255,255,.85)'
  ctx.font = `500 ${Math.round(W * 0.014)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  if ('letterSpacing' in ctx) {
    ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(W * 0.004)}px`
  }
  ctx.fillText('INFINITY NIKKI · PHOTO STUDIO', W * 0.96, W * 0.05)
  return canvas
}

function isLightFrame(background: string): boolean {
  const match = /^#([0-9a-f]{6})$/i.exec(background)
  if (!match) return false
  const value = parseInt(match[1], 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 216
}

export interface RenderTemplateOptions {
  gameText?: Partial<GameCaption>
  exif?: PhotoExif | null
  decoded?: DecodedPhoto | null
}

export function renderTemplateCard(
  images: PhotoSource[],
  files: MediaFile[],
  template: TemplateDef,
  options: RenderTemplateOptions = {}
): HTMLCanvasElement {
  const first = images[0]
  const file = files[0]
  if (!first || !file) throw new Error('没有可用的照片')
  if (template.game) return renderGameCard(images, template.id, files, options)
  if (template.id === 'story') return renderStoryPage(images)
  if (template.id === 'duo') return renderDuoPage(images)
  if (template.id === 'duoStack') return renderDuoStack(images)
  if (template.id === 'viewfinder') return renderViewfinder(first)
  if (template.id === 'ink') return renderInkPaper(first)
  if (template.id === 'cloud') return renderCloudFrame(first)
  if (template.id === 'polaroid') {
    return renderPolaroid(
      first,
      file,
      { date: formatDate(file.createdAt), location: '', camera: '', device: '', weather: '' },
      'light'
    )
  }
  if (template.id === 'post') return renderPostCard(first, file)
  if (template.id === 'clip') return renderVideoCover(first, file)

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')

  const photoW = Math.min(1800, Math.max(640, sourceWidth(first)))
  const photoH = Math.round((photoW * sourceHeight(first)) / sourceWidth(first))
  const pad = Math.round(photoW * template.frame.pad)
  const radius = Math.round(photoW * template.frame.radius)
  const captionH = template.frame.caption ? Math.round(photoW * 0.075) : 0
  const lightFrame = isLightFrame(template.frame.background)
  const bottom = lightFrame ? Math.max(pad, Math.round(photoW * 0.22)) : pad
  canvas.width = photoW + pad * 2
  canvas.height = photoH + pad + bottom + captionH

  ctx.fillStyle = lightFrame ? '#ffffff' : template.frame.background
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const px = pad
  const py = pad
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(px, py, photoW, photoH, radius)
  ctx.clip()
  const scale = Math.max(photoW / sourceWidth(first), photoH / sourceHeight(first))
  const dw = sourceWidth(first) * scale
  const dh = sourceHeight(first) * scale
  ctx.drawImage(first, px + (photoW - dw) / 2, py + (photoH - dh) / 2, dw, dh)
  ctx.restore()

  if (template.frame.hairline) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(px, py, photoW, photoH, radius)
    ctx.strokeStyle = template.frame.hairline
    ctx.lineWidth = Math.max(1.5, Math.round(photoW * 0.0016))
    ctx.stroke()
    ctx.restore()
  }

  if (template.frame.caption) {
    ctx.save()
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillStyle = template.frame.color
    ctx.globalAlpha = 0.62
    ctx.font = `600 ${Math.round(photoW * 0.016)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    if ('letterSpacing' in ctx) {
      ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(
        photoW * 0.005
      )}px`
    }
    ctx.fillText(template.frame.caption, canvas.width / 2, py + photoH + bottom + captionH / 2)
    ctx.restore()
  }

  return canvas
}
