#!/usr/bin/env node
/**
 * 组装内置插件运行时目录（electron-builder extraResources → resources/builtin-plugins）。
 * 解码器源码在 plugins/nikki-decoder-plugin；打包前跑一次插件自身 esbuild，
 * 再按安装后的布局平铺入口、原生库与运行时依赖。
 *
 * 依赖前提：先在该插件目录执行 npm install（koffi/exifr/esbuild）。
 * 用法：node scripts/build-builtin.mjs
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const root = process.cwd()
const project = path.join(root, 'plugins', 'nikki-decoder-plugin')
const out = path.join(root, 'build', 'builtin-plugins', 'nikki.decoder')

function fail(message) {
  console.error(`[build-builtin] ✗ ${message}`)
  process.exit(1)
}

if (!fs.existsSync(path.join(project, 'node_modules', 'esbuild'))) {
  fail(`缺少插件依赖：请先在 ${path.relative(root, project)} 执行 npm install`)
}

const built = spawnSync(process.execPath, [path.join(project, 'scripts', 'build.mjs')], {
  cwd: project,
  stdio: 'inherit'
})
if (built.status !== 0) fail('解码器 esbuild 构建失败')

function copy(from, to = from) {
  const src = path.join(project, from)
  if (!fs.existsSync(src)) fail(`缺少文件：${from}`)
  const dest = path.join(out, to)
  const copyEntry = (source, target) => {
    const stat = fs.statSync(source)
    if (stat.isDirectory()) {
      fs.mkdirSync(target, { recursive: true })
      for (const name of fs.readdirSync(source)) {
        copyEntry(path.join(source, name), path.join(target, name))
      }
      return
    }
    fs.copyFileSync(source, target)
  }
  copyEntry(src, dest)
}

fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
copy('manifest.json')
copy('dist/background.js', 'background.js')
// 入口是 ESM；显式标记模块类型，避免 Node 语法探测重解析
fs.writeFileSync(
  path.join(out, 'package.json'),
  `${JSON.stringify({ name: 'msm-builtin-nikki-decoder', private: true, type: 'module' }, null, 2)}\n`
)
copy('lib')
copy('NOTICE.txt')
copy('node_modules/koffi', 'node_modules/koffi')
copy('node_modules/@koromix/koffi-win32-x64', 'node_modules/@koromix/koffi-win32-x64')
copy('node_modules/exifr', 'node_modules/exifr')

const native = path.join(out, 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64', 'koffi.node')
if (!fs.existsSync(native)) fail('缺少 koffi 预编译模块 koffi.node')

console.log(`[build-builtin] ✓ ${path.relative(root, out)}`)
