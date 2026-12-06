import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'))
const outDir = path.resolve('release')
fs.mkdirSync(outDir, { recursive: true })
const zipPath = path.join(outDir, `${manifest.name}-${manifest.version}.zip`)
fs.rmSync(zipPath, { force: true })

const files = ['manifest.json', 'dist/index.js', 'dist/background.js']
for (const file of files) {
  if (!fs.existsSync(file)) throw new Error(`缺少构建产物：${file}`)
}

if (process.platform === 'win32') {
  const list = files.map((file) => `'${file.replace(/'/g, "''")}'`).join(',')
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Compress-Archive -Path ${list} -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
    ],
    { stdio: 'inherit' }
  )
} else {
  execFileSync('zip', ['-q', zipPath, ...files], { stdio: 'inherit' })
}

console.log(`[pack] ${zipPath}`)
