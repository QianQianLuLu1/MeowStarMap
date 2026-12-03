# 开发指南

本仓库是喵星图（Meow Star Map）的 monorepo，包含新版客户端、远程管理后台与冻结的旧版参考代码。面向贡献者的环境准备、架构说明与验证流程都放在这里；仓库首页只做项目导览。

## 环境要求

- Node.js ≥ 22.12（仓库根 `.node-version` 为 22）
- Windows x64（客户端目标平台）
- 管理后台需要本地 MySQL 8

三个子项目依赖完全独立（各自 `package.json` / lockfile），不使用 npm workspaces（规避 Electron 原生模块 hoist 风险）。

## 仓库结构

| 目录 | 说明 | 技术栈 |
| --- | --- | --- |
| [`meow-star-map/`](../meow-star-map/) | 客户端（桌面相册应用，插件化框架） | Electron 41 + React 19 + TypeScript + zod |
| [`meow-star-map-admin/`](../meow-star-map-admin/) | 远程管理控制台（`server/` API + `web/` 管理前端） | Fastify + Drizzle + MySQL 8 + CASL（RBAC）+ Vue 3 / Vite / Element Plus |
| [`legacy/`](../legacy/) | 旧项目冻结参考（原单仓库全部代码），**只读**，重构完成后删除 | Electron + React |

## 架构方向

### 客户端插件化

- 核心七能力（扫描 / 浏览 / 导入 / 删除 / 收藏 / 回收站 / 分类）留在内核并提供插槽；UI 由插件接管——内置一个默认 UI 插件包办核心界面（保底、不可卸载、可回滚），其余功能以扩展插件接入，支持运行时启停。
- 插件健康监测：加载超时 → ErrorBoundary → 就绪心跳 watchdog → 异常弹窗（超时默认异常）→ 核心 UI 回滚保底 / 扩展插件禁用。
- 契约单源：zod schema 定义 IPC 与上报协议，通道注册表驱动主进程校验 / preload 桥 / 渲染类型三端；可导出语言中立 JSON Schema。
- 客户端细节（插件生命周期、插槽规则、健康监测流程）见 [`meow-star-map/README.md`](../meow-star-map/README.md)。
- 第三方插件包格式、构建约定与运行时 API 见 [`docs/PLUGIN-DEVELOPMENT.md`](PLUGIN-DEVELOPMENT.md)。

### 管理后台

- 数据库驱动的 RBAC（用户 ↔ 角色 ↔ 权限点，CASL 规则按用户聚合下发），内置 admin / operator 角色 + 自定义角色管理。
- 当前界面只开放「系统管理」（用户管理、角色权限），同时接收客户端上报数据。
- 角色模型、接口与保护规则见 [`meow-star-map-admin/README.md`](../meow-star-map-admin/README.md)。

## 快速启动

各目录内先 `npm install`，再使用各自脚本。

```bash
# 后台 API（需本地 MySQL 8；连接串写在 server/.env.dev，首次启动自动建库建表）
cd meow-star-map-admin/server && npm install && npm run seed:admin && npm run dev

# 后台管理前端（Vite dev server，代理 /api 到 8787）
cd meow-star-map-admin/web && npm install && npm run dev

# 客户端（首次先按 Electron ABI 重建原生模块，再 build 生成 CJS shim）
cd meow-star-map && npm install && npm run rebuild:electron && npm run build && npm run dev
```

客户端未打包运行（dev / 冒烟）的 userData 强制使用 `%APPDATA%/meow-star-map-dev`，与已安装正式版的 `%APPDATA%/meow-star-map` 隔离，调试不会触碰正式版数据。

### 数据层

- 数据库固定为 `{userData}/database/meow_star_map.db`（与旧版同路径同文件）。
- 升级策略为**加法式原地迁移**：表与列只增不删，新增 `media_files.album_key` 存稳定相册键，旧列 `album_type` 保留给旧版应用读取；启动时自动建表、补列、回填。
- 读操作走主进程同步连接；写操作经 `utilityProcess` 写 worker（`out/main/database-worker.js`）异步执行。
- `better-sqlite3` / `sharp` 是原生模块，`npm install` 后需要 `npm run rebuild:electron` 按 Electron ABI 重建；打包配置已设 `npmRebuild` 与 `asarUnpack`。
- 测试使用 Node 内置 `node:sqlite` 适配器（`src/main/database/__tests__/node-sqlite-adapter.ts`），不依赖 Electron 原生模块。

