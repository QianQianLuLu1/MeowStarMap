# 喵星图 Monorepo（Meow Star Map）

《无限暖暖》玩家的本地桌面相册管理器 —— **客户端 + 远程管理后台** 双项目 monorepo。

> 状态：**框架级重构进行中**（2026-12-03 起）。新架构以插件平台为核心，旧项目已冻结至 `legacy/` 供参考，重构完成后统一删除。

## 目录结构

| 目录 | 说明 | 技术栈 |
| --- | --- | --- |
| [`meow-star-map/`](meow-star-map/) | 客户端（桌面相册应用，插件化框架） | Electron 41 + React 19 + TypeScript 5.9 + zod |
| [`meow-star-map-admin/`](meow-star-map-admin/) | 远程管理控制台（`server/` API + `web/` 管理前端） | Fastify + Drizzle + MySQL 8 + CASL（RBAC）+ Vue 3 / Vite / Element Plus |
| [`legacy/`](legacy/) | 旧项目冻结参考（原单仓库全部代码），**只读**，重构完成后删除 | Electron + React |

三者依赖完全独立（各自 `package.json` / lockfile），不使用 npm workspaces（规避 Electron 原生模块 hoist 风险）。

## 架构方向

- **客户端插件化**：核心七能力（扫描 / 浏览 / 导入 / 删除 / 收藏 / 回收站 / 分类）留在内核并提供插槽；UI 由插件接管——内置一个默认 UI 插件包办核心界面（保底、不可卸载、可回滚），其余功能以扩展插件接入，支持运行时启停。
- **插件健康监测**：加载超时 → ErrorBoundary → 就绪心跳 watchdog → 异常弹窗（超时默认异常）→ 核心 UI 回滚保底 / 扩展插件禁用。
- **契约单源**：zod schema 定义 IPC 与上报协议，通道注册表驱动主进程校验 / preload 桥 / 渲染类型三端；可导出语言中立 JSON Schema。
- **管理后台**：数据库驱动的 RBAC（用户 ↔ 角色 ↔ 权限点，CASL 规则按用户聚合下发），内置 admin/operator 角色 + 自定义角色管理；当前界面只开放「系统管理」（用户管理、角色权限），同时接收客户端上报数据。

## 快速启动

> 环境：Node ≥ 22.12（`.node-version`），Windows x64。各目录内 `npm install` 后使用各自脚本。

```bash
# 后台 API（需本地 MySQL 8；连接串写在 server/.env.dev，首次启动自动建库建表）
cd meow-star-map-admin/server && npm install && npm run seed:admin && npm run dev

# 后台管理前端（Vite dev server，代理 /api 到 8787）
cd meow-star-map-admin/web && npm install && npm run dev

# 客户端（首次先 build 生成 CJS shim）
cd meow-star-map && npm install && npm run build && npm run dev
```

## 开发验证

各子项目独立执行：

```bash
npm run lint        # ESLint
npm run typecheck   # tsc
npm test            # Vitest
```

提交信息遵循 Conventional Commits（commit-msg 钩子零依赖校验）；pre-commit 在过渡期为直通。

## legacy/ 说明

- 旧项目（版本线 2.x）全部代码、配置、文档与脚本原样冻结在 `legacy/`，**不再修改**。
- 仅作重构期参考：接口契约、业务逻辑、测试用例可从其中移植。
- 重构收尾时整目录删除，本 README 与两个新项目不受影响。

## 许可证

见 [LICENSE](LICENSE)。第三方资源与致谢见 [legacy/THIRD_PARTY_NOTICES](legacy/THIRD_PARTY_NOTICES)（待迁移至新项目）。
