/**
 * 客户端（Electron）的 electron-vite 配置：main / preload / renderer 三端一次构建。
 * 其它两个 Vite 配置各有归属：安装器 installer/vite.config.ts、
 * 管理后台 meow-star-map-admin/web/vite.config.ts。
 */
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { resolve } from 'node:path'

const alias = {
  '@shared': resolve(__dirname, 'src/shared'),
  '@plugins': resolve(__dirname, 'plugins-builtin')
}

// 发布包端点必须构建期固化（终端用户不会设置环境变量）；dev 仍可用运行时 env 覆盖
const telemetryUrl = (process.env.MSM_TELEMETRY_URL ?? '').trim()
// 插件市场公钥（kid:base64url，逗号分隔）同样构建期固化，用于离线校验市场签名
const marketplacePubkeys = (process.env.MSM_MARKETPLACE_PUBKEYS ?? '').trim()

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    define: {
      __MSM_TELEMETRY_URL__: JSON.stringify(telemetryUrl),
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
