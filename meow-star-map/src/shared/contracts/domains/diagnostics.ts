import { z } from 'zod'

export const diagnosticsChannels = {
  'diagnostics:get': {
    input: z.void(),
    output: z.object({
      logsDir: z.string(),
      crashDir: z.string(),
      userDataDir: z.string()
    })
  },
  'diagnostics:open': {
    input: z.object({ target: z.enum(['logs', 'crashes', 'userData']) }),
    output: z.object({ opened: z.literal(true) })
  },
  'diagnostics:clear-crashes': {
    input: z.void(),
    output: z.object({ cleared: z.number().int().nonnegative() })
  }
}
