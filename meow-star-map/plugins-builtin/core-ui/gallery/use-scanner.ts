import { useCallback, useEffect, useState } from 'react'
import type { ScanComplete, ScannerStatus } from '@shared/contracts/domains/scanner'
import { invoke } from '@shared/plugin-sdk'

export interface ScannerController {
  status: ScannerStatus | null
  running: boolean
  lastResult: ScanComplete | null
  start(): void
  stop(): void
}

export function useScanner(): ScannerController {
  const [status, setStatus] = useState<ScannerStatus | null>(null)
  const [lastResult, setLastResult] = useState<ScanComplete | null>(null)

  useEffect(() => {
    let cancelled = false
    invoke('scanner:status', {})
      .then((value) => {
        if (!cancelled) setStatus(value)
      })
      .catch(() => {
        // 状态查询失败不阻塞浏览
      })
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    if (!bridge?.on) return () => { cancelled = true }
    const offProgress = bridge.on('scanner:progress', (payload) => {
      setStatus(payload as ScannerStatus)
    })
    const offComplete = bridge.on('scanner:complete', (payload) => {
      setLastResult(payload as ScanComplete)
      setStatus((prev) =>
        prev
          ? { ...prev, status: 'done', phase: 'done', finishedAt: new Date().toISOString() }
          : prev
      )
    })
    return () => {
      cancelled = true
      offProgress()
      offComplete()
    }
  }, [])

  const start = useCallback(() => {
    setLastResult(null)
    invoke('scanner:start', { incremental: true }).catch((err: unknown) => {
      setLastResult({
        success: false,
        message: err instanceof Error ? err.message : String(err),
        found: 0,
        saved: 0,
        roots: []
      })
    })
  }, [])

  const stop = useCallback(() => {
    invoke('scanner:stop', {}).catch(() => {
      // 停止失败时等待 worker 自行结束
    })
  }, [])

  const running = status?.status === 'running' || status?.status === 'stopping'

  return { status, running, lastResult, start, stop }
}
