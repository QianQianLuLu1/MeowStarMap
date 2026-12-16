import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { cancelInstall, getInstallLog, getInstallProgress } from '../api'

interface ProgressPayload {
  percent: number
  message: string
  cancellable?: boolean
}

interface ProgressStepProps {
  mode?: 'install' | 'uninstall'
}

// 事件和轮询可能乱序返回。百分比、阶段文案和可取消状态必须来自同一进度。
function mergeProgress(prev: ProgressPayload, next: ProgressPayload): ProgressPayload {
  if (next.percent < prev.percent) return prev
  const cancellable = prev.cancellable !== false && next.cancellable !== false
  if (next.percent === prev.percent && next.message === prev.message && cancellable === prev.cancellable) return prev
  return { ...next, cancellable }
}

const ProgressStep = ({ mode = 'install' }: ProgressStepProps): React.JSX.Element => {
  const uninstallMode = mode === 'uninstall'
  const [progress, setProgress] = useState<ProgressPayload>({
    percent: 0,
    message: uninstallMode ? '准备卸载' : '准备安装',
    cancellable: true
  })
  const [logs, setLogs] = useState('')
  const logView = useRef<HTMLDivElement>(null)
  const followLog = useRef(true)
  const [canceling, setCanceling] = useState(false)

  useLayoutEffect(() => {
    const node = logView.current
    if (node && followLog.current) node.scrollTop = node.scrollHeight
  }, [logs])

  useEffect(() => {
    let alive = true
    const timer = setInterval(() => {
      void Promise.all([getInstallProgress(), getInstallLog()])
        .then(([next, nextLogs]) => {
          if (!alive) return
          setProgress(prev => mergeProgress(prev, next))
          setLogs(nextLogs.join('\n'))
        })
        .catch(() => {
          // 安装尚未开始/已完成时允许失败，下一轮重试
        })
    }, 250)

    let unlisten: (() => void) | undefined
    const pending = listen<ProgressPayload>('installer-progress', (event) => {
      if (alive) setProgress(prev => mergeProgress(prev, event.payload))
    })
    void pending
      .then((fn) => {
        if (alive) {
          unlisten = fn
        } else {
          fn()
        }
      })
      .catch(() => {
        // 事件通道不可用时由轮询兜底
      })

    return () => {
      alive = false
      clearInterval(timer)
      unlisten?.()
    }
  }, [])

  const handleCancel = async (): Promise<void> => {
    setCanceling(true)
    try {
      await cancelInstall()
    } catch {
      setCanceling(false)
    }
  }

  const percent = Math.min(100, Math.max(0, progress.percent))
  const label = uninstallMode ? '卸载' : '安装'
  return (
    <div className="progress-page">
      <h1>{uninstallMode ? '正在卸载' : '正在安装'}</h1>
      <p className="lead" role="status">{progress.message}</p>

      <div className="progress-track" role="progressbar" aria-label={label + '进度'}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className="progress-fill" style={{ transform: `scaleX(${percent / 100})` }} />
      </div>
      <p className="progress-value">{percent}%</p>

      <div
        ref={logView}
        className="install-log"
        tabIndex={0}
        aria-label={label + '日志'}
        onScroll={({ currentTarget: node }) => {
          followLog.current = node.scrollHeight - node.scrollTop - node.clientHeight < 2
        }}
      >
        {logs || `等待${label}日志…`}
      </div>

      <div className="progress-footer">
        <p className="lead">
          {uninstallMode
            ? '卸载正在进行，请勿关闭窗口或关机。'
            : progress.cancellable === false
              ? '文件替换已进入不可逆提交点，安装将继续完成。'
              : '取消后会回滚到安装前状态，已安装的旧版本不受影响。'}
        </p>
        {!uninstallMode && (
          <button
            type="button"
            className="ghost"
            aria-busy={canceling}
            disabled={canceling || progress.cancellable === false}
            onClick={() => void handleCancel()}
          >
            {canceling ? '正在取消…' : '取消安装'}
          </button>
        )}
      </div>
    </div>
  )
}

export default ProgressStep
