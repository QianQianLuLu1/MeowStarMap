# 喵星图客户端（meow-star-map）

喵星图 **3.0** 客户端（Electron + React 19）：全新架构、全新 UI 交互、能力更强。微内核 + 默认 UI 插件 + 扩展插件；扫描、浏览、导入（指定目录）、删除/回收站、收藏、分类、关于与更新源管理已接入。**2.x 维护已结束**。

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
- **日志与埋点**：`src/main/logging` 提供统一日志器（`LogEntry { time, level, scope, event, message, data }`，控制台 + `userData/logs/main.log` JSON Lines，超限轮转）；`src/main/telemetry` 用观察者只订阅白名单日志事件（当前 `app.launch`）触发日活上报，常驻进程跨过本地零点后由定时器补报新一天，上报走容量 8 的有界队列，端点由构建期 `MSM_TELEMETRY_URL` 注入。
- **内置插件**：`plugins-builtin/core-ui`（默认 UI，内置不可禁用）与 `nikki.decoder`（源码在 `plugins/nikki-decoder-plugin/`，后台解码，内置不可禁用、不可卸载）；扩展示例见 `plugins/hello-plugin`。
- **交互动效**在「设置 → 外观」管理，详见[动效配置与接入](../docs/UI-MOTION.md)。

## 插槽与插件规则

- 插槽：`page`、`sidebar.entry`（旧兼容）、`gallery.view`、`settings.section`（旧自绘设置界面已弃用，设置项改用 manifest `settings` 声明并由宿主统一渲染）、`media.actions`、`main.handlers`（后台 handler RPC）
- 菜单树由宿主解析：插件在 `registerPage` 的 `menu` 里声明 `parent/label/order/hidden`，默认 UI 只渲染 `useShellChrome().menu`，不再写死整棵侧边栏
- 工具型插件不占菜单：`media.actions` 提供入口、`ui.openOverlay` 显示自带 UI、manifest `settings` 声明设置项（宿主统一渲染）、`storage` 持久化参数
- 页面 id / 视图 id 前缀 `core:` 保留给 `core-ui` 类型插件
- 插件激活后的贡献先暂存，激活成功才 commit 落地；失败由 Shell 上报 `health:plugin-error`
- `gallery.view` 让插件注册图库布局（如网格、列表）；宿主注入 `files` 与打开/收藏/加载更多回调，数据获取留在宿主

## 第三方插件（注册制）

完整插件开发指南（包格式、构建、运行时 API、能力现状）见 [`docs/PLUGIN-DEVELOPMENT.md`](../docs/PLUGIN-DEVELOPMENT.md)；可直接构建、打包、安装的示例工程见 [`plugins/hello-plugin`](plugins/hello-plugin/)。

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
  "engines": { "meowStarMap": "^3.0.0" },
  "repository": "https://github.com/example/plugin",
  "entry": "index.js",
  "slots": ["page"],
  "signatures": { "author": "msm1:author:<公钥>:<签名>", "marketplace": "msm1:market:<kid>:<签名>" }
}
```

限制：

- `type` 支持 `renderer`、`hybrid` 与 `main-process`（hybrid/main-process 需提供 `background` 后台入口）。`kind` 不得为 `core-ui`，名称不得与内置插件冲突，不可重复安装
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
  // ctx.manifest / ctx.registerPage({ ..., menu }) / ctx.registerGalleryView / ctx.invoke
}
```

渲染层用 `new Function('MSM_HOST', ...)` 求值入口并读取 `MSM_PLUGIN`，因此渲染层 CSP 放开了 `'unsafe-eval'`；插件贡献同样先暂存、激活成功才 commit。停用/卸载后整窗重载生效。

## 界面与主题

