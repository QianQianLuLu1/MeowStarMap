#!/usr/bin/env node
/**
 * 门禁桥接器：把 npm script 转发到独立的门禁项目（NikkiGallery-Gates）。
 *
 * 门禁是可选项目：仓库本身不内置门禁实现，日常开发也不需要它。
 * 只在向主仓库提交 PR 前，检出 / 更新门禁项目并跑 `npm run gate:all`。
 *
 * 查找顺序：
 *   1. 环境变量 NIKKIGALLERY_GATES（门禁项目根目录）
 *   2. 本仓库同级目录 ../NikkiGallery-Gates
 *   3. 本仓库同级目录 ../nikkigallery-gates
 *
 * 找不到时：
 *   - 带 --require 的入口（verify / gate:all 等人工门禁）→ 退出码 1，明确提示
 *   - 不带 --require 的入口（打包链的 dist 检查）→ 打印提示后退出码 0，不阻塞本地构建
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '..')

const CANDIDATES = [
  process.env.NIKKIGALLERY_GATES,
  path.join(REPO_ROOT, '..', 'NikkiGallery-Gates'),
  path.join(REPO_ROOT, '..', 'nikkigallery-gates')
].filter((v) => typeof v === 'string' && v.trim().length > 0)

function findGateProject() {
  for (const dir of CANDIDATES) {
    const cli = path.join(dir, 'src', 'cli.mjs')
    if (fs.existsSync(cli)) return { dir, cli }
  }
  return null
}

function parse(argv) {
  const passthrough = []
  const gates = []
  let require = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      passthrough.push(...argv.slice(i + 1))
      break
    }
    if (a === '--require') {
      require = true
      continue
    }
    gates.push(a)
  }
  return { gates, require, passthrough }
}

const { gates, require: required, passthrough } = parse(process.argv.slice(2))
const found = findGateProject()

if (!found) {
  const msg = [
    '[gate-bridge] 未找到可选门禁项目 NikkiGallery-Gates。',
    '  门禁只在「向主仓库提交 PR 前」需要，日常开发可以忽略本条提示。',
    '  准备提 PR 时：',
    '    git clone <门禁仓库地址> ../NikkiGallery-Gates',
    '    cd ../NikkiGallery-Gates && npm install',
    '    cd - && npm run gate:all',
    '  或用 NIKKIGALLERY_GATES=<门禁项目路径> 指定位置。'
  ].join('\n')
  if (required) {
    process.stderr.write(msg + '\n')
    process.exit(1)
  }
  process.stdout.write(msg + '\n[gate-bridge] 已跳过（非 PR 流程，不阻塞）。\n')
  process.exit(0)
}

if (gates.length === 0) {
  process.stdout.write('[gate-bridge] 用法: npm run gate -- <gate|all> [-- <参数>]\n')
  process.stdout.write('[gate-bridge] 列出全部门禁: npm run gate -- --help\n')
  process.exit(0)
}

const args = [found.cli, '--repo', REPO_ROOT, ...gates]
if (passthrough.length) args.push('--', ...passthrough)

const child = spawn(process.execPath, args, { stdio: 'inherit', cwd: REPO_ROOT })
child.on('exit', (code) => process.exit(code ?? 1))
child.on('error', (err) => {
  process.stderr.write(`[gate-bridge] 启动门禁失败: ${err.message}\n`)
  process.exit(1)
})
