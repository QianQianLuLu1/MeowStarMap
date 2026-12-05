import { z } from 'zod'

export const appChannels = {
  'app:get-info': {
    input: z.void(),
    output: z.object({
      version: z.string(),
      platform: z.string(),
      arch: z.string()
    })
  }
}
