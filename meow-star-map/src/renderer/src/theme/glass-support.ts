export type GlassMode = 'full' | 'blur' | 'opaque'

function supportsBlur(): boolean {
  return (
    CSS.supports('backdrop-filter', 'blur(1px)') ||
    CSS.supports('-webkit-backdrop-filter', 'blur(1px)')
  )
}

function supportsSvgFilter(): boolean {
  return (
    CSS.supports('backdrop-filter', 'url(#msm-glass-probe)') ||
    CSS.supports('-webkit-backdrop-filter', 'url(#msm-glass-probe)')
  )
}

let accelerated: boolean | undefined
export function hasHardwareAcceleration(): boolean {
  return accelerated ??= probeHardwareAcceleration()
}

function probeHardwareAcceleration(): boolean {
  try {
    const canvas = document.createElement('canvas')
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ??
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: true })
    if (!gl) return false
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = String(
      debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    )
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return !/swiftshader|software|basic render|llvmpipe|mesa offscreen/i.test(renderer)
  } catch {
    return false
  }
}

export function detectGlassMode(): GlassMode {
  const reduced = window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches ?? false
  if (reduced || !supportsBlur()) return 'opaque'
  if (!supportsSvgFilter()) return 'blur'
  return 'full'
}

export function applyGlassMode(): void {
  const root = document.documentElement
  const update = (): void => {
    const mode = detectGlassMode()
    root.dataset.glass = mode
    if (mode !== 'full') console.info(`[glass] ${mode} 降级模式`)
  }
  update()
  const query = window.matchMedia?.('(prefers-reduced-transparency: reduce)')
  query?.addEventListener?.('change', update)
}