- 内置页面：首页 / 画廊（同一滚动面的两段：整屏轮播（静图/视频/Live）+ 瀑布流/网格/列表/时间线，搜索与来源/相册/分类/收藏/账号/场景/套装/评分筛选、详情评分/标签/备注/EXIF/文件操作）、分类管理（树形父子）、游戏档案（一级入口）、同步（一级入口：按提供方分卡展示协议/监听地址/证书指纹，插件经 page.widget 嵌入配对与设备面板）、回收站（来源分区、恢复/彻底删除/清空）、设置（入口在标题栏右上角、最小化左侧；页内顶部标签切换：通用/导入/操作历史/诊断/外观/插件管理/关于）；侧边栏与页面均由插件贡献。
- 设置 → 导入：自动探测游戏安装根并把实际图片目录作为默认源常驻列表（可手动移除/恢复），登记引用式目录（文件不搬家，支持启停/移除/重新添加恢复），添加后立即扫描；图库工具栏保留扫描弹层（自动发现候选 + 增量/全量重扫）、只看收藏、分类筛选。
- 主题基于 CSS 设计令牌：`src/renderer/src/theme/tokens.css` 定义全部变量，主题包在 `theme/themes/*.css` 中用 `html[data-theme='<id>']` 覆盖；组件只引用令牌，不写死颜色。
- 主题注册表在 `src/shared/theme/registry.ts`，内置「日间 · 暖暖」（默认 `default`）与「夜间 · 暖暖」（`night`）两套；控制器 `theme-controller.ts` 负责持久化（`msm.ui.theme`）与切换。插件经 `ctx.registerTheme` 注册的主题自动进入「外观」列表，用户未显式选过主题时默认继承插件注册的第一套，卸载后回落日间。主题切换统一由宿主写 `html[data-theme]`，因此 UI 插件必须同时提供日间与夜间两套样式。
- 更新源：核心内置 AtomGit；插件可在 manifest 的 `updateProviders` 声明其他源（只提供 https feed 地址，校验在主进程）。更新器已接入：`update:check` 比对版本，`update:install` 下载安装包、逐字节校验 sha512 后启动安装器并退出；AtomGit 尚未发布 Release，因此当前检查返回 `no-release`。

## 健康监测

1. 主进程在渲染层加载完成后，为每个已启用的 renderer / hybrid 插件（渲染层部分）布置 20s watchdog
2. 插件激活完成须发送 `health:ui-ready` 心跳
3. 超时 → 主进程弹窗询问用户；30s 未确认默认按异常处理
4. 判定落地：扩展插件 → 禁用并持久化原因；默认 UI 插件 → 回滚默认 UI（第一批实现为整窗重载）

## 命令

```bash
npm install
npm run rebuild:electron  # 原生模块（better-sqlite3 / sharp）按 Electron ABI 重建
npm run dev        # electron-vite 开发模式
npm run build      # 产出 out/main、out/preload、out/renderer
npm run test       # vitest 单测
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
```

