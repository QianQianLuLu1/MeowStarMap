import { useEffect, useState } from 'react'
import type { UpdateCheckResult } from '@shared/contracts/domains/update'
import { invoke } from '@shared/plugin-sdk'
import { MotionPresence, MotionSurface } from '@plugins/core-ui/motion'
import { IconClose, IconRefresh } from '@shared/plugin-ui/icons'

let startupCheck: Promise<UpdateCheckResult | null> | null = null

function checkStartupUpdate(): Promise<UpdateCheckResult | null> {
  if (!startupCheck) {
    startupCheck = invoke('update:check', undefined).catch(() => null)
  }
  return startupCheck
}

/** 启动静默检查更新：失败不打扰，仅发现新版本时浮出提示 */
export function UpdateNotice() {
  const [update, setUpdate] = useState<UpdateCheckResult | null>(null)
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void checkStartupUpdate().then((result) => {
      if (active && result?.status === 'available' && result.latestVersion) {
        setUpdate(result)
      }
    })
    return () => {
      active = false
    }
  }, [])

  const handleInstall = (): void => {
    setInstalling(true)
    setError(null)
    invoke('update:install', undefined).catch((err: unknown) => {
      setInstalling(false)
      setError(err instanceof Error ? err.message : String(err))
    })
  }

  const size = update?.size ? ` · ${(update.size / 1024 / 1024).toFixed(1)} MB` : ''

  return (
    <div className="app-no-drag fixed bottom-11 right-4 z-40 w-[300px]">
      <MotionPresence>
        {update && (
          <MotionSurface
            group="feedback"
            preset="toast"
            className="rounded-xl border border-line bg-surface p-3 text-xs shadow-xl"
          >
            <div className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0 text-accent">
                <IconRefresh size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-medium text-ink">发现新版本 v{update.latestVersion}</div>
                <div className="mt-0.5 text-ink-3">当前 v{update.currentVersion}{size}</div>
              </div>
              <button
                type="button"
                title="忽略"
                aria-label="忽略"
                onClick={() => setUpdate(null)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-hover hover:text-ink"
              >
                <IconClose size={12} />
              </button>
            </div>
            {error && <div role="alert" className="mt-2 break-words text-[11px] text-danger">{error}</div>}
            <div className="mt-2.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setUpdate(null)}
                className="rounded-full px-2.5 py-1 text-[11px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
              >
                稍后
              </button>
              <button
                type="button"
                data-variant="primary"
                disabled={installing}
                onClick={handleInstall}
                className="msm-accent-fill rounded-full px-2.5 py-1 text-[11px] disabled:opacity-50"
              >
                {installing ? '下载校验中…' : '下载并安装'}
              </button>
            </div>
          </MotionSurface>
        )}
      </MotionPresence>
    </div>
  )
}
