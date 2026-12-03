/// <reference types="vite/client" />

interface MsmBridge {
  call(channel: string, input?: unknown): Promise<unknown>
}

interface Window {
  msm: MsmBridge
}
