<h1 align="center">喵星图 · Meow Star Map</h1>

<p align="center">
  专为「无限暖暖」玩家打造的本地桌面相册管理器<br/>
  <em>A local photo album manager for Infinity Nikki players</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-3.0.0-blue?style=flat-square" alt="version">
  <img src="https://img.shields.io/badge/platform-Windows%20x64-success?style=flat-square" alt="platform">
  <img src="https://img.shields.io/badge/Electron-41-blueviolet?style=flat-square" alt="electron">
  <img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square" alt="react">
  <img src="https://img.shields.io/badge/Node-%E2%89%A522.12-339933?style=flat-square&logo=node.js&logoColor=white" alt="node">
  <img src="https://img.shields.io/badge/license-MIT-green?style=flat-square" alt="license">
  <img src="https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square" alt="PRs welcome">
</p>

<p align="center">
  <a href="docs/DEVELOPMENT.md">开发指南</a> ·
  <a href="meow-star-map/">客户端源码</a> ·
  <a href="#贡献">贡献</a> ·
  <a href="#支持作者">支持作者</a>
</p>

---

## 项目简介

喵星图是一款面向《无限暖暖》玩家的 **Windows 桌面相册管理软件**：自动扫描游戏截图与录屏，提供浏览、整理、检索与分享能力。**照片与图库数据始终只保存在本机**；唯一离机的是**匿名日志与统计**（客户端日活、安装器安装 / 卸载 / 安装异常计数，安装异常附带安装目录、错误摘要与日志末行；不含账号或图片内容）。可用 `MSM_TELEMETRY_DISABLED=1` 关闭，详见 [开发指南](docs/DEVELOPMENT.md)。

当前仓库为 **喵星图 3.0**：全新架构、全新 UI 交互、能力更强的桌面客户端。**2.x 维护已结束**，旧代码冻结在 [`legacy/`](legacy/)（2.x 文档已全部清理，仅留代码、配置与上游法律文本），只作迁移参考。

3.0 的定位：

- 以 **插件平台** 为核心，客户端内核提供插槽，界面与功能由插件接管；
- 配套一个 **远程管理后台**，用于接收客户端与安装器的匿名统计（日活 / 安装 / 卸载 / 安装异常）与账号权限管理；明细上报接口已就绪，客户端尚未接入；
- 2.x 不再接收功能与修复，3.0 稳定后 `legacy/` 会整体删除。

## 仓库结构

| 目录 | 说明 |
| --- | --- |
| [`meow-star-map/`](meow-star-map/) | 客户端：Electron + React + TypeScript，插件化桌面框架 |
| [`meow-star-map-admin/`](meow-star-map-admin/) | 管理后台：Fastify + MySQL + CASL 服务端，Vue 3 + Element Plus 管理前端 |
| [`legacy/`](legacy/) | 2.x 冻结代码（已结束维护、文档已清理），**只读**，3.0 稳定后删除 |

三个子项目依赖独立，不使用 npm workspaces。详细的目录、架构与启动方式见 [开发指南](docs/DEVELOPMENT.md)。

## 当前进度与路线图

- [x] 客户端插件内核：Manifest 校验、插槽注册、启停持久化、健康监测与回滚
- [x] 客户端 Shell：默认 UI 插件（图库 / 分类 / 游戏档案 / 同步 / 回收站 / 设置：通用·导入·历史·诊断·外观·插件·关于）与示例扩展插件
- [x] 契约层：zod 定义 IPC 通道，主进程 / preload / 渲染三端同源校验
- [x] 管理后台：数据库驱动 RBAC（用户 / 角色 / 权限）、登录鉴权与系统管理界面
- [x] 图库核心能力：扫描 / 浏览 / 导入 / 删除 / 收藏 / 回收站 / 分类
- [x] 核心体验补齐：搜索与筛选、详情评分/标签/备注/EXIF、文件操作与撤销、列表/时间线视图、设置、游戏档案、操作历史、诊断、分类树（i18n 暂缓）
- [x] 插件化进阶能力：同步宿主能力与 NikkiSync v1 参考插件已提供；插件 handler RPC、后台事件、长任务进度/取消、作者/市场签名校验与纯主进程插件已开放；分享、备份/同步、共鸣以扩展插件实现（分享/共鸣插件待接入）
- [x] 数据层与旧版数据迁移：加法式原地迁移；启动时自动合并旧版 wxnn 数据（打包态，或 dev 下 `MSM_LEGACY_IMPORT=1`）
- [x] 安装包与自动更新链路：单文件安装器已出 3.0.0；更新器接入 AtomGit（sha512 校验）；构建期自签名 Authenticode，安装器内嵌并导入根证书（AtomGit 首发 Release 后即可端到端验证）
- [x] 埋点与数据看板：客户端日活 + 安装器安装/卸载/安装异常上报，后台按 UTC+8 日维度聚合，管理端大屏看板（RBAC `Metrics`）

## 技术栈

| 模块 | 技术 |
| --- | --- |
| 客户端 | Electron 41 · React 19 · TypeScript · Vite / electron-vite · zod · Tailwind CSS |
| 管理后台 API | Fastify 5 · Drizzle ORM · MySQL 8 · CASL 7 |
| 管理后台前端 | Vue 3 · Vite · Element Plus · CASL |

## 快速开始

环境要求、各子项目的安装与启动命令、验证流程，统一见 [开发指南](docs/DEVELOPMENT.md)。

## 贡献

欢迎通过 Issue 反馈问题、提交 PR 改进项目。

- 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/)；
- 改动后请在各子项目内运行 `lint` / `typecheck` / `test`；
- `legacy/` 目录为只读参考，请勿在其中提交改动；
- 向主仓库提交 PR 前，请在可选门禁仓 [Utaoki-henji/MeowStarMap-Gates](https://github.com/Utaoki-henji/MeowStarMap-Gates) 内跑完整门禁：在门禁仓根执行 `node src/cli.mjs gate:all`（与 `pre-commit` 调用的是同一个 CLI）。首次使用：

  ```bash
  # 与本仓库同级检出，默认目录名 MeowStarMap-Gates
  git clone https://github.com/Utaoki-henji/MeowStarMap-Gates.git ../MeowStarMap-Gates
  cd ../MeowStarMap-Gates && npm install
  ```

## 贡献者

- [QianQianLuLu1](https://github.com/QianQianLuLu1) — 开源作者
- [Utaoki-henji](https://github.com/Utaoki-henji) — 核心贡献者
- gcw_UrA9sdDn — 历史提交贡献

## 支持作者

如果这个项目对你有帮助，欢迎在爱发电支持作者：

<a href="https://afdian.com/a/utaoki">
  <img src="https://img.shields.io/badge/%E7%88%B1%E5%8F%91%E7%94%B5-%E6%94%AF%E6%8C%81%E4%BD%9C%E8%80%85-946ce6?style=flat-square" alt="爱发电">
</a>

## 致谢

- 《无限暖暖》游戏素材版权归叠纸游戏（Papergames）所有，本项目仅提供本地管理工具；
- 旧版实现与第三方资源授权说明见 [`legacy/THIRD_PARTY_NOTICES`](legacy/THIRD_PARTY_NOTICES)；

## 许可证

[MIT](LICENSE) © 2026 QianLu
