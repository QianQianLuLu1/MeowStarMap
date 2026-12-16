// @core-change: 突出当前聚焦的动效分组，减少相邻开关的误操作。
import { useState } from 'react'
import { IconPulse, IconRefresh } from '@shared/plugin-ui/icons'
import {
  defaults, groups, modes, MotionPresence, MotionSurface, setMotionSettings, useMotionSettings,
  type MotionGroup, type MotionMode
} from '../motion'
import { DialogLayer, DialogPortal } from '../gallery/DialogPortal'
import { Segmented } from './Segmented'
import { Button, Switch } from './ui'

const labels = { auto: '自动', full: '完整', reduced: '精简', off: '关闭' }
const descriptions: Record<MotionMode, string> = {
  auto: '跟随系统的减少动态偏好。设备负载仅影响后台任务调度。',
  full: '始终保留移动、缩放和弹性过渡，忽略系统的减少动态偏好。',
  reduced: '保留短暂淡入和颜色变化，暂停自动轮播。',
  off: '直接显示最终状态，保留操作结果和进度。'
}
const items = modes.map(value => ({ value, label: labels[value] }))
const groupLabels: Record<MotionGroup, string> = {
  controls: '控件与表单', navigation: '页面与导航', overlays: '弹窗与浮层',
  feedback: '加载与操作结果', gallery: '图库与媒体'
}

const details: Record<MotionGroup, string> = {
  controls: '按钮按压、开关滑动与输入框聚焦',
  navigation: '切换页面、侧栏展开与导航选中',
  overlays: '菜单、对话框与媒体详情的展开和收起',
  feedback: '加载提示、进度更新和操作结果',
  gallery: '首页轮播、平滑滚动、缩略图与视图切换'
}

export function MotionSettings() {
  const { mode, effective, reason, groups: enabled, persistent } = useMotionSettings()
  const [preview, setPreview] = useState(false)
  return (
    <section aria-labelledby="motion-title" className="mt-6 rounded-xl border border-line bg-surface px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="motion-title" className="flex items-center gap-2 text-sm font-semibold">
          <IconPulse size={18} className="text-accent" />交互动效
        </h2>
        <Segmented
          ariaLabel="动效模式"
          items={items}
          value={mode}
          onChange={next => setMotionSettings({ mode: next, groups: enabled })}
        />
      </div>
      <p role="status" className="mt-2 min-h-5 text-xs leading-5 text-ink-2">
        {groups.every(key => !enabled[key]) && mode !== 'off'
          ? '所有分组已关闭。开启任一分组即可恢复相应动效。'
          : `当前使用${labels[effective]}模式。${reason ? reason + '。' : descriptions[mode]}`}
        {!persistent && '无法保存偏好，更改仅在本次运行中有效。'}
      </p>
      <div className="my-3 grid grid-cols-1 gap-x-10 border-y border-line py-1 md:grid-cols-2">
        {groups.map(key => (
          <div key={key} className="msm-setting-row flex items-center justify-between gap-3 py-2.5 text-xs">
            <div>
              <p className="font-medium">{groupLabels[key]}</p>
              <p className="mt-1 text-[11px] text-ink-2">{details[key]}</p>
            </div>
            <Switch
              aria-label={groupLabels[key]}
              checked={enabled[key]}
              disabled={mode === 'off'}
              onChange={checked => setMotionSettings({ mode, groups: { ...enabled, [key]: checked } })}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => setPreview(true)}>预览弹窗动效</Button>
        <MotionPresence>
          {preview && (
            <DialogPortal>
              <DialogLayer aria-label="弹窗动效预览" onDismiss={() => setPreview(false)}
                className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--overlay-bg)] p-6"
                onClick={() => setPreview(false)}>
                <MotionSurface group="overlays" preset="panel" onClick={event => event.stopPropagation()}
                  className="w-full max-w-sm rounded-xl border border-line bg-surface-strong p-6 shadow-xl">
                  <h3 className="font-semibold text-ink">弹窗动效预览</h3>
                  <p className="mt-2 text-sm text-ink-2">
                    {!enabled.overlays || effective === 'off'
                      ? '弹窗动效已关闭，打开与关闭时直接显示最终状态。'
                      : effective === 'full' ? '弹窗轻轻放大，关闭时缩小淡出。' : '精简模式只保留短暂的淡入淡出。'}
                  </p>
                  <div className="mt-5 flex justify-end">
                    <Button variant="primary" data-dialog-initial onClick={() => setPreview(false)}>关闭</Button>
                  </div>
                </MotionSurface>
              </DialogLayer>
            </DialogPortal>
          )}
        </MotionPresence>
        <Button variant="ghost" className="ml-auto" onClick={() => setMotionSettings(defaults)}>
          <IconRefresh size={14} />恢复默认
        </Button>
      </div>
    </section>
  )
}
