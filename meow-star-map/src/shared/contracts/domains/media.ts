import { z } from 'zod'
import { ALBUM_KEYS } from '../../media/album-types'

export const MEDIA_TYPES = ['image', 'video'] as const
export const MEDIA_SOURCES = ['game', 'launcher', 'cloud', 'local_screenshot'] as const
export const MEDIA_SORT_FIELDS = [
  'createdAt',
  'modifiedAt',
  'fileName',
  'fileSize',
  'rating',
  'deletedAt'
] as const

/** 软删除来源：user = 用户主动删除；root = 移除导入源整批触发 */
export const DELETE_ORIGINS = ['user', 'root'] as const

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
  deleteOrigin: z.enum(DELETE_ORIGINS).nullable(),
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
  /** 关键字：匹配文件名 / 路径 / 标签 / 备注（大小写不敏感） */
  keyword: z.string().max(200).default(''),
  /** all = 正常库；trash = 回收站 */
  scope: z.enum(['all', 'trash']).default('all'),
  /** 回收站来源分区（仅 scope='trash' 生效）：all = 不区分来源 */
  trashOrigin: z.enum(['all', ...DELETE_ORIGINS]).default('all'),
  sortBy: mediaSortFieldSchema.default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  /** 'all' 或具体账号 uid */
  accountUid: z.string().min(1).max(64).default('all'),
  /** 'all' 或具体场景分类（scene_category） */
  sceneCategory: z.string().max(64).default('all'),
  /** 'all' 或具体套装标注（outfit） */
  outfit: z.string().max(64).default('all'),
  /** 最低评分（0 = 不限） */
  minRating: z.number().int().min(0).max(5).default(0),
  /** 'all' 或稳定相册键 */
  albumKey: z.string().min(1).max(160).default('all'),
  /** 只看收藏 */
  favoriteOnly: z.boolean().default(false),
  /** 只看指定用户分类；null = 不按分类筛选 */
  categoryId: positiveId.nullable().default(null),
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

/**
 * 彻底删除的进度口径。
 * 文件一律先移入系统回收站再删记录；移入失败的文件对应记录保留在应用回收站，
 * 用户可重试——绝不因为回收站API失败就退化成永久删除。
 */
const permanentDeleteResultSchema = z.object({
  /** 删除的数据库记录数（含被连带清理的衍生副本记录） */
  recordsDeleted: z.number().int().nonnegative(),
  /** 从磁盘移除的文件数（进系统回收站或直接删除） */
  filesRemoved: z.number().int().nonnegative(),
  /** 本就不存在的文件数（记录仍会删除） */
  filesMissing: z.number().int().nonnegative(),
  /** 随原图一并清理的同图衍生副本文件数 */
  variantsRemoved: z.number().int().nonnegative(),
  /** 因副本自身在回收站（用户主动删）而保留未动的副本数 */
  variantsKept: z.number().int().nonnegative(),
  /** 移入系统回收站失败、记录保留在应用回收站的媒体数 */
  recordsKeptInTrash: z.number().int().nonnegative(),
  /** 失败总数（明细见 failed，明细最多 200 条） */
  failedCount: z.number().int().nonnegative(),
  failed: z.array(z.object({ path: z.string(), message: z.string() })).max(200),
  /** 连续失败熔断：本轮中止，剩余项保持原状待用户处理 */
  aborted: z.boolean()
})

const skipSystemTrashField = {
  /** 跳过系统回收站直接删除文件：可移动磁盘/网络盘 trashItem 必然失败时的显式出路 */
  skipSystemTrash: z.boolean().default(false)
}

/** 详情页按需读取的媒体元数据（图片尺寸/格式/EXIF；视频时长由渲染层读取） */
export const mediaMetadataSchema = z.object({
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  format: z.string().max(32).nullable(),
  exif: z
    .object({
      make: z.string().nullable(),
      model: z.string().nullable(),
      lens: z.string().nullable(),
      iso: z.number().nullable(),
      aperture: z.string().nullable(),
      exposureTime: z.string().nullable(),
      focalLength: z.string().nullable(),
      takenAt: z.string().nullable()
    })
    .nullable()
})

export type MediaMetadata = z.infer<typeof mediaMetadataSchema>

export type PermanentDeleteResult = z.infer<typeof permanentDeleteResultSchema>

