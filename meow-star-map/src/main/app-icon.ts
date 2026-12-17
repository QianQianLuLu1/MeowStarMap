import fs from 'node:fs'
import path from 'node:path'

export interface AppIconRuntime {
  isPackaged: boolean
  resourcesPath: string
  appPath: string
  mainDir: string
}

export interface IconImage {
  isEmpty(): boolean
}

export interface LoadedAppIcon<T extends IconImage> {
  path: string
  image: T
}

/**
 * 统一窗口/托盘图标候选路径：优先 ICO，缺失或损坏时回退到多尺寸 PNG。
 * 打包态只读 extraResources 的 icons 目录，开发态兼容 out/main 与仓库根两种路径。
 */
export function resolveAppIconCandidates(runtime: AppIconRuntime): string[] {
  const names = ['icon.ico', 'app-256.png', 'app-64.png']
  const roots = runtime.isPackaged
    ? [path.join(runtime.resourcesPath, 'icons')]
    : [
        path.resolve(runtime.mainDir, '../../resources/icons'),
        path.join(runtime.appPath, 'resources/icons')
      ]
  return [...new Set(roots.flatMap((root) => names.map((name) => path.join(root, name))))]
}

/** 依次加载候选图标，跳过不存在、空图或解码失败的文件。 */
export function loadAppIcon<T extends IconImage>(
  runtime: AppIconRuntime,
  createImage: (candidate: string) => T
): LoadedAppIcon<T> | null {
  for (const candidate of resolveAppIconCandidates(runtime)) {
    if (!fs.existsSync(candidate)) continue
    try {
      const image = createImage(candidate)
      if (image && !image.isEmpty()) return { path: candidate, image }
    } catch {
      // 损坏或不受支持的图标文件：继续尝试下一个候选
    }
  }
  return null
}