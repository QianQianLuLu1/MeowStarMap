# 喵星图客户端（meow-star-map）

《无限暖暖》图库桌面应用（Electron + React 19）。当前为插件化框架骨架：微内核 + 默认 UI 插件 + 扩展插件，图库核心能力随后续模块迁移接入。

## 架构

```
main（主进程）                  preload                  renderer（Shell + 插件）
├─ plugins/host.ts 插件宿主  ←  window.msm.call  →   App.tsx 装配插件
├─ plugins/health.ts 健康监测     （contract:call）      shell/slot-registry.ts 插槽
├─ plugins/dialogs.ts 超时定责                          plugins（core-ui / 扩展）
└─ ipc.ts 契约通道校验
            shared/contracts（zod 契约单源）+ shared/plugin-kernel（Manifest/SDK）
```

- **契约单源**：`src/shared/contracts` 用 zod 定义每个通道的入参/出参；主进程 `contract:call` 统一校验后才执行，渲染层由同一份 schema 派生类型。
- **插件内核**：`src/shared/plugin-kernel` — Manifest v2 严格校验（名称、版本、kind、engines、slots）、引擎约束（`^x.y.z` / `x.y.z`）、插槽 id 规则。
- **插件宿主**：`src/main/plugins` — 内置清单、已注册第三方插件、启停状态持久化（`userData/plugins-state.json`，原子写）、健康 watchdog、超时弹窗定责。
- **第三方插件（注册制）**：仅经客户端内安装、写入 `userData/plugins/registry.json` 的插件才会加载；不扫描插件目录，避免被随意投放文件注入。
- **内置插件**：`plugins-builtin/core-ui`（默认 UI，保底不可禁用）、`plugins-builtin/example-extension`（示例扩展）。

## 插槽与插件规则

- 插槽：`page`、`sidebar.entry`、`settings.section`、`main.handlers`
- 页面 id 前缀 `core:` 保留给 `core-ui` 类型插件
- 插件激活后的贡献先暂存，激活成功才 commit 落地；失败由 Shell 上报 `health:plugin-error`

## 第三方插件（注册制）

完整插件开发指南（包格式、构建、运行时 API、能力现状）见 [`docs/PLUGIN-DEVELOPMENT.md`](../docs/PLUGIN-DEVELOPMENT.md)。

安装入口在「设置 → 插件管理 → 安装插件」，仅接受 zip 包；安装成功的插件落盘到 `userData/plugins/<name>/` 并登记到 `userData/plugins/registry.json`。只有注册表中的插件会被加载，目录里多出的文件一律忽略。

包结构（`manifest.json` 可位于根目录或单一顶层目录）：

```
manifest.json
index.js            # 入口，manifest.entry 可改
assets/...          # 可选静态文件
```

`manifest.json` 关键字段（严格校验，未知字段报错）：

```json
{
  "name": "com.example.hello",
  "version": "1.0.0",
  "kind": "extension",
  "type": "renderer",
  "description": "可选",
  "author": "可选",
  "engines": { "meowStarMap": "^0.1.0" },
  "repository": "https://github.com/example/plugin",
  "entry": "index.js",
  "slots": ["page", "sidebar.entry"],
  "signatures": { "author": "<预留>", "marketplace": "<预留>" }
}
```

限制：

- `type` 仅支持 `renderer`，`kind` 不得为 `core-ui`，名称不得与内置插件冲突，不可重复安装
- zip ≤ 20MB，单文件 ≤ 20MB，解压总量 ≤ 100MB，条目 ≤ 1000；拒绝绝对路径、`..`、反斜杠与盘符
- 入口源码 ≤ 10MB；安装先写临时目录再改名，失败回滚

构建约定（建议 rollup IIFE，React 由宿主注入）：

```js
export default {
  input: 'src/index.js',
  output: {
    file: 'dist/index.js',
    format: 'iife',
    name: 'MSM_PLUGIN',
    globals: {
      react: 'MSM_HOST.React',
      'react/jsx-runtime': 'MSM_HOST.jsxRuntime'
    }
  },
  external: ['react', 'react/jsx-runtime']
}
```

插件源码不要直接打包 SDK：契约调用走 `ctx.invoke`，其它 SDK 能力从 `MSM_HOST.sdk` 取。入口需导出：

```js
export function activate(ctx) {
  // ctx.manifest / ctx.registerPage / ctx.registerSidebarEntry / ctx.invoke
}
```

渲染层用 `new Function('MSM_HOST', ...)` 求值入口并读取 `MSM_PLUGIN`，因此渲染层 CSP 放开了 `'unsafe-eval'`；插件贡献同样先暂存、激活成功才 commit。停用/卸载后整窗重载生效。

## 健康监测

1. 主进程在渲染层加载完成后，为每个已启用的 renderer 插件布置 20s watchdog
2. 插件激活完成须发送 `health:ui-ready` 心跳
3. 超时 → 主进程弹窗询问用户；30s 未确认默认按异常处理
4. 判定落地：扩展插件 → 禁用并持久化原因；核心 UI 插件 → 回滚保底（第一批实现为整窗重载）

## 命令

```bash
npm install
npm run dev        # electron-vite 开发模式
npm run build      # 产出 out/main、out/preload、out/renderer
npm run test       # vitest 单测
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
```

无人值守冒烟（真实启动，收到 ui-ready 心跳后自动退出）：

```bash
MSM_SMOKE=1 npx electron .
```

未打包运行（dev/冒烟）的 userData 强制使用 `%APPDATA%/meow-star-map-dev`，与已安装正式版的 `%APPDATA%/meow-star-map` 隔离，调试不会触碰正式版数据。

## 目录结构

```
src/main/          主进程：IPC 契约通道、插件宿主、健康监测、弹窗定责
src/preload/       预加载桥：仅暴露 window.msm.call
src/shared/        契约层、插件内核、插件 SDK（三端共享类型）
src/renderer/      Shell：插件装配、插槽注册表、错误边界
plugins-builtin/   内置插件（core-ui、example-extension）
```

## 当前阶段

第一批交付：框架骨架（契约层 + 插件宿主 + Shell + 默认 UI 插件 + 示例扩展）。图库核心功能（扫描/浏览/导入/删除/收藏/回收站/分类）与真实数据层随模块迁移接入。
