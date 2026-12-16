import { useEffect, useState } from 'react'
import { closeInstaller, getInstallLog } from '../api'

interface FailureStepProps {
  error: string
  onBack: () => void
  mode?: 'install' | 'uninstall'
}

const FailureStep = ({ error, onBack, mode = 'install' }: FailureStepProps): React.JSX.Element => {
  const [logs, setLogs] = useState<string[]>([])
  const uninstallMode = mode === 'uninstall'
  const canceled = error.includes('已取消')

  useEffect(() => {
    getInstallLog()
      .then(setLogs)
      .catch(() => {
        // 日志只用于排查，读取失败不影响返回/关闭
      })
  }, [])

  return (
    <div className="failure-page">
      <h1>
        {uninstallMode ? (canceled ? '卸载已取消' : '卸载失败') : canceled ? '安装已取消' : '安装失败'}
      </h1>
      <p className="lead">
        {uninstallMode
          ? '部分内容可能已经删除；可以重试继续清理，或查看卸载日志后手动处理。'
          : canceled
            ? '已回滚到安装前状态，已安装的旧版本不受影响。'
            : '请查看安装日志后重试；旧版本是否保留以日志中的回滚结果为准。'}
      </p>

      <div role="alert" className="failure-error">{error}</div>

      <div className="install-log failure-log" tabIndex={0} aria-label={uninstallMode ? '卸载日志' : '安装日志'}>
        {logs.length > 0 ? logs.join('\n') : uninstallMode ? '未获取到卸载日志' : '未获取到安装日志'}
      </div>

      <div className="failure-actions">
        <button type="button" className="ghost" onClick={onBack}>
          {uninstallMode ? '重试卸载' : '返回安装选项'}
        </button>
        <button type="button" className="ghost" onClick={() => void closeInstaller()}>
          {uninstallMode ? '关闭卸载程序' : '关闭安装程序'}
        </button>
      </div>
    </div>
  )
}

export default FailureStep
