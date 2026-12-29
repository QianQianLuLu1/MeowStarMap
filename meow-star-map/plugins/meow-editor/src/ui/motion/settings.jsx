import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useMotion, useMotionLevel, useMotionTokens } from './react.jsx'
import { MotionPresence } from './presence.jsx'
import { DialogLayer } from './modal.jsx'
import { GROUPS, GROUP_DESCRIPTIONS, GROUP_LABELS, MODE_DESCRIPTIONS, MODE_LABELS } from './tokens.js'

/**
 * Read-only mirror of the host motion settings (decision: host-only ownership).
 * Level switches and persistence live in Host Settings -> Appearance -> Motion
 * (localStorage key msm.ui.motion.v1 owned by host). This panel displays the
 * live effective state and 5 group levels and offers a non-mutating animation
 * preview. It never writes host preferences.
 */
export function MotionSettings() {
  const { mode, effective, reason, groups, levels } = useMotion()
  const [preview, setPreview] = useState(false)
  const triggerRef = useRef(null)
  const allGroupsOff = GROUPS.every(group => !groups[group])
  const statusText = effective === 'off'
    ? `当前：关闭${reason ? ' · ' + reason : ''}`
    : allGroupsOff
      ? '所有分组已关闭'
      : `当前：${MODE_LABELS[effective]}${mode !== effective ? `（${MODE_LABELS[mode]}模式）` : ''}${reason ? ' · ' + reason : ''}`
  const levelText = { full: '完整', reduced: '精简', off: '已关闭' }

  return (
    <div className="me-motion-settings" data-host-motion={effective}>
      <div className="me-motion-head">
        <strong>交互动效</strong>
        <span role="status" className="me-motion-status">{statusText}</span>
      </div>
      <p className="me-motion-desc">
        由客户端统一管理并保存在本机，修改后无需刷新立即同步到本插件。在「客户端设置 → 外观 → 交互动效」可调整自动 / 完整 / 精简 / 关闭及分组开关。
      </p>
      <div className="me-motion-mode-summary" aria-label="当前模式说明">
        <span>所选模式：{MODE_LABELS[mode]}</span>
        <span>{MODE_DESCRIPTIONS[mode]}</span>
      </div>
      <dl className="me-motion-groups" aria-label="各分组生效状态">
        {GROUPS.map(group => (
          <div key={group} className="me-motion-group" data-group={group} data-level={levels[group]}>
            <dt>{GROUP_LABELS[group]}<small>{GROUP_DESCRIPTIONS[group]}</small></dt>
            <dd>{levelText[levels[group]] || levels[group]}</dd>
          </div>
        ))}
      </dl>
      <div className="me-row me-motion-actions">
        <button type="button" ref={triggerRef} className="me-btn" onClick={() => setPreview(true)}>预览弹窗动效</button>
        <span className="me-motion-hint">去客户端外观设置可修改全局偏好</span>
      </div>
      <MotionPreview open={preview} onClose={() => setPreview(false)} />
    </div>
  )
}

export function MotionPreview({ open, onClose }) {
  const overlaysLevel = useMotionLevel('overlays')
  const {ms, amplitude} = useMotionTokens()
  return (
    <MotionPresence>
      {open && (
        <DialogLayer
          key="motion-preview"
          label="弹窗动效预览"
          panelClassName="me-motion-preview"
          onDismiss={onClose}
        >
          <h2>弹窗动效预览</h2>
          <p>
            {overlaysLevel === 'off'
              ? '当前弹层分组已关闭动效：直接显示最终状态并立即释放节点。'
              : overlaysLevel === 'reduced'
                ? '当前弹层分组为精简动效：只保留短暂淡入淡出，无位移与缩放。'
                : `面板从下方 ${amplitude.panelShift}px 处由 ${Math.round(amplitude.panelScale * 100)}% 放大到原尺寸，进入约 ${ms.panel}ms，退出约 ${ms.exit}ms。`}
            按 Esc 或点击遮罩退出。
          </p>
          <div className="me-row me-right">
            <button type="button" className="me-btn me-primary" data-me-initial-focus onClick={onClose}>完成</button>
          </div>
          <button type="button" aria-label="关闭预览" className="me-close" onClick={onClose}><X size={17} /></button>
        </DialogLayer>
      )}
    </MotionPresence>
  )
}
