import { z } from 'zod'
import { ALBUM_KEYS } from '../../media/album-types'

export const MEDIA_TYPES = ['image', 'video'] as const
export const MEDIA_SOURCES = ['game', 'launcher', 'cloud', 'local_screenshot'] as const
export const MEDIA_SORT_FIELDS = [
  'createdAt',
  'modifiedAt',
  'fileName',
  'fileSize',
  'rating'
] as const

export const mediaTypeSchema = z.enum(MEDIA_TYPES)
export const mediaSourceSchema = z.enum(MEDIA_SOURCES)
export const mediaSortFieldSchema = z.enum(MEDIA_SORT_FIELDS)

const positiveId = z.number().int().positive()

export const mediaCursorSchema = z.object({
  sortValue: z.union([z.string(), z.number(), z.null()]),
  id: positiveId
})

export type MediaCursor = z.infer<typeof mediaCursorSchema>

export const mediaFileSchema = z.object({
  id: positiveId,
  filePath: z.string(),
  fileName: z.string(),
  fileType: mediaTypeSchema,
  fileExt: z.string(),
  fileSize: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  duration: z.number().nonnegative().nullable(),
  createdAt: z.string(),
  modifiedAt: z.string(),
  accountUid: z.string(),
  /** 稳定相册键：ALBUM_KEYS 之一或 custom:<目录原名> */
  albumKey: z.string(),
  mediaSource: mediaSourceSchema,
  rating: z.number().int().min(0).max(5),
  isFavorite: z.boolean(),
  isMissing: z.boolean(),
  isCorrupted: z.boolean(),
  isDeleted: z.boolean(),
  deletedAt: z.string().nullable(),
  thumbnailPath: z.string().nullable(),
  tags: z.array(z.string()),
  notes: z.string(),
  categoryId: positiveId.nullable(),
  sceneCategory: z.string().nullable(),
  sceneTime: z.string(),
  outfit: z.string()
})

export type MediaFileDto = z.infer<typeof mediaFileSchema>

export const mediaListInput = z.object({
  page: z.number().int().min(0).optional(),
  pageSize: z.number().int().min(1).max(500).optional(),
  /** all = 正常库；trash = 回收站 */
  scope: z.enum(['all', 'trash']).default('all'),
  sortBy: mediaSortFieldSchema.default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  /** 'all' 或具体账号 uid */
  accountUid: z.string().min(1).max(64).default('all'),
  /** 'all' 或稳定相册键 */
  albumKey: z.string().min(1).max(160).default('all'),
  /** gallery = 旧版主图库口径（排除启动器缓存，即非 launcher）；all = 不筛来源 */
  mediaSource: z.enum(['all', 'gallery', ...MEDIA_SOURCES]).default('gallery'),
  hideDuplicates: z.boolean().default(true),
  corrupted: z.enum(['all', 'only', 'hide']).default('all'),
  missingOnly: z.boolean().default(false),
  cursor: mediaCursorSchema.nullable().optional()
})

export type MediaListInput = z.infer<typeof mediaListInput>

const mediaListOutput = z.object({
  files: z.array(mediaFileSchema),
  total: z.number().int().nonnegative().optional(),
  typeCounts: z.object({ image: z.number().int().nonnegative(), video: z.number().int().nonnegative() }).optional(),
  page: z.number().int().nonnegative().optional(),
  pageSize: z.number().int().positive().optional(),
  hasMore: z.boolean(),
  nextCursor: mediaCursorSchema.nullable()
})

export type MediaListResult = z.infer<typeof mediaListOutput>

const mediaIdInput = z.object({ id: positiveId })

const updateResult = z.object({ updated: z.literal(true) })

const idListInput = z.object({
  ids: z.array(positiveId).min(1).max(5000)
})

export const mediaChannels = {
  'media:list': {
    input: mediaListInput,
    output: mediaListOutput
  },
  'media:get': {
    input: mediaIdInput,
    output: mediaFileSchema
  },
  'media:set-favorite': {
    input: z.object({ id: positiveId, favorite: z.boolean() }),
    output: updateResult
  },
  'media:set-rating': {
    input: z.object({ id: positiveId, rating: z.number().int().min(0).max(5) }),
    output: updateResult
  },
  'media:set-category': {
    input: z.object({ id: positiveId, categoryId: positiveId.nullable() }),
    output: updateResult
  },
  'media:trash': {
    input: idListInput,
    output: z.object({ affected: z.number().int().nonnegative() })
  },
  'media:restore': {
    input: idListInput,
    output: z.object({ affected: z.number().int().nonnegative() })
  }
}

/** 供渲染层展示相册分组时参考的键集合（custom:* 动态键不在其中） */
export const KNOWN_ALBUM_KEYS = ALBUM_KEYS
