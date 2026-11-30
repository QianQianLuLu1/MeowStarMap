import React, { useEffect, useState, useContext, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionShell, GlobalToastContext, SettingsToggle, SettingsCard } from './shared'
import { SliderControl } from '../../components/common/SliderControl'
import { AppError, extractUserMessage } from '../../../shared/errors/app-error'
import {
  SETTING_KEY_LAUNCH_AT_LOGIN,
  normalizeLaunchAtLoginSetting
} from '../../../shared/settings-keys'

// ============ 通用 ============

export const GeneralStartupSection: React.FC = () => {
  const { t } = useTranslation()
  const [autoScan, setAutoScan] = useState(true)
  const [hardwareAccel, setHardwareAccel] = useState(true)
  const [discreteGpu, setDiscreteGpu] = useState(true)
  const [launchAtLogin, setLaunchAtLogin] = useState(true)
  const showMessage = useContext(GlobalToastContext)
  const saveSeq = useRef({ autoScan: 0, launchAtLogin: 0, hardwareAccel: 0, discreteGpu: 0 })
  // 已确认持久化的值：仅 load 成功或 set 成功后更新。失败回滚只回填该值——
  // 连续两次失败时，上一次切换的乐观值尚未持久化，不得被当作最终状态回填
  // （否则 UI 显示与持久化状态不一致）。初始值与 useState 默认一致。
  const confirmed = useRef({
    autoScan: true,
    launchAtLogin: true,
    hardwareAccel: true,
    discreteGpu: true
  })

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      if (!window.electronAPI) return
      try {
        // 并发读取：任一失败都要有用户可见反馈，且不得产生未处理 Promise rejection
        const [a, h, d, l] = await Promise.all([
          window.electronAPI.settings.get('autoScanOnStartup', true),
          window.electronAPI.settings.get('hardwareAcceleration', true),
          window.electronAPI.settings.get('gpu.discretePreference', 'high-performance'),
          window.electronAPI.settings.get(SETTING_KEY_LAUNCH_AT_LOGIN, true)
        ])
        if (cancelled) return
        const autoScanVal = typeof a === 'boolean' ? a : true
        const hardwareAccelVal = typeof h === 'boolean' ? h : true
        // 独显优先：缺省视为 high-performance（默认开启）；仅 'auto' 为关闭态
        const discreteGpuVal = d !== 'auto'
        // null / 非布尔脏值收敛为默认开启，避免 UI 显示关而 OS 实际开
        const launchAtLoginVal = normalizeLaunchAtLoginSetting(l)
        setAutoScan(autoScanVal)
        setHardwareAccel(hardwareAccelVal)
        setDiscreteGpu(discreteGpuVal)
        setLaunchAtLogin(launchAtLoginVal)
        confirmed.current = {
          autoScan: autoScanVal,
          launchAtLogin: launchAtLoginVal,
          hardwareAccel: hardwareAccelVal,
          discreteGpu: discreteGpuVal
        }
      } catch (err) {
        if (cancelled) return
        showMessage(extractUserMessage(err), 'error')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [showMessage])

  const saveAutoScan = async (value: boolean) => {
    const seq = ++saveSeq.current.autoScan
    setAutoScan(value)
    try {
      if (window.electronAPI) {
        await window.electronAPI.settings.set('autoScanOnStartup', value)
        // 写入已确认落盘：即使本操作已被更新操作超越，也记录真实持久化值
        confirmed.current.autoScan = value
      }
      if (seq === saveSeq.current.autoScan) {
        showMessage(value ? t('toast.autoScanOn') : t('toast.autoScanOff'))
      }
    } catch (err) {
      if (seq !== saveSeq.current.autoScan) return
      setAutoScan(confirmed.current.autoScan)
      showMessage(extractUserMessage(err), 'error')
    }
  }

  const saveLaunchAtLogin = async (value: boolean) => {
    const seq = ++saveSeq.current.launchAtLogin
    setLaunchAtLogin(value)
    try {
      if (!window.electronAPI) throw AppError.validation(t('toast.launchAtLoginSaveFailed'))
      const res = await window.electronAPI.settings.set(SETTING_KEY_LAUNCH_AT_LOGIN, value)
      if (res && res.saved === true) {
        // 写入已确认落盘：即使本操作已被更新操作超越，也记录真实持久化值
        confirmed.current.launchAtLogin = value
      }
      if (seq !== saveSeq.current.launchAtLogin) return
      // 部分成功（saved:false）与无响应都必须走回滚，不能弹成功 toast
      if (!res || res.saved !== true) {
        throw AppError.validation(t('toast.launchAtLoginSaveFailed'))
      }
      // dev 态不写 OS：仅认 handler 明确回传的 skipped='dev'，避免契约漂移时误报提示
      if (res.synced === false && res.skipped === 'dev') {
        showMessage(t('toast.launchAtLoginDevSkipped'), 'info')
        return
      }
      showMessage(value ? t('toast.launchAtLoginOn') : t('toast.launchAtLoginOff'))
    } catch (err) {
      if (seq !== saveSeq.current.launchAtLogin) return
      setLaunchAtLogin(confirmed.current.launchAtLogin)
      // F22：错误走全局 Toast 的 error 级别；文案用 AppError 口径的用户可读消息，
      // 而非 String(err) 的 "Error: …" 全串
      showMessage(extractUserMessage(err), 'error')
    }
  }

  const saveHardwareAccel = async (value: boolean) => {
    const seq = ++saveSeq.current.hardwareAccel
    setHardwareAccel(value)
    try {
      if (window.electronAPI) {
        await window.electronAPI.settings.set('hardwareAcceleration', value)
        confirmed.current.hardwareAccel = value
      }
    } catch (err) {
      if (seq !== saveSeq.current.hardwareAccel) return
      setHardwareAccel(confirmed.current.hardwareAccel)
      showMessage(extractUserMessage(err), 'error')
      return
    }
    if (seq !== saveSeq.current.hardwareAccel) return
    showMessage(value ? t('toast.gpuOn') : t('toast.gpuOff'))
    // 修改需重启生效：询问是否立即重启（按钮 0 = 立即重启）
    if (window.electronAPI?.dialog?.showMessageBox && window.electronAPI?.app?.relaunch) {
      const response = await window.electronAPI.dialog.showMessageBox({
        type: 'info',
        title: t('settings.startup.hardwareAcceleration'),
        message: t('settings.startup.hardwareAccelerationRestartHint'),
        buttons: [t('settings.startup.restartNow'), t('settings.startup.restartLater')]
      })
      if (response === 0) await window.electronAPI.app.relaunch()
    }
  }

  const saveDiscreteGpu = async (value: boolean) => {
    const seq = ++saveSeq.current.discreteGpu
    setDiscreteGpu(value)
    try {
      if (window.electronAPI) {
        await window.electronAPI.settings.set(
          'gpu.discretePreference',
          value ? 'high-performance' : 'auto'
        )
        confirmed.current.discreteGpu = value
      }
    } catch (err) {
      if (seq !== saveSeq.current.discreteGpu) return
      setDiscreteGpu(confirmed.current.discreteGpu)
      showMessage(extractUserMessage(err), 'error')
      return
    }
    if (seq !== saveSeq.current.discreteGpu) return
    showMessage(value ? t('toast.gpuDiscreteOn') : t('toast.gpuDiscreteOff'))
    // 注册表偏好由下次启动应用：询问是否立即重启（按钮 0 = 立即重启）
    if (window.electronAPI?.dialog?.showMessageBox && window.electronAPI?.app?.relaunch) {
      const response = await window.electronAPI.dialog.showMessageBox({
        type: 'info',
        title: t('settings.startup.discreteGpu'),
        message: t('settings.startup.discreteGpuRestartHint'),
        buttons: [t('settings.startup.restartNow'), t('settings.startup.restartLater')]
      })
      if (response === 0) await window.electronAPI.app.relaunch()
    }
  }

  return (
    <SectionShell
      title={t('settings.sections.startup')}
      description={t('settings.startup.description')}
    >
      <SettingsToggle
        label={t('settings.startup.autoScan')}
        description={t('settings.startup.autoScanDesc')}
        checked={autoScan}
        onChange={(value) => void saveAutoScan(value)}
      />

      <SettingsToggle
        label={t('settings.startup.launchAtLogin')}
        description={t('settings.startup.launchAtLoginDesc')}
        checked={launchAtLogin}
        onChange={(value) => void saveLaunchAtLogin(value)}
      />

      {/* GPU 硬件加速开关（关闭后改用软件渲染，规避部分显卡导致的启动崩溃） */}
      <SettingsToggle
        label={t('settings.startup.hardwareAcceleration')}
        description={t('settings.startup.hardwareAccelerationDesc')}
        checked={hardwareAccel}
        onChange={(value) => void saveHardwareAccel(value)}
      />

      {/* 独显优先（Windows 混合显卡）：写系统 GPU 首选项让独显承担渲染负载，下次启动生效 */}
      <SettingsToggle
        label={t('settings.startup.discreteGpu')}
        description={t('settings.startup.discreteGpuDesc')}
        checked={discreteGpu}
        onChange={(value) => void saveDiscreteGpu(value)}
      />
    </SectionShell>
  )
}

