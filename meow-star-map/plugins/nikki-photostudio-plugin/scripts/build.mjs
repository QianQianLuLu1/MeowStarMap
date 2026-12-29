import { build, context } from 'esbuild'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const watch = process.argv.includes('--watch')

const hostRuntimePlugin = {
  name: 'msm-host-runtime',
  setup(build) {
    const shims = {
      react: 'module.exports = MSM_HOST.React',
      'react/jsx-runtime': 'module.exports = MSM_HOST.jsxRuntime',
      'react-dom': 'module.exports = MSM_HOST.ReactDOM',
      'react-dom/client': 'module.exports = MSM_HOST.ReactDOMClient'
    }

    build.onResolve({ filter: /^(react|react\/jsx-runtime|react-dom|react-dom\/client)$/ }, (args) => ({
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
  loader: { '.png': 'dataurl' },
  plugins: [hostRuntimePlugin]
}

const background = {
  entryPoints: ['src/background.ts'],
  outfile: 'dist/background.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  minify: false,
  sourcemap: false,
  legalComments: 'none'
}

const VENDOR = {
  'ort.wasm.bundle.min.mjs': {
    label: 'ONNX Runtime Web 1.31.1',
    url: 'https://unpkg.com/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs',
    sha256: '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd'
  },
  'ort-wasm-simd-threaded.wasm': {
    label: 'ONNX Runtime Web 1.31.1 WASM',
    url: 'https://unpkg.com/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm',
    sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'
  },
  'u2netp.onnx': {
    label: 'U²-Netp 主体分割模型（rembg）',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',
    sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
  },
  'migan_pipeline_v2.onnx': {
    label: 'MI-GAN 图像修复模型',
    url: 'https://huggingface.co/andraniksargsyan/migan/resolve/406830d0fa60666da0071c342ad2fbc8f30c5c64/migan_pipeline_v2.onnx',
    sha256: '6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b'
  }
}

function stageVendor() {
  mkdirSync('dist/vendor/ai', { recursive: true })
  const records = []
  for (const [name, meta] of Object.entries(VENDOR)) {
    const data = readFileSync(`vendor/ai/${name}`)
    const sha256 = createHash('sha256').update(data).digest('hex')
    if (sha256 !== meta.sha256) throw new Error(`vendor/ai/${name} 校验值不符：${sha256}`)
    writeFileSync(`dist/vendor/ai/${name}`, data)
    records.push(`${name}  ${data.length} B  sha256 ${sha256}\n${meta.label}  ${meta.url}`)
  }
  const notice = [
    '大喵相机工坊 · 本机主体分割 / AI 消除第三方组件',
    'ONNX Runtime Web 1.31.1（MIT）  https://github.com/microsoft/onnxruntime',
    readFileSync('licenses/ONNXRuntime.txt', 'utf8'),
    'U²-Netp via rembg（MIT）  https://github.com/danielgatis/rembg',
    readFileSync('licenses/U2Net.txt', 'utf8'),
    readFileSync('licenses/rembg.txt', 'utf8'),
    'MI-GAN（MIT）  https://github.com/Picsart-AI-Research/MI-GAN',
    readFileSync('licenses/MI-GAN.txt', 'utf8'),
    '随包文件：',
    records.join('\n\n')
  ].join('\n\n')
  writeFileSync('dist/NOTICE.txt', `${notice}\n`)
}

rmSync('dist', { recursive: true, force: true })
stageVendor()

if (watch) {
  const rendererContext = await context(renderer)
  const backgroundContext = await context(background)
  await Promise.all([rendererContext.watch(), backgroundContext.watch()])
  console.log('[build] 监听中：src/index.tsx + src/background.ts')
} else {
  await Promise.all([build(renderer), build(background)])
  console.log('[build] 完成：dist/index.js + dist/background.js + dist/vendor/ai')
}
