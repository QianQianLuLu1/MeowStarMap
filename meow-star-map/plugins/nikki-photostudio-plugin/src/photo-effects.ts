export interface EffectLayer {
  type: string
  seed: number
  strength: number
  range: number
  density: number
  color: string
  x: number
  y: number
  angle: number
  speed: number
  start: number
  end: number | null
  hidden: boolean
}

export const EFFECT_TYPES: Record<string, [string, string, string?]> = {
  soft: ['柔光', '光影', '#ffe7cf'],
  halo: ['光晕', '光影', '#ffdeb0'],
  rays: ['丁达尔光', '光影', '#fff2c8'],
  flare: ['镜头光斑', '光影', '#ffcd98'],
  snow: ['飘雪', '氛围', '#f3fbff'],
  petals: ['花瓣', '氛围', '#ffb5c8'],
  stars: ['星光', '氛围', '#fff3c1'],
  dust: ['漂浮微粒', '氛围', '#ffe099'],
  background: ['背景虚化', '景深'],
  radial: ['径向虚化', '景深'],
  tilt: ['渐变虚化', '景深']
}

export const EFFECT_GROUPS: Array<{ name: string; types: string[] }> = [
  { name: '光影', types: ['soft', 'halo', 'rays', 'flare'] },
  { name: '氛围', types: ['snow', 'petals', 'stars', 'dust'] },
  { name: '景深', types: ['background', 'radial', 'tilt'] }
]

export const MAX_EFFECTS = 8

export function newEffect(type: string): EffectLayer {
  const meta = EFFECT_TYPES[type] ?? EFFECT_TYPES.soft
  const light = ['halo', 'rays', 'flare'].includes(type)
  return {
    type,
    seed: Math.floor(Math.random() * 2147483647),
    strength: 55,
    range: light ? 65 : 45,
    density: 40,
    color: meta[2] || '#ffffff',
    x: light ? 0.25 : 0.5,
    y: light ? 0.12 : 0.5,
    angle: light ? 65 : type === 'tilt' ? 0 : 75,
    speed: 100,
    start: 0,
    end: null,
    hidden: false
  }
}

const fields = ['type', 'seed', 'strength', 'range', 'density', 'color', 'x', 'y', 'angle', 'speed', 'start', 'end', 'hidden']
const between = (n: unknown, a: number, b: number): boolean =>
  typeof n === 'number' && Number.isFinite(n) && n >= a && n <= b

export function validEffects(layers: unknown): layers is EffectLayer[] {
  return (
    Array.isArray(layers) &&
    layers.length <= MAX_EFFECTS &&
    layers.every(
      (f) =>
        f &&
        typeof f === 'object' &&
        Object.hasOwn(EFFECT_TYPES, (f as EffectLayer).type) &&
        Object.keys(f).every((k) => fields.includes(k)) &&
        typeof (f as EffectLayer).hidden === 'boolean' &&
        Number.isSafeInteger((f as EffectLayer).seed) &&
        between((f as EffectLayer).seed, 0, 2147483647) &&
        between((f as EffectLayer).strength, 0, 100) &&
        between((f as EffectLayer).range, 1, 100) &&
        between((f as EffectLayer).density, 1, 100) &&
        between((f as EffectLayer).x, 0, 1) &&
        between((f as EffectLayer).y, 0, 1) &&
        typeof (f as EffectLayer).color === 'string' &&
        /^#[0-9a-f]{6}$/i.test((f as EffectLayer).color) &&
        between((f as EffectLayer).angle, -180, 180) &&
        between((f as EffectLayer).speed, 0, 400) &&
        Number.isSafeInteger((f as EffectLayer).start) &&
        between((f as EffectLayer).start, 0, 86400000) &&
        ((f as EffectLayer).end === null ||
          (Number.isSafeInteger((f as EffectLayer).end) &&
            between((f as EffectLayer).end, (f as EffectLayer).start + 1, 86400000)))
    )
  )
}

const effectActive = (f: EffectLayer, time: number): boolean =>
  !f.hidden && f.strength > 0 && time >= f.start && (f.end == null || time < f.end)

const clamp = (n: number): number => Math.max(0, Math.min(1, n))
const wrap = (n: number): number => n - Math.floor(n)
const smooth = (n: number): number => {
  const t = clamp(n)
  return t * t * (3 - 2 * t)
}
const colour = (f: EffectLayer): [number, number, number] => [
  parseInt(f.color.slice(1, 3), 16),
  parseInt(f.color.slice(3, 5), 16),
  parseInt(f.color.slice(5, 7), 16)
]

function random(seed: number): () => number {
  let x = seed | 0
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 4294967296
  }
}

