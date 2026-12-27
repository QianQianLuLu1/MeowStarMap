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
  'dist/background.js',
  'lib/nuan5_decryption.dll',
  'lib/nikki_params_bridge.dll',
  'lib/THIRD-PARTY-LICENSES.txt',
  'NOTICE.txt'
]
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`缺少文件：${file}`)
}

const native = path.join(
  root,
  'node_modules',
  '@koromix',
  'koffi-win32-x64',
  'win32_x64',
  'koffi.node'
)
if (!fs.existsSync(native)) {
  throw new Error('缺少 koffi 预编译模块，请先 npm install（仅 Windows x64 可打包）')
}

fs.rmSync(stage, { recursive: true, force: true })
fs.rmSync(zipPath, { force: true })
fs.mkdirSync(stage, { recursive: true })

const copy = (from, to = from) => {
  const src = path.join(root, from)
  const dest = path.join(stage, to)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.cpSync(src, dest, { recursive: true })
}

copy('manifest.json')
copy('dist/background.js', 'background.js')
copy('lib/nuan5_decryption.dll', 'lib/nuan5_decryption.dll')
copy('lib/nikki_params_bridge.dll')
copy('lib/THIRD-PARTY-LICENSES.txt')
copy('NOTICE.txt')
copy('node_modules/koffi', 'node_modules/koffi')
copy('node_modules/@koromix/koffi-win32-x64', 'node_modules/@koromix/koffi-win32-x64')
copy('node_modules/exifr', 'node_modules/exifr')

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
  execFileSync('zip', ['-q', '-r', zipPath, '.'], { stdio: 'inherit', cwd: stage })
}

fs.rmSync(stage, { recursive: true, force: true })
console.log(`[pack] ${zipPath}`)
