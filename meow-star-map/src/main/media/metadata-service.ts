import exifr from 'exifr'
import type { MediaMetadata } from '../../shared/contracts/domains/media'

const EMPTY: MediaMetadata = {
  width: null,
  height: null,
  format: null,
  exif: null
}

const EXIF_KEYS = [
  'Make',
  'Model',
  'LensModel',
  'ISO',
  'FNumber',
  'ExposureTime',
  'FocalLength',
  'DateTimeOriginal'
] as const

function text(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value === 'number') return String(value)
  return null
}

function exposureText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  if (value >= 1) return `${Math.round(value * 10) / 10}s`
  return `1/${Math.max(1, Math.round(1 / value))}s`
}

/** 详情页按需读取：图片走 sharp + exifr；视频时长由渲染层 video 元数据提供 */
export class MediaMetadataService {
  async read(filePath: string, fileType: 'image' | 'video'): Promise<MediaMetadata> {
    if (fileType !== 'image') return { ...EMPTY }
    try {
      const sharp = (await import('sharp')).default
      const metadata = await sharp(filePath).metadata()
      const exif = (await exifr
        .parse(filePath, EXIF_KEYS as unknown as string[])
        .catch(() => null)) as Record<string, unknown> | null

      return {
        width: metadata.width ?? null,
        height: metadata.height ?? null,
        format: metadata.format ?? null,
        exif: exif
          ? {
              make: text(exif.Make),
              model: text(exif.Model),
              lens: text(exif.LensModel),
              iso: typeof exif.ISO === 'number' ? exif.ISO : null,
              aperture:
                typeof exif.FNumber === 'number'
                  ? `f/${Math.round(exif.FNumber * 10) / 10}`
                  : text(exif.FNumber),
              exposureTime: exposureText(exif.ExposureTime),
              focalLength:
                typeof exif.FocalLength === 'number' ? `${Math.round(exif.FocalLength)}mm` : text(exif.FocalLength),
              takenAt:
                exif.DateTimeOriginal instanceof Date
                  ? exif.DateTimeOriginal.toISOString()
                  : text(exif.DateTimeOriginal)
            }
          : null
      }
    } catch {
      return { ...EMPTY }
    }
  }
}
