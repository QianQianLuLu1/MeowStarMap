import { z } from 'zod'

const positiveId = z.number().int().positive()
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const iconSchema = z.string().min(1).max(64)

export const categorySchema = z.object({
  id: positiveId,
  name: z.string().min(1).max(64),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  sortOrder: z.number().int(),
  parentId: positiveId.nullable(),
  createdAt: z.string()
})

export type CategoryDto = z.infer<typeof categorySchema>

const categoryPatch = {
  name: z.string().min(1).max(64).optional(),
  icon: iconSchema.nullable().optional(),
  color: colorSchema.nullable().optional(),
  parentId: positiveId.nullable().optional()
}

export const categoriesChannels = {
  /** 只返回用户自建分类；系统分类（is_system=1）由固定视图替代，不在 UI 暴露 */
  'categories:list': {
    input: z.void(),
    output: z.array(categorySchema)
  },
  'categories:create': {
    input: z.object({
      name: z.string().min(1).max(64),
      icon: iconSchema.optional(),
      color: colorSchema.optional(),
      parentId: positiveId.optional()
    }),
    output: z.object({ id: positiveId })
  },
  'categories:update': {
    input: z
      .object({ id: positiveId, ...categoryPatch })
      .refine((value) => Object.keys(value).length > 1, { message: '至少提供一个待更新字段' }),
    output: z.object({ updated: z.literal(true) })
  },
  'categories:delete': {
    input: z.object({ id: positiveId }),
    output: z.object({ deleted: z.literal(true) })
  },
  'categories:reorder': {
    input: z.object({
      items: z
        .array(
          z.object({
            id: positiveId,
            sortOrder: z.number().int(),
            parentId: positiveId.nullable().optional()
          })
        )
        .min(1)
        .max(500)
    }),
    output: z.object({ reordered: z.literal(true) })
  }
}
