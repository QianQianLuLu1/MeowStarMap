/**
 * @vitest-environment jsdom
 *
 * 玻璃效果自动降级（2026-11-20 视图闪屏软件渲染自动降级 N1）
 *
 * 缺陷：软件渲染（GPU 兼容档位 ≥1 / 硬件加速被禁用）下液态玻璃 SVG 折射 + 氛围层
 * 动画在纯 CPU 合成下逐帧全量重光栅，是故障机（level2）滚动白闪/黑闪的头号负载源；
 * glass-lite 降级链早已存在，但只接用户设置，从未接能力检测。
 * 契约：detectSoftwareRendering 经 app.getGpuStatus() 判定并缓存；fail-open
 * （探针失败/缺失不得改变用户视觉设置）；applyGlassMode 统一根类决策。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetGlassDegradationForTest,
  applyGlassMode,
  detectSoftwareRendering
} from './glass-degradation'

type GpuStatusLike = {
  hardwareAcceleration?: { enabled?: boolean; reason?: string }
  fallback?: { compatLevel?: number }
}

const installApi = (impl: () => Promise<GpuStatusLike>) => {
  const getGpuStatus = vi.fn(impl)
  ;(window as unknown as { electronAPI: unknown }).electronAPI = {
    app: { getGpuStatus }
  }
  return getGpuStatus
}

const healthy: GpuStatusLike = {
  hardwareAcceleration: { enabled: true, reason: 'default' },
  fallback: { compatLevel: 0 }
}

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  __resetGlassDegradationForTest()
  document.documentElement.classList.remove('glass-lite')
})

afterEach(() => {
  delete (window as unknown as { electronAPI?: unknown }).electronAPI
  document.documentElement.classList.remove('glass-lite')
})

describe('detectSoftwareRendering', () => {
  it('正常：level2 + 硬件加速禁用 → true', async () => {
    installApi(async () => ({
      hardwareAcceleration: { enabled: false, reason: 'user-disabled' },
      fallback: { compatLevel: 2 }
    }))
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('正常：level1（仅禁用硬件加速）→ true', async () => {
    installApi(async () => ({
      hardwareAcceleration: { enabled: false, reason: 'crash-fallback' },
      fallback: { compatLevel: 1 }
    }))
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('正常：硬件健康（level0 + enabled）→ false', async () => {
    installApi(async () => healthy)
    expect(await detectSoftwareRendering()).toBe(false)
  })

  it('异常：getGpuStatus 抛错 → fail-open false', async () => {
    installApi(async () => {
      throw new Error('ipc down')
    })
    expect(await detectSoftwareRendering()).toBe(false)
  })

  it('异常：探针抛错但 <html> 带主进程预注入 glass-lite → true（2026-11-25 闪屏修复回归）', async () => {
    // 模拟主进程协议层按兼容档位注入的初始类（applyGlassMode 尚未执行）
    document.documentElement.classList.add('glass-lite')
    installApi(async () => {
      throw new Error('ipc down')
    })
    expect(await detectSoftwareRendering()).toBe(true)
    // 后续 applyGlassMode('rich') 不得移除预注入类（软件渲染强制 lite）
    applyGlassMode('rich')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(true)
  })

  it('异常：探针抛错且无预注入类 → 保持 false（硬件设备不被误降级）', async () => {
    installApi(async () => {
      throw new Error('ipc down')
    })
    expect(await detectSoftwareRendering()).toBe(false)
  })

  it('异常：electronAPI 缺失（预览版）→ false', async () => {
    expect(await detectSoftwareRendering()).toBe(false)
  })

  it('边界：旧载荷缺 fallback/compatLevel → 按 0 处理，仅看 enabled', async () => {
    installApi(async () => ({ hardwareAcceleration: { enabled: true } }))
    expect(await detectSoftwareRendering()).toBe(false)
  })

  it('边界：enabled=false 即使缺 compatLevel 也判软件渲染', async () => {
    installApi(async () => ({ hardwareAcceleration: { enabled: false } }))
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('边界：结果缓存（二次探测不再发 IPC），__reset 后重新探测', async () => {
    const spy = installApi(async () => healthy)
    await detectSoftwareRendering()
    await detectSoftwareRendering()
    expect(spy).toHaveBeenCalledTimes(1)
    __resetGlassDegradationForTest()
    await detectSoftwareRendering()
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('并发：两个调用共享延迟探针，后到失败不得覆盖正向降级结果', async () => {
    const firstProbe = deferred<GpuStatusLike>()
    const lateFailure = deferred<GpuStatusLike>()
    // 单探针修复后第二个桩不会被调用；预先接住拒绝，避免未使用桩产生未处理拒绝。
    void lateFailure.promise.catch(() => undefined)
    const getGpuStatus = vi
      .fn<() => Promise<GpuStatusLike>>()
      .mockImplementationOnce(() => firstProbe.promise)
      .mockImplementationOnce(() => lateFailure.promise)
    ;(window as unknown as { electronAPI: unknown }).electronAPI = {
      app: { getGpuStatus }
    }

    const firstCall = detectSoftwareRendering()
    const secondCall = detectSoftwareRendering()
    firstProbe.resolve({ hardwareAcceleration: { enabled: false }, fallback: { compatLevel: 2 } })
    await expect(firstCall).resolves.toBe(true)
    lateFailure.reject(new Error('late probe failure'))
    await expect(secondCall).resolves.toBe(true)

    expect(getGpuStatus).toHaveBeenCalledTimes(1)
    applyGlassMode('rich')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(true)
    await expect(detectSoftwareRendering()).resolves.toBe(true)
    expect(getGpuStatus).toHaveBeenCalledTimes(1)
  })

  // ===== 缺陷回归：探针缺失 / 载荷格式异常必须按探针失败处理 =====
  // 原实现用可选链调用探针：探针缺失返回 undefined、载荷 null/非对象/缺
  // hardwareAcceleration 时 Boolean(status && …) 直接得 false，被静默判为
  // 「GPU 正常」，绕过预注入 glass-lite 兜底——软件渲染设备会被打回 rich 白闪。
  const installApiWithoutProbe = () => {
    ;(window as unknown as { electronAPI: unknown }).electronAPI = { app: {} }
  }

  it('(缺陷回归) 探针缺失（app.getGpuStatus 不存在）+ 预注入 glass-lite → true', async () => {
    document.documentElement.classList.add('glass-lite')
    installApiWithoutProbe()
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('探针缺失且无预注入类 → false（fail-open 语义不变）', async () => {
    installApiWithoutProbe()
    expect(await detectSoftwareRendering()).toBe(false)
  })

  it('(缺陷回归) electronAPI 整体缺失 + 预注入 glass-lite → true（探针缺失按探针失败处理）', async () => {
    document.documentElement.classList.add('glass-lite')
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('(缺陷回归) 载荷 null + 预注入 glass-lite → true（格式异常按探针失败处理）', async () => {
    document.documentElement.classList.add('glass-lite')
    installApi(async () => null as unknown as GpuStatusLike)
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('(缺陷回归) 载荷非对象 + 预注入 glass-lite → true', async () => {
    document.documentElement.classList.add('glass-lite')
    installApi(async () => 'gpu-ok' as unknown as GpuStatusLike)
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('(缺陷回归) 缺 hardwareAcceleration + 预注入 glass-lite → true', async () => {
    document.documentElement.classList.add('glass-lite')
    installApi(async () => ({ fallback: { compatLevel: 0 } }) as unknown as GpuStatusLike)
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('(缺陷回归) hardwareAcceleration.enabled 非布尔 + 预注入 glass-lite → true', async () => {
    document.documentElement.classList.add('glass-lite')
    installApi(
      async () => ({ hardwareAcceleration: { enabled: 'yes' } }) as unknown as GpuStatusLike
    )
    expect(await detectSoftwareRendering()).toBe(true)
  })

  it('载荷格式异常且无预注入类 → false（不误降级硬件设备）', async () => {
    installApi(async () => null as unknown as GpuStatusLike)
    expect(await detectSoftwareRendering()).toBe(false)
  })

  it('(缺陷回归) compatLevel 非数字 → 按探针失败处理（原实现字符串比较会误判软件渲染）', async () => {
    installApi(
      async () =>
        ({
          hardwareAcceleration: { enabled: true },
          fallback: { compatLevel: '2' }
        }) as unknown as GpuStatusLike
    )
    expect(await detectSoftwareRendering()).toBe(false)
  })
})

describe('applyGlassMode', () => {
  it('正常：软件渲染下 rich 仍强制 glass-lite', async () => {
    installApi(async () => ({
      hardwareAcceleration: { enabled: false },
      fallback: { compatLevel: 2 }
    }))
    await detectSoftwareRendering()
    applyGlassMode('rich')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(true)
  })

  it('正常：硬件健康下 rich 无 glass-lite、lite 有（用户档不受 GPU 影响）', async () => {
    installApi(async () => healthy)
    await detectSoftwareRendering()
    applyGlassMode('rich')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(false)
    applyGlassMode('lite')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(true)
  })

  it('异常：探针失败后 rich 保持用户设置（不强制降级）', async () => {
    installApi(async () => {
      throw new Error('ipc down')
    })
    await detectSoftwareRendering()
    applyGlassMode('rich')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(false)
  })

  it('边界：未探测（标志 null）时按用户设置；非法 effect 值按 rich', async () => {
    applyGlassMode('rich')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(false)
    applyGlassMode('bogus')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(false)
    applyGlassMode('lite')
    expect(document.documentElement.classList.contains('glass-lite')).toBe(true)
  })
})
