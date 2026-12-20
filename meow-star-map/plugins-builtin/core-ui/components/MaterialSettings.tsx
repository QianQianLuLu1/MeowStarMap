// @core-change: 同步柔和档说明，避免设置页仍显示旧的模糊半径与白雾比例。
import { useState } from 'react'
import { IconGallery, IconRefresh } from '@shared/plugin-ui/icons'
import { GlassButton } from '../gallery/GlassControls'
import { useMotionSettings } from '../motion'
import { defaultMaterial, materialLevels } from '../motion/material'
import { setMaterial, useMaterial } from '../motion/material-settings'
import { Segmented } from './Segmented'
import { Button, Switch } from './ui'
import first from '../assets/hero/hero-02.jpg'
import second from '../assets/hero/hero-04.jpg'
import third from '../assets/hero/hero-01.jpg'

const photos = [first, second, third]
const names = { real: '真实', natural: '自然', soft: '柔和' }
const descriptions = {
  real: '不模糊、不提亮，仅保留 1 px 亮描边与左侧圆角折射暗弧，信息无损、通透锐利。',
  natural: '5 px 轻磨砂叠加约 3–4% 白色提亮，亮带走向仍可辨认，保留收敛后的折射与描边。',
  soft: '30 px 重磨砂叠加 10% 白色雾面，降低对比度与饱和度，轻微提亮，呈现奶油般柔和的磨砂质感。'
}
const items = materialLevels.map(value => ({ value, label: names[value] }))
/** 样图是材质本身的样子，需要跟随档位阴影（含左侧圆角暗弧），不用控件默认的零投影。 */
const sampleShadow = { boxShadow: 'var(--msm-mat-shadow)' }

export function MaterialSettings() {
  const material = useMaterial()
  const { level, light, opaque, persistent } = material
  const controls = useMotionSettings().level('controls')
  const [photo, setPhoto] = useState(0)
  return (
    <section aria-labelledby="material-title"
      className="msm-material-settings mt-6 grid gap-5 rounded-xl border border-line bg-surface p-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="material-title" className="flex items-center gap-2 text-sm font-semibold">
            <svg aria-hidden="true" className="text-accent" width="18" height="18" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
              <path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5" />
            </svg>
            高级材质
          </h2>
          <Segmented ariaLabel="材质档位" items={items} value={level}
            onChange={next => setMaterial({ ...material, level: next })} />
        </div>
        <p className="mt-2 text-xs leading-5 text-ink-2" role="status">
          {opaque ? '当前使用不透明背景。系统恢复透明效果后，所选材质会自动生效。' : descriptions[level]}
          {!persistent && '无法保存偏好，更改仅在本次运行中有效。'}
        </p>
        <div className="msm-setting-row mt-3 flex items-center justify-between gap-4 border-t border-line pt-3">
          <div className="text-xs">
            <p className="font-medium">点触光感</p>
            <p className="mt-1 text-ink-2">
              {controls === 'off' ? '开启控件动效后生效。' : opaque
                ? '恢复透明效果后可用。' : '轻触玻璃控件时，指尖落下的位置会亮起。'}
            </p>
          </div>
          <Switch aria-label="点触光感" checked={light} onChange={value => setMaterial({ level, light: value })} />
        </div>
        <Button variant="ghost" size="sm" aria-label="恢复默认材质" className="mt-3 -ml-2"
          onClick={() => setMaterial(defaultMaterial)}>
          <IconRefresh size={13} />恢复默认材质
        </Button>
      </div>
      <div className="msm-material-sample relative grid min-h-36 place-items-center overflow-hidden rounded-lg bg-surface-strong">
        {photos.map((src, index) => (
          <img key={src} src={src} alt="" draggable={false} decoding="async" data-msm-motion="controls"
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[var(--msm-panel)] ${index === photo ? 'opacity-100' : 'opacity-0'}`} />
        ))}
        <GlassButton radius={24} aria-label="切换材质预览照片"
          className="relative flex h-12 min-w-[52%] items-center justify-center gap-2 rounded-full px-6 text-xs font-medium text-ink"
          style={sampleShadow}
          onClick={() => setPhoto(index => (index + 1) % photos.length)}>
          <IconGallery size={16} />换张照片
        </GlassButton>
      </div>
    </section>
  )
}