### 扫描与媒体读取

- 扫描在独立 `utilityProcess`（`out/main/scan-worker.js`）执行：根发现（注册表 + 自定义根）→ 通道解析（官方相册 `GamePlayPhotos` 豁免过滤，`ScreenShot`/`Video` 次级通道保留缓存目录与小图过滤）→ 递归遍历 → 路径分类（UID、稳定相册键、来源、场景）。
- worker 只读不写库：每 500 条经 `scan:batch` 回主进程，由单一写 worker 事务 upsert，避免旧版多写连接并发。增量扫描按路径 + mtime（1 秒容差）跳过未修改文件；扫描结束后对覆盖根做完整性校验，文件连续两次缺失才置 `is_missing`。
- 重扫只复位非用户主动删除的软删记录（命中游戏目录树且 `delete_origin <> 'user'`），用户删除不会被扫描复活。
- 缩略图按内容 hash 缓存在 `{userData}/thumbnails`，经 `media://thumb/?path=...&q=low|standard|high` 按需生成（64/320/512，sharp）；原图走 `media://photo/?path=...`。协议只服务数据库中已入库的路径。
- 渲染层订阅主进程事件统一走 `contract:event`（preload 暴露 `window.msm.on`，事件名白名单见 `src/shared/contracts/events.ts`）。
- 视频时长/分辨率需要 ffprobe，目前扫描先留空（不影响入库与浏览），后续媒体分析阶段补齐。

### 渲染层界面与主题

- 外壳按旧版布局复刻：40px 标题栏（`app-drag` 拖拽区）、侧边栏 220px ↔ 64px 可折叠（状态持久化 `msm.ui.sidebar-collapsed`）、主区域 `p-5`、32px 状态栏；页面与侧边栏条目全部来自插件插槽。
- 图库视图是插件贡献：`gallery.view` 插槽注册 `{ id, label, component, order? }`，宿主通过 React 上下文注入 `files` 与打开/收藏/加载更多回调；数据获取（分页、刷新、收藏乐观更新）留在 Shell，视图只负责呈现。内置网格视图 id 为 `core:gallery.grid`。
- 主题令牌：`src/renderer/src/theme/tokens.css` 定义全部设计变量（颜色/圆角/阴影/间距/语义色），`tailwind.config.js` 将常用项映射到令牌；主题覆盖文件放 `src/renderer/src/theme/themes/*.css`，以 `html[data-theme='<id>']` 选择器生效。
- 主题注册表与控制器在 `src/shared/theme`（`registry.ts` / `theme-controller.ts`）：`initTheme` 在渲染前应用 `data-theme`，切换写入 localStorage（`msm.ui.theme`）。新增主题只需注册 + 导入覆盖 CSS，为后续主题插件化预留同构入口。

## 客户端打包

```bash
cd meow-star-map
npm run dist:win   # build → electron-builder --dir → 内嵌载荷并生成安装器
```

`dist:win` 的产物全部在 `release/`：

| 产物 | 说明 |
| --- | --- |
| `win-unpacked/` | 免安装目录（electron-builder `--dir`） |
| `payload.zip` / `payload.zip.json` | 待内嵌的应用载荷与校验清单（sha256 / size / unpackedSize） |
| `MeowStarMap-Installer-<版本>.exe` | 单文件安装器：`[安装器 exe][payload][24 字节 footer]` |
| `latest.yml` / `latest-installer.yml` | 在线更新元数据 |

构建前置：Rust 工具链 + MSVC Build Tools / Windows SDK（Tauri 安装器编译需要）；首次运行前在 `installer/` 内执行 `npm install`（`scripts/build-installer.mjs` 会检查该依赖）。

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

提交信息遵循 Conventional Commits（commit-msg 钩子零依赖校验）；pre-commit 在过渡期为直通。

## 配置与密钥

- 环境变量文件（如 `.env.dev`）不入仓库，仓库只提交 `.env.example` 占位模板。
- 管理后台的数据库连接串与管理员初始密码一律从环境变量读取，不写死在代码或文档里。

## legacy/ 说明

- 旧项目（版本线 2.x）全部代码、配置、文档与脚本原样冻结在 `legacy/`，**不再修改**。
- 仅作重构期参考：接口契约、业务逻辑、测试用例可从其中移植。
- 重构收尾时整目录删除，仓库首页与两个新项目不受影响。
