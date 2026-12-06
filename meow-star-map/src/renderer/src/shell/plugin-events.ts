import type { PluginEventMessage } from '@shared/contracts/events'

type Listener = (payload: unknown) => void

const listeners = new Map<string, Map<string, Set<Listener>>>()
let attached = false

function ensureAttached(): void {
  if (attached) return
  attached = true
  const bridge = typeof window === 'undefined' ? undefined : window.msm
  if (!bridge?.on) return
  bridge.on('plugins:event', (raw) => {
    const message = raw as PluginEventMessage
    if (!message || typeof message.plugin !== 'string' || typeof message.name !== 'string') return
    for (const listener of listeners.get(message.plugin)?.get(message.name) ?? []) {
      try {
        listener(message.payload)
      } catch (error) {
        console.error(`[shell] 插件事件处理失败 ${message.plugin}:${message.name}`, error)
      }
    }
  })
}

/** 订阅插件后台推送给自身渲染层的事件；返回取消订阅函数 */
export function onPluginEvent(
  plugin: string,
  name: string,
  listener: Listener
): () => void {
  ensureAttached()
  let byName = listeners.get(plugin)
  if (!byName) {
    byName = new Map()
    listeners.set(plugin, byName)
  }
  let set = byName.get(name)
  if (!set) {
    set = new Set()
    byName.set(name, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set?.size === 0) byName?.delete(name)
    if (byName?.size === 0) listeners.delete(plugin)
  }
}
