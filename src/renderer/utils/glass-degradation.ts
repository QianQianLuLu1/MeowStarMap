/**
 * 玻璃效果自动降级（2026-11-20 视图闪屏软件渲染自动降级 N1）。
 *
 * 软件渲染（GPU 兼容档位 ≥1 或硬件加速被禁用）下，液态玻璃 SVG 折射 + 氛围层
 * 动画在纯 CPU 合成下逐帧全量重光栅 backdrop-filter 区域，是故障机（level2）
 * 滚动白闪/黑闪的头号负载源。glass-lite 降级链（globals.css）早已存在，本模块
 * 补上缺失的「能力检测 ⇒ 自动触发」接线：App 启动与设置页共用同一决策入口。
 *
 * 探针 fail-open：getGpuStatus 失败/缺失时视为硬件健康，绝不因探针失败改变
 * 用户视觉设置——唯一例外是 <html> 已带主进程协议层预注入的 glass-lite 初始类
 * （renderer-protocol 按兼容档位注入，主进程启动早期已确定性判定软件渲染），
 * 此时保持降级，防止探针失败把软件渲染设备打回 rich 白闪/黑闪。档位每次启动
 * 固定，探测结果会话级缓存；并发调用共享同一次探测，已确认的正向降级结果
 * 不会被后续失败覆盖。
 */

let softwareRendering: boolean | null = null
let detectionPromise: Promise<boolean> | null = null

/** 探测本次启动是否处于软件渲染（结果缓存；并发共享；fail-open false） */
export async function detectSoftwareRendering(): Promise<boolean> {
  if (softwareRendering !== null) return softwareRendering
  if (detectionPromise) return detectionPromise

  const probe = (async (): Promise<boolean> => {
    try {
      const status = await window.electronAPI?.app?.getGpuStatus?.()
      if (softwareRendering !== true) {
        softwareRendering = Boolean(
          status &&
          (status.hardwareAcceleration?.enabled === false ||
            (status.fallback?.compatLevel ?? 0) >= 1)
        )
      }
    } catch {
      // 探针失败时的主进程预注入兜底（2026-11-25 闪屏修复）：若 <html> 已带
      // glass-lite 初始类，它只可能来自主进程协议层注入（renderer-protocol 按
      // 兼容档位 ≥1 注入；本函数首次调用先于 applyGlassMode，用户偏好档尚未
      // 挂类）——主进程在启动早期已确定性判定软件渲染，比可能超时/失败的
      // IPC 探针更可靠，此时保持 true，堵住「探针失败 → 移除预注入类 →
      // 软件渲染设备回退 rich → 白闪/黑闪回归」的 fail-open 缺口。
      if (softwareRendering !== true) {
        softwareRendering =
          typeof document !== 'undefined' &&
          document.documentElement.classList.contains('glass-lite')
      }
    }
    return softwareRendering === true
  })()
  detectionPromise = probe
  try {
    return await probe
  } finally {
    if (detectionPromise === probe) detectionPromise = null
  }
}

/** 玻璃档位统一决策：用户 lite 档或软件渲染强制降级，均挂 html.glass-lite */
export function applyGlassMode(effect: string): void {
  document.documentElement.classList.toggle(
    'glass-lite',
    effect === 'lite' || softwareRendering === true
  )
}

/** 测试专用：清空探测缓存（生产代码不得调用） */
export function __resetGlassDegradationForTest(): void {
  softwareRendering = null
  detectionPromise = null
}
