import { z } from 'zod'

const windowsActivationSchema = z.object({
  status: z.enum(['activated', 'not-activated', 'unknown']),
  code: z.number().int().nullable(),
  detail: z.string()
})

const hostIntegritySchema = z.object({
  status: z.enum(['official', 'dev', 'untrusted', 'unsigned', 'unknown']),
  signatureStatus: z.string().nullable(),
  signer: z.string().nullable(),
  asarSha256: z.string().nullable(),
  detail: z.string()
})

export const appDiagnosticsSchema = z.object({
  version: z.string(),
  platform: z.string(),
  arch: z.string(),
  packaged: z.boolean(),
  electronVersion: z.string(),
  os: z.object({
    type: z.string(),
    release: z.string(),
    version: z.string(),
    windowsBuild: z.number().int().nullable(),
    windowsName: z.string().nullable()
  }),
  windowsActivation: windowsActivationSchema,
  hostIntegrity: hostIntegritySchema
})

export type AppDiagnostics = z.infer<typeof appDiagnosticsSchema>

export const appChannels = {
  'app:get-info': {
    input: z.void(),
    output: z.object({
      version: z.string(),
      platform: z.string(),
      arch: z.string()
    })
  },
  /** 故障诊断：系统版本、Windows 激活状态、宿主签名/完整性 */
  'app:diagnostics': {
    input: z.void(),
    output: appDiagnosticsSchema
  }
}
