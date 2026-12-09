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
  '@plugins': resolve(__dirname, 'plugins-builtin')
}

// 发布包端点必须构建期固化（终端用户不会设置环境变量）；dev 仍可用运行时 env 覆盖
const telemetryUrl = (process.env.MSM_TELEMETRY_URL ?? '').trim()
// 视频模板导出：FFmpeg 不打进安装包，首次使用时按此地址下载（运行期可用同名环境变量覆盖）
// 默认取官方 essentials 构建；正式发布建议通过 MSM_FFMPEG_URL / MSM_FFMPEG_SHA256 指向自有镜像并校验
const ffmpegUrl =
  (process.env.MSM_FFMPEG_URL ?? '').trim() ||
  'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
const ffmpegSha256 = (process.env.MSM_FFMPEG_SHA256 ?? '').trim()
// 市场公钥默认取仓库内置值（保证本地/CI 包一致）；环境变量用于轮换或临时覆盖
const marketplacePubkeys =
  (process.env.MSM_MARKETPLACE_PUBKEYS ?? '').trim() || MARKETPLACE_PUBKEYS

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    define: {
      __MSM_TELEMETRY_URL__: JSON.stringify(telemetryUrl),
      __MSM_FFMPEG_URL__: JSON.stringify(ffmpegUrl),
      __MSM_FFMPEG_SHA256__: JSON.stringify(ffmpegSha256),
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
          )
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
