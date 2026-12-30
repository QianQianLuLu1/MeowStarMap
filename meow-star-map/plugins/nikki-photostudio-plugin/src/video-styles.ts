import { formatDate } from './shared'

export const VIDEO_STYLES: Array<[string, string]> = [
  ['plain', '无装饰'],
  ['cinema', '电影宽屏'],
  ['finder', '录制取景框'],
  ['date', '复古日期'],
  ['news', '片头字幕条'],
  ['border', '奶油画框']
]

export function renderVideoStyle(
  ctx: CanvasRenderingContext2D,
  style: string,
  width: number,
  height: number,
  createdAt?: string
): void {
  const size = Math.min(width, height)
  const bar = height * 0.09
  ctx.save()
  if (style === 'cinema') {
    ctx.fillStyle = '#08090b'
    ctx.fillRect(0, 0, width, bar)
    ctx.fillRect(0, height - bar, width, bar)
  } else if (style === 'border') {
    ctx.strokeStyle = '#fff8e8'
    ctx.lineWidth = 0.075 * size
    ctx.strokeRect(0, 0, width, height)
  } else if (style === 'finder') {
    const d = size * 0.06
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = size / 320
    for (const x of [d, width - d]) {
      for (const y of [d, height - d]) {
        ctx.beginPath()
        ctx.moveTo(x + Math.sign(width / 2 - x) * d, y)
        ctx.lineTo(x, y)
        ctx.lineTo(x, y + Math.sign(height / 2 - y) * d)
        ctx.stroke()
      }
    }
    ctx.fillStyle = '#eb5656'
    ctx.beginPath()
    ctx.arc(2 * d, 1.9 * d, d * 0.25, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.font = `bold ${size * 0.032}px Arial`
    ctx.fillText('REC', 2.55 * d, 2.08 * d)
  } else if (style === 'news' || style === 'date') {
    const news = style === 'news'
    if (news) {
      ctx.fillStyle = '#161f2ddb'
      ctx.fillRect(0, height - bar * 1.9, width, bar * 1.28)
      ctx.fillStyle = '#ffa765'
      ctx.fillRect(0, height - bar * 1.9, size * 0.024, bar * 1.28)
    }
    ctx.fillStyle = news ? '#ffffff' : '#ffd386'
    ctx.shadowColor = '#141414'
    ctx.shadowBlur = 4
    ctx.font = `600 ${size * 0.04}px Consolas, monospace`
    ctx.fillText(formatDate(createdAt) || 'PHOTO STUDIO', size * 0.055, height - bar * (news ? 1.1 : 0.6))
  }
  ctx.restore()
}
