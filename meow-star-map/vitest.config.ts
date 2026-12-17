import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@plugins': resolve(__dirname, 'plugins-builtin'),
      '@brand': resolve(__dirname, 'resources/icons')
    }
  },
  test: {
    include: ['src/**/*.test.ts', 'plugins-builtin/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node'
  }
})
