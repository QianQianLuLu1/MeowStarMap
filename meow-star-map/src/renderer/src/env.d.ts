/// <reference types="vite/client" />

interface MsmBridge {
  call(channel: string, input?: unknown): Promise<unknown>
  on(event: string, listener: (payload: unknown) => void): () => void
}

interface Window {
  msm: MsmBridge
}
