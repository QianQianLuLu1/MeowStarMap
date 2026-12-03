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
- **插件宿主**：`src/main/plugins` — 内置清单、启停状态持久化（`userData/plugins-state.json`，原子写）、健康 watchdog、超时弹窗定责。
- **内置插件**：`plugins-builtin/core-ui`（默认 UI，保底不可禁用）、`plugins-builtin/example-extension`（示例扩展）。

## 插槽与插件规则

- 插槽：`page`、`sidebar.entry`、`settings.section`、`main.handlers`
- 页面 id 前缀 `core:` 保留给 `core-ui` 类型插件
- 插件激活后的贡献先暂存，激活成功才 commit 落地；失败由 Shell 上报 `health:plugin-error`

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