export const GeneralFileOpsSection: React.FC = () => {
  const { t } = useTranslation()
  const showMessage = useContext(GlobalToastContext)
  // 删除前确认（单文件）
  const [deleteConfirm, setDeleteConfirm] = useState(true)
  // 永久删除二次确认（即便已确认过软删除）
  const [permanentDeleteDoubleConfirm, setPermanentDeleteDoubleConfirm] = useState(true)
  // 批量操作阈值：超过此数量时弹出二次确认
  const [batchThreshold, setBatchThreshold] = useState(10)
  // 批量操作阈值是否启用
  const [batchThresholdEnabled, setBatchThresholdEnabled] = useState(true)
  // 删除时优先使用软删除（移入回收站）而非永久删除
  const [preferSoftDelete, setPreferSoftDelete] = useState(true)

  useEffect(() => {
    const load = async () => {
      if (!window.electronAPI) return
      setDeleteConfirm(
        (await window.electronAPI.settings.get('fileOps.deleteConfirm', true)) as boolean
      )
      setPermanentDeleteDoubleConfirm(
        (await window.electronAPI.settings.get('fileOps.permanentDoubleConfirm', true)) as boolean
      )
      setBatchThreshold(
        (await window.electronAPI.settings.get('fileOps.batchThreshold', 10)) as number
      )
      setBatchThresholdEnabled(
        (await window.electronAPI.settings.get('fileOps.batchThresholdEnabled', true)) as boolean
      )
      setPreferSoftDelete(
        (await window.electronAPI.settings.get('fileOps.preferSoftDelete', true)) as boolean
      )
    }
    load()
  }, [])

  const updateSetting = async (key: string, value: boolean | number, msg: string) => {
    if (window.electronAPI) await window.electronAPI.settings.set(key, value)
    showMessage(msg)
  }

  return (
    <SectionShell
      title={t('settings.sections.fileops')}
      description={t('settings.fileops.description')}
    >
      {/* 删除前确认 */}
      <SettingsToggle
        label={t('settings.fileops.deleteConfirm')}
        description={t('settings.fileops.deleteConfirmDesc')}
        checked={deleteConfirm}
        onChange={(value) => {
          setDeleteConfirm(value)
          void updateSetting(
            'fileOps.deleteConfirm',
            value,
            value ? t('toast.deleteConfirmOn') : t('toast.deleteConfirmOff')
          )
        }}
      />

      {/* 永久删除二次确认 */}
      <SettingsToggle
        label={t('settings.fileops.permanentDoubleConfirm')}
        description={t('settings.fileops.permanentDoubleConfirmDesc')}
        checked={permanentDeleteDoubleConfirm}
        onChange={(value) => {
          setPermanentDeleteDoubleConfirm(value)
          void updateSetting(
            'fileOps.permanentDoubleConfirm',
            value,
            value ? t('toast.permanentDoubleConfirmOn') : t('toast.permanentDoubleConfirmOff')
          )
        }}
      />

      {/* 优先软删除 */}
      <SettingsToggle
        label={t('settings.fileops.preferSoftDelete')}
        description={t('settings.fileops.preferSoftDeleteDesc')}
        checked={preferSoftDelete}
        onChange={(value) => {
          setPreferSoftDelete(value)
          void updateSetting(
            'fileOps.preferSoftDelete',
            value,
            value ? t('toast.preferSoftDeleteOn') : t('toast.preferSoftDeleteOff')
          )
        }}
      />

      {/* 批量操作阈值 */}
      <div className="space-y-2">
        <SettingsToggle
          label={t('settings.fileops.batchThreshold')}
          description={t('settings.fileops.batchThresholdDesc')}
          checked={batchThresholdEnabled}
          onChange={(value) => {
            setBatchThresholdEnabled(value)
            void updateSetting(
              'fileOps.batchThresholdEnabled',
              value,
              value ? t('toast.batchThresholdOn') : t('toast.batchThresholdOff')
            )
          }}
        />
        {batchThresholdEnabled && (
          <SettingsCard>
            <SliderControl
              label={t('settings.fileops.thresholdCount')}
              value={batchThreshold}
              min={3}
              max={100}
              step={1}
              // defaultValue 传当前值：SliderControl 双击复位优先取 defaultValue，
              // 缺省会退到 min=3，误双击就把用户的阈值静默改掉了。
              defaultValue={batchThreshold}
              onChange={setBatchThreshold}
              // SliderControl 的提交同时挂在 onPointerUp 与 onKeyUp 上，
              // 键盘方向键调值因此也会落库（原裸 range 只有 mouseUp，键盘值被静默丢弃）
              onCommit={() =>
                void updateSetting(
                  'fileOps.batchThreshold',
                  batchThreshold,
                  t('toast.batchThresholdSet', { count: batchThreshold })
                )
              }
            />
          </SettingsCard>
        )}
      </div>
    </SectionShell>
  )
}

