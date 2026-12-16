import type { UninstallSummary } from '../types'

interface UninstallFinishStepProps {
  summary: UninstallSummary
  onClose: () => void
}

const UninstallFinishStep = ({
  summary,
  onClose
}: UninstallFinishStepProps): React.JSX.Element => {
  return (
    <div>
      <h1>卸载完成</h1>
      <p className="lead">喵星图已从本机移除，感谢你的使用。</p>

      {summary.steps.length > 0 && (
        <>
          <h2>执行记录</h2>
          <ol className="log-list">
            {summary.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </>
      )}

      {summary.warnings.length > 0 && (
        <>
          <h2>警告</h2>
          <ol className="log-list warnings">
            {summary.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ol>
        </>
      )}

      <div className="actions">
        <button type="button" className="primary" onClick={onClose}>
          关闭
        </button>
      </div>
    </div>
  )
}

export default UninstallFinishStep
