import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
const outDir = path.join(root, 'release')
const stage = path.join(outDir, '.stage')
const zipPath = path.join(outDir, `${manifest.name}-${manifest.version}.zip`)
const required = [
  'manifest.json',
  'dist/index.js',
  'dist/background.js',
  'dist/NOTICE.txt',
  'dist/vendor/ai/ort.wasm.bundle.min.mjs',
  'dist/vendor/ai/ort-wasm-simd-threaded.wasm',
  'dist/vendor/ai/u2netp.onnx',
  'dist/vendor/ai/migan_pipeline_v2.onnx'
]
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`缺少构建产物：${file}`)
}

fs.rmSync(stage, { recursive: true, force: true })
fs.rmSync(zipPath, { force: true })
fs.mkdirSync(stage, { recursive: true })
fs.copyFileSync(path.join(root, 'manifest.json'), path.join(stage, 'manifest.json'))
fs.cpSync(path.join(root, 'dist'), path.join(stage, 'dist'), { recursive: true })

if (process.platform === 'win32') {
  const rootPrefix = stage.length + 1
  const psQuote = (value) => `'${value.replaceAll("'", "''")}'`
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.IO.Compression',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `$zip=[System.IO.Compression.ZipFile]::Open(${psQuote(zipPath)},'Create')`,
    'try {',
    `  Get-ChildItem -LiteralPath ${psQuote(stage)} -Recurse -File | ForEach-Object {`,
    `    $rel=$_.FullName.Substring(${rootPrefix}).Replace([char]92,'/')`,
    '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$_.FullName,$rel) | Out-Null',
    '  }',
    '} finally { $zip.Dispose() }'
  ].join('\n')
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'inherit'
  })
} else {
  execFileSync(
    'zip',
    ['-q', '-r', zipPath, '.'],
    { stdio: 'inherit', cwd: stage }
  )
}

fs.rmSync(stage, { recursive: true, force: true })
console.log(`[pack] ${zipPath}`)
