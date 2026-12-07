/**
 * 打包成可安装的插件 zip：manifest.json + dist/
 *
 * Windows 用系统自带 PowerShell 的 Compress-Archive；
 * macOS / Linux 用 zip 命令。都不引入额外依赖。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const root = process.cwd()
const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'))
const releaseDir = path.join(root, 'release')
const zipPath = path.join(releaseDir, `${manifest.name}-${manifest.version}.zip`)

mkdirSync(releaseDir, { recursive: true })
rmSync(zipPath, { force: true })

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: root })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function psQuote(value) {
  return `'${value.replaceAll("'", "''")}'`
}

if (process.platform === 'win32') {
  // Compress-Archive 会把条目名写成反斜杠（dist\index.js），安装器按安全相对路径
  // 校验时会整包拒绝；这里用 .NET ZipFile 显式写正斜杠条目。
  const rootPrefix = root.length + 1 // 去掉 "<root>\" 前缀
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.IO.Compression',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `$zip=[System.IO.Compression.ZipFile]::Open(${psQuote(zipPath)},'Create')`,
    'try {',
    `  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,${psQuote(
      path.join(root, 'manifest.json')
    )},'manifest.json') | Out-Null`,
    `  Get-ChildItem -LiteralPath ${psQuote(
      path.join(root, 'dist')
    )} -Recurse -File | ForEach-Object {`,
    `    $rel=$_.FullName.Substring(${rootPrefix}).Replace([char]92,'/')`,
    '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$_.FullName,$rel) | Out-Null',
    '  }',
    '} finally { $zip.Dispose() }'
  ].join('\n')
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
} else {
  run('zip', ['-r', '-q', zipPath, 'manifest.json', 'dist'])
}

console.log(`[pack] 完成：${path.relative(root, zipPath)}`)
console.log('[pack] 在客户端「设置 → 插件管理 → 安装插件」选择该 zip')
