/**
 * 安装器前端（installer/index.html + src/）的 Vite 配置，不是客户端主界面。
 * dev 端口固定 1420，与 src-tauri/tauri.conf.json 的 devUrl 对齐；
 * `npm run dev`（tauri dev）会自动执行 npm run dev:web。
 * 客户端构建见 meow-star-map/electron.vite.config.ts；管理后台见 meow-star-map-admin/web/vite.config.ts。
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const installerRoot = fileURLToPath(new URL('.', import.meta.url))
const brandIcons = resolve(installerRoot, '../resources/icons')

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@brand': brandIcons
    }
  },
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    fs: { allow: [installerRoot, brandIcons] },
    watch: { ignored: ['**/src-tauri/**'] }
  },
  build: {
    target: 'chrome120'
  }
})
