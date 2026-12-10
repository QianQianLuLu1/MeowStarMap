import { build, context } from 'esbuild'
import { rmSync } from 'node:fs'

const watch = process.argv.includes('--watch')

const options = {
  entryPoints: ['src/background.ts'],
  outfile: 'dist/background.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  external: ['koffi', 'exifr'],
  minify: false,
  sourcemap: false,
  legalComments: 'none'
}

rmSync('dist', { recursive: true, force: true })

if (watch) {
  const ctx = await context(options)
  await ctx.watch()
  console.log('[build] 监听中：src/background.ts → dist/background.js')
} else {
  await build(options)
  console.log('[build] 完成：dist/background.js')
}
