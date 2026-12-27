import { build, context } from 'esbuild'
import './build-native.mjs'

const watch = process.argv.includes('--watch')

const options = {
  entryPoints: ['src/background.ts', 'src/offline.ts'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  external: ['koffi', 'exifr'],
  minify: false,
  sourcemap: false,
  legalComments: 'none'
}

if (watch) {
  const ctx = await context(options)
  await ctx.watch()
  console.log('[build] 监听中：dist/background.js、dist/offline.js')
} else {
  await build(options)
  console.log('[build] 完成：dist/background.js、dist/offline.js')
}
