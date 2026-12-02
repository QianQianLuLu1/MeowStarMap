// @vitest-environment jsdom
/**
 * AboutPage（关于）顶层页面渲染契约。
 *
 * 「关于」原为设置页的一个分组，迁出后由任务栏独立入口承载。本套件钉两件事：
 * ① 页头标题与三块内容（应用信息 / 联系方式 / 致谢与开源协议）真实渲染；
 * ② 三块标题取自 `about-sections.tsx` 既有的块标题键，证明页面**复用**既有组件
 *    而不是另写一份实现（重复实现会让同一信息出现两种排版与两套键）。
 *
 * 运行：npx vitest run src/renderer/pages/AboutPage.test.tsx
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { AboutPage } from './AboutPage'

beforeEach(() => {
  // 两块关于内容在 mount 时读版本号；缺它会在 effect 里 TypeError 崩掉整棵树
  ;(window as unknown as { electronAPI: unknown }).electronAPI = {
    app: { getVersion: vi.fn(async () => '2.5.7') },
    shell: { openExternal: vi.fn(async () => undefined) }
  }
})

describe('AboutPage（关于）：顶层页面渲染', () => {
  it('页头为「关于」，并渲染应用信息 / 联系方式 / 致谢与开源协议三块', async () => {
    render(<AboutPage />)
    // 先等两块读完版本号落地，避免断言在 effect 完成前结束（act 告警）
    await screen.findByText('v2.5.7')

    expect(screen.getByRole('heading', { level: 2, name: '关于' })).toBeInTheDocument()
    // 三块标题即 about-sections 各自 SectionShell 的 h3，与导航按钮 role 天然区分
    for (const title of ['应用信息', '联系方式', '致谢与开源协议']) {
      expect(screen.getByRole('heading', { level: 3, name: title })).toBeInTheDocument()
    }
  })

  it('渲染真实内容而非空壳：版本号、开发者与仓库地址均在页面内', async () => {
    render(<AboutPage />)

    expect(await screen.findByText('v2.5.7')).toBeInTheDocument()
    expect(screen.getByText('QianLu')).toBeInTheDocument()
    expect(screen.getByText('Meow Star Map')).toBeInTheDocument()
  })

  it('只依赖 about 分块模块，不经 settings/sections 全量 barrel', () => {
    // 关于页只消费两块组件；走 barrel 会把设置页全量分区挂进关于页 chunk，
    // 与文件头「只复用 about-sections.tsx」的声明不一致。
    const source = readFileSync(
      path.resolve(process.cwd(), 'src/renderer/pages/AboutPage.tsx'),
      'utf8'
    )

    expect(source).toContain("from './settings/about-sections'")
    expect(source).not.toContain("from './settings/sections'")
  })
})
