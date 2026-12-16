import { useState } from 'react'
import type { InstallerState, UninstallOptions } from '../types'

interface UninstallStepProps {
  state: InstallerState
  options: UninstallOptions
  onCancel: () => void
  onUninstall: (options: UninstallOptions) => void
}

const UninstallStep = ({
  state,
  options,
  onCancel,
  onUninstall
}: UninstallStepProps): React.JSX.Element => {
  const [removeCertificate, setRemoveCertificate] = useState(
    options.removeCertificate && state.certificateInstalled
  )
  const [removeUserData, setRemoveUserData] = useState(options.removeUserData && state.appDataExists)

  return (
    <div>
      <h1>卸载喵星图</h1>
      <p className="lead">
        将从本机移除喵星图
        {state.version !== null ? ` ${state.version}` : ''}
        。卸载期间会关闭正在运行的喵星图，开始后无法取消。
      </p>

      <dl className="summary-grid">
        <dt>安装目录</dt>
        <dd>{state.installDir ?? '未记录'}</dd>
        <dt>版本</dt>
        <dd>{state.version ?? '未知'}</dd>
      </dl>

      <h2>卸载选项</h2>

      <label className="check">
        <input
          type="checkbox"
          checked={removeCertificate}
          aria-describedby="certificate-hint"
          disabled={!state.certificateInstalled}
          onChange={(event) => setRemoveCertificate(event.target.checked)}
        />
        移除喵星图根证书
      </label>
      <p id="certificate-hint" className="option-hint">
        {state.certificateInstalled
          ? '安装时为自动更新导入的本地信任证书，移除后系统不再信任喵星图的自签名更新包。'
          : '未在证书存储中检测到已导入的根证书，无需移除。'}
      </p>

      <label className="check">
        <input
          type="checkbox"
          checked={removeUserData}
          id="remove-user-data"
          aria-describedby="user-data-hint"
          disabled={!state.appDataExists}
          onChange={(event) => setRemoveUserData(event.target.checked)}
        />
        同时删除用户配置与图库数据库
      </label>
      <p id="user-data-hint" aria-live="polite" className={`option-hint${removeUserData ? ' danger-text' : ''}`}>
        {state.appDataExists
          ? `目录：${state.appDataDir ?? ''}。${
              removeUserData
                ? '图库数据库、缩略图与插件配置将被永久删除（导入的原图不受影响）。'
                : '默认保留，重新安装后可继续使用原有图库。'
            }`
          : '未发现用户配置目录，无需清理。'}
      </p>

      <div className="actions">
        <button type="button" className="ghost" onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="danger"
          onClick={() => onUninstall({ removeCertificate, removeUserData })}
        >
          开始卸载
        </button>
      </div>
    </div>
  )
}

export default UninstallStep
