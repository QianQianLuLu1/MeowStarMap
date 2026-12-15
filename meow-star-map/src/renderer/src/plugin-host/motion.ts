import type {
  PluginMotionApi,
  PluginMotionDurations,
  PluginMotionGroup,
  PluginMotionState
} from '@shared/plugin-sdk'
import { motionMs } from '@plugins/core-ui/motion/policy'
import { getMotionSettings, subscribeMotion } from '@plugins/core-ui/motion/settings'

const durations: PluginMotionDurations = Object.freeze({ ...motionMs })

export function createMotionApi(): PluginMotionApi {
  return {
    get(): PluginMotionState {
      const state = getMotionSettings()
      return {
        mode: state.mode,
        effective: state.effective,
        groups: { ...state.groups },
        reason: state.reason,
        level: (group: PluginMotionGroup) => state.level(group)
      }
    },
    subscribe: (listener) => subscribeMotion(listener),
    durations
  }
}