脚本与三套 Vite 配置的逐条说明见 [`docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md) 的「脚本与 Vite 命令」。

无人值守冒烟（真实启动，收到 ui-ready 心跳后自动退出）：

```bash
MSM_SMOKE=1 npx electron .
```

未打包运行（dev/冒烟）的 userData 强制使用 `%APPDATA%/meow-star-map-dev`，与已安装正式版的 `%APPDATA%/meow-star-map` 隔离，调试不会触碰正式版数据。

## 目录结构

```
src/main/          主进程：IPC 契约通道、插件宿主、健康监测、弹窗定责
src/main/logging/  统一日志器：标准化条目、控制台 + JSON Lines 落盘、订阅者
src/main/database/ SQLite 连接与加法式迁移、仓储层、写 worker、旧版 wxnn 数据合并
src/main/telemetry/ 日志观察者 → 日活上报（有界队列、本地日去重、随机设备标识）
src/main/scanner/  路径分类、根发现、扫描 worker 与编排
src/main/media/    缩略图服务、media:// 协议、删除生命周期（系统回收站/熔断）
src/main/update/   更新源注册表（内置 AtomGit + 插件声明）与更新器（检查/下载/校验/安装）
src/main/ai/       宿主统一本机 AI：模型目录/下载校验/授权/独立推理 worker
src/preload/       预加载桥：window.msm.call / window.msm.on
src/shared/        契约层、插件内核、插件 SDK、主题注册表、领域常量（三端共享类型）
src/renderer/      Shell：插件装配、插槽注册表、错误边界、主题令牌
plugins-builtin/   内置插件（core-ui 含四种图库视图、详情、设置/档案/历史/诊断/AI 模型、外观、任务页）
plugins/           插件源码与第三方示例（nikki-decoder-plugin 内置解码器；hello-plugin renderer；custom-update-source 更新源）
```

## 当前阶段（3.0）

- 3.0 架构：契约层 + 插件宿主 + Shell + 默认 UI 插件；`gallery.view`、声明式设置项（manifest `settings`，旧 `settings.section` 自绘界面已弃用）、`media.actions`、插件存储与宿主浮层已开放；`main.handlers` 后台 RPC、`ctx.task` 长任务、统一任务页与插件签名校验已开放；本机 AI 由宿主统一入口管理（`ai.infer` + `manifest.ai.tasks` + `ctx.ai`，模型不随安装包分发，用户在「设置 → AI 模型」按需下载/选择，插件包禁止自带模型）。
- 数据底座：`{userData}/database/meow_star_map.db` 加法式原地升级、媒体/分类/导入根仓储、写 worker；启动时自动合并旧版 wxnn 数据（源库快照 → 目标库备份 → ATTACH 合并 → 幂等标记，失败不阻塞启动）。
- 扫描链路：游戏根发现 + 启用的导入目录、官方相册/次级通道、增量扫描与全量重扫、完整性校验、缩略图按需生成与 `media://` 读取。
- 图库 UI：沉浸玻璃外壳（标题栏/可折叠侧边栏/状态栏）、首页与画廊同一滚动面两段、四种内置视图（瀑布流 `waterfall` 默认、网格 `grid`、列表 `list`、时间线 `timeline`）、搜索与账号/场景/套装/评分筛选、游标分页、详情（评分/标签/备注/EXIF）、分类赋值、收藏、日间/夜间主题切换。
- 文件操作：在文件夹中显示、重命名、导出（命名模板）、批量复制/移动；重命名与移动可撤销（操作历史）。
- 设置与档案：通用设置（启动自动增量扫描，默认开启/开机自启/扫描默认增量/导出默认值/字号）、游戏档案（按 UID 分档与批量转移）、诊断（日志/崩溃转储/**MSM_USER_DATA_DIR** 隔离）。
- 视频：卡片用原生 video 首帧作缩略图，详情读取时长；无需 ffmpeg。
- 删除与回收站：时间口径统一 ISO-Z、来源分区、系统回收站优先、衍生副本策略、失败熔断与可重试。
- 导入：入口在「设置 → 导入」，自动探测游戏图片目录作为默认源；引用式目录（登记/启停/移除整批软删、重加按前缀恢复）；复制式导入经决策不做。
- 关于页与更新源：关于位于「设置 → 关于」二级；核心内置 AtomGit，插件可声明其他源；更新器（检查/下载/安装）已接入。
- 埋点：仅上报**日活**一种事件（安装 / 卸载 / 安装异常由安装器负责）；打包态每个本地自然日一次（启动时触发，应用常驻跨天也会补报新一天），只含随机设备标识、版本与平台，不含账号与图库内容；安装异常额外带安装目录、错误摘要与日志末行。端点构建期注入（`MSM_TELEMETRY_URL`，发布构建若未注入客户端端点会直接失败），运行时 env 仅本机调试覆盖；dev 默认关闭，`MSM_TELEMETRY_FORCE=1` 强制开启，`MSM_TELEMETRY_DISABLED=1` 关闭。主进程日志为 JSON Lines，埋点由观察者从白名单事件抽取，经有界队列后台上报。
- 插件化规划：分享、备份/同步、共鸣作为扩展插件提供，不内置核心；hybrid 后台运行时、TLS 身份、入站 HTTPS/WS、媒体流、Windows 防火墙授权、托盘驻留、只读媒体库、内置「同步」状态页与「任务」页已支持，配对/控制台由插件实现；仍需补任务调度。
- 待办：UI 与 2.x 布局逐页对齐（宿主完成后）。
