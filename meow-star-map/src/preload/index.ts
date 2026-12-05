import { contextBridge, ipcRenderer } from 'electron'
import { isKnownEventName, CONTRACT_EVENT } from '../shared/contracts/event-names'
import { CONTRACT_CALL } from '../shared/contracts/registry'

const api = {
  call(channel: string, input?: unknown): Promise<unknown> {
    // 原样透传：void 契约（如 plugins:list）传 undefined 才合法
    return ipcRenderer.invoke(CONTRACT_CALL, channel, input)
  },
  /** 订阅主进程契约事件；只允许事件表中的名字 */
  on(event: string, listener: (payload: unknown) => void): () => void {
    if (!isKnownEventName(event)) throw new Error(`未知事件: ${event}`)
    const handler = (_event: Electron.IpcRendererEvent, name: string, payload: unknown): void => {
      if (name === event) listener(payload)
    }
    ipcRenderer.on(CONTRACT_EVENT, handler)
    return () => ipcRenderer.removeListener(CONTRACT_EVENT, handler)
  }
}

contextBridge.exposeInMainWorld('msm', api)

export type MsmBridge = typeof api
