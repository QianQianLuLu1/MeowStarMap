// Adapted from MeowStarMap nikki-report-plugin (MIT), a1c5a90b.
// Copyright (c) 2026 QianLu. See licenses/MeowStarMap.txt.
interface Persona {
  title: string
  keyword: string
  tagline: string
}

export function computePersona(input: {
  count: number
  nightCount: number
  morningCount: number
  regions: Array<[string, number]>
  outfitKinds: number
  favRate: number
  videos: number
  month: number
}): Persona {
  const total = input.count || 1
  const nightShare = input.nightCount / total
  const morningShare = input.morningCount / total
  const topRegion = input.regions[0]
  const regionShare = topRegion ? topRegion[1] / total : 0
  if (nightShare >= 0.35) {
    return { title: '午夜星光猎手', keyword: '夜行', tagline: '夜深以后，依然有值得记录的光。' }
  }
  if (morningShare >= 0.3) {
    return { title: '晨曦捕光人', keyword: '晨光', tagline: '你把清晨的第一缕光装进了相册，连风都为你让路。' }
  }
  if (topRegion && regionShare >= 0.45) {
    return { title: '熟悉的风景', keyword: '驻扎', tagline: `你最常出没在「${topRegion[0]}」，像在等一场只属于你的日落。` }
  }
  if (input.outfitKinds >= 20) {
    return { title: '衣橱收藏家', keyword: '换装', tagline: `换了 ${input.outfitKinds} 套造型，每一套都不肯将就——衣橱就是你的调色盘。` }
  }
  if (input.favRate >= 0.25) {
    return { title: '珍藏派摄影师', keyword: '珍藏', tagline: '喜欢的瞬间，总会在收藏夹里重逢。' }
  }
  if (input.videos / total >= 0.2) {
    return { title: '动态记录者', keyword: '动态', tagline: '比起定格，你更爱会动的瞬间，让回忆自己有声音。' }
  }
  const perMonth = input.month === 0 ? input.count / 12 : input.count
  if (perMonth >= 100) {
    return { title: '高产记录者', keyword: '量产', tagline: '灵感像泉水，快门声就没停过——相册就是你的永动机。' }
  }
  return { title: '时光旅人', keyword: '漫游', tagline: '慢慢走，慢慢拍，把平凡的日子过成一卷发光的绘卷。' }
}
export const FONT_FAMILY = '"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif'

export function setFittedFont(
  g: CanvasRenderingContext2D,
  text: string,
  weight: number,
  maxSize: number,
  maxWidth: number
): number {
  let size = maxSize
  g.font = `${weight} ${size}px ${FONT_FAMILY}`
  while (g.measureText(text).width > maxWidth && size > 48) {
    size -= 6
    g.font = `${weight} ${size}px ${FONT_FAMILY}`
  }
  return size
}

export function wrapText(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): number {
  let line = ''
  let cursor = y
  for (const char of text) {
    const next = line + char
    if (g.measureText(next).width > maxWidth && line) {
      g.fillText(line, x, cursor)
      cursor += lineHeight
      line = char
    } else {
      line = next
    }
  }
  if (line) {
    g.fillText(line, x, cursor)
    cursor += lineHeight
  }
  return cursor
}

export function ellipsize(g: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (g.measureText(text).width <= maxWidth) return text
  let value = text
  while (value.length > 1 && g.measureText(`${value}…`).width > maxWidth) value = value.slice(0, -1)
  return `${value}…`
}
