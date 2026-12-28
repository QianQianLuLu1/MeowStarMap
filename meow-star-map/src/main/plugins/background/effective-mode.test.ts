import { describe, expect, it } from 'vitest'
import { validateManifest } from '../../../shared/plugin-kernel/manifest'
import { effectiveBackgroundMode } from './protocol'

const base = {
  name: 'local.score-plugin',
  version: '1.0.0',
  kind: 'extension',
  type: 'hybrid',
  engines: { meowStarMap: '^3.0.0' }
}

describe('effectiveBackgroundMode', () => {
  it('旧清单 scheduled 无 schedule 且仅声明 main.handlers 时按 on-demand 处理', () => {
    const manifest = validateManifest({
      ...base,
      slots: ['main.handlers'],
      background: { mode: 'scheduled' }
    })
    expect(effectiveBackgroundMode(manifest)).toEqual({
      mode: 'on-demand',
      legacyScheduled: true
    })
  })

  it('声明显式 schedule 或 protocol 时保持 scheduled', () => {
    const scheduled = validateManifest({
      ...base,
      slots: ['main.handlers'],
      background: { mode: 'scheduled', schedule: { intervalMinutes: 15 } }
    })
    expect(effectiveBackgroundMode(scheduled)).toEqual({ mode: 'scheduled' })

    const protocol = validateManifest({
      ...base,
      slots: ['main.handlers'],
      background: { mode: 'scheduled', protocol: 'NikkiSync v1' }
    })
    expect(effectiveBackgroundMode(protocol)).toEqual({ mode: 'scheduled' })
  })

  it('on-demand 与 service 保持原模式', () => {
    const onDemand = validateManifest({
      ...base,
      slots: ['main.handlers'],
      background: { mode: 'on-demand' }
    })
    expect(effectiveBackgroundMode(onDemand)).toEqual({ mode: 'on-demand' })
    const service = validateManifest({ ...base, background: { mode: 'service' } })
    expect(effectiveBackgroundMode(service)).toEqual({ mode: 'service' })
  })
})
