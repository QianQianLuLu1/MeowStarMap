import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
const outDir = path.join(root, 'release')
const stage = path.join(outDir, '.stage')
const zipPath = path.join(outDir, `${manifest.name}-${manifest.version}.zip`)
const entry = manifest.entry

const argv = process.argv.slice(2)
const signKey = argv.includes('--sign') ? argv[argv.indexOf('--sign') + 1] : null

for (const file of ['manifest.json', 'dist/index.js']) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`缺少构建产物：${file}`)
}

fs.rmSync(stage, { recursive: true, force: true })
fs.rmSync(zipPath, { force: true })
fs.mkdirSync(path.dirname(path.join(stage, entry)), { recursive: true })
fs.copyFileSync(path.join(root, 'manifest.json'), path.join(stage, 'manifest.json'))
fs.copyFileSync(path.join(root, 'dist/index.js'), path.join(stage, ...entry.split('/')))
fs.cpSync(path.join(root, 'assets'), path.join(stage, 'assets'), { recursive: true })

if (signKey) {
  // 必须对最终打进 zip 的这组文件签名：先签名再压缩，assets 才会进签名摘要
  execFileSync('node', [path.join(root, '../../scripts/sign-plugin.mjs'), stage, '--key', signKey], {
    stdio: 'inherit'
  })
}

const listFiles = (dir, prefix = '') => {
  const files = []
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name
    if (item.isDirectory()) files.push(...listFiles(path.join(dir, item.name), rel))
    else if (item.isFile()) files.push(rel)
  }
  return files
}
const expected = listFiles(stage).sort()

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

// 防止再出现「签名包里漏掉 assets」：逐条核对 zip 中央目录
const listZipEntries = (file) => {
  const buf = fs.readFileSync(file)
  const names = []
  for (let i = 0; i < buf.length - 46; i += 1) {
    if (buf.readUInt32LE(i) !== 0x02014b50) continue
    const nameLength = buf.readUInt16LE(i + 28)
    names.push(buf.toString('utf8', i + 46, i + 46 + nameLength))
  }
  return names
}
const entries = new Set(listZipEntries(zipPath))
const missing = expected.filter((file) => !entries.has(file))
if (missing.length > 0) {
  throw new Error(`打包结果缺少 ${missing.length} 个文件：${missing.slice(0, 5).join(', ')}`)
}

fs.rmSync(stage, { recursive: true, force: true })
console.log(`[pack] ${zipPath}（${expected.length} 个文件）`)