function dab(
  data: Uint8ClampedArray,
  i: number,
  c: [number, number, number],
  a: number,
  overlay: boolean
): void {
  if (a <= 0) return
  a = Math.min(1, a)
  if (overlay) {
    const alpha = a + ((1 - a) * data[i + 3]) / 255
    data[i + 3] = Math.round(255 * alpha)
    a /= alpha
  } else if (!data[i + 3]) return
  for (let k = 0; k < 3; k++) data[i + k] = Math.round(data[i + k] * (1 - a) + c[k] * a)
}

function particles(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  f: EffectLayer,
  t: number,
  overlay: boolean
): void {
  const rand = random(f.seed)
  const short = Math.min(w, h)
  const c = colour(f)
  const angle = (f.angle * Math.PI) / 180
  const snow = f.type === 'snow'
  const star = f.type === 'stars'
  const petal = f.type === 'petals'
  const count = Math.round(f.density * (snow ? 3 : petal ? 0.68 : star ? 0.75 : 1.7))
  for (let n = 0; n < count; n++) {
    const depth = rand()
    const phase = rand() * 6.283
    const sway = Math.sin(phase + t * 0.93)
    const r = Math.max(1.05, short * (0.003 + f.range * 0.00028) * (0.45 + 0.8 * depth) * (snow ? 0.36 : star ? 1.24 : petal ? 1 : 0.55))
    const distance = t * (0.04 + depth * 0.08) * (star ? 0 : snow ? 1.25 : petal ? 1 : 0.36)
    const x = wrap(rand() + f.x - 0.5 + distance * Math.cos(angle) + (star ? 0 : sway * 0.017)) * w
    const y = wrap(rand() + f.y - 0.5 + distance * Math.sin(angle)) * h
    const rotation = angle + phase + t * (0.6 + depth)
    const u = Math.cos(rotation)
    const v = Math.sin(rotation)
    const opacity = f.strength * 0.01 * (0.4 + depth * 0.6) * (star ? 0.18 + 0.82 * (0.5 + 0.5 * Math.cos(phase + t * 3)) : 1)
    const shade: [number, number, number] = [
      Math.round(Math.min(255, c[0] * (0.88 + depth * 0.2))),
      Math.round(Math.min(255, c[1] * (0.88 + depth * 0.2))),
      Math.round(Math.min(255, c[2] * (0.88 + depth * 0.2)))
    ]
    const x0 = Math.max(0, Math.floor(x - r))
    const x1 = Math.min(w, Math.ceil(x + r))
    const y0 = Math.max(0, Math.floor(y - r))
    const y1 = Math.min(h, Math.ceil(y + r))
    for (let j = y0; j < y1; j++) {
      for (let i = x0; i < x1; i++) {
        const a = (i + 0.5 - x) / r
        const b = (j + 0.5 - y) / r
        const d = a * a + b * b
        if (d > 1) continue
        let alpha: number
        if (star) {
          const cross = Math.min(Math.abs(a), Math.abs(b))
          const arm = Math.max(Math.abs(a), Math.abs(b))
          alpha = clamp(Math.exp(-d * 24) + Math.exp(-cross * 19) * (1 - arm) ** 1.35 + Math.exp(-d * 5) * 0.3)
        } else if (petal) {
          const l = a * u + b * v
          const k = (b * u - a * v) / (0.24 + 0.34 * Math.abs(sway))
          const edge = 1 - l * l - k * k - 0.45 * Math.max(0, l) * Math.exp(-k * k * 18)
          alpha = smooth(edge * 6) * (0.7 + 0.3 * clamp(k + 0.7))
        } else alpha = snow ? 1 - smooth((d - 0.16) * 1.2) : Math.exp(-d * 4)
        dab(data, (j * w + i) * 4, shade, alpha * opacity, overlay)
      }
    }
  }
}

function lights(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  f: EffectLayer,
  t: number,
  overlay: boolean
): void {
  const c = colour(f)
  const strength = f.strength * 0.01
  const short = Math.min(w, h)
  const r = Math.max(1, (short * f.range) / 100)
  const a = (f.angle * Math.PI) / 180
  const dx = Math.cos(a)
  const dy = Math.sin(a)
  const rays = f.type === 'rays'
  const flare = f.type === 'flare'
  const cx = f.x * w
  const cy = f.y * h
  const phase = t * 0.45 + (f.seed % 60)
  const extent = r * (rays ? 2 : flare ? 1.7 : 1.2)
  const x1 = Math.min(w, cx + extent)
  const y1 = Math.min(h, cy + extent)
  for (let y = Math.max(0, Math.floor(cy - extent)); y < y1; y++) {
    for (let x = Math.max(0, Math.floor(cx - extent)); x < x1; x++) {
      const u = (x + 0.5 - cx) / r
      const v = (y + 0.5 - cy) / r
      const along = u * dx + v * dy
      const cross = v * dx - u * dy
      let value: number
      if (rays) {
        if (along < -0.05 || along > 2) continue
        const angle = cross / (along + 0.18)
        if (Math.abs(angle) > 1) continue
        const k = angle * (8 + f.density)
        const ripple = Math.sin(k + phase) * 0.23 + Math.cos(k * 2.35 - phase) * 0.14 + Math.cos(k * 0.45 + phase) * 0.18
        value = (0.55 + ripple) * smooth(1 - Math.abs(angle)) * smooth(1 - along * 0.5) * smooth((along + 0.05) * 6)
      } else if (flare) {
        value = 1 / (1 + 90 * (u * u + v * v)) + 0.5 * Math.exp(-65 * Math.abs(cross)) * clamp(1 - Math.abs(along))
        for (let i = 1; i <= 3; i++) {
          const z = along - (i * 0.38 + 0.05 * Math.sin(phase))
          const d = Math.sqrt(z * z + cross * cross) / (0.04 + i * 0.029)
          if (d < 1.1) value += 0.45 * smooth(5 * (1.1 - d)) * (0.2 + 0.8 * d * d)
        }
      } else value = Math.max(0, 1 - Math.sqrt(u * u + v * v) * 0.85) ** 2 * (0.95 + 0.05 * Math.cos(phase))
      dab(data, (y * w + x) * 4, c, value * strength, overlay)
    }
  }
}