export const mediaChannels = {
  'media:list': {
    input: mediaListInput,
    output: mediaListOutput
  },
  'media:get': {
    input: mediaIdInput,
    output: mediaFileSchema
  },
  'media:get-metadata': {
    input: mediaIdInput,
    output: mediaMetadataSchema
  },
  /** 工具栏筛选候选项：账号 / 场景 / 套装（只返回非空且未删除的记录） */
  'media:facets': {
    input: z.void(),
    output: z.object({
      accounts: z.array(z.string()),
      scenes: z.array(z.string()),
      outfits: z.array(z.string())
    })
  },
  'media:set-favorite': {
    input: z.object({ id: positiveId, favorite: z.boolean() }),
    output: updateResult
  },
  'media:set-rating': {
    input: z.object({ id: positiveId, rating: z.number().int().min(0).max(5) }),
    output: updateResult
  },
  'media:set-tags': {
    input: z.object({
      id: positiveId,
      tags: z.array(z.string().trim().min(1).max(32)).max(20)
    }),
    output: updateResult
  },
  'media:set-notes': {
    input: z.object({ id: positiveId, notes: z.string().max(4000) }),
    output: updateResult
  },
  /** 批量转移到游戏档案（只改 account_uid，不移动文件） */
  'media:set-account': {
    input: z.object({
      ids: idListInput.shape.ids,
      accountUid: z.string().trim().min(1).max(64)
    }),
    output: z.object({ affected: z.number().int().nonnegative() })
  },
  'media:reveal': {
    input: mediaIdInput,
    output: z.object({ revealed: z.literal(true) })
  },
  'media:rename': {
    input: z.object({
      id: positiveId,
      fileName: z.string().trim().min(1).max(180)
    }),
    output: z.object({ file: mediaFileSchema })
  },
  /** 导出（复制）到目录；目标目录缺省时由主进程弹目录选择框 */
  'media:export': {
    input: z.object({
      ids: idListInput.shape.ids,
      targetDir: z.string().max(4096).optional(),
      namingPattern: z.string().max(120).optional()
    }),
    output: z.object({
      exported: z.number().int().nonnegative(),
      failed: z
        .array(z.object({ path: z.string(), message: z.string() }))
        .max(200),
      cancelled: z.boolean()
    })
  },
  /** 保存插件生成的图片（拼图/信息卡导出）：由主进程弹保存框并写盘 */
  'media:save-image': {
    input: z.object({
      suggestedName: z.string().trim().min(1).max(180),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
      /** base64 载荷上限对应约 48MB 图片 */
      dataBase64: z.string().min(1).max(64 * 1024 * 1024),
      /** 指定目录时跳过保存框直接批量写入（插件批量导出用） */
      targetDir: z.string().max(4096).optional()
    }),
    output: z.object({ cancelled: z.boolean(), path: z.string().optional() })
  },
  /** 视频模板导出：把透明叠加图逐帧合进视频并另存 MP4（依赖 FFmpeg） */
  'media:render-video': {
    input: z.object({
      id: positiveId,
      overlayBase64: z.string().min(1).max(64 * 1024 * 1024),
      width: z.number().int().min(16).max(7680),
      height: z.number().int().min(16).max(4320),
      suggestedName: z.string().trim().min(1).max(180),
      /** 可选剪辑与压缩参数（毫秒 / 输出高度 / CRF / 音轨） */
      startMs: z.number().int().min(0).max(86400000).optional(),
      endMs: z.number().int().min(1).max(86400000).optional(),
      outputHeight: z.union([z.literal(0), z.literal(720), z.literal(1080), z.literal(2160)]).optional(),
      crf: z.number().int().min(18).max(35).optional(),
      audio: z.boolean().optional()
    }),
    output: z.object({
      cancelled: z.boolean(),
      path: z.string().optional(),
      message: z.string().optional()
    })
  },
  /** 多轨/时间线视频导出：主轨片段（照片或视频）+ 定时透明图层（字幕/水印）+ 配乐，由宿主 FFmpeg 合成 */
  'media:render-timeline': {
    input: z.object({
      width: z.number().int().min(16).max(7680),
      height: z.number().int().min(16).max(4320),
      fps: z.literal(30),
      fit: z.enum(['contain', 'cover']),
      crf: z.number().int().min(18).max(35),
      audio: z.boolean(),
      clips: z
        .array(
          z.object({
            mediaId: positiveId,
            startMs: z.number().int().min(0).max(86400000),
            durationMs: z.number().int().min(100).max(3600000),
            rate: z.number().min(0.25).max(4),
            transition: z.enum(['cut', 'fade', 'black', 'dip', 'slide', 'push', 'wipe', 'zoom']),
            overlapMs: z.number().int().min(0).max(5000)
          })
        )
        .min(1)
        .max(72),
      layers: z
        .array(
          z.object({
            dataBase64: z.string().min(1).max(16 * 1024 * 1024),
            startMs: z.number().int().min(0).max(86400000),
            endMs: z.number().int().min(1).max(86400000)
          })
        )
        .max(48)
        .optional(),
      music: z
        .object({
          dataBase64: z.string().min(1).max(180 * 1024 * 1024),
          ext: z.enum(['mp3', 'wav', 'm4a', 'flac']),
          volume: z.number().min(0).max(100),
          fadeInMs: z.number().int().min(0).max(60000),
          fadeOutMs: z.number().int().min(0).max(60000),
          loop: z.boolean()
        })
        .optional(),
      suggestedName: z.string().trim().min(1).max(180)
    }),
    output: z.object({
      cancelled: z.boolean(),
      path: z.string().optional(),
      message: z.string().optional()
    })
  },
  /** 复制/移动文件到目录；移动会同步更新库内路径 */
  'media:transfer': {
    input: z.object({
      ids: idListInput.shape.ids,
      mode: z.enum(['copy', 'move']),
      targetDir: z.string().max(4096).optional()
    }),
    output: z.object({
      affected: z.number().int().nonnegative(),
      files: z.array(mediaFileSchema),
      failed: z
        .array(z.object({ path: z.string(), message: z.string() }))
        .max(200),
      cancelled: z.boolean()
    })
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
  },
  'media:permanent-delete': {
    input: z.object({ ids: idListInput.shape.ids, ...skipSystemTrashField }),
    output: permanentDeleteResultSchema
  },
  /** 清空回收站：仅处理用户主动删除（delete_origin<>'root'）的条目 */
  'media:empty-trash': {
    input: z.object({ ...skipSystemTrashField }),
    output: permanentDeleteResultSchema
  }
}

/** 供渲染层展示相册分组时参考的键集合（custom:* 动态键不在其中） */
export const KNOWN_ALBUM_KEYS = ALBUM_KEYS
