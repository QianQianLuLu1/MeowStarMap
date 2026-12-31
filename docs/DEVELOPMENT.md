# 开发指南

本仓库是喵星图（Meow Star Map）的 monorepo，包含新版客户端与冻结的旧版参考代码；管理后台已拆分至独立私有仓库。面向贡献者的环境准备、架构说明与验证流程都放在这里；仓库首页只做项目导览。

## 环境要求

- Node.js ≥ 22.12（仓库根 `.node-version` 为 22）
- Windows x64（客户端目标平台）

各子项目依赖完全独立（各自 `package.json` / lockfile），不使用 npm workspaces（规避 Electron 原生模块 hoist 风险）。

## 仓库结构

| 目录 | 说明 | 技术栈 |
| --- | --- | --- |
| [`meow-star-map/`](../meow-star-map/) | 客户端（桌面相册应用，插件化框架） | Electron 41 + React 19 + TypeScript + zod |
| [`legacy/`](../legacy/) | 2.x 已结束维护的冻结代码（文档已全部清理，仅留代码与非文档资源），**只读**，3.0 稳定后删除 | Electron + React |

管理后台与插件平台已拆分至独立私有仓库 `MeowStarMap-Admin`，不在本仓库内。

## 架构方向

### 客户端插件化

- 核心七能力（扫描 / 浏览 / 导入 / 删除 / 收藏 / 回收站 / 分类）留在内核并提供插槽；UI 由插件接管——内置一个默认 UI 插件包办核心界面（内置、不可卸载、可回滚），其余功能以扩展插件接入，支持运行时启停。
- 内置插件由宿主静态装配（`src/main/plugins/builtin.ts`），随包发行、不可安装同名包、不可禁用/卸载；目前有默认 UI（`meow-star-map.core-ui`）与解码器（`nikki.decoder`，源码在 `plugins/nikki-decoder-plugin/`，打包副本由 `npm run build:builtin` 生成到 `resources/builtin-plugins/`；`service` 模式常驻，扫描完成后按 `background.afterScan` 自动解码高清游戏原图，用轻提示告知数量并在侧栏「任务」页显示进度）。
- hybrid / 主进程插件：manifest `type: "hybrid"`（含渲染 UI）或 `type: "main-process"`（仅后台）+ `background` 入口；宿主按 `job/scheduled/service/on-demand` 四类共享 utilityProcess 加载后台代码（`on-demand` 首次 handler 调用拉起、空闲约 5 分钟回收），进程生命周期、崩溃重启与存储/网络/媒体库 RPC 归宿主，插件只提供 `activate/deactivate`。后台可用 `ctx.handlers` 暴露 handler 供渲染层 RPC，用 `ctx.task` 上报长任务进度并接收取消，用 `ctx.notify` 发送瞬时轻提示；宿主提供统一端侧 AI 入口（`ai.infer` + `manifest.ai.tasks` + `ctx.ai`，模型由用户在「设置 → AI 模型」下载/选择），插件包不得自带模型权重或推理运行时；宿主扫描任务与插件长任务统一由 `src/main/tasks/task-center.ts` 汇总到侧栏「任务」页，`background.afterScan` 可在扫描成功后自动调用插件 handler。
- 局域网 TLS 身份：宿主在 `{userData}/sync/` 生成并持久化自签证书/私钥（损坏自动重建），通过后台 RPC 只暴露证书 PEM 与 SHA-256 指纹；私钥不出宿主。
- 局域网监听：宿主托管 HTTPS + WebSocket（默认 27124，占用 +1 重试），插件经 `ctx.net.serve()` 处理请求/WS，并拿到局域网 IPv4 列表；插件须声明 `net.listen` 权限，首次监听弹窗授权（按插件版本持久化）。Windows 打包环境可在同一授权窗内经 UAC 添加防火墙放行规则（专用/私有网络）。媒体文件只允许已入库路径，宿主负责 Range/206；同一时间一个插件占用监听。存在启用的 `service` 类 hybrid / main-process 插件时宿主显示托盘，关闭窗口仅隐藏，托盘菜单可显示主窗口或退出；托盘驻留期间主窗口关闭渲染层后台节流，保证隐藏页面上仍在运行的插件 P2P/定时器可用，彻底退出时清理后台服务与连接。
- 分享、备份/同步、共鸣不进入宿主核心：3.0 以扩展插件实现；网络、`net.request`/`net.listen`/`library.read` 权限校验、宿主托管密钥、插件存储、设置分区、媒体动作、宿主浮层、hybrid 后台运行时、TLS 身份、入站 HTTPS/WS、媒体流与只读媒体库 `ctx.library` 已提供；插件文件目录、job/scheduled/on-demand 调度、handler RPC、长任务进度/取消、插件签名校验与纯主进程插件已提供；每插件隔离不做（共享进程为既定设计）。
- 工具型插件不占菜单：`media.actions` 提供上下文入口，`ui.openOverlay` 显示自带 UI，设置项在 manifest `settings` 中声明（宿主内置 UI 统一渲染，旧 `settings.section` 自绘界面被宿主接管覆盖并告警；禁止声明浮窗/更新检查/主题材质），`storage` 持久化参数；卸载统一清理。
- 插件网络统一走主进程 `net:request`：固定域名安装时授权，用户端点配置时探测保存；仅 https、公网 IP、DNS 固定解析、无重定向、限额与审计；密钥 safeStorage 只写不读。插件卸载同时清理网络授权与密钥。
- 插件健康监测：加载超时 → ErrorBoundary → 就绪心跳 watchdog → 异常弹窗（超时默认异常）→ 默认 UI 回滚 / 扩展插件禁用。
- 契约单源：zod schema 定义 IPC 与上报协议，通道注册表驱动主进程校验 / preload 桥 / 渲染类型三端；可导出语言中立 JSON Schema。
- 客户端细节（插件生命周期、插槽规则、健康监测流程）见 [`meow-star-map/README.md`](../meow-star-map/README.md)。
- 第三方插件包格式、构建约定与运行时 API 见 [`docs/PLUGIN-DEVELOPMENT.md`](PLUGIN-DEVELOPMENT.md)；可直接构建/打包/安装的示例工程见 [`meow-star-map/plugins/hello-plugin`](../meow-star-map/plugins/hello-plugin/)；工具型 `media.actions` + 浮层示例见独立仓库 [`QianQianLuLu1/MeowStar-Map-Plugin`](https://github.com/QianQianLuLu1/MeowStar-Map-Plugin)。

### 管理后台（独立仓库）

- 管理后台（Fastify + Drizzle + MySQL 8 + CASL API，Vue 3 管理前端，以及独立插件市场前端）已拆分至私有仓库 `MeowStarMap-Admin`；角色模型、接口、插件平台与部署说明见该仓库 README。
- 本仓库只保留与其对接的客户端埋点上报与健康上报契约；服务端规则不在本仓库维护。

## 快速启动

各目录内先 `npm install`，再使用各自脚本。

```bash
# 客户端（electron-vite：main/preload/renderer 三端；首次先重建原生模块再 build 生成 CJS shim）
cd meow-star-map && npm install && npm run rebuild:electron && npm run build && npm run dev
```

客户端未打包运行（dev / 冒烟）的 userData 强制使用 `%APPDATA%/meow-star-map-dev`，与已安装正式版的 `%APPDATA%/meow-star-map` 隔离，调试不会触碰正式版数据。

客户端打包态是单实例：重复启动不会开第二个窗口，只把已有窗口恢复并聚焦；开发态默认同样单实例，需要本机多开调试（如互传/同步）时设 `MSM_ALLOW_MULTI_INSTANCE=1`。

开发环境启动时会自动把仓库 `meow-star-map/plugins/` 下已具备 manifest 与构建产物（`dist/`）的扩展插件同步安装进 dev userData：按安装后目录结构复制入口、`assets/`、`lib/`、`NOTICE.txt` 与 `dependencies`（含依赖包 `optionalDependencies`，如 koffi 的预编译模块），并写入注册表；跳过 `hello-plugin` 示例、`com.example.*` 与内置插件（`meow-star-map.core-ui`、`nikki.decoder` 由宿主直接装配，不拷进注册表）。仓库外手动安装的插件不受影响；插件代码改动后重启 dev 即可加载新产物。

### 脚本与 Vite 命令

`package.json` 不支持注释，脚本说明集中在这里，各 README 只保留入口。两套 Vite 配置各归其主：客户端 `meow-star-map/electron.vite.config.ts`（electron-vite 三端）、安装器 `meow-star-map/installer/vite.config.ts`（1420）。

**客户端 `meow-star-map/`（electron-vite：main / preload / renderer）**

```bash
npm run dev                       # 开发：主进程/预加载改动自动重启，渲染层 HMR
npm run build                     # 生产构建：out/main、out/preload、out/renderer（不生成安装包）
npm run build:builtin             # 组装内置插件运行时目录 build/builtin-plugins（解码器 esbuild + 平铺依赖）
npm run preview                   # 用 build 产物启动 Electron 预览（验证资源路径，无热更新）
npm run icons:build               # 从 resources/icons/icon-master.png 生成全部 PNG/ICO/Tauri 镜像与清单
npm run icons:check               # 校验图标真源哈希、生成物哈希与 ICO 帧表（dev/build/安装器构建前自动执行）
npm run rebuild:electron          # better-sqlite3 / sharp 按 Electron ABI 重建
npm run dev-cert -- [--no-install|--reset] # 开发机 localhost TLS 证书（Dev CA + 叶子，默认装 CurrentUser 根信任）
npm run dist:win                  # 原生模块 → build → build:builtin → electron-builder --dir → Tauri 安装器与更新元数据
npm run build:installer           # 只构建 Tauri 安装器（复用 release/win-unpacked 与 payload.zip）
npm run build:installer:payload   # 只重做安装器内嵌载荷
npm run verify:release            # 校验发布产物（清单/footer/内嵌字节/更新 feed/构建期埋点端点）
npm run test                      # vitest
npm run typecheck                 # tsc --noEmit
npm run lint                      # eslint
```

发布打包记得先设端点：`MSM_TELEMETRY_URL=https://… npm run dist:win`。

应用图标唯一真源是 `resources/icons/icon-master.png`，禁止手工修改 `app-*.png`、`icon.ico`、`installer/src-tauri/icons/*` 与 `installer/public/favicon.ico`；修改真源后执行 `npm run icons:build`。客户端与安装器界面统一通过 `@brand/*` 引用生成物，Electron 主进程从打包后的 `resources/icons` 读取并校验 ICO/PNG。

**安装器 `meow-star-map/installer/`（Tauri + Vite）**

```bash
npm run dev           # tauri dev：自动执行 dev:web（Vite 1420），打开安装器窗口
npm run build         # tauri build --no-bundle：自动执行 build:web，产出独立 exe（不内嵌 payload）
npm run dev:web       # 只启动安装器前端 Vite（127.0.0.1:1420，strictPort）
npm run build:web     # 只构建安装器前端到 dist/
npm run build:payload # 只生成安装器载荷
```

### 数据层

- 数据库固定为 `{userData}/database/meow_star_map.db`（与旧版同路径同文件）。
- 升级策略为**加法式原地迁移**：表与列只增不删，新增 `media_files.album_key` 存稳定相册键，旧列 `album_type` 保留给旧版应用读取；启动时自动建表、补列、回填。
- 读操作走主进程同步连接；写操作经 `utilityProcess` 写 worker（`out/main/database-worker.js`）异步执行。
- `better-sqlite3` / `sharp` 是原生模块，`npm install` 后需要 `npm run rebuild:electron` 按 Electron ABI 重建；打包配置已设 `npmRebuild` 与 `asarUnpack`。
- 测试使用 Node 内置 `node:sqlite` 适配器（`src/main/database/__tests__/node-sqlite-adapter.ts`），不依赖 Electron 原生模块。

### 旧版数据自动合并（wxnn）

- **已接入**：启动时检测 `%APPDATA%/wxnn-photo-manager/database/wxnn_photo_manager.db`，命中即自动合并进当前库。
- **执行条件**：仅打包态，或 dev 下显式设置 `MSM_LEGACY_IMPORT=1`；dev 默认不执行，避免调试实例误合并正式旧库。
- **流程**：源库（含 `-wal` / `-shm`）先快照到 `{userData}/legacy/` → 目标库 `VACUUM INTO` 备份到 `{userData}/backups/` → 单连接 `ATTACH` 合并（不开第二条写连接）→ 报告写 `{userData}/logs/legacy-import-report.json`，幂等状态写 `{userData}/legacy/import-state.json`。
- **兼容口径**：旧库列可用就沿用，缺列按新结构补齐（`album_key` 由 `album_type` 推导、缺失时间列回退索引时间）；分类按名称映射父子关系，媒体按 `file_path` 去重，分类/设置只补缺失。
- **幂等与失败**：源库 size 与 mtime 未变化时直接跳过；重复执行只会产生 skipped，不产生重复记录；任何一步失败只记日志，不阻塞启动。
- 实现与用例：`src/main/database/legacy-import.ts`（合并）、`legacy-import-runner.ts`（启动编排）、`legacy-import.test.ts`（标准旧库 / 缺列转换 / 无表安全返回）。

### 扫描与媒体读取

- 扫描在独立 `utilityProcess`（`out/main/scan-worker.js`）执行：根发现（注册表 + 自定义根）→ 通道解析（官方相册 `GamePlayPhotos` 豁免过滤，`ScreenShot`/`Video` 次级通道保留缓存目录与小图过滤）→ 递归遍历 → 路径分类（UID、稳定相册键、来源、场景）。
- worker 只读不写库：每 500 条经 `scan:batch` 回主进程，由单一写 worker 事务 upsert，写链串行，避免旧版多写连接并发。增量扫描按路径 + mtime（1 秒容差）跳过未修改文件；扫描结束后对覆盖根做完整性校验（每页 2000 条、并发 8），文件连续两次缺失才置 `is_missing`。
- 重扫只复位非用户主动删除的软删记录（命中游戏目录树且 `delete_origin <> 'user'`），用户删除不会被扫描复活。
- 扫描每 500 条批量落库，批次之间让出 20ms，避免启动补扫时连续批次占满 CPU；缩略图另受全局并发 4 限制。
- 扫描根 = 自动发现的游戏根 ∪ **启用的导入目录**（`import_roots`）。导入目录在「设置 → 导入」页登记，文件留在原位置（引用式，不做复制）；页面会先探测游戏安装根并预填实际图片目录，添加后立即增量扫描该目录。扫描入口弹层提供自动发现候选（推荐项预选）、增量扫描与全量重扫（重新比对所有文件、不清库）。
- 缩略图按内容 hash 缓存在 `{userData}/thumbnails`，经 `media://thumb/?path=...&q=low|standard|high` 按需生成（64/320/512，sharp）；同文件同档位并发去重，全局生成并发上限 4（避免整屏同时解码）。原图走 `media://photo/?path=...`。协议只服务数据库中已入库的路径。
- 视频不依赖 ffmpeg：图库卡片用原生 `<video preload="metadata">` 读首帧作缩略图；详情播放时读取 `loadedmetadata` 显示时长。图片详情按需用 sharp + exifr 读取尺寸/格式/相机 EXIF。
- 渲染层订阅主进程事件统一走 `contract:event`（preload 暴露 `window.msm.on`，事件名白名单见 `src/shared/contracts/events.ts`）。
- 视频时长/分辨率需要 ffprobe，目前扫描先留空（不影响入库与浏览），后续媒体分析阶段补齐。

### 渲染层界面与主题

- 窗口为**无边框自绘**：`BrowserWindow({ frame:false })`，标题栏与最小化/最大化/关闭全部自绘，窗控统一走 `window:*` 契约（`window:get-state/minimize/toggle-maximize/close/set-fullscreen/raise-popups`）；`window:raise-popups` 把主窗口打开的子窗口（插件独立窗口）置顶聚焦，规避 Windows 前台锁。`window:set-fullscreen` 由主进程调用 `setFullScreen`，用于详情页幻灯片；全屏下 ESC 由主进程 `before-input-event` 拦截并退出，`window:fullscreen` 事件回推状态。最大化状态经 `window:state` 回推，手动缩放结束经 `window:resized` 回推内容宽高（渲染层据此恢复瀑布流落位）。
- 壳层（`src/renderer/src/App.tsx`）：主区域铺满整个窗口，顶栏（48px）、悬浮玻璃侧边栏（三级：展开 224px ↔ 紧凑 50px ↔ 首页悬浮球 50px）与 32px 状态栏都是**覆盖层**，不挤占页面布局；页面可用 `PageContribution.edgeToEdge` 声明自行铺满（图库页即如此），否则壳层注入 `--shell-inset-left` 与顶栏内边距，并把页面内容包进一张与图库面板同款的玻璃卡片（`--panel-bg` / `--panel-border`、圆角 + `backdrop-blur`），保证各页底色一致。侧栏默认：首页悬浮球、其他页面二级紧凑胶囊；点击展开三级，进入首页时重置为球，从首页带三级离开则保持三级；首页三级点击侧栏外部收起；宽/高/圆角 250ms 变形、内容 180ms 淡入，`--shell-inset-left` 广播终点，`--msm-local-inset` 在各容器上同步过渡。页面来自插件插槽；菜单树由宿主解析页面 `menu` 元数据（分组/顺序/图标）后交给 Shell，UI 插件不再写死整棵树，旧 `sidebar.entry` 仅作兼容合并。启动默认落在画廊并展开壳层；进入首页恢复沉浸隐藏（仅保留顶部拖拽带与浮动关闭键），下滑超过 8px 后展开。
- **首页 / 画廊：同一滚动面，两段菜单**：`core:home`（首页）与 `core:gallery`（画廊）注册的是**同一个组件**（`GalleryPage`，均 `edgeToEdge`），React 按元素类型复用实例，切换 pageId 不重建、滚动位置不丢，所以观感上始终是一个页面：上面是整屏轮播（最多 8 条；向左推进切换 + Ken Burns，视频/Live 静音自动循环，底部渐变固定在窗口），下面是工具栏 + 瀑布流，面板与首屏之间留了等于标题栏高度的安全区（`mt-14`），停在画廊边界时工具栏不会被标题栏盖住；滚动中可以出现「一半首页一半画廊」的中间态。点击菜单时，控制器在首页 0 与画廊首屏高度之间滚动。手动滚动按首屏边界切换高亮，上下方向保留 4px 回差，避免在交界处反复切换。选中指示器跟随目标矩形，切换选项时用 250ms 位移与缩放过渡。切到首页时壳层恢复沉浸隐藏，首屏底部显示「下滑进入画廊」提示；首次下滑（`scrollTop > 8`）展开菜单/顶栏并隐藏提示，从画廊手动上滚跨回首页不重置壳层。窗口高度变化时画廊按距段首偏移重新锚定，不会因边界变大被误判回首页。菜单隐藏时没有标题栏，因此顶部另铺一条与标题栏等高的 `app-drag` 拖拽带（48px），窗口仍可拖动、双击最大化；悬浮关闭键与标题栏关闭键同尺寸同位置（46×48、纯图标），展开瞬间不跳动。窗口控件与关闭键的悬停态用语义色半透明底（浅底黑 ≤12%、深底白 18%），不使用 Windows 红。
- **滚动指示条**：原生滚动条全局隐藏，Shell 的 `ScrollIndicator` 绘制 8px 悬浮圆头条——任意容器滚动时出现、静止 2 秒淡出，**支持按住拖动**（pointer capture，拖动期间常显，覆盖式不占布局）。图库视图是插件贡献：`gallery.view` 插槽注册 `{ id, label, component, order? }`，宿主通过 React 上下文注入 `files` 与打开/收藏/加载更多回调；数据获取（分页、刷新、收藏乐观更新）留在 Shell，视图只负责呈现。内置四个视图均由 `core-ui` 注册：瀑布流 `waterfall`（默认，按宽高比、2–6 列响应式，支持小/中/大三档密度）、网格 `grid`、列表 `list`、时间线 `timeline`（按自然日分组）。
- 视觉语言：**沉浸光感（强档）= 真实折射，不是白纱**。`src/shared/plugin-ui/liquid-glass.tsx` 按元素实测尺寸（ResizeObserver）生成圆角矩形 SDF 法线贴图，注入 `<filter>` 的 `feImage` + `feDisplacementMap`，顶栏/侧边栏用 `backdrop-filter: url(#…) blur(5px) saturate(175%)` 呈现边缘弯折；折射强度只在玻璃边缘 10px 窄带内最大、向内衰减到 0，保证中心区背景不失真。侧边栏另叠一道 115° 镜面高光条（左上角提亮）做玻璃光泽。白色底色压到 0.06–0.2，模糊上限 5px——再高就变成磨砂，正是「强档反而白蒙蒙」的根因（用户后续仍要求降模糊，目标是对标鸿蒙的通透光泽）。底部状态栏用 THIN 玻璃：`::before` 上 blur + 向上蒙版，让材质与底色一起往上渐变消失，底部压到约 0.7 保证状态文字对比度（用户逐档加到该值）。外观页提供「真实 / 自然 / 柔和」三档玻璃材质（默认自然，写入 `html[data-msm-material]`，模糊、饱和度与底色遮罩随档位变化）及点触光感开关（偏好保存在 `msm.ui.material.v1`）；系统减少透明度或强制色模式下仍回退不透明底色。
- **画廊滚动与重排**使用基于时间的滚轮惯性。瀑布流、网格、列表和时间线共用虚拟视口，以媒体 ID 和视口偏移保持阅读位置。调整窗口时实时重排，跨列有 8px 回差。跨列、密度切换和视图切换时，瀑布流从当前矩形过渡 480ms，错峰间隔 10ms、最多 80ms，其他视图过渡 300ms。滚动按速度调整预加载范围，调度压力只改变屏外挂载批次。
- **深滚悬浮工具栏**：工具栏完全滚出视口后用 360ms 变形成底部居中的悬浮胶囊（筛选胶囊 +「扫描与视图」圆球）；点击圆球两枚胶囊推拉互换——筛选收成圆球、扫描/视图展开为含扫描、刷新、视图、大小的胶囊，宽度按实测内容宽度在 48px 与展开宽度之间过渡并交叉淡入淡出。胶囊采用深色透明玻璃（白字，背景 6px 模糊后经 LiquidGlass 向内位移，强度 50、内折射带 50px）形成「透镜/杯沿」厚度；该材质封装为 `@shared/plugin-ui/immersive-glass` 的 `ImmersiveGlass` / `useImmersiveGlass`，`radius/blur/strength/band/invert/saturate/brightness` 全部入参化，相同几何参数的实例复用法线贴图。筛选侧与视图侧各自使用独立贴图，避免收缩成圆球后贴图被拉伸；不再使用照片明暗翻转或白色稳定底；`blur`/`opaque` 模式自动降级。搜索、计数、场景筛选与批量选择入口已移除；布局切换保留在原版面工具栏；画廊状态栏文案只在「画廊」页显示。
- **文字对比度自适应**：大屏文案不卡片化，直接压在图片上；`HeroCarousel` 把当前底图按 `object-cover` 映射回原图区域，用离屏 canvas 采样五个区域（文案 / 顶栏条 / 侧边栏列 / 轮播圆点 / 沉浸态关闭键）的平均亮度，写入 `html[data-hero-tone-*]=light|dark`，`tokens.css` 据此翻转文字、控件与圆点（覆写 `--text-*` 令牌，作用域内所有 Tailwind 墨色一起翻）。**日间主题下玻璃材质永远是亮色**：深底只翻墨色、不换深色玻璃——深色玻璃是「夜间」主题的身份，两套不能混用；夜间主题的玻璃由 `themes/night.css` 无条件接管。品牌徽标是实底色块，单独按 tone 反色，避免白底白字。依赖 `media://` 的 `corsEnabled` 权限，取样失败（画布被污染等）一律回退为浅色底；滚动越过首屏大部分（进度 > 0.55）后壳层下不再是照片，tone 统一复位为浅色。
- **滚动流畅度**：Electron 不默认开启 Chromium 的平滑滚轮（该特性只对 Chrome 品牌构建默认启用），主进程需 `app.commandLine.appendSwitch('enable-smooth-scrolling')`，否则滚轮一格就是一次瞬移，观感像十几帧。滚动时 `HeroCarousel` 只在色调变化时写入属性，保留玻璃折射。`ScrollIndicator` 直接更新元素样式。
- 光效能力检测：启动时按 `CSS.supports` 与 `prefers-reduced-transparency` 写入 `html[data-glass=full|blur|opaque]`；不支持 SVG 折射的机器退回普通模糊，模糊也不可用或系统关闭透明效果时改用不透明底色但保留高光与阴影。滤镜在首帧即挂载中性小图，避免部分机器因滤镜 id 尚未存在而丢弃整段 `backdrop-filter`。
- 全局动效在「设置 → 外观」选择四档和五组开关，参阅[交互动效指南](UI-MOTION.md)、[集成清单](UI-MOTION-HANDOFF.md)和[兼容性报告](UI-MOTION-TEST.md)；第三方插件经只读 `ctx.ui.motion` 读取同一份偏好，约定见 [`PLUGIN-DEVELOPMENT.md`](PLUGIN-DEVELOPMENT.md)「动效适配约定」。自动模式跟随系统减少动态偏好，手动完整模式始终保留完整动效。玻璃材质由外观页三档偏好（`msm.ui.material.v1`，默认自然）控制，并可在同一页开关点触光感；系统减少透明度/强制色模式只负责不透明回退。硬件能力和慢帧只参与后台工作调度。首屏素材为用户自有游戏截图，随包内置（`plugins-builtin/core-ui/assets/hero/`）。
- 主题令牌：`src/renderer/src/theme/tokens.css` 定义全部设计变量（颜色/圆角/阴影/间距/语义色），`tailwind.config.js` 将常用项映射到令牌；主题覆盖文件放 `src/renderer/src/theme/themes/*.css`，以 `html[data-theme="<id>"]` 选择器生效。内置两套：「日间 · 暖暖」（默认，画布为无限暖暖柔紫 `#f3eef8`）与「夜间 · 暖暖」（深紫夜色，壳层玻璃同步转深）。画布底纹是一幅自绘手写签名水印（`--canvas-signature`，日/夜各一版），铺在左下角、被浮起的玻璃菜单压住，用来凸显菜单材质。
- 主题注册表与控制器在 `src/shared/theme`（`registry.ts` / `theme-controller.ts`）：`initTheme` 在渲染前应用 `data-theme`，切换写入 localStorage（`msm.ui.theme`）。外观页支持「跟随系统」：存储值 `system`，监听 `prefers-color-scheme`，系统切浅色/深色时自动在内置日间/夜间之间切换。主题插件通过 `ctx.registerTheme` 注册，注册后自动出现在「外观」的切换列表里；**用户从未显式选过主题时，启动后默认继承插件注册的第一套主题**（`adoptPluginTheme`，卸载插件后回落内置日间）。UI 插件必须同时适配日间与夜间（见 `docs/PLUGIN-DEVELOPMENT.md` 的主题适配约定）。
- 内置页面（`meow-star-map.core-ui` 插件贡献；设置入口位于标题栏右上角最小化左侧，进入后顶部标签切换二级设置页，侧边栏不再显示设置分组）：图库/首页（首页支持大屏首屏轮播与工作台两种样式；轮播 + 来源/相册/分类/收藏/账号/套装/最低评分/排序筛选 + 详情浮层）、分类管理（树形父子）、游戏档案（一级入口）、同步（一级入口：按提供方分卡以响应式卡片流展示协议、监听地址/端口、证书指纹与重新授权；插件经 `page.widget` 在卡内嵌入配对/设备面板，并可声明 `size: 'full'` 横向占满整行）、回收站、通用设置/导入/操作历史/诊断、外观与插件管理/关于。
- 图库视图：瀑布流 `waterfall`（默认）、网格 `grid`、列表 `list`、时间线 `timeline`（按自然日分组）；插件仍可注册更多 `gallery.view`。
- 详情浮层：全窗口大图（横图按宽、竖图按高占满，不拉伸；同图 85px 模糊背景 + 主题径向渐变），右上角沉浸光感操作排（插件媒体动作、旋转 90°、定位、导出、详情、关闭），左右箭头切图；点击空白不关闭，只有 × 或 ESC 关闭。详情默认收起为右侧 350px 浮动卡片，点「详情」展开时图片区让出 374px 重新居中；卡片内为评分、收藏/回收站、分类、标签（+ 添加胶囊）、备注、两列元数据、EXIF 与路径。点文件名原位重命名（溢出走马灯，末尾铅笔入口）。顶部 48px 空白条是窗口拖拽区，按钮容器显式 `no-drag`，后续加按钮不影响剩余空白拖拽。
- 幻灯片：点击顶部「幻灯片」进入独立 `z-90` 无 UI 层（只显示图片、隐藏光标），每 3 秒切下一张；通过 `window:set-fullscreen` 进入原生全屏，ESC 由主进程退出全屏并广播结束播放，空格同样可停止；React StrictMode 下 effect 清理不会退出全屏，避免开发环境闪退。
- 默认 UI 控件：`plugins-builtin/core-ui/components/ui.tsx` 统一提供 `Button`（primary/tonal/ghost/outline/danger，xs–lg，square/dashed/selected）、`TextInput`、`TextArea`（无拖拽把手）、`Checkbox`、`SelectField`；分类、回收站、同步、设置、导入、插件管理、关于、游戏档案、诊断、操作历史等页面均已迁移，新增页面不要再手写同类控件。

### 删除与回收站

**软删除（回收站）**

- 时间列统一写 ISO-Z；读取时把旧版无时区标记串按 UTC 归一，避免回收站“删除时间”偏 8 小时。
- `media:trash` 只更新未删除行：写 `is_deleted=1` + `deleted_at` + `delete_origin='user'`；重复提交按实际受影响行数返回，不虚报数量。
- `media:restore` 清空删除状态；回收站两个分区（用户删除 / 移除导入源）都支持单条恢复。
- 移除导入目录走 `softDeleteByRootPath`：只命中未删除行，来源写 `root`；用户此前主动删除的记录保持 `user` 来源不动。重新添加同一目录走 `restoreByRootPath`，**只恢复 `root` 来源**，绝不复活用户主动删除的记录；路径按前缀匹配、大小写与斜杠归一，并防误伤相邻目录。
- 回收站前端按来源分区；`media:empty-trash`（“清空回收站”）只处理 `COALESCE(delete_origin, 'user') <> 'root'` 的记录。`root` 分区不参与清空，只支持逐个确认后彻底删除。

**彻底删除（`media:permanent-delete`）**

- 先 `markSoftDeletedForPermanentDelete` 做幂等标记，再动文件：中途失败时记录仍在回收站、用户可见可重试，不会出现“文件没了、库里也没了”的无痕删除。
- 文件默认经 `shell.trashItem` 移入系统回收站；失败按 50/150ms 退避重试，**连续 10 次失败熔断本轮**，绝不静默降级为永久删除。
- `skipSystemTrash` 只能由用户在界面显式选择（确认框文案说明文件去向），用于可移动磁盘 / 网络盘这类系统回收站必然失败的场景；此时才直接 `unlink`。
- 文件不存在计入 `filesMissing` 并删除记录；未入库的衍生路径缺失只跳过，不计入统计。
- 同图衍生副本（原生 LQ、`X6Game\ScreenShot` 同名截图）随原图一起处理；副本若已是用户删除（`delete_origin='user'`）则文件与记录都保留；副本移入失败时记录进回收站待重试。
- 每个文件移除前按内容 hash 清理三档缩略图缓存；失败明细最多回传 200 条，其余只给总数。
- 返回结果固定包含：`recordsDeleted`、`filesRemoved`、`filesMissing`、`variantsRemoved`、`variantsKept`、`recordsKeptInTrash`、`failedCount`、`aborted`，界面据此解释“哪些已删、哪些留在回收站待重试”。

### 检索、文件操作与撤销

- `media:list` 的 `keyword` 同时匹配文件名、路径、标签、备注（大小写不敏感，`%`/`_` 按字面量）；工具栏输入 250ms 防抖。
- 工具栏筛选项来自 `media:facets`（账号/场景/套装，只取未删除且非空值）；另有收藏、分类、最低评分、排序与四种视图（瀑布流/网格/列表/时间线）。
- 文件操作（`MediaFileService`）：`media:reveal` 在系统文件管理器中定位；`media:rename` 重命名并同步库内路径（需保留扩展名、拒绝重名）；`media:export` 按模板导出（`{name}{ext}{date}{album}`，重名自动加序号）；`media:transfer` 批量复制/移动，移动后同步 `file_path/source_path`；`media:save-image` 保存插件生成的图片（PNG/JPEG/WebP/GIF，可选 `targetDir` 跳过保存框批量写入，重名加序号）；`media:render-timeline` 用 FFmpeg 合成多片段主轨、定时图层与配乐。
- 重命名与移动写入 `operation_history`（`history:list/undo`）；撤销把文件与库内路径一起还原，原路径被占用或文件已不存在时拒绝。删除类操作不进入历史。

### 设置、游戏档案与诊断

- 设置统一存 `app_settings`，契约 `settings:get/update`：启动自动扫描（默认开启，窗口就绪后延迟 2.5s 执行增量扫描）、开机自启（仅打包态写系统启动项）、扫描默认增量、导出默认目录/命名规则、界面字号（根字号 14/16/18/20px，Tailwind rem 整体缩放）、首页样式（大屏模式 / 工作台模式）、大屏轮播来源（默认 / 随机 / 自定义图库图片，最多 8 张）、工作台快捷入口（最多 8 个，可调整顺序，支持内置页面与已注册插件页面）。
- 首页样式：大屏模式复用原沉浸轮播与画廊共用滚动面；工作台模式展示叠纸账号、收集进度、快捷入口与最近照片；登录后账号 UID、昵称与等级会自动写入游戏档案，宿主主进程 `nuanpaper/paper-service.ts` 模块负责官方页面弹窗登录、会话令牌读取与 `myl-api.nuanpaper.com` 数据请求（`paper:*` / `map:*` 契约）。
- 游戏档案（`profiles:*`）：`profiles` 表存 UID 昵称，账号列表与现存 `media.account_uid` 合并；批量「转移到档案」只改 `account_uid`，不移动文件；图库可按账号筛选。
- 分类页按 `parent_id` 渲染树形并支持改父级；`categories:reorder` 同时接受同级排序与父级。
- 诊断（`diagnostics:*`）：暴露日志目录、Crashpad 转储目录与用户数据目录，支持打开目录/清空转储；`crashReporter` 只本地保存，不上传。
- 自动化/冒烟可用 `MSM_USER_DATA_DIR` 强制独立 userData（仅未打包实例），避免碰真实 dev 数据。

### 更新源

- 核心只内置 **AtomGit** 一个更新源（发布坐标 `gcw_UrA9sdDn/MeowStarMap`）；其他更新源由插件在 manifest 的 `updateProviders` 中声明（`id/label/https feed`）。
- 主进程 `UpdateSourceRegistry` 合并“内置源 + 已启用插件源”（按 id 去重、内置优先），选择持久化在 `app_settings.update.source`；插件被禁用/卸载时自动回落内置源。
- 元数据格式为 electron-updater 兼容的 `latest.yml`（也接受等价 JSON）：`version` + `files[0].url/sha512(base64)/size`。内置 AtomGit 源经 GitCode API v5 `releases/latest` 解析资产里的 `latest.yml`（兼容同名的 `latest.json` / `latest-installer.yml`）；插件源直接拉取声明的 `feedUrl`。
- 边界：插件只提供元数据地址，元数据拉取、版本比较与安装包校验留在主进程，插件无法指定任意安装包。
- 外部插件 `custom-update-source`（`meow-star-map/plugins/custom-update-source`）声明一个 `configurable` 更新源「自定义地址」：manifest 不带地址，用户在「关于」页填写并保存（`update:set-feed-url`，仅 https、持久化在 `app_settings.update.feed.<id>`，留空回落到声明值）。
- 启动时 Shell 静默调用一次 `update:check`：失败或无更新不提示，发现新版本时在窗口右上角浮出提示（可下载并安装或稍后处理）。
- 检查/安装流程：`update:check` 比较版本；`update:install` 通过 https 下载安装包到临时目录，流式计算 sha512 并与元数据逐字节比较，校验通过才启动安装器并退出应用，失败即丢弃文件。安装包在构建期做 Authenticode 签名，sha512 仍是更新器的强制完整性校验。
- AtomGit 项目未发布 Release（或资产里缺上述元数据）时，`update:check` 返回 `no-release`；发布时需同时上传 `latest.yml` 与 `MeowStarMap-Installer-<版本>.exe`。

### 埋点与数据看板

- 两类数据分开存：`reports` 是逐条明细（崩溃 / 错误 / 插件健康），`telemetry_events` 是**日维度计数**（客户端日活 + 安装器安装 / 卸载 / 安装异常）。
- 上报通道：`POST /api/v1/telemetry/events`，契约见管理后台仓库 `server/src/contracts/telemetry.ts`。入口**不鉴权**；服务端校验后写入有界队列（容量 2000、批量 50、单条 body ≤ 8KB，立即 202），队列满直接 429，超大包 413，落库用唯一键静默去重，关停前排空。客户端与安装器对任何响应都静默处理，不弹给用户。
- 日归属统一按 **UTC+8** 切日；唯一键 `(day, event, device_id, dedupe_key)` 保证幂等——日活留空（同设备同日一次），安装 / 卸载 / 异常每次带唯一键（每次动作独立计数，卸载不抵消安装）。
- 客户端 `src/main/telemetry/`：端点由 `electron.vite.config.ts` 在**构建期注入** `MSM_TELEMETRY_URL`（发布包不依赖用户机器环境变量；`build-installer.mjs` 与 `verify-release-artifacts.mjs` 都会校验 `app.asar` 已注入非空构建期端点，避免打包或发布校验时静默回落到本机端点），运行时 env 仅作 dev 覆盖。主进程日志走统一框架（`{userData}/logs/main.log`，JSON Lines：`time/level/scope/event/message/data`）；观察者把白名单日志事件（当前为 `app.launch`）交给 `TelemetryReporter` 的有界队列（容量 8）串行发送，另有每两小时检查本地自然日的常驻定时器，托盘/后台服务让进程跨过零点后补报新一天；本地自然日去重（`app_settings.telemetry.last_dau_day`），成功才记日期、失败下次启动重试；设备标识是随机 UUID，不含硬件指纹、路径或账号。
  - dev / 冒烟默认不上报：`MSM_TELEMETRY_FORCE=1` 才强制开启；`MSM_TELEMETRY_DISABLED=1` 关闭；默认端点 `http://127.0.0.1:8787/api/v1/telemetry/events`。
- 安装器 `installer/src-tauri/src/telemetry.rs`：安装成功 / 卸载成功 / 安装异常各上报一次；端点同样**编译期注入**（`option_env!("MSM_TELEMETRY_URL")`，`build.rs` 已声明 env 变化触发重编）；设备标识由注册表 `MachineGuid` 哈希得到；经系统 `curl.exe` 发送，最坏 5s 超时，任何失败只记日志、绝不影响安装结果。安装异常 payload 带 `stage/message/installDir/lastLog`（文本按字符截断 200），用于定位失败目录与阶段；`installDir` 是用户选择或默认的安装目录（默认 `%LOCALAPPDATA%\Programs\MeowStarMap`），可能包含 Windows 用户名，按设计不做路径脱敏，因此对外说明不要把它统称为“匿名”。`MSM_SMOKE=1` / `MSM_TELEMETRY_DISABLED=1` 整体禁用（需在启动安装器 / 客户端前设置环境变量，静默安装与更新拉起的安装器沿用该环境）。
- 看板：`GET /api/admin/metrics/overview`（RBAC `Metrics:read`，内置 operator 默认只读）返回「DAU 趋势 + 今日实时块 + 区间汇总 + 最新版更新率/卸载率/安装失败率」。区间参数化（`?days=` 默认 7、上限 180，或 `?from&to` 自定义），聚合查询按区间复用（管理后台仓库 `server/src/metrics/aggregate.ts`），以后加维度只传区间。管理前端**首页**即该看板（菜单为「首页」+「系统管理」二级分组），今日数字每 10 秒轮询、页面不可见时暂停。

## 客户端打包

```bash
cd meow-star-map
# 发布包端点必须构建期注入（安装器与客户端共用）；当前发布端点为 api.qianqianlulu.cn
MSM_TELEMETRY_URL=https://api.qianqianlulu.cn/api/v1/telemetry/events npm run dist:win
```

视频模板导出依赖的 FFmpeg **不打进安装包**：首次使用时由主进程下载到 `{userData}/tools/ffmpeg`。构建期用 `MSM_FFMPEG_SOURCES` 配置候选源（JSON 数组或逗号分隔的 `url#sha256`，可同时放自有镜像与 gyan.dev essentials；未配置时默认 gyan.dev），运行前逐个测速，选最快的下载，失败自动切换下一个源。**摘要校验以候选源配置了 `sha256` 为前提**：仅当选中条目带有 `sha256` 时才比对压缩包 SHA-256，未配置（例如默认 gyan.dev 条目）只依赖 HTTPS；正式发布构建应为每个候选源固定版本并填写来自可信发布渠道的 `sha256`。运行时同名环境变量可覆盖，旧的 `MSM_FFMPEG_URL` / `MSM_FFMPEG_SHA256` 仍按单一源兼容。

`dist:win` 的产物全部在 `release/`：

| 产物 | 说明 |
| --- | --- |
| `win-unpacked/` | 免安装目录（electron-builder `--dir`） |
| `payload.zip` / `payload.zip.json` | 待内嵌的应用载荷与校验清单（sha256 / size / unpackedSize） |
| `MeowStarMap-Installer-<版本>.exe` | 单文件安装器：`[安装器 exe][payload][24 字节 footer]` |
| `latest.yml` / `latest-installer.yml` | 在线更新元数据 |

构建前置：Rust MSVC 工具链（stable，`x86_64-pc-windows-msvc`）+ Visual Studio Build Tools（C++ 工作负载）/ Windows SDK。Tauri 安装器编译与 Nikki 解码插件 1.2.0 的 `build:native`（编译参数桥 `lib/nikki_params_bridge.dll`，见 [`nikki-decoder-plugin/README.md`](../meow-star-map/plugins/nikki-decoder-plugin/README.md)）共用这套工具链；开发机上 `cargo` 位于 `%USERPROFILE%\.cargo\bin`、未写入默认 PATH，构建前需在会话中临时前置（`$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"`，bash：`export PATH="$HOME/.cargo/bin:$PATH"`，详见 [`installer/README.md`](../meow-star-map/installer/README.md) 的「开发前置」）；若 shell 带有 `HTTP_PROXY` / `HTTPS_PROXY`，`cargo` 可能卡在联网阶段，构建前清掉代理或确认代理可用。首次运行前在 `installer/` 内执行 `npm install`（`scripts/build-installer.mjs` 会检查该依赖）。

注意：

- 正式安装器与打包版应用使用 `%APPDATA%/meow-star-map`，**不要在已安装旧版的开发机上运行**；安装 / 升级 / 卸载的注册表级验证请用虚拟机。
- 输出目录被 IDE、杀软或其它进程占用（Windows 文件锁）时，可先输出到仓外再复用现有目录：

  ```bash
  npx electron-builder --win --dir --config.directories.output=<临时目录>
  node scripts/build-installer.mjs --unpacked=<临时目录>/win-unpacked
  ```

  脚本还支持 `--payload-only`（只重做载荷）与 `--out=<目录>`（指定安装器输出位置）。

## 开发验证

各子项目独立执行：

```bash
npm run lint        # ESLint
npm run typecheck   # tsc
npm test            # Vitest
```

提交信息遵循 Conventional Commits（commit-msg 钩子零依赖校验）。

`pre-commit` 默认调用同级 `MeowStarMap-Gates`（`docs:links` + `verify:staged`，按暂存路径校验对应子项目与核心路径授权）。只有架构开发者邮箱自动直通；其他贡献者必须检出同级门禁仓，缺仓或缺依赖直接阻断。

## 配置与密钥

- 环境变量文件（如管理后台仓库的 `.env.dev`）不入仓库，仓库只提交 `.env.example` 占位模板。
- 管理后台仓库的数据库连接串与管理员初始密码一律从环境变量读取，不写死在代码或文档里。

### Windows 代码签名

- 本机执行 `npm run sign:cert` 生成项目自签名代码签名证书：私钥落在 `%USERPROFILE%\.msm-signing`（不入仓，`*.pfx`/`*.p12` 已忽略），公开根证书同步到 `installer/src-tauri/trust/root.cer` 并随安装器内嵌。
- 构建时自动签名（无证书则保持未签名并提示）：先签 `win-unpacked/喵星图.exe` 再打载荷，最后签内嵌后的安装器；`latest.yml` 在签名后生成，sha512 与最终文件一致。`MSM_SIGN_REQUIRED=1` 可要求必须签名。
- CI 发布使用 secrets `WINDOWS_SIGN_PFX_BASE64` 与 `WINDOWS_SIGN_PFX_PASSWORD`；证书必须与仓库内的 `root.cer` 一致，否则构建直接失败。`MSM_SIGN_TIMESTAMP=0` 可关闭时间戳（时间戳服务默认 `http://timestamp.digicert.com`）。
- 安装结束时把 `root.cer` 导入当前用户根证书库；卸载向导默认从当前用户根证书库移除该证书（可取消勾选）。外部 `root.cer` 可覆盖内嵌证书。自签名首次运行仍会提示未知发布者，只有公共 CA 证书能消除首次提示；安装目录内的 `Uninstall.exe` 由安装器截取 PE 本体生成，不带签名。
- 签名后的安装器证书表位于 footer 之后，安装器与 `scripts/verify-release-artifacts.mjs` 均同时兼容“footer 在文件末尾”和“footer 位于证书表之前”的布局。

## legacy/ 说明

- 2.x（版本线 2.x）已结束维护，代码、配置与脚本原样冻结在 `legacy/`，**不再修改**；3.0 稳定后整体删除。
- 2.x 文档（`README` / `ARCHITECTURE` / `DEVELOPMENT` / `CHANGELOG` / `docs/` / 模块级 `AGENTS.md` / 示例与安装器 `README`）已于 2026-12 全部删除，仓库内不再保留副本。
- `legacy/resources/nikkisync/pc/` 下的协议与隐私文本属上游法律文本（非开发文档），本轮保留，随 `legacy/` 整体删除时一并处理。
- 仅作重构期参考：接口契约、业务逻辑、测试用例可从代码中移植；重构收尾时整目录删除，仓库首页与两个新项目不受影响。
