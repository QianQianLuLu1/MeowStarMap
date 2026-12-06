import { rmSync } from 'node:fs'
import { build, context } from 'esbuild'

const watch = process.argv.includes('--watch')

const hostRuntimePlugin = {
  name: 'msm-host-runtime',
  setup(build) {
    const shims = {
      react: 'module.exports = MSM_HOST.React',
      'react/jsx-runtime': 'module.exports = MSM_HOST.jsxRuntime'
    }
    build.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, (args) => ({
      path: args.path,
      namespace: 'msm-host'
    }))
    build.onLoad({ filter: /.*/, namespace: 'msm-host' }, (args) => ({
      contents: shims[args.path],
      loader: 'js'
    }))
  }
}

const renderer = {
  entryPoints: ['src/renderer/index.jsx'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'iife',
  globalName: 'MSM_PLUGIN',
  platform: 'browser',
  target: ['chrome120'],
  jsx: 'automatic',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  plugins: [hostRuntimePlugin]
}

const background = {
  entryPoints: ['src/background/index.ts'],
  outfile: 'dist/background.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  minify: false,
  sourcemap: false,
  legalComments: 'none'
}

rmSync('dist', { recursive: true, force: true })

if (watch) {
  const rendererContext = await context(renderer)
  const backgroundContext = await context(background)
  await Promise.all([rendererContext.watch(), backgroundContext.watch()])
  console.log('[build] 监听中：renderer + background')
} else {
  await Promise.all([build(renderer), build(background)])
  console.log('[build] 完成：dist/index.js + dist/background.js')
}
