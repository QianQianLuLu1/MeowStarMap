/**
 * 管理后台前端（meow-star-map-admin/web）的 Vite 配置。
 * dev：5173，/api 代理到后台 API 8787；build：产物 dist/，部署时交给 Nginx 静态托管。
 * 客户端构建见 meow-star-map/electron.vite.config.ts；安装器前端见 installer/vite.config.ts。
 */
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787'
    }
  }
})
