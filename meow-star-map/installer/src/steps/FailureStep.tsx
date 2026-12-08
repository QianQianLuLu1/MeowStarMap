import { useEffect, useState } from 'react'
import { closeInstaller, getInstallLog } from '../api'

interface FailureStepProps {
  error: string
  onBack: () => void
}

const FailureStep = ({ error, onBack }: FailureStepProps): React.JSX.Element => {
  const [logs, setLogs] = useState<string[]>([])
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
      <h1>{canceled ? '安装已取消' : '安装失败'}</h1>
      <p className="lead">
        {canceled
          ? '已回滚到安装前状态，已安装的旧版本不受影响。'
          : '请查看安装日志后重试；旧版本是否保留以日志中的回滚结果为准。'}
      </p>

      <div className="failure-error">{error}</div>

      <div className="install-log failure-log" aria-label="安装日志">
        {logs.length > 0 ? logs.join('\n') : '未获取到安装日志'}
      </div>

      <div className="failure-actions">
        <button type="button" className="ghost" onClick={onBack}>
          返回安装选项
        </button>
        <button type="button" className="ghost" onClick={() => void closeInstaller()}>
          关闭安装程序
        </button>
      </div>
    </div>
  )
}

export default FailureStep
