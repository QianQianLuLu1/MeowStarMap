import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
if (process.platform !== 'win32' || process.arch !== 'x64') {
  console.warn('[native] 仅 Windows x64 构建原生解析库，其余平台保留基础功能')
} else {
  const result = spawnSync(
    'cargo',
    [
      'build',
      '--locked',
      '--release',
      '--manifest-path',
      'native/Cargo.toml',
      '--target-dir',
      'native/target',
      '--target',
      'x86_64-pc-windows-msvc'
    ],
    { cwd: root, stdio: 'inherit', windowsHide: true }
  )
  if (result.error || result.status !== 0) {
    throw new Error('无法构建离线解析库，请检查 Rust MSVC 工具链和 Windows SDK')
  }
  const filename = 'nikki_params_bridge.dll'
  const from = path.join(root, 'native/target/x86_64-pc-windows-msvc/release', filename)
  const to = path.join(root, 'lib', filename)
  if (!existsSync(to) || !readFileSync(from).equals(readFileSync(to))) {
    const temp = path.join(root, 'lib', '.nikki_params_bridge-' + process.pid + '.tmp')
    try {
      copyFileSync(from, temp)
      renameSync(temp, to)
    } finally {
      rmSync(temp, { force: true })
    }
  }
}
