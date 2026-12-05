import { TELEMETRY_ENDPOINT_DEFAULT } from '../../shared/telemetry/events'

// 构建期由 electron.vite.config.ts 注入；vitest 下未定义，靠 typeof 守卫兜底。
declare const __MSM_TELEMETRY_URL__: string | undefined

/**
 * 端点优先级：运行时 env（仅开发/调试覆盖）→ 构建期注入 → 本机默认。
 * 发布包必须靠构建期注入，不能依赖用户机器上的环境变量。
 */
export function resolveTelemetryEndpoint(
  runtimeUrl: string | undefined = process.env.MSM_TELEMETRY_URL
): string {
  const compiled =
    typeof __MSM_TELEMETRY_URL__ === 'string' ? __MSM_TELEMETRY_URL__ : ''
  const candidates = [runtimeUrl, compiled, TELEMETRY_ENDPOINT_DEFAULT]
  for (const candidate of candidates) {
    const value = candidate?.trim()
    if (value) return value
  }
  return TELEMETRY_ENDPOINT_DEFAULT
}
