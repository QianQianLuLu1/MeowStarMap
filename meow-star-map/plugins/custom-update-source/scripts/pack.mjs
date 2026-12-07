import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'))
const outDir = path.resolve('release')
const stage = path.join(outDir, '.stage')
const zipPath = path.join(outDir, `${manifest.name}-${manifest.version}.zip`)

for (const file of ['manifest.json', 'dist/index.js']) {
  if (!fs.existsSync(file)) throw new Error(`缺少构建产物：${file}`)
}

fs.rmSync(stage, { recursive: true, force: true })
fs.rmSync(zipPath, { force: true })
fs.mkdirSync(stage, { recursive: true })
fs.copyFileSync('manifest.json', path.join(stage, 'manifest.json'))
fs.copyFileSync('dist/index.js', path.join(stage, 'index.js'))

if (process.platform === 'win32') {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Compress-Archive -Path 'manifest.json','index.js' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
    ],
    { stdio: 'inherit', cwd: stage }
  )
} else {
  execFileSync('zip', ['-q', '-j', zipPath, path.join(stage, 'manifest.json'), path.join(stage, 'index.js')], {
    stdio: 'inherit'
  })
}

fs.rmSync(stage, { recursive: true, force: true })
console.log(`[pack] ${zipPath}`)
