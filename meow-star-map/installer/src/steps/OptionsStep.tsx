import { useEffect, useState } from 'react'
import { pickInstallDir } from '../api'
import type { InstallOptions, InstallerState } from '../types'

interface OptionsStepProps {
  state: InstallerState | null
  options: InstallOptions
  onBack: () => void
  onInstall: (options: InstallOptions) => void
}

export const isUsablePath = (value: string): boolean =>
  value.trim() !== '' &&
  ![...value].some((char) => '?*<>|"'.includes(char) || char.charCodeAt(0) <= 0x1f)

const PRODUCT_DIR_NAME = 'MeowStarMap'

/** 手选目录通常是父级（可能是非空目录），自动落到独立的 MeowStarMap 子目录 */
export const withProductDir = (picked: string): string => {
  const trimmed = picked.replace(/[\\/]+$/, '')
  if (trimmed === '') return picked
  const last = trimmed.split(/[\\/]/).pop() ?? ''
  return last.toLowerCase() === PRODUCT_DIR_NAME.toLowerCase()
    ? trimmed
    : `${trimmed}\\${PRODUCT_DIR_NAME}`
}

const OptionsStep = ({
  state,
  options,
  onBack,
  onInstall
}: OptionsStepProps): React.JSX.Element => {
  const initialDir = isUsablePath(options.installDir)
    ? options.installDir
    : (state?.defaultInstallDir ?? '')
  const [installDir, setInstallDir] = useState(initialDir)
  const [picking, setPicking] = useState(false)
  const [createDesktopShortcut, setCreateDesktopShortcut] = useState(options.createDesktopShortcut)
  const [importCertificate, setImportCertificate] = useState(options.importCertificate)

  // 状态是异步加载的：若挂载时路径为空，等默认值/状态到达后补上，避免输入框一直空白
  useEffect(() => {
    if (installDir.trim() !== '' && isUsablePath(installDir)) {
      return
    }
    const fallback = isUsablePath(options.installDir)
      ? options.installDir
      : (state?.defaultInstallDir ?? '')
    if (fallback !== '' && fallback !== installDir) {
      setInstallDir(fallback)
    }
  }, [options.installDir, state?.defaultInstallDir, installDir])

  const handlePick = (): void => {
    void (async () => {
      setPicking(true)
      try {
        const picked = await pickInstallDir(installDir)
        if (picked) setInstallDir(withProductDir(picked))
      } finally {
        setPicking(false)
      }
    })()
  }

  const disabled = installDir.trim() === ''
  const legacyHint = (() => {
    if (state?.legacyInstallDir == null) return null
    const product = state.legacyGeneration === 'wxnn' ? '无限暖暖相册管理工具' : '喵星图'
    const legacy = state.legacyInstallDir
    // 旧默认目录会迁到统一目录；自定义目录保持原位覆盖升级
    const migrating =
      state.installDir != null &&
      state.installDir.replace(/[\\/]+$/, '').toLowerCase() !==
        legacy.replace(/[\\/]+$/, '').toLowerCase()
    return migrating
      ? `检测到旧版「${product}」安装：${legacy}，将迁移到 ${state.installDir}，完成后清理旧目录与卸载项。`
      : `检测到旧版「${product}」安装：${legacy}，将在原目录覆盖升级。`
  })()

  return (
    <div>
      <h1>安装选项</h1>
      <p className="lead">
        {state?.mode === 'upgrade'
          ? (legacyHint ?? '检测到已有安装，将覆盖升级到新版本；安装目录保持不变。')
          : '选择安装位置与附加选项，然后开始安装。'}
      </p>

      <div className="field">
        <label htmlFor="install-dir">安装目录</label>
        <div className="path-row">
          <input
            id="install-dir"
            type="text"
            value={installDir}
            onChange={(event) => setInstallDir(event.target.value)}
            placeholder="例如：C:\\Users\\你\\AppData\\Local\\Programs\\MeowStarMap"
          />
          <button type="button" className="ghost" onClick={handlePick} disabled={picking} aria-busy={picking}>
            {picking ? '选择中…' : '浏览…'}
          </button>
        </div>
      </div>

      <label className="check">
        <input
          type="checkbox"
          checked={createDesktopShortcut}
          onChange={(event) => setCreateDesktopShortcut(event.target.checked)}
        />
        创建桌面快捷方式
      </label>

      <label className="check">
        <input
          type="checkbox"
          checked={importCertificate}
          onChange={(event) => setImportCertificate(event.target.checked)}
        />
        导入自签名证书（后续更新不再提示未知发布者，需要用户确认）
      </label>

      <div className="actions">
        <button type="button" className="ghost" onClick={onBack}>
          上一步
        </button>
        <button
          type="button"
          className="primary"
          disabled={disabled}
          onClick={() =>
            onInstall({
              installDir: installDir.trim(),
              createDesktopShortcut,
              importCertificate
            })
          }
        >
          {state?.mode === 'upgrade' ? '开始覆盖安装' : '开始安装'}
        </button>
      </div>
    </div>
  )
}

export default OptionsStep
