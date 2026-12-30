/**
 * 契约事件名白名单（零依赖模块）。
 *
 * preload 运行在沙箱里，不能 require 外部依赖；事件名校验必须与 zod 事件表分离，
 * 否则引入 zod 会导致 preload 加载失败。payload 校验仍在主进程与渲染层完成。
 */

export const CONTRACT_EVENT = 'contract:event'

export const CONTRACT_EVENT_NAMES = [
  'scanner:progress',
  'scanner:complete',
  'media:updated',
  'plugins:task',
  'plugins:notice',
  'ai:model-progress',
  'settings:changed',
  'plugins:event',
  'window:state',
  'window:fullscreen',
  'window:resized'
] as const

export type ContractEventName = (typeof CONTRACT_EVENT_NAMES)[number]

export function isKnownEventName(name: string): name is ContractEventName {
  return (CONTRACT_EVENT_NAMES as readonly string[]).includes(name)
}
