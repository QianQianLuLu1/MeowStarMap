import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as sdk from '@shared/plugin-sdk'
import type { RendererPlugin } from '@shared/plugin-sdk'

/**
 * 第三方插件构建约定：rollup IIFE，`output.name = 'MSM_PLUGIN'`，
 * 外部依赖映射到 `MSM_HOST`（react / react/jsx-runtime / react-dom / react-dom/client / sdk）。
 */
const HOST_GLOBALS = Object.freeze({ React, jsxRuntime, ReactDOM, ReactDOMClient, sdk })

export interface PluginModule {
  activate(ctx: Parameters<RendererPlugin['activate']>[0]): void | Promise<void>
  deactivate?(): void
}

export function evaluatePluginBundle(source: string): PluginModule {
  let exported: unknown
  try {
    const factory = new Function(
      'MSM_HOST',
      `\n${source}\n;return typeof MSM_PLUGIN === 'undefined' ? undefined : MSM_PLUGIN`
    )
    exported = factory(HOST_GLOBALS)
  } catch (error) {
    throw new Error(`插件脚本执行失败：${errorMessage(error)}`)
  }
  if (!exported || typeof exported !== 'object') {
    throw new Error('插件未导出 MSM_PLUGIN（请检查打包配置 output.name）')
  }
  const mod = exported as Partial<PluginModule>
  if (typeof mod.activate !== 'function') {
    throw new Error('插件缺少 activate(ctx) 导出')
  }
  return {
    activate: mod.activate,
    ...(typeof mod.deactivate === 'function' ? { deactivate: mod.deactivate } : {})
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