// P1-02：导出工作流优化——默认导出路径 + 智能命名规则
export const GeneralExportSection: React.FC = () => {
  const { t } = useTranslation()
  const showMessage = useContext(GlobalToastContext)
  const [defaultDir, setDefaultDir] = useState('')
  const [namingPattern, setNamingPattern] = useState('')

  useEffect(() => {
    const load = async () => {
      if (!window.electronAPI) return
      const dir = (await window.electronAPI.settings.get('export.defaultDir', '')) as string
      const pattern = (await window.electronAPI.settings.get('export.namingPattern', '')) as string
      setDefaultDir(dir || '')
      setNamingPattern(pattern || '')
    }
    load()
  }, [])

  const pickDir = async () => {
    if (!window.electronAPI?.dialog?.selectDirectory) return
    const picked = await window.electronAPI.dialog.selectDirectory()
    if (!picked) return
    setDefaultDir(picked)
    await window.electronAPI.export.setDefaultDir(picked)
    showMessage(t('toast.defaultDirSet', { dir: picked }))
  }

  const clearDir = async () => {
    setDefaultDir('')
    if (window.electronAPI) await window.electronAPI.export.setDefaultDir('')
    showMessage(t('toast.defaultDirCleared'))
  }

  const savePattern = async (value: string) => {
    setNamingPattern(value)
    if (window.electronAPI) await window.electronAPI.export.setNamingPattern(value)
  }

  // 预览命名规则效果（固定用占位数据）
  const previewName = (() => {
    if (!namingPattern.trim()) return t('settings.export.previewEmpty')
    const date = new Date()
    const dateStr = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
    return (
      namingPattern
        .replace(/\{date\}/g, dateStr)
        .replace(/\{album_type\}/g, t('settings.export.previewAlbumType'))
        .replace(/\{uid\}/g, '100123456')
        .replace(/\{original_name\}/g, 'photo_001')
        .replace(/\{sequence\}/g, '001') + t('settings.export.previewExtension')
    )
  })()

  return (
    <SectionShell
      title={t('settings.sections.exportWorkflow')}
      description={t('settings.export.description')}
    >
      {/* 默认导出路径 */}
      <div className="space-y-2">
        <div style={{ color: 'var(--text-primary)' }}>{t('settings.export.defaultDir')}</div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={defaultDir}
            readOnly
            placeholder={t('settings.export.defaultDirPlaceholder')}
            className="flex-1 px-3 py-2 text-sm rounded-lg"
            style={{
              background: 'var(--bg-tertiary)',
              color: defaultDir ? 'var(--text-primary)' : 'var(--text-tertiary)',
              border: '1px solid var(--divider)'
            }}
          />
          <button className="btn-secondary text-sm px-3 py-2" onClick={pickDir}>
            {t('settings.export.selectDir')}
          </button>
          {defaultDir && (
            <button
              className="btn-secondary text-sm px-3 py-2"
              onClick={clearDir}
              title={t('settings.export.clearDir')}
            >
              {t('settings.export.clearDir')}
            </button>
          )}
        </div>
        <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          {t('settings.export.defaultDirHint')}
        </p>
      </div>

      {/* 命名规则 */}
      <div className="space-y-2">
        <div style={{ color: 'var(--text-primary)' }}>{t('settings.export.namingPattern')}</div>
        <input
          type="text"
          value={namingPattern}
          onChange={(e) => setNamingPattern(e.target.value)}
          onBlur={() => savePattern(namingPattern)}
          placeholder={t('settings.export.namingPatternPlaceholder')}
          className="w-full px-3 py-2 text-sm rounded-lg font-mono"
          style={{
            background: 'var(--bg-tertiary)',
            color: 'var(--text-primary)',
            border: '1px solid var(--divider)'
          }}
        />
        <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          {t('settings.export.namingPatternHint')}
        </p>
        <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          {t('settings.export.namingPatternEmpty')}
        </p>
        {namingPattern.trim() && (
          <div className="p-2 rounded-lg" style={{ background: 'var(--bg-tertiary)' }}>
            <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
              {t('settings.export.preview')}
            </span>
            <span className="text-xs font-mono" style={{ color: 'var(--accent)' }}>
              {previewName}
            </span>
          </div>
        )}
      </div>
    </SectionShell>
  )
}
