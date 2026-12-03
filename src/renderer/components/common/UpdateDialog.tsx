import React, { useEffect, useRef, useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * 自动更新弹窗（复用 electron-updater + 主进程 app:update 推送）。
 *
 * 视觉风格完全复用 TaskProgressOverlay 的 glass-card / progress-bar 规范，保持全局 UI 一致。
 * 纯展示 + 触发 IPC：状态机由主进程驱动，本组件只负责呈现「发现新版本 → 下载进度 → 安装重启」。
 *
 * 阶段细化：
 *   - checking                → 轻量 toast（自动消失）
 *   - downloading             → 右下角非阻塞进度卡片
 *   - available / downloaded  → 居中模态（需用户决策：下载 / 安装）
 *   - error / not-available   → 居中模态（关闭 / 确定跳转官网）
 */

// 更新源决定「跳转官网」的落点：GitHub 与 AtomGit 各自指向自己的 releases 页。
// 单一真相源在 shared（此前这里与 about-sections.tsx 各抄过一份 GITHUB_URL，加第二个源后必然漂移）
import {
  UPDATE_SOURCE_DEFAULT,
  UPDATE_SOURCE_RELEASES_URL,
  normalizeUpdateSource,
  type UpdateSource
} from '../../../shared/update-sources'

// 契约类型的单一来源在 shared（同一份载荷也由 preload 桥与主进程状态机引用）。
// 此处只做再导出：历史上组件内抄了一份副本，新增 errorKind 时两处会静默漂移。
import type { UpdatePayload, UpdateStage } from '../../../shared/types/electron-api'

export type { UpdatePayload, UpdateStage }

// error / not-available：带「关闭 / 确定」的模态；available / downloaded：下载安装决策模态
const isModalStage = (s: UpdateStage): boolean =>
  s === 'available' || s === 'downloaded' || s === 'error' || s === 'not-available'

export const UpdateDialog: React.FC = () => {
  const { t } = useTranslation()
  const [payload, setPayload] = useState<UpdatePayload | null>(null)
  // 用户主动关闭模态后隐藏，直到下一次事件（如重启后再次检查）重置
  const [dismissed, setDismissed] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 订阅主进程推送的更新事件
  useEffect(() => {
    const api = window.electronAPI?.app
    if (!api?.onUpdate) return

    const showToast = (text: string): void => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
      setToast(text)
      toastTimer.current = setTimeout(() => setToast(null), 2500)
    }

    const unsubscribe = api.onUpdate((p: UpdatePayload) => {
      setPayload(p)
      // 新事件到达即重置关闭状态，确保下次检查能重新弹窗
      setDismissed(false)
      if (p.stage === 'checking') showToast(t('updateDialog.checking'))
      else {
        // 进入有实体 UI 的阶段（模态/进度卡片）时清掉 toast
        if (toastTimer.current) clearTimeout(toastTimer.current)
        setToast(null)
      }
    })

    return () => {
      unsubscribe()
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [t])

  const handleDownload = useCallback(async () => {
    try {
      await window.electronAPI?.app?.downloadUpdate()
    } catch (err) {
      console.error(t('updateDialog.log.downloadFailed'), err)
    }
  }, [t])

  const handleInstall = useCallback(async () => {
    try {
      await window.electronAPI?.app?.installUpdate()
    } catch (err) {
      console.error(t('updateDialog.log.installFailed'), err)
    }
  }, [t])

  // 当前更新源：只用于决定跳转落点，读不到就按默认源（AtomGit）。
  // 依赖 stage 而非 payload：下载进度每秒多次推送，逐事件读 IPC 会白打几十次往返
  const [source, setSource] = useState<UpdateSource>(UPDATE_SOURCE_DEFAULT)
  useEffect(() => {
    let mounted = true
    const getSource = window.electronAPI?.app?.getUpdateSource
    if (typeof getSource !== 'function') return
    getSource()
      .then((res) => {
        if (mounted) setSource(normalizeUpdateSource(res?.source))
      })
      .catch(() => {
        // 保持默认：源读取失败不该影响关闭/跳转这类兜底操作
      })
    return () => {
      mounted = false
    }
  }, [payload?.stage])

  // 「确定」按钮：打开当前源的 releases 页（网络繁忙 / 源未就绪 / 已是最新均跳此处）
  const handleOpenOfficial = useCallback(async () => {
    try {
      await window.electronAPI?.shell?.openExternal?.(UPDATE_SOURCE_RELEASES_URL[source])
    } catch (err) {
      console.error(t('updateDialog.log.openOfficialFailed'), err)
    }
  }, [source, t])

  // 「立即下载」：AtomGit 手动比对分支没有应用内下载能力（payload.downloadUrl 存在）
  // ⇒ 改开外链；其余情况仍走 electron-updater 的应用内下载
  const handleAvailableDownload = useCallback(async () => {
    const externalUrl = payload?.downloadUrl
    if (!externalUrl) {
      await handleDownload()
      return
    }
    try {
      await window.electronAPI?.shell?.openExternal?.(externalUrl)
      setDismissed(true)
    } catch (err) {
      console.error(t('updateDialog.log.openOfficialFailed'), err)
    }
  }, [payload?.downloadUrl, handleDownload, t])

  // 下载进度：右下角非阻塞卡片（与 TaskProgressOverlay 同源样式）
  if (payload?.stage === 'downloading') {
    const percent = Math.min(100, Math.max(0, payload.percent ?? 0))
    return (
      <div
        className="fixed glass-card p-4 w-80 z-50 right-6"
        style={{ bottom: '44px', animation: 'slideInBottom 300ms ease-out' }}
        role="status"
        aria-live="polite"
      >
        <div className="flex items-center justify-between mb-3">
          <span
            className="text-sm font-medium truncate"
            style={{ color: 'var(--text-primary)' }}
            title={
              payload.version
                ? t('updateDialog.downloadingVersion', { version: payload.version })
                : t('updateDialog.downloading')
            }
          >
            {payload.version
              ? t('updateDialog.downloadingVersion', { version: payload.version })
              : t('updateDialog.downloading')}
            …
          </span>
          <span className="text-xs flex-shrink-0" style={{ color: 'var(--text-tertiary)' }}>
            {percent.toFixed(0)}%
          </span>
        </div>
        <div className="progress-bar mb-1">
          <div
            className="progress-bar-fill"
            style={{ width: `${percent}%`, transition: 'width 300ms ease-out' }}
          />
        </div>
      </div>
    )
  }

  // 轻量 toast（checking / not-available）
  if (toast) {
    return (
      <div
        className="fixed glass-card px-4 py-2 z-50 left-1/2"
        style={{
          bottom: '44px',
          transform: 'translateX(-50%)',
          animation: 'slideInBottom 300ms ease-out'
        }}
        role="status"
        aria-live="polite"
      >
        <span className="text-sm" style={{ color: 'var(--text-primary)' }}>
          {toast}
        </span>
      </div>
    )
  }

  // 模态阶段（available / downloaded / error），被用户关闭则隐藏
  if (!payload || !isModalStage(payload.stage) || dismissed) return null

  const versionText = payload.version ? ` v${payload.version}` : ''

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.35)' }}
      role="dialog"
      aria-modal="true"
      aria-label={t('updateDialog.ariaLabel')}
    >
      <div
        className="glass-card p-6 w-[420px] max-w-[90vw] max-h-[80vh] flex flex-col"
        style={{ animation: 'slideInBottom 300ms ease-out' }}
      >
        {payload.stage === 'available' && (
          <>
            <h2 className="text-base font-semibold mb-1" style={{ color: 'var(--text-primary)' }}>
              {t('updateDialog.foundNewVersion')}
              {versionText}
            </h2>
            <p className="text-xs mb-3" style={{ color: 'var(--text-tertiary)' }}>
              {/* 外链下载分支（AtomGit 无 channel 文件）要把「应用内下载」的承诺换成「前往发布页」 */}
              {payload.downloadUrl
                ? t('updateDialog.availablePromptExternal')
                : t('updateDialog.availablePrompt')}
            </p>
            {payload.releaseNotes && (
              <pre
                className="text-xs mb-4 p-3 rounded overflow-auto flex-1"
                style={{
                  color: 'var(--text-secondary)',
                  background: 'var(--bg-primary)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  maxHeight: '40vh'
                }}
              >
                {payload.releaseNotes}
              </pre>
            )}
            <div className="flex justify-end gap-2 mt-auto">
              <button
                className="px-3 py-1.5 rounded text-sm transition-colors"
                style={{ color: 'var(--text-secondary)' }}
                onClick={() => setDismissed(true)}
              >
                {t('updateDialog.later')}
              </button>
              <button
                className="px-3 py-1.5 rounded text-sm font-medium text-white"
                style={{ background: 'var(--accent)' }}
                onClick={handleAvailableDownload}
              >
                {t('updateDialog.downloadNow')}
              </button>
            </div>
          </>
        )}

        {payload.stage === 'downloaded' && (
          <>
            <h2 className="text-base font-semibold mb-1" style={{ color: 'var(--text-primary)' }}>
              {t('updateDialog.downloadedTitle')}
              {versionText}
            </h2>
            <p className="text-xs mb-4" style={{ color: 'var(--text-tertiary)' }}>
              {t('updateDialog.downloadedPrompt')}
            </p>
            <div className="flex justify-end gap-2 mt-auto">
              <button
                className="px-3 py-1.5 rounded text-sm transition-colors"
                style={{ color: 'var(--text-secondary)' }}
                onClick={() => setDismissed(true)}
              >
                {t('updateDialog.restartLater')}
              </button>
              <button
                className="px-3 py-1.5 rounded text-sm font-medium text-white"
                style={{ background: 'var(--accent)' }}
                onClick={handleInstall}
              >
                {t('updateDialog.installAndRestart')}
              </button>
            </div>
          </>
        )}

        {payload.stage === 'error' && (
          <>
            <h2 className="text-base font-semibold mb-1" style={{ color: 'var(--text-primary)' }}>
              {t('settings.about.updateTitle')}
            </h2>
            <p
              className="text-xs mb-4 p-3 rounded overflow-auto"
              style={{
                color: 'var(--text-secondary)',
                background: 'var(--bg-primary)',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                maxHeight: '30vh'
              }}
            >
              {/* 只有真的连不上更新源才配「网络繁忙」；连得上但源未就绪是发布问题，别报给用户当网络故障。
                  缺省（旧事件不带 errorKind）仍走网络繁忙，保持原提示与跳转行为不变 */}
              {payload.errorKind === 'install'
                ? t('settings.about.updateInstallerLaunchFailed')
                : payload.errorKind === 'source'
                  ? t('settings.about.updateSourceUnavailable')
                  : t('settings.about.updateNetworkBusy')}
            </p>
            <div className="flex justify-end gap-2 mt-auto">
              <button
                className="px-3 py-1.5 rounded text-sm transition-colors"
                style={{ color: 'var(--text-secondary)' }}
                onClick={() => setDismissed(true)}
              >
                {t('common.close')}
              </button>
              <button
                className="px-3 py-1.5 rounded text-sm font-medium text-white"
                style={{ background: 'var(--accent)' }}
                onClick={handleOpenOfficial}
              >
                {t('common.ok')}
              </button>
            </div>
          </>
        )}

        {payload.stage === 'not-available' && (
          <>
            <h2 className="text-base font-semibold mb-1" style={{ color: 'var(--text-primary)' }}>
              {t('settings.about.updateTitle')}
            </h2>
            <p
              className="text-xs mb-4 p-3 rounded overflow-auto"
              style={{
                color: 'var(--text-secondary)',
                background: 'var(--bg-primary)',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                maxHeight: '30vh'
              }}
            >
              {t('settings.about.updateNoNewVersion')}
            </p>
            <div className="flex justify-end gap-2 mt-auto">
              <button
                className="px-3 py-1.5 rounded text-sm transition-colors"
                style={{ color: 'var(--text-secondary)' }}
                onClick={() => setDismissed(true)}
              >
                {t('common.close')}
              </button>
              <button
                className="px-3 py-1.5 rounded text-sm font-medium text-white"
                style={{ background: 'var(--accent)' }}
                onClick={handleOpenOfficial}
              >
                {t('common.ok')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
