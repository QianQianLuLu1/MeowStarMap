export type ThumbnailQuality = 'low' | 'standard' | 'high'

/** 缩略图协议地址（q=low 64px / standard 320px / high 512px） */
export function thumbnailUrl(filePath: string, quality: ThumbnailQuality = 'standard'): string {
  return `media://thumb/?path=${encodeURIComponent(filePath)}&q=${quality}`
}

/** 原图协议地址 */
export function photoUrl(filePath: string): string {
  return `media://photo/?path=${encodeURIComponent(filePath)}`
}
