import { useEffect, useState } from 'react'
import { validateManifest } from '@shared/plugin-kernel/manifest'
import { invoke, type RendererPlugin } from '@shared/plugin-sdk'

function DemoPage() {
  const [count, setCount] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    invoke('plugins:list', undefined)
      .then((list) => {
        if (!cancelled) setCount(list.length)
      })
      .catch(() => {
        if (!cancelled) setCount(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <section className="space-y-4">
      <header>
        <h1 className="text-2xl font-semibold">扩展示例</h1>
        <p className="mt-1 text-sm text-neutral-400">
          内置扩展插件示例：在「设置」中禁用/启用后，侧边栏入口会随应用重载出现或消失。
        </p>
      </header>
      <p className="text-sm text-neutral-300">当前已装配插件数：{count ?? '加载中…'}</p>
    </section>
  )
}

export const plugin: RendererPlugin = {
  manifest: validateManifest({
    name: 'meow-star-map.example-extension',
    version: '0.1.0',
    kind: 'extension',
    type: 'renderer',
    description: '示例扩展插件：演示运行时启停与热拔插',
    engines: { meowStarMap: '^0.1.0' },
    slots: ['page', 'sidebar.entry']
  }),
  activate(ctx) {
    ctx.registerPage({ id: 'extension:demo', title: '扩展示例', component: DemoPage })
    ctx.registerSidebarEntry({ pageId: 'extension:demo', label: '扩展示例', order: 50 })
  }
}
