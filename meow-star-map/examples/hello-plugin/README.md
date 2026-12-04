# Hello Plugin — 插件开发示例项目

一个可直接构建、打包、安装的喵星图第三方插件示例。演示：

- 页面与侧边栏入口（`registerPage` / `registerSidebarEntry`）
- 通过 `ctx.invoke` 调用宿主契约（`app:get-info`、`plugins:list`）
- 自定义图库布局（`registerGalleryView`，响应 `density` / `selection`）
- 只用语义令牌写样式，日间/夜间主题都能正确显示

> 插件开发规则、manifest 字段与完整运行时 API 见 [`docs/PLUGIN-DEVELOPMENT.md`](../../../docs/PLUGIN-DEVELOPMENT.md)。

## 快速开始

需要 Node.js ≥ 20。

```bash
cd meow-star-map/examples/hello-plugin
npm install

npm run build   # src/index.jsx → dist/index.js（IIFE，全局名 MSM_PLUGIN）
npm run watch   # 开发时监听改动
npm run pack    # 构建并压成 release/com.example.hello-0.1.0.zip
```

安装：打开客户端 →「设置 → 插件管理 → 安装插件」→ 选择上面的 zip。
安装成功后窗口会自动重载，侧边栏出现「Hello 插件」，图库视图菜单里出现「列表（示例）」。

`npm run pack` 在 Windows 下调用系统自带 PowerShell `Compress-Archive`，macOS / Linux 下调用 `zip`，都不依赖第三方打包库。

## 目录结构

```
manifest.json          插件清单（严格校验，未知字段会导致安装失败）
src/index.jsx          插件入口：activate 里注册全部贡献（带注释）
scripts/build.mjs      esbuild 构建：IIFE + 宿主注入 React
scripts/pack.mjs       压成可安装 zip（manifest.json + dist/）
dist/index.js          构建产物（不入仓）
release/*.zip          打包产物（不入仓）
```

## 代码阅读顺序

1. `src/index.jsx` 文件头的约定说明
2. `HelloPage`：页面组件如何拿 `ctx`、如何做契约调用与取消
3. `HelloGalleryView`：图库视图拿到的 props、密度/选择/加载更多
4. `activate`：注册页面、侧边栏、图库视图；`edgeToEdge` 的用途

## 关键约定（容易踩坑）

- **入口必须导出 `activate`**，产物必须是 IIFE 且全局名为 `MSM_PLUGIN`。
  宿主实际执行等价于 `new Function('MSM_HOST', source + '\n;return MSM_PLUGIN')(MSM_HOST)`。
- **React 不能打进包**。示例的构建脚本用虚拟模块把 `react` / `react/jsx-runtime`
  指向宿主注入的 `MSM_HOST.React` / `MSM_HOST.jsxRuntime`；用 rollup 时应标为 `external`
  并配置 `output.globals`（见开发指南）。
- **宿主 SDK 通过 `MSM_HOST.sdk` 使用**，例如 `MSM_HOST.sdk.thumbnailUrl(filePath, 'standard')`
  生成 `media://` 缩略图地址。不要 `import` 宿主的源码路径。
- **样式只用语义令牌**：`text-ink` / `text-ink-2` / `bg-surface` / `border-line` / `text-accent` 等。
  写死白底黑字会在夜间主题下失效。
- **`activate` 要轻**：只做注册；请求数据、初始化放到组件挂载后的 `useEffect` 里，
  避免拖过 20s 健康监测窗口导致插件被自动禁用。
- **升级需先卸载再安装**：同版本或未卸载的旧包会被安装校验拒绝。
- 页面 id、图库视图 id 都不得以保留前缀 `core:` 开头；`gallery.view` 需在 manifest 的 `slots` 中声明。

## 调试

- 打包运行下按 `Ctrl+Shift+I` 打开 DevTools，查看插件 `console` 与异常堆栈。
- 插件被判定异常后会在「插件管理」中禁用并显示原因；重新启用即整窗重载。
- 安装结果可对照 `%APPDATA%/meow-star-map-dev/plugins/registry.json`（开发版 userData）。
