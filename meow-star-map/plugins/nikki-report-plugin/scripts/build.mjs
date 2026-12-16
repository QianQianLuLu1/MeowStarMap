import { build, context } from 'esbuild'
import { rmSync } from 'node:fs'

const watch = process.argv.includes('--watch')

const hostRuntimePlugin = {
  name: 'msm-host-runtime',
  setup(build) {
    const shims = {
      react: 'module.exports = MSM_HOST.React',
      'react/jsx-runtime': 'module.exports = MSM_HOST.jsxRuntime',
      'react-dom': 'module.exports = MSM_HOST.ReactDOM'
    }

    build.onResolve({ filter: /^react(\/jsx-runtime)?$|^react-dom$/ }, (args) => ({
      path: args.path,
      namespace: 'msm-host'
    }))
    build.onLoad({ filter: /.*/, namespace: 'msm-host' }, (args) => ({
      contents: shims[args.path],
      loader: 'js'
    }))
  }
}

const options = {
  entryPoints: ['src/index.tsx'],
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

rmSync('dist', { recursive: true, force: true })

if (watch) {
  const ctx = await context(options)
  await ctx.watch()
  console.log('[build] 监听中：src/index.tsx → dist/index.js')
} else {
  await build(options)
  console.log('[build] 完成：dist/index.js')
}
