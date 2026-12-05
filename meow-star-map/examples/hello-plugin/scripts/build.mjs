/**
 * 示例插件构建脚本（esbuild）
 *
 * 宿主的加载方式等价于：
 *   new Function('MSM_HOST', source + '\n;return MSM_PLUGIN')(MSM_HOST)
 * 所以产物必须是 IIFE、全局名固定为 MSM_PLUGIN，并且 React 与 jsx-runtime 不能打进包。
 *
 * 这里不把它们标成 external（IIFE 格式下 esbuild 无法把 bare import 映射到任意全局变量），
 * 而是用一个虚拟模块把 `react` / `react/jsx-runtime` 指向宿主注入的 MSM_HOST 对象：
 * 最终产物里只留下对 MSM_HOST 的引用，运行时由宿主提供真身。
 *
 * 构建：npm run build        开发监听：npm run watch
 */
import { build, context } from 'esbuild'
import { rmSync } from 'node:fs'

const watch = process.argv.includes('--watch')

/** 把 React 相关 import 解析到宿主注入的运行时对象上（见文件头说明） */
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

const options = {
  entryPoints: ['src/index.jsx'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'iife',
  // 宿主按这个全局名取插件导出，必须是 MSM_PLUGIN
  globalName: 'MSM_PLUGIN',
  platform: 'browser',
  target: ['chrome120'],
  // 自动 JSX 运行时，配合上面的 react/jsx-runtime 虚拟模块
  jsx: 'automatic',
  // 示例产物保持可读，方便对照宿主加载约定；正式插件可开 minify
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  plugins: [hostRuntimePlugin]
}

rmSync('dist', { recursive: true, force: true })

if (watch) {
  const ctx = await context(options)
  await ctx.watch()
  console.log('[build] 监听中：src/index.jsx → dist/index.js')
} else {
  await build(options)
  console.log('[build] 完成：dist/index.js')
}
