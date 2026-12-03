import { z } from 'zod'

export const SCANNER_PHASES = ['idle', 'discovering', 'scanning', 'integrity', 'done'] as const
export const SCANNER_STATES = ['idle', 'running', 'stopping', 'done', 'error'] as const

export const scannerStatusSchema = z.object({
  status: z.enum(SCANNER_STATES),
  phase: z.enum(SCANNER_PHASES),
  scanned: z.number().int().nonnegative(),
  found: z.number().int().nonnegative(),
  saved: z.number().int().nonnegative(),
  currentPath: z.string().nullable(),
  roots: z.array(z.string()),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  message: z.string().nullable()
})

export type ScannerStatus = z.infer<typeof scannerStatusSchema>

export const scanStartInput = z.object({
  /** 默认增量：跳过未修改文件；手动“重新扫描”可传 false */
  incremental: z.boolean().default(true),
  /** 指定根目录（导入/手动扫描）；缺省时自动发现游戏根 */
  roots: z.array(z.string().min(1).max(4096)).max(50).optional()
})

export const scanCompleteSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  found: z.number().int().nonnegative(),
  saved: z.number().int().nonnegative(),
  roots: z.array(z.string())
})

export type ScanComplete = z.infer<typeof scanCompleteSchema>

export const scanRootCandidateSchema = z.object({
  path: z.string(),
  source: z.enum(['custom', 'registry', 'manual']),
  exists: z.boolean()
})

export const scannerChannels = {
  'scanner:status': {
    input: z.object({}),
    output: scannerStatusSchema
  },
  'scanner:start': {
    input: scanStartInput,
    output: z.object({ started: z.boolean() })
  },
  'scanner:stop': {
    input: z.object({}),
    output: z.object({ stopping: z.literal(true) })
  },
  'scanner:detect-roots': {
    input: z.object({}),
    output: z.object({
      roots: z.array(scanRootCandidateSchema),
      recommended: z.array(z.string())
    })
  }
}
