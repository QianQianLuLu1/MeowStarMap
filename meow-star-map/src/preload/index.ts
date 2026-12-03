import { contextBridge, ipcRenderer } from 'electron'
import { CONTRACT_CALL } from '../shared/contracts/registry'

const api = {
  call(channel: string, input?: unknown): Promise<unknown> {
    return ipcRenderer.invoke(CONTRACT_CALL, channel, input)
  }
}

contextBridge.exposeInMainWorld('msm', api)

export type MsmBridge = typeof api
