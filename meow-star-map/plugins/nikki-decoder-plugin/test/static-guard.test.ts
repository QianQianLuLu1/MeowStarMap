import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '..')

function collectTs(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'places.generated.ts') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) out.push(...collectTs(full))
    else if (/\.(ts|mts|js|mjs)$/.test(name)) out.push(full)
  }
  return out
}

describe('离线与隐私静态守卫', () => {
  const files = collectTs(path.join(root, 'src'))

  it('源码不含任何联网导出引用、fetch 或 URL（正常）', () => {
    expect(files.length).toBeGreaterThan(5)
    for (const file of files) {
      const content = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(?<!:)\/\/.*$/gm, '')
      const rel = path.relative(root, file)
      expect(content, rel).not.toMatch(/_decode_network/)
      expect(content, rel).not.toMatch(/\bctx\.net\b/)
      expect(content, rel).not.toMatch(/\bfetch\s*\(/)
      expect(content, rel).not.toMatch(/https?:\/\//)
      expect(content, rel).not.toMatch(/require\(['"]node:(http|https|net)['"]\)/)
    }
  })

  it('manifest 不声明网络权限，背景入口只注册处理器（边界）', () => {
    const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8')) as {
      permissions: string[]
      entry?: string
    }
    expect(manifest.permissions).toEqual(['library.read', 'files.read', 'files.write'])
    const background = readFileSync(path.join(root, 'src', 'background.ts'), 'utf8')
    expect(background).not.toMatch(/\bnet\b/)
    expect(background).not.toMatch(/koffi/)
  })

  it('日志模块不含原始错误对象/路径输出入口（异常防御）', () => {
    const log = readFileSync(path.join(root, 'src', 'log.ts'), 'utf8')
    expect(log).not.toMatch(/stack/)
    expect(log).not.toMatch(/JSON\.stringify\(fields\)/)
  })
})