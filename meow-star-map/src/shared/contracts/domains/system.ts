import { z } from 'zod'

/** 系统字体：插件水印等工具需要按名称使用本机字体，并能把字体导入当前用户字库 */
export const systemChannels = {
  /** 列出本机已安装字体族（Windows 注册表 + 系统/用户字体目录） */
  'system:fonts:list': {
    input: z.void(),
    output: z.object({ fonts: z.array(z.string().min(1).max(180)).max(3000) })
  },
  /** 弹字体文件选择框并安装到当前用户字库（无需管理员权限） */
  'system:fonts:install': {
    input: z.void(),
    output: z.object({
      cancelled: z.boolean(),
      installed: z
        .array(
          z.object({
            file: z.string(),
            family: z.string(),
            path: z.string(),
            replaced: z.boolean()
          })
        )
        .max(50),
      failed: z.array(z.object({ file: z.string(), message: z.string() })).max(50)
    })
  },
  /** 读取已安装字体文件（插件用 FontFace 立即预览新导入的字体） */
  'system:fonts:read': {
    input: z.object({ path: z.string().min(1).max(4096) }),
    output: z.object({ dataBase64: z.string(), mimeType: z.string() })
  },
  /** FFmpeg 运行状态：视频模板逐帧合成导出依赖，首次使用时按需下载 */
  'tools:ffmpeg:status': {
    input: z.void(),
    output: z.object({
      state: z.enum(['missing', 'downloading', 'ready', 'error']),
      path: z.string().nullable(),
      progress: z.number().min(0).max(100),
      message: z.string().nullable()
    })
  },
  /** 触发 FFmpeg 下载与解压（后台进行，通过 status 轮询进度） */
  'tools:ffmpeg:install': {
    input: z.void(),
    output: z.object({ started: z.boolean() })
  }
}
