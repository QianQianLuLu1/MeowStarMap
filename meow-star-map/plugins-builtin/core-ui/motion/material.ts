// @core-change: 统一三档材质的默认值和容错规则，按控件比例定位触点。
export const materialLevels = ['real', 'natural', 'soft'] as const
export type MaterialLevel = typeof materialLevels[number]
export interface Material {
  level: MaterialLevel
  light: boolean
}

export const defaultMaterial: Material = { level: 'natural', light: true }

// 百分比跟随按压缩放和面板变形，避免把视口坐标直接写进元素。
export function contactPoint(rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, x: number, y: number) {
  if (rect.width <= 0 || rect.height <= 0) return null
  const percent = (value: number) => Math.min(100, Math.max(0, value * 100))
  return { x: percent((x - rect.left) / rect.width), y: percent((y - rect.top) / rect.height) }
}

export function parseMaterial(raw: string | null): Material {
  if (!raw) return defaultMaterial
  try {
    const value = JSON.parse(raw)
    return {
      level: materialLevels.find(level => level === value?.level) ?? defaultMaterial.level,
      light: typeof value?.light === 'boolean' ? value.light : defaultMaterial.light
    }
  } catch {
    return defaultMaterial
  }
}
