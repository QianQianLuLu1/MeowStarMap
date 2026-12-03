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

# 客户端（首次先 build 生成 CJS shim）
cd meow-star-map && npm install && npm run build && npm run dev
```

客户端未打包运行（dev / 冒烟）的 userData 强制使用 `%APPDATA%/meow-star-map-dev`，与已安装正式版的 `%APPDATA%/meow-star-map` 隔离，调试不会触碰正式版数据。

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
