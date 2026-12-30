/**
 * 客户端（Electron）的 electron-vite 配置：main / preload / renderer 三端一次构建。
 * 安装器前端使用独立的 installer/vite.config.ts。
 */
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { resolve } from 'node:path'
import { MARKETPLACE_PUBKEYS } from './config/marketplace-pubkeys'

const alias = {
  '@shared': resolve(__dirname, 'src/shared'),
  '@plugins': resolve(__dirname, 'plugins-builtin'),
  '@brand': resolve(__dirname, 'resources/icons')
}

// 发布包端点必须构建期固化（终端用户不会设置环境变量）；dev 仍可用运行时 env 覆盖
const telemetryUrl = (process.env.MSM_TELEMETRY_URL ?? '').trim()
// 视频模板导出：FFmpeg 不打进安装包，首次使用时从候选源测速选择并下载（运行期环境变量可覆盖）
// MSM_FFMPEG_SOURCES：JSON 数组或逗号分隔的 url#sha256，可配置多个候选（自有镜像 + 官方源等）
// 仅配置 MSM_FFMPEG_URL / MSM_FFMPEG_SHA256 时按单一源处理；都不配置则回退官方 essentials 构建
const ffmpegUrl = (process.env.MSM_FFMPEG_URL ?? '').trim()
const ffmpegSha256 = (process.env.MSM_FFMPEG_SHA256 ?? '').trim()
const ffmpegSources =
  (process.env.MSM_FFMPEG_SOURCES ?? '').trim() ||
  JSON.stringify(
    ffmpegUrl
      ? [{ url: ffmpegUrl, ...(ffmpegSha256 ? { sha256: ffmpegSha256 } : {}) }]
      : [{ url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' }]
  )
// 市场公钥默认取仓库内置值（保证本地/CI 包一致）；环境变量用于轮换或临时覆盖
const marketplacePubkeys =
  (process.env.MSM_MARKETPLACE_PUBKEYS ?? '').trim() || MARKETPLACE_PUBKEYS

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    define: {
      __MSM_TELEMETRY_URL__: JSON.stringify(telemetryUrl),
      __MSM_FFMPEG_SOURCES__: JSON.stringify(ffmpegSources),
      __MSM_MARKETPLACE_PUBKEYS__: JSON.stringify(marketplacePubkeys)
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'database-worker': resolve(__dirname, 'src/main/database/worker/database-worker.ts'),
          'scan-worker': resolve(__dirname, 'src/main/scanner/scan-worker.ts'),
          'plugin-runtime-host': resolve(
            __dirname,
            'src/main/plugins/background/runtime-host.ts'
          ),
          'ai-worker': resolve(__dirname, 'src/main/ai/worker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html') }
      }
    }
  }
})