// Separable alpha-weighted blur keeps hidden RGB out of translucent edges.
function smear(input: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const scratch = new Uint8ClampedArray(input.length)
  const result = new Uint8ClampedArray(input.length)
  function pass(
    from: Uint8ClampedArray,
    to: Uint8ClampedArray,
    n: number,
    lines: number,
    step: number,
    stride: number
  ): void {
    for (let line = 0; line < lines; line++) {
      const start = line * stride
      let a = 0
      let b = 0
      let g = 0
      let red = 0
      for (let x = -r; x < n; x++) {
        if (x + r < n) {
          const i = start + (x + r) * step
          const m = from[i + 3]
          a += m
          red += from[i] * m
          g += from[i + 1] * m
          b += from[i + 2] * m
        }
        if (x > r) {
          const i = start + (x - r - 1) * step
          const m = from[i + 3]
          a -= m
          red -= from[i] * m
          g -= from[i + 1] * m
          b -= from[i + 2] * m
        }
        if (x < 0 || !a) continue
        const j = start + x * step
        to[j] = red / a
        to[j + 1] = g / a
        to[j + 2] = b / a
        to[j + 3] = a / (Math.min(n, x + r + 1) - Math.max(0, x - r))
      }
    }
  }
  pass(input, scratch, w, h, 4, 4 * w)
  pass(scratch, result, h, w, 4 * w, 4)
  return result
}

function defocus(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  f: EffectLayer,
  subject: Uint8Array | null
): void {
  const short = Math.min(w, h)
  const angle = (f.angle * Math.PI) / 180
  const dx = Math.cos(angle)
  const dy = Math.sin(angle)
  const range = Math.max(0.01, f.range / 100)
  const strength = f.strength / 100
  const soft = f.type === 'soft'
  const c = colour(f)
  const blurred = smear(data, w, h, Math.max(1, Math.round(short * (soft ? range * 0.027 : strength * 0.021))))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = y * w + x
      const i = j * 4
      if (!data[i + 3]) continue
      const u = (x + 0.5 - f.x * w) / short
      const v = (y + 0.5 - f.y * h) / short
      let mix = 1
      if (f.type === 'tilt') mix = smooth((Math.abs(v * dx - u * dy) - range * 0.25) / (0.07 + range * 0.48))
      else if (f.type === 'radial') mix = smooth((Math.sqrt(u * u + v * v) - range * 0.4) / (0.06 + range * 0.45))
      else if (!soft) mix = subject ? 1 - subject[j] / 255 : smooth((Math.sqrt(u * u * 2 + v * v * 0.7) - range * 0.53) / (0.08 + range * 0.32))
      for (let k = 0; k < 3; k++) {
        const before = data[i + k]
        const channel = blurred[i + k]
        const after = soft ? Math.min(255, channel * 0.5 + before * 0.5 + ((255 - before) * channel * c[k]) / 115000) : channel
        data[i + k] = Math.round(before + (after - before) * mix * strength)
      }
    }
  }
}

export function applyEffects(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  layers: EffectLayer[],
  time = 0,
  options: { subject?: Uint8Array | null; overlay?: boolean } = {}
): Uint8ClampedArray {
  if (!validEffects(layers) || data.length !== w * h * 4) throw new Error('特效参数或图像无效')
  for (const f of layers) {
    if (!effectActive(f, time)) continue
    const t = ((time - f.start) * f.speed) / 100000
    const group = EFFECT_TYPES[f.type]?.[1]
    if (group === '氛围') particles(data, w, h, f, t, !!options.overlay)
    else if (['halo', 'flare', 'rays'].includes(f.type)) lights(data, w, h, f, t, !!options.overlay)
    else if (!options.overlay) defocus(data, w, h, f, options.subject ?? null)
  }
  return data
}
