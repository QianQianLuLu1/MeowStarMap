# 更新日志（Changelog）

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/spec/v2.0.0.html)，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，按**发布时间倒序**排列（最新版本在最上方）。

## 项目信息

| 项 | 内容 |
| --- | --- |
| 产品 | 喵星图 · Meow Star Map（2.x 旧名 NikkiGallery） |
| 平台与技术栈 | Windows x64（Electron 41 · React 19 · TypeScript · electron-vite） |
| 当前版本 | 3.0.0 beta（最新对外包；打包点 `d1bb16f` · 2026-12-12。package.json 与安装器版本号仍写 3.0.0） |
| 最新打包 | 打包点 `d1bb16f`（2026-12-12）已补打注释 tag `3.0.0-beta` 作凭证；该点之后的提交归 3.0.0。 |
| 维护状态 | 3.0 为当前主线（对外为 3.0.0 beta）；2.x 已停止维护，代码冻结在 legacy/（只读），2.x 文档已于 2026-12 删除 |
| 安装形态 | 3.0 用自研 Tauri v2 单文件安装器；2.x 版本线内经历 electron-builder → Tauri 双安装器过渡 |
| 数据来源 | git tag + commit 中的版本标识（chore(release) / release:）+ 各 package.json + 2.x 官方变更日志（从 fc48881d 恢复）四方交叉 |

> 收录口径：本文件收录 1.0.0 至 3.0.0 共 18 个版本位（另附 2.5.4 未发布说明）；其中 11 个版本位可回溯到具体提交，共 803 条提交条目；1.0.0–2.3.5 六个版本早于本仓库 Git 历史（多次重写/导入），日期与亮点取自 2.x 官方变更日志。当前对外最新包为 3.0.0 beta（打包点 `d1bb16f`），其后的提交归 3.0.0，故 3.0.0 段暂为待发布占位。

## 版本概览

| 版本 | 发布日期 | 提交数 | 新增 | 修复 | 优化 | 重构 | 文档 | 其他 | 版本依据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3.0.0 | — | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 待发布——收录 beta 打包点 `d1bb16f` 之后的提交（`git log d1bb16f..main`，不含仅改动本文件的维护提交），当前 0 条 |
| 3.0.0-beta | 2026-12-12 | 101 | 48 | 15 | 1 | 1 | 23 | 13 | tag `3.0.0-beta`（打包点凭证，指向 `d1bb16f`）；对外最新包为 3.0.0 beta，打包点取主干末端 `d1bb16f`（2026-12-12）；`meow-star-map/package.json` 与安装器版本号仍写 3.0.0（`177092be` chore(release) 统一） |
| 2.5.7 | 2026-11-21 | 279 | 47 | 94 | 1 | 1 | 104 | 32 | commit 标识 `fc48881d`（chore(release): 2.5.7）+ legacy/package.json 2.5.7 |
| 2.5.6 | 2026-11-01 | 62 | 4 | 9 | 0 | 0 | 34 | 15 | tag + package.json 2.5.6 |
| 2.5.6-beta | 2026-10-27 | 125 | 17 | 26 | 0 | 16 | 52 | 14 | tag + package.json 2.5.6-beta |
| 2.5.5 | 2026-10-23 | 106 | 26 | 20 | 0 | 1 | 40 | 19 | tag + package.json 2.5.5 |
| 2.5.5-beta | 2026-10-16 | 85 | 14 | 29 | 2 | 1 | 22 | 17 | tag + package.json 2.5.5-beta |
| 2.5.3 | 2026-10-11 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | tag + 官方日期 |
| 2.5.2 | 2026-09-30 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | tag + 官方日期 |
| 2.5.1 | 2026-09-08 | 2 | 0 | 1 | 0 | 0 | 0 | 1 | tag + 官方日期 |
| 2.5.0 | 2026-09-06 | 10 | 1 | 2 | 0 | 0 | 2 | 5 | tag + 官方日期 |
| 2.3.6 | 2026-08-27 | 33 | 11 | 11 | 0 | 2 | 1 | 8 | tag（2.x 官方变更日志未收录此版本） |
| 2.3.5 | 2026-08-01 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2.x 官方变更日志 |
| 2.3.0 | 2026-07-30 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2.x 官方变更日志 |
| 2.2.0 | 2026-07-10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2.x 官方变更日志 |
| 2.1.0 | 2026-06-15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2.x 官方变更日志 |
| 2.0.0 | 2026-05-20 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2.x 官方变更日志 |
| 1.0.0 | 2026-03-01 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2.x 官方变更日志 |

## [3.0.0] - 待发布

> 版本依据：待发布——收录 beta 打包点 `d1bb16f` 之后的提交（`git log d1bb16f..main`，不含仅改动本文件的维护提交），当前 0 条

> 日期口径：尚无条目——当前主干末端 `d1bb16f`（2026-12-12）就是 3.0.0 beta 的打包点，打包之后的新提交才计入本节。

> 说明：本节为 beta 之后的待发布段：区间固定为 `d1bb16f..main`，打包点之后的新提交会自动归入，3.0.0-beta 段保持 101 条不变。仅改动本文件（`CHANGELOG.md`）的日志维护提交不计入，避免文档自引用；条目数校验会与 `git rev-list --no-merges --count d1bb16f..main -- ':(exclude)CHANGELOG.md'` 对账。

> 提交明细：当前无新增条目。

## [3.0.0-beta] - 2026-12-12

> tag：`3.0.0-beta`

> 版本依据：tag `3.0.0-beta`（打包点凭证，指向 `d1bb16f`）；对外最新包为 3.0.0 beta，打包点取主干末端 `d1bb16f`（2026-12-12）；`meow-star-map/package.json` 与安装器版本号仍写 3.0.0（`177092be` chore(release) 统一）

> 日期口径：打包日 2026-12-12；该 beta 覆盖 2026-12-03 起 3.0 重构（monorepo 重组 + 全新架构 #20，2.x 冻结进 `legacy/`）至主干末端的全部改动。

> 说明：本段收录 2026-12-03 至 `d1bb16f` 的 101 条提交，即 3.0.0 beta 的完整内容；`d1bb16f` 之后的新提交归 3.0.0，不在此段累积。另有 34 条 2026-11-24～12-02 的 2.5.7 开发线提交随 #21 合并进入主干，已按内容归回 2.5.7，不在此段重复计入。

### 本版本亮点

- 插件平台化内核与全新 Shell：注册制插件加载、manifest 严格校验、插槽与菜单树由宿主解析，默认 UI 以内置插件装配（依据：`d5211dd5`）
- 自研 Tauri v2 安装器接续 3.0 发布链：代码签名与根证书导入、安装失败页、卸载向导、菜单图标（依据：`6f9fd52a`、`30b3d035`、`00fbc7ba`）
- 插件生态成型：插件市场与宿主安装能力、按版本升级与可选图标、host-doctor 宿主诊断插件、NikkiSync 同步参考插件、大喵相机工坊（依据：`f5101536`、`30b3d035`、`17de344a`、`8d8022e7`、`026725af`）
- 网页媒体服务 Phase 1：本地 CA 与开发机 dev-cert、服务发现、缩略图缓存、多 Listener 与媒体写 wrapper（依据：`af07fa85`、`978f1cba`、`468c45e9`）
- 架构收口：仓库重组为 monorepo、管理后台拆分到独立私有仓库、2.x 代码冻结至 legacy/（依据：`576fbd76`、`d5211dd5`）

### 新增功能（48）

- 第一批框架交付——后台 RBAC/管理控制台与客户端插件化骨架（`0d00ecc2`）
- **admin**：数据库化 RBAC 与 Element Plus 管理控制台（`94c5881d`）
- **client**：迁移安装器与打包链路，插件管理独立子菜单，文档整理（`cd3a9bf6`）
- **client**：插件注册制加载与客户端内安装，补充插件开发指南（`970494f2`）
- **client**：迁移数据底座、扫描链路与图库界面，主题令牌化并开放 gallery.view 插槽（`fd44bc57`）
- **client**：回收站与彻底删除生命周期，来源分区并按真实删除时间展示（`71b76ade`）
- **client**：收藏与分类闭环，导入目录管理与扫描弹层（P5 M1–M3）（`e581f70c`）
- **client**：关于页一级入口，更新源插件化（内置 AtomGit）（`bb7b36c7`）
- **client**：旧版 wxnn 数据自动合并、图库批量操作，补齐开发文档（`a5b0edd0`）
- **client**：接入更新器（AtomGit + sha512），统一项目名引用（`e4feb7fe`）
- **client**：无边框窗口契约、插件化更新源与自定义更新地址（`b105e12f`）
- **client**：日间/夜间主题体系、插件主题继承与画布签名纹理（`a94704ee`）
- **client**：沉浸玻璃外壳、首页/画廊两段滚动与页面玻璃面板（`8e9ac9ab`）
- **client**：日活埋点上报，本地自然日去重与失败重试（`35631800`）
- **installer**：安装、卸载与安装异常埋点，每次动作各计一次（`b291a33e`）
- **admin**：埋点上报与按日聚合，大屏数据区间参数化（`c4697066`）
- **admin-web**：首页数据看板，Element Plus 组件与主题变量（`5e47a34a`）
- **telemetry**：构建期端点注入、无鉴权有界队列与结构化日志（`62d58090`）
- **plugins**：内置与示例插件引擎对齐 3.0.0（`6e68e22f`）
- **client**：补齐核心缺口 P1-P3（搜索/详情/文件操作/视图/设置/档案/历史/诊断）（`d3740cef`）
- 喵星图 3.0 全新架构与 UI 交互（客户端 + 管理后台 + 自研安装器） (#20)（`d5211dd5`）
- **installer**：接入 Windows 代码签名与根证书导入 (#23)（`6f9fd52a`）
- **client**：插件网络能力与光效降级 (#24)（`690f9335`）
- **client**：完善宿主菜单、插件工具能力与导入扫描 (#25)（`c597e98f`）
- **client**：同步宿主能力、NikkiSync 参考插件与首页轮播 (#26)（`8d8022e7`）
- **client**：统一下拉样式并实现虚拟化惯性画廊（`f0f842e7`）
- **client**：画廊窗口重排延迟 50ms 并按 10ms 整批错峰（`60a94ae4`）
- **client**：设置入口迁至标题栏并新增设置二级标签（`b81ad8e1`）
- **client**：默认 UI 打磨与健康监测修复 (#27)（`764e3768`）
- **client**：补齐插件文件与调度能力并回填图片尺寸（`74393da8`）
- **client**：瀑布流改为鼠标松开后落位并补充窗口缩放事件（`08632354`）
- **client**：图库滚轮改为速度累积模型（`88b1dc10`）
- **client**：重构图库工具栏与深滚悬浮胶囊（`3af3cda1`）
- **client**：悬浮胶囊改用内部折射杯沿的深色玻璃（`57c29109`）
- **client**：封装沉浸光感材质并加入侧栏三级状态（`3b98430f`）
- **installer**：安装目录支持原生文件夹选择器（`091da2fb`）
- **installer**：统一安装目录并迁移旧默认目录（`35af7225`）
- **client**：图库工具栏/悬浮胶囊重构与侧栏三级状态 (#28)（`bf6577a5`）
- **client**：补齐插件主进程/handler RPC/长任务/签名校验并收口工具栏 (#29)（`9ceb7a4e`）
- **client**：详情页重构、原生全屏幻灯片与默认 UI 统一 (#30)（`d67369a4`）
- **client**：插件市场、宿主安装能力与自托管更新 (#32)（`f5101536`）
- **client**：浏览器本地服务本地 CA 与开发机 dev-cert (#33)（`af07fa85`）
- **client**：补齐网页媒体服务 Phase 1 宿主能力 (#34)（`978f1cba`）
- **client**：服务发现、媒体写 wrapper、缩略图缓存与多 Listener (#35)（`468c45e9`）
- **client**：新增宿主诊断契约与 host-doctor 插件 (#36)（`17de344a`）
- **client**：插件按版本升级与可选图标，安装器失败页与主题跟随 (#37)（`30b3d035`）
- **client**：大喵相机工坊插件与宿主能力补齐 (#38)（`026725af`）
- FFmpeg 源优选、内置解码器、菜单图标与卸载向导 (#40)（`00fbc7ba`）

### Bug 修复（15）

- **vitest**：移除 Vitest 5 已删的 coverage.all，deps.inline 收进 test.server；清理技术债耦合用例（`f51dcd95`）
- **config**：根配置纳入 tsconfig.scripts（esModuleInterop），消除 vitest.config.ts 的 TS1259（`5e95c051`）
- **installer**：进度条跟随真实进度，移除脉冲动画并保证单调（`9a318aae`）
- **installer**：旧代探测改为新代优先，避免升级目标落旧目录（`5eca7b38`）
- **media**：缩略图生成增加全局并发上限（`cf10b59d`）
- **client**：MSM_USER_DATA_DIR 仅未打包实例生效（`0bd1e0d9`）
- 门禁直通仅限架构开发者（`43c8af0a`）
- 门禁直通仅限架构开发者 (#22)（`d13df61a`）
- **client**：健康监测覆盖 hybrid 并校正同步文档（`78912e59`）
- **client**：扫描 worker 启动超时后终止进程并允许重新拉起（`61d504ec`）
- **client**：恢复首页画廊菜单切换并改为视口队列加载（`4497585b`）
- **client**：统一悬浮胶囊控件并适配照片明暗（`b5f2c62d`）
- **client**：悬浮胶囊每侧独立法线贴图并定稿折射（`95f9a9bc`）
- **client**：修复详情页按键穿透、幻灯片全屏竞态与图库翻页筛选错位（`b5d58f5b`）
- **installer**：排空测试保险超时延长至 30s，消除高负载时序误报（`244e8c56`）

### 性能优化（1）

- **client**：瀑布流增加预加载带并复用缩放时的已挂载卡片（`47f8d962`）

### 重构改进（1）

- **admin**：清理埋点相关的重复类型与多余导出（`aeab1345`）

### 文档变更（23）

- **gates**：门禁自测命令显式写进 AGENTS（门禁仓不再需要 vite 配置）（`72919ecc`）
- docs 只保留开发文档，非开发资料归档到门禁仓；缺陷改走 GitHub Issue（`5770d15d`）
- 开发计划与验收/探查报告归档到门禁仓，本仓 docs 只留开发文档（`076c8464`）
- 同步集成的阶段计划与审计报告整目录归档到门禁仓（`3824f666`）
- 参考/历史/排障类文档归档到门禁仓 docs/reference，产品仓 docs 只留日常开发必读（`61206629`）
- **changelog**：精简为当前与上一版本要点，历史全文归档到门禁仓（`b82e6964`）
- 门禁仓改名同步，README 与 CI 引用指向 MeowStarMap-Gates（`d30cd42a`）
- 同步界面材质、主题体系与插件主题适配约定（`194f008d`）
- 同步埋点口径、首页看板与主题插件约定（`444777f4`）
- 支持作者链接指向真实爱发电主页（`cb1d486a`）
- 爱发电 badge 与其余徽章统一为 flat-square 规格（`220d5485`）
- 注释只保留必要的为什么，删掉手册式长段落（`704fc90a`）
- 同步插件开发指南并新增 hello-plugin 示例工程（`70f795ab`）
- 脚本与 Vite 命令说明集中到开发指南（`b1ad5ae5`）
- 新增仓库级 AGENTS.md Agent 指引（`8d099a01`）
- 隐私说明调整为匿名日志口径（`0925a05b`）
- 修正插件示例与安装器清单的路径引用（`38995a27`）
- 补齐回收站/删除语义与性能约定（`74facc13`）
- 统一 3.0 口径，标注 2.x 维护结束（`47d66585`）
- 同步 P1-P3 功能、视图与插件通道约定（`ad4c676f`）
- 同步 dev 的文档修正（仅文档部分，不含 legacy 删除）（`ec8b3fe6`）
- 清理 2.x 归档文档并修正失效说明（`b61e17b9`）
- 精简 README，移除支持作者与历史贡献条目（`d1bb16fb`）

### 其他变更（13）

- **gates**：门禁抽离到独立项目 NikkiGallery-Gates（`788de720`）
- **gates**：惯例类契约单测一并迁出门禁仓库，产品测试只留行为（`0b30664a`）
- **scripts**：收窄 npm 脚本为开发与打包所需，门禁只留 gate 入口（`e81fcc61`）
- **repo**：移除与项目无关的本地工具目录，合并 AGENTS.local 必要信息到 AGENTS（`5d68868d`）
- **gates**：CI/POSIX 宿主复现配置与手工冒烟清单归门禁仓，产品仓只留被复用的测试装置（`502076e6`）
- **repo**：重组为 monorepo，旧代码整体冻结至 legacy/（`16511a88`）
- 移除本地演示数据脚本，忽略临时验证文件（`328ce4cb`）
- 按 monorepo 重写 CI 与发布流水线（`9d887674`）
- **release**：版本号统一为 3.0.0（`177092be`）
- 固定发布埋点端点为 api.qianqianlulu.cn（`660cca9c`）
- pre-commit 接入门禁仓并支持本地直通（`529e030d`）
- **repo**：忽略仓库根 2.x 构建产物目录并补 pre-commit 直通邮箱（`a73c4472`）
- **repo**：拆分管理后台到独立私有仓库 (#31)（`576fbd76`）

## [2.5.7] - 2026-11-21

> tag：`MeowStarMap2.5.7-Beta`

> 版本依据：commit 标识 `fc48881d`（chore(release): 2.5.7）+ legacy/package.json 2.5.7

> 日期口径：官方变更日志记载 2026-11-21 定版；`MeowStarMap2.5.7-Beta` tag 指向本段 2026-11-20 的提交（官方记 beta 定版为 2026-11-05），beta 轮条目按官方口径并入本节。

> 说明：2.5.7 的安装器与更新源收口延续到 2026-12-04（官方日志逐轮补录），故本段提交跨 11-20 至 12-04，是 2.x 的最后一个正式版。其中 34 条 2026-11-24～12-02 的提交原在开发线，随 #21 与 3.0 重组一并进入主干，按内容归回本节。

### 本版本亮点

- Tauri 自研安装器首次随包发行：分步安装、覆盖升级、取消回滚、旧版 SQLite WAL 数据迁移、单文件内嵌载荷（依据：`a5acb27e`、`f93dd1e4`）
- 更新源切换：AtomGit / GitHub 双源（默认 AtomGit），sha512 校验（依据：`976b9708`）
- 安装目录安全白名单覆盖三代（空白目录 / manifest 匹配 / 注册表旧安装），并清理旧代残留（依据：`0cb8cf88`）
- 同步服务控制台提升为 sync-gallery 二级界面；共鸣录首入身份门；关于页独立为侧边栏一级入口（依据：`3322d8d2`、`8d1c7808`、`a42f6370`）

### 新增功能（47）

- **nikkisync**：同步服务页自定义照片目录，手输预检收窄为同步域专用登记（`2807c8d3`）
- **gpu**：三级兼容阶梯状态机，封堵「兼容模式仍崩即放弃」的死胡同（`e667c1f8`）
- **forensics**：陈旧心跳判定对外只读，供 GPU 阶梯升档消费（`fa498f61`）
- **gpu**：兼容档位可观测（GPU 状态卡 + 启动摘要 + 契约登记）（`25c80a71`）
- **nikkisync**：同步服务页展示上游 inspirationV1 能力位（`d5afded7`）
- **nikkisync**：复测并裁决 mDNS 默认位（589b932 证据回写）（`25313165`）
- **sync-ui**：点亮套装/服装检索与角色档案统计（12 语言）（`cf1364fb`）
- **resonance**：衣橱六类实体图片走 cdn.gongeo.us 热链并失败回退（`7575082f`）
- **sync-gallery**：对齐上游 NikkiSync PC 端并补齐控制页与微信画廊会话上下文（`e1aca944`）
- **app**：同步服务自启开关与开机自启动设置（含审查修复的装配层接线）（`69343e3c`）
- **nikkisync**：对齐上游 4cb71e2 微信画廊/控制页四面板并修 D1–D5（含审查修复）（`f9380fba`）
- **sync-gallery**：灵感库升级为独立二级页（`67ffbcb0`）
- **app**：应用图标全槽位生效——窗口/favicon/NSIS 双图标/AUMID/asarUnpack 同源接线（`c7c7c921`）
- **reference-data**：参考数据热更管道/拍摄参数扩展/地图定位/CDN 合规与法务署名（含审查修复与发版收口）（`5ea95468`）
- **nikkisync**：Windows-Shell 能力全量对齐与审查修复收口（`5a2ed06c`）
- **packaging**：新增热链合规一致性打包闸门并修复审查发现的四处缺陷（`1b74e646`）
- **nikkisync**：补齐同步控制台主进程六通道与真实防火墙/热点能力（`4fb72a44`）
- **sync-console**：同步控制台五视图拆分与竞态修复、灵感过滤与配对二维码钩子（含旧名台账登记）（`84bca477`）
- **i18n**：同步控制台 166 键 12 语补齐与键集守卫（repos 块键名 nuannuanStudio）（`dabe1f4c`）
- **sync-console**：上游设计对齐——品牌壳层、页头状态 chip、微信对等入口与卡片语言（`63b70ec3`）
- **e2e**：打包产物目录覆盖机制与三分支契约测试（`287da57e`）
- **log-export**：诊断包 1.3——feedback.txt/filePath/应急落点收编/manifest 缺席原因（`9b99c6b4`）
- **log-export**：三入口导出行为统一——描述进包/真实路径展示/取消静默/faultCount 禁用移除（`1b148497`）
- **forensics**：P4 日志行注入 bootId/pid、启动阶段耗时与环境快照、diag.log 轮转、exitDiagnosis 并入 fault 体系（`fe9b5190`）
- **forensics**：P5 IPC 单点拦截器、设置变更/PathGuard 拒绝留痕、窗口运行态与 GPU 偏好可观测（`86361b6d`）
- **forensics**：P6 业务链路日志覆盖——NikkiSync/视频 worker/更新/插件/DB 迁移留痕，移除诊断聚合脱敏层（`bc8bf904`）
- **forensics**：启动环境快照接线与 GPU 探针取证补全（含上一会话 N2 启动档位日志属实化）（`0fbac0e8`）
- **update**：更新错误归类传输信号补口——REQUEST TIMED OUT/ABORTED BY THE SERVER/包装 HttpError 提取（`1beee9f7`）
- **sync-console**：同步服务控制台提升为 sync-gallery 二级界面——旧图库页删除与五视图接线翻转（`3322d8d2`）
- **preview**：演示态数据集与复审修复轮——窄视口图标栏/icon-btn-text/html lang/形状补口（`b8509b6d`）
- **resonance**：共鸣录首次进入显示板块暂停更新身份门（`8d1c7808`）
- **installer**：新增安装器兼容层（安装清单/外部安装器/latest.yml 生成）（`65e2d428`）
- **installer**：初始化 Tauri 自定义安装器骨架（`a2a00bc1`）
- **installer**：安装核心首版（载荷校验/暂存替换回滚/进度事件/静默）（`3ca32134`）
- **migration**：旧版 wxnn-photo-manager 数据合并脚本与迁移文档（`7e52fa20`）
- **migration**：旧版数据迁移接入安装器与应用首启（`9eacab71`）
- **installer**：取消安装与失败回滚（`10149e02`）
- **installer**：欢迎页改为 Hero 布局，安装目录给默认值（`d2f4bdec`）
- **installer**：自研 Tauri 安装器 + 应用侧兼容层（安装/覆盖/卸载/进度/打包） (#17)（`f93dd1e4`）
- **installer**：单文件安装包（载荷内嵌到 exe）并修正无载荷路径（`0757d8ec`）
- **installer**：进度页展示安装日志、取消置底；默认目录改英文（`d645c503`）
- **installer**：解包进度按实际已解出字节计算（`3888eb61`）
- **installer**：Tauri 自研安装器 + 旧版迁移 + 取消回滚/单文件/卸载器/真实进度 (#18)（`a5acb27e`）
- **installer**：识别三代安装目录并清理旧代残留（`9f3b1a58`）
- **installer**：识别三代安装目录并清理旧代残留 (#19)（`0cb8cf88`）
- **renderer**：关于页独立为侧边栏一级入口（`a42f6370`）
- **update**：支持 AtomGit/GitHub 双更新源切换（默认 AtomGit）（`976b9708`）

### Bug 修复（94）

- **gallery**：全屏预览顶栏无响应与切换抖动修复（`0fd7b909`）
- **nikkisync**：预览授权跨 revision 存活并补推目录变更通知（`04e92d67`）
- **nikkisync**：照片目录新增运行期生效通道 applyGameRoot（`a732c2b2`）
- **nikkisync**：set/reset-game-root 落库后当场换根重扫并广播库变更（`f3f7b352`）
- **sync-ui**：照片目录保存后按 applied 分支出文案，即时生效不再弹重启询问（`e1fa82c2`）
- **sync-ui**：恢复默认不再误报为「目录不是安装根」（`5f0b0d09`）
- **nikkisync**：scan 串行化，禁止拆掉正在扫描的会话（`600a996a`）
- **nikkisync**：admit-directory 拒绝盘根/UNC 根，补 runtime-unavailable 分类与判据同源（`f29bd5aa`）
- **nikkisync**：照片目录校验错误走 userMessage 与 maskPath，同步服务页三处收口（`19088bc6`）
- **recyclebin**：清空回收站失败不再谎报为成功，并给出显式同意的永久删除出路（`34011569`）
- **nikkisync**：盘根闸认正斜杠 UNC 根，未就绪分类与 toAppError 收敛为同一判据（`4345980d`）
- **nikkisync**：stop 与 scan 共用同一串行闸门，消除两条拆除链踩同一会话（`00cb7d2f`）
- **gpu**：启动成功改为「首绘后存活 8s」或「已首绘的正常退出」（`c3380527`）
- **diag**：最大兼容档下发两把开关，诊断包补齐原生 FATAL 证据（`6d633f85`）
- **gpu**：硬件加速开关不再被残留失败计数架空（`14a807b3`）
- **forensics**：主动退出不再伪装成「被原生层杀死」（`8c84d135`）
- **sync**：vendored capabilities 对齐 589b932 并补深度 1 漂移守卫（`6d759feb`）
- **sync**：补齐超前时钟的 nonce 重放缺口并覆盖灵感同步 LAN 面（`2d881a6a`）
- **sync-gallery**：同步面板检索加代次计数、切范围清命中、库变更失效统计（`3573729c`）
- **services**：诊断包原生日志逐文件容错，单个被占用不再吞掉其余取证（`e1437a31`）
- **gpu**：验证工装只出判定不出持久副作用（落盘与自愈重启三处收口）（`e62c04fd`）
- **app**：GPU 与退出取证状态文件改同步原子写，半截写入不再静默复位档位（`db4415d5`）
- **sync**：clockSkewMs 夹到 5 分钟协议硬上限，nonce 窗口不再只靠约定维持（`70d2f548`）
- **database**：media:list 按同一 WHERE 给出分类型真计数（`cd0a149b`）
- **renderer**：图库图片/视频计数改取主进程真值（`aced830b`）
- **gallery**：网格视图也逐页拉齐全库，不再停在首屏一页（`a1b5bb8f`）
- **store**：深度取数改为按游标逐页循环，不再把已加载条数当 pageSize 直传（`f915f6ae`）
- **store**：深度取数加互斥屏障，杜绝触底续页与整刷并发抢写游标（`ce281257`）
- **database**：缓存总数低于实时分类型计数时按不变式夹取（`6cedbace`）
- **renderer**：整刷被取代不再冒充加载失败，并订正两处失真注释（`ee51e0d9`）
- **pre-dist-check**：解包根改由待审 app.asar 派生，杜绝陈旧树假绿（`2963f216`）
- **store**：触底续页引入代次弃权，迟到的页不再覆写整刷写入的游标（`73f29b33`）
- **renderer**：被取代的重试日志不再自称加载失败（`e55a64d3`）
- **hook**：被取代的整刷不再重试三次深度取数（DEBT-053 收口）（`d384043b`）
- **scripts**：verify-nikkisync-link 的解包根判据与禁串步同源（DEBT-054 收口）（`2ce0396b`）
- **store**：整刷收尾不再无条件复位 loadingMore（DEBT-056 收口）（`8a889d65`）
- **store**：触底弃权判据改按游标落地代次（DEBT-057 收口）（`e73b8d0d`）
- **sync-gallery**：扫描失败改弹本地化文案，英文原文与安装路径只留日志（`daaa49d8`）
- **build**：@nikkisync 外部依赖随包解出，并补开发态与产物级两道闸门（`c9bfcd39`）
- **e2e**：上游深入口走装载缝，护栏扩面到 e2e，并订正合成根 exe 落点（`229d6bb6`）
- **log**：collectSystemInfo 的裸 require 在未装 electron 的 CI 上抛错，改为静态 import（`df8ab015`）
- **app**：CDN UA 回调改为单次调用并补同名契约测试（`c265a9c6`）
- **app**：检查更新按 errorKind 分流，dev 未初始化抛 PRECONDITION_FAILED（`5edb7195`）
- **app**：全量审查修复更新检查兜底与 NikkiSync 启动与会话健壮性（`21a4803a`）
- **app**：打包前全量审查修复——PC 服务生命周期、更新并发与同步画廊缺陷（`fb575963`）
- **build**：上游派生 PC 资产整目录豁免 prettier，恢复逐字入仓与 stage 幂等（`953813b8`）
- **recycle-bin**：修复 nikkisync 回收站孤儿页分页、错误文案收口与测试保真度（`9b1ea80a`）
- **nikkisync**：统一本地图标判据并补齐打包闸门与产物门控（`eda24645`）
- **nikkisync**：allowMissingInstallation 下宿主自行保住 degraded 分类（`2ad37970`）
- **nikkisync**：scanCore 路径补齐 allowMissingInstallation 的 degraded 守卫（`3b953bfe`）
- **settings**：修复开机自启动同步缺陷并补强回归测试与计划文档（`f69b9c8f`）
- **app**：用 launchItems 动态识别并清理历史开机自启动残留（`a5426160`）
- **startup**：单实例锁前移与取证存储统一收口，修复启动静默失败与GPU证据链污染（`a3bb416f`）
- **gallery**：修复图库停在500张的拉齐链断死并收口提案过期与导出断连（`bb927fb4`）
- **nikkisync**：审查修复轮主进程十项——IPC 元组校验、子进程分层超时、journal 白名单与热点/UAC fail-closed（`30e9eeb7`）
- **e2e**：G2/G3 适配控制台五视图 IA——先切 settings 子视图再定位照片目录节与恢复默认（`6266ac2b`）
- **shell**：收口外壳安全面——热点归属、UAC 假成功、修复面越权与 journal 作用域（`86e672e2`）
- **sync-console**：收口灵感分页死锁与桥面残缺兜底（`5d950462`）
- **sync-console**：关于页外链去除旧仓库地址，解除产物禁串闸门（`06782cd6`）
- **log-export**：统一导出取消语义为 IPC_CANCELED 静默，清除契约类型漂移（`4836dbeb`）
- **test**：window-manager-rebuild 补 screen mock，收敛 boot-snapshot 尾随换行（`e8292854`）
- **renderer**：软件渲染自动降级 glass-lite，收口故障机滚动闪屏头号负载源（`15c61451`）
- **scanner**：心跳看门狗补睡眠唤醒宽限，墙钟跳变不再误杀扫描（`0a48ddea`）
- **quality**：审查修复轮——崩溃对话框兜底/诊断包缺席登记/设置留痕时序/看门狗单调钟等九项（`072da8b9`）
- **ci**：暂存图标包闸门补未建链 skip 判定，根治 CI Windows 打包必红（`10ec5caf`）
- **nikkisync**：修正显式 app 目录启动时的资产打包判据（`46eb57c7`）
- **resonance**：身份门局部遮罩化并修复 exifr 句柄泄漏（`ac2a2443`）
- **installer**：修复 build-installer 在 Windows 下 spawn npm 报 EINVAL（`a655e2bb`）
- **installer**：收紧安装器路径校验并修复静默/进度问题（`f105164b`）
- **installer**：进度轮询兜底、卸载 CLI 与快捷方式修复（`235ecfcc`）
- **installer**：安装路径默认值兜底（State.defaultInstallDir + 异步回填）（`9064a28e`）
- **installer**：隐藏子进程控制台窗口，安装过程不再闪 cmd（`898f7d76`）
- **installer**：先内嵌载荷再替换 release 产物，避免留下 10MB 半成品（`98c50a25`）
- **installer**：非 ASCII 安装路径回落到英文默认目录（`d76f3eb3`）
- **installer**：拒绝含 ? * < > | " 的安装路径（`94a3da4b`）
- **installer**：启动时不再解包 245MB 载荷，修复欢迎页卡顿（`aecb2d1d`）
- **installer**：安装目录内卸载器、关闭/启动自动退出、真实进度（`65df5cd2`）
- **installer**：双击 Uninstall.exe 直接进入卸载模式（`d39ac8e6`）
- **installer**：收口安装安全边界与运行期资源释放（`120185cf`）
- **build**：载荷清单随载荷落到 release/（`0520a9a6`）
- 修复未发布变更中的安装器与运行时缺陷（`0492d093`）
- 收口删除迁移与安装器发布校验（`c69e7e4b`）
- 收口启动、更新与安装器发布缺陷（`d10ce688`）
- 加固原生重建、退出清理与发布溯源（`a21ae89e`）
- 原子写代次复检、降级探针兜底与设置回滚确认值（`ab66f46f`）
- **test**：安装器发布校验 fixture 改为装置无关的相对 import（`2a358134`）
- 收口并发写入与资源生命周期缺陷（`3166a83b`）
- 确保第二实例让位立即退出（`c731cf7d`）
- **build**：加固改动进包校验与发布树隔离（`40160e2d`）
- **build**：校正严格发布校验的接线顺序（`a507f2de`）
- **installer**：合并后安装器对齐上游（取消提交点、Unicode 目录、发布校验）（`074eb8f3`）
- **installer**：旧代探测改为新代优先，避免升级目标落旧目录（`99b2cb86`）
- **test**：放宽满载与打包态冷启的超时容量（`b5a8548b`）
- **e2e**：预算守护对齐 120s 用例预算并消除 N7 日志落盘竞态（`a39c9e38`）

### 性能优化（1）

- **db**：首屏分类型真计数补三列组合索引（DEBT-055 复测收口）（`65ea6915`）

### 重构改进（1）

- **sync-console**：控制台 IA 对齐上游并收口全宽底栏（`874fed23`）

### 文档变更（104）

- **plans**：落盘全屏修复与 2.5.6 定版实施计划（`37a6669a`）
- **plans**：回写 2.5.6 定版与打包实测读数（`7598c29b`）
- **plans**：落盘照片目录审查修复与 2.5.6 重打包计划（`a7f00129`）
- **plans**：回写照片目录修复审查与 2.5.6 重打包实测读数（`d48f2a86`）
- **plans**：落盘照片目录运行期生效实施计划（`5585851e`）
- **release**：照片目录生效修复记入 CHANGELOG 并回写执行读数（`41ce32f7`）
- **plans**：落盘照片目录真机验证与重新出包实施计划（`64e0adb7`）
- **plans**：落盘 2.5.6 审查修复与重打包实施计划（`b0ca2467`）
- **plans**：落盘 2.5.6 二轮审查修复与重打包实施计划（`bcf442db`）
- **release**：变更日志收口并入 2.5.6（`20ff20f0`）
- **debt**：登记本轮审查取证属实但不修的三条（DEBT-044/045/046）（`f434be9b`）
- **plans**：GPU FATAL 根因取证与三级降级出口实施计划（`698236a8`）
- **plans**：回写 GPU 三级阶梯执行记录，并订正三档实测判据（`882b570b`）
- **plans**：落盘 GPU 阶梯复查与 2.5.6 重打包实施计划（`7b2f6ef6`）
- **debt**：登记 GPU 阶梯复查属实但不修的三条（DEBT-047/048/049）（`90535e2f`）
- **release**：GPU 三级兼容阶梯与本两处复查修复补录入 2.5.6（`f7a3b790`）
- **plans**：回写 GPU 阶梯复查与 2.5.6 重打包执行读数（`10f70552`）
- **plans**：落盘同步图库对齐 589b932 计划（`075c6865`）
- **plans**：补拟新增路径去向注解并回写 N0 读数（`3320fdbb`）
- **nikkisync**：回写 589b932 对齐读数、DEBT-041 销账与模块指引（`65c9843e`）
- **scripts**：订正入仓文件计数并登记 mDNS 复测装置带来的 +3（`e2bae382`）
- **plans**：落盘同步面板/诊断包/GPU 工装复查与 2.5.6 重打包实施计划（`3aacc66f`）
- **nikkisync**：mDNS 默认位口径与常量同源，去掉合并残留的重复注释行（`6dcf10b8`）
- **debt**：登记本轮属实不修的三条并订正 048/049 的行号漂移（`4739b98e`）
- **release**：本轮九处复查修复补录入 2.5.6 变更日志（`6f862d7a`）
- **plans**：回写本轮九处修复、六道闸门与 2.5.6 重打包执行读数（`4ab298ac`）
- **plans**：落盘图库识别数量 500 上限回归的实施计划（`b633adac`）
- **release**：500 识别数量上限修复入未发布变更日志并回写执行读数（`f36afbb5`）
- **plans**：落盘图库计数二轮四处缺陷修复与 2.5.6 重打包实施计划（`06d668fa`）
- **changelog**：将 500 计数修复并入 2.5.6 节以放行打包闸门（`a624d868`）
- **release**：图库计数二轮四处复查修复登记入 2.5.6 变更日志（`8f7f4c19`）
- **plans**：回写本轮四处修复红绿读数、六道闸门实测与 2.5.6 重打包取证（`a9d0dce4`）
- **plans**：图库计数遗留五项处置与 2.5.6 重打包实施计划（`d069fb3a`）
- **debt**：登记计数遗留轮处置后仍不修的七条账并新增清单 §21（`fb1cdddc`）
- **release**：计数遗留轮五项处置登记入 2.5.6 变更日志（`bcbf4e88`）
- **plans**：回写计数遗留轮红绿读数、spike 实测与 2.5.6 重打包取证（`e6af85d8`）
- **plans**：计数遗留清偿轮实施计划落仓（DEBT-053…059 + 六项未做逐项处置）（`ba82445f`）
- **debt**：清偿轮登记——registry 053-057 收口 / §22 对账 / §20 管道符修复 / §0 回填（`a1515d33`）
- **release**：计数遗留清偿轮七项处置登记入 2.5.6 变更日志（`ba7c1ac8`）
- **plans**：回写清偿轮读数——红绿矩阵、索引实测、B1 机制归属与包内取证（`468c652d`）
- **plans**：清偿轮审查验证与 2.5.6 重打包轮实施计划落仓（`eb392aec`）
- **plans**：回写清偿轮审查验证与 2.5.6 重打包读数——六项全绿、双轴取证与 ECONNRESET 处置（`f2ec28f2`）
- **plans**：落盘 qrcode 解包缺陷轮复查结论与 2.5.6 重打包实施计划（`8a49e023`）
- **debt**：登记外部依赖闭包判定核三条漏报边界为 DEBT-060（`9ace93c1`）
- **release**：qrcode 解包缺陷轮处置登记入 2.5.6 变更日志（`297ab5cb`）
- **plans**：回写审查读数、六道闸门实测与 2.5.6 重打包取证——六项全绿、旁路交付标准位置（`85e257bd`）
- **plans**：订正 win-unpacked.tmp 残壳清理实况——清到剩一颗 0 字节 asar，句柄仍不带 delete 共享（`77b03096`）
- **plans**：落盘 CI run #30 越界装载轮实施计划（e2e 字面量 import @nikkisync）（`38abb488`）
- **plans**：回写 run #30 修复轮红绿读数、上游落点矩阵与残留覆盖面缺口（`bb9f6dfe`）
- **plans**：回写 run #31 复验读数与主题二（裸 require electron 在无 path.txt 时抛错）机理取证（`de93921f`）
- **plans**：回写 run #32 全绿读数——整条 workflow success，两条主题双双关闭（`970913b2`）
- **plans**：落盘预提交审查计划并入库 round6 归档批次（`ae941fd8`）
- **plans**：markdown 盘点 round 6 归档治理与全仓引用订正（`4fb2e4f7`）
- **plans**：回写预提交审查与 2.5.6 重打包读数（`a2fb3487`）
- **release**：检查更新误报修复与审查轮读数登记入 2.5.7-beta（`e4bc41e0`）
- **plans**：回写 npm test 复跑分账——一次无主偶发失败与四次连续全绿（`5cb6dc4e`）
- **changelog**：补 2.5.7-beta 本轮条目并落盘审查计划（`4fe1eb7b`）
- **changelog**：回写 2.5.7-beta 审查修复轮重打包产物读数（`b357eb91`）
- **changelog**：回写 PC 资产 prettier 豁免条目（953813b）（`6d1f6c34`）
- **agents**：调和格式闸门 verify/钩子两侧口径并补全 stage-nikkisync-pc 登记表（`f1db1af1`）
- **changelog**：回写 2.5.7-beta 复打包产物读数（f1db1af 轮）（`c25893bc`）
- **changelog**：回写 2.5.7-beta 图标轮重打包产物读数（c7c7c92 轮）（`5cfdec17`）
- **changelog**：回写 2.5.7-beta 重打包产物读数（5ea9546 轮）（`57b04bbf`）
- **release**：同步 DEVELOPMENT.en.md 版本号至 2.5.7-beta（`5b0ec43e`）
- **changelog**：补录 eda2464/5b0ec43 与 Windows-Shell 对齐批次条目（`af5387e2`）
- **changelog**：回写 2.5.7-beta 重打包产物读数（5a2ed06 轮）（`78c652f6`）
- 内容扩容类补章与文档盘点同步（`edbe3c90`）
- **changelog**：收口 2026-11-14 补章与审查修复轮条目（`a86cf22f`）
- **changelog**：回写 2026-11-14 重打包产物读数（审查修复轮）（`05b66a9e`）
- **changelog**：回写深度审查修复轮短哈希与2.5.7-beta重打包产物读数（`af3f4773`）
- **changelog**：同步控制台审查修复轮条目与收口轮计划落仓（`594ee8b4`）
- **changelog**：回写审查修复轮与收口轮六提交短哈希、验证实测读数与打包 not-run 裁决（`6d42b6f2`）
- **plans**：收口文档补记终验读数与提交⑦哈希（`2a1e4e22`）
- **changelog**：回写审查修复轮条目、产物读数与两项用户裁决（`8e02afc4`）
- 上游设计对齐审计/报告/计划落仓，回写第二轮审查读数与 2.5.7-beta 终版产物（`9942b4fa`）
- **sync-integration**：审计表上游发布说明路径同行交代去向，解除死引用闸门（`44c3dfea`）
- **forensics**：诊断日志体系完善轮文档收口——契约 §23、CHANGELOG 并入 2.5.7-beta、债务核销与计划回填（`b4e8875d`）
- **forensics**：linked 测试 flaky 观测并入 DEBT-072，计划回归读数终版回填（`28fc7797`）
- **forensics**：计划文档补全量回归行（修复读数/最终 verify/linked flaky 判定与提交哈希）（`336cb954`）
- **changelog**：回写玻璃降级与心跳宽限条目，复审轮计划落仓并回填六项验证读数（`8cc2d007`）
- **plans**：回填终版产物读数（333,152,123 字节 / sha256 / 终版 smoke 24 passed）（`1d3f7d05`）
- **changelog**：2.5.7 收口补录复审修复轮条目——README 版本徽章 beta 残留订正（`b71e5c18`）
- **changelog**：回填 2.5.7 重打包终版产物读数——复审修复轮收口（`7536b9e6`）
- **plans**：回填 CI 红灯根治轮 Node 4 终局读数——run #44 整链 success（`df078c7d`）
- **plans**：全面代码审查与六项验证收口轮计划落档——审查结论与验证读数回填（`363a537f`）
- **changelog**：补录 2.5.7 共鸣录身份门与 NikkiSync 资产判据修复（`a06f9e46`）
- **changelog**：补录 2.5.7 身份门局部遮罩化与 exifr 句柄泄漏修复条目（`43f28a93`）
- **changelog**：补录 2.5.7 同步控制台 IA 对齐与底栏收口条目（`721a10aa`）
- **installer**：补录 235ecfc 复测记录（安装/覆盖/静默/卸载/篡改）（`3cd46684`）
- **migration**：同步旧版迁移已接入安装器与应用首启（`69217ac8`）
- **plans**：清理已结案轮次快照并收口入站引用（round7）（`27aadd17`）
- **plans**：订正计划文档里新测试文件的扩展名（`7182472c`）
- 记录 2.5.7 双包构建与最终验证结果（`e768909b`）
- **plans**：改动进包专项审查与重打包过程记录（`b745fac3`）
- **plans**：回填改动进包审查与重打包读数（`4175c8f2`）
- **migration**：订正首启迁移时序与自动化状态（对齐 2.5.7 实现）（`03f9cbb0`）
- 同步测试文件数契约与旧名台账（三代安装识别）（`a5fa1814`）
- **changelog**：记录安装器探测顺序修复与本轮审查读数（`99145f43`）
- **plans**：回填本轮打包产物字节、哈希与提交后冒烟读数（`4920cb90`）
- 第 8 轮 Markdown 盘点落账并回填 2.5.7 审查读数（`63f9b83f`）
- 源码注释计划指针改写并同步 restoreBatch 预算（`f6d6ba8f`）
- 回填 2.5.7 最终打包与产物读数（`6ad64ea6`）
- 补录 2.5.7 更新源切换条目并订正 4 处死引用（`d2a57549`）
- 回填 2.5.7 更新源切换轮打包读数与产物哈希（`6b724c70`）

### 其他变更（32）

- 2.5.6 定版（`a3cfaf67`）
- **release**：CHANGELOG 照片目录条目并入 2.5.6 节并记二轮审查修正（`951c2353`）
- **e2e**：照片目录即时生效真机判据（`d94a3b1a`）
- **e2e**：照片目录判据改真机根优先，避开杀软对合成 exe 的间歇性拦截（`d86c7c20`）
- **release**：2.5.6 重打包收口与执行读数回写（`66fada50`）
- **e2e**：照片目录套件三处判据卫生（文档同源 / env 复原 / 取收敛后快照）（`734214b7`）
- **release**：2.5.6 重打包收口与审查轮执行读数回写（`a283eecc`）
- **diag**：诊断包判据改在收集面取证，消除装置态假红（`4062d225`）
- **nikkisync**：表集断言改闭集，钉住 589b932 的 inspiration 三表（`b7eb3cd0`）
- i18n(locales): inspirationOn 九语改表达挂载事实、photoCount 五语改计数中立（`d4bf8dfb`）
- **guard**：新增 media 分页上界与全库拉齐的防复发守卫（`bb90d52e`）
- **db**：钉住 countMedia 与 media_count 缓存两条 WHERE 的口径分叉（DEBT-059 地基）（`b2c9a589`）
- **media-worker**：订正进度节流断言为可判定不变量，消除满载偶发红（`c1e77868`）
- **decryption**：新增 nuan5 原生库真实加载行为基线测试（golden 差分判据）（`0138f733`）
- **native**：nuan5_decryption.dll 对齐上游 RanAxro/nikki_albums main（dc1b30b）（`128bdc63`）
- 扩展 check-doc-versions 计数断言守护并修复全量并发瞬时失败（`50a0b454`）
- 项目源代码更新（`4426ffec`）
- **reference-data**：userData 空串用例消除真实网络依赖——installDeps 支持覆盖注入、假时钟推进越过冷却（`163d45f6`）
- gitignore 增补 release-pkg/ 打包旁路产物目录（`5d910ea9`）
- **release**：发布 2.5.7 正式版——CHANGELOG 收口与四处版本声明位同步（`9dee2fc8`）
- 稳定异步等待与并发用例，消除假红（`2c76aedf`）
- **installer**：增加 installer 打包脚本（dist:win:installer / build:installer）（`3eb99c6f`）
- **installer**：cargo fmt 格式化 legacy.rs（`2c28dcef`）
- **installer**：移除欢迎页底部说明文案（`64c98269`）
- **installer**：cargo fmt 格式化 lib.rs（`8ecd3709`）
- **gates**：恢复 installer lint 门禁并修复台账/文档闸门（`fdb79fa6`）
- **release**：安装器子工程版本同步到 2.5.7（`0a46d59a`）
- **release**：2.5.7（`fc48881d`）
- **e2e**：放宽慢盘运行时启动预算（`960ed033`）
- **merge**：合并后 CHANGELOG 与旧名台账对齐上游（全量测试收口）（`6a55acc5`）
- **ignore**：排除 AI Agent 工作区与本地构建残留（`c0aba501`）
- **main**：旧库迁移用例收尾改可选链，避免掩蔽原生模块装载失败（`e26b2c19`）

## [2.5.6] - 2026-11-01

> tag：`MeowStarMap-Setup-2.5.6`

> 版本依据：tag + package.json 2.5.6

### 本版本亮点

- 全屏预览与同步图库缺陷修复的收口定版（依据：2.x 官方变更日志）
- 同步图库支持自定义照片目录，替代系统默认路径（留空回退自动发现）（依据：2.x 官方变更日志）
- 共鸣录「我的衣橱」六类实体图片改走 cdn.gongeo.us 热链（依据：2.x 官方变更日志）

### 新增功能（4）

- **cloth-outfit**：完整搭配码面板与本地缓存，并修审查发现的降级缺口（`200691fe`）
- **nikkisync**：撤销委托层路径裁剪并接入上游账号同步作用域（`8ecac260`）
- **nikkisync**：账号作用域与目录来源 IPC 面（preload + handler + 契约）（`4570c6e9`）
- **sync-ui**：同步服务页新增账号作用域与目录来源设置（12 语言）（`476fcc70`）

### Bug 修复（9）

- **nikkisync**：委托层裁剪上游新增的 sourcePath/sourceFolder，保住渲染层无绝对路径的姿态（`1e11c0e5`）
- **nikkisync**：路径裁剪改为身份→副本登记表，堵住共享 asset 身份的绝对路径泄漏（`1353cd02`）
- **renderer**：修复无边框窗口拖拽热区并钉住 CSS 契约（`59b3377c`）
- **nikkisync**：移除路径裁剪深度上限，杜绝深层嵌套漏键（`69b04209`）
- **gate**：打包态产物检查复用同步服务器与元数据两组清单（`bcd6f44c`）
- **nikkisync**：路径裁剪不再静默丢数据、补 Symbol 下钻，并订正结构化克隆的说法（`94a96cf1`）
- **sync**：vendored AssetSummary 对齐上游 b397e0e 并新增 DTO 字段集漂移守卫（`97555c59`）
- **nikkisync**：样例缩略图补登记 media:// 授权，目录来源变更补推库变更（`b4bcd889`）
- **sync-ui**：移除额外目录后重取同步账号区块（`f8d357ca`）

### 文档变更（34）

- **plans**：落盘本轮 NikkiSync 同步的影响评估与实施计划并记双锚点（`8aea3fd5`）
- **nikkisync**：订正增量变更判据的同源表述并锚定上游行号与作用域豁免理由（`a1f361c9`）
- **ipc**：登记资产响应路径裁剪与 path 模式按设计保留（`2f9ccc83`）
- **plans**：回写本轮 NikkiSync 同步的执行记录与结案并登记 DEBT-040/041（`31d59cc3`）
- **plans**：回写阶段三收口复验读数、skip 台账与差异账（`664ec3b9`）
- **plans**：登记阶段四不成立的跳过判定并移交收尾（`85a75534`）
- **plans**：落盘本轮全面审查的计划与取证（委托层绝对路径泄漏）（`f6a139bb`）
- **scripts**：订正入仓脚本计数并忽略打包残壳 release-sync/（`b0e39ba4`）
- **plans**：回写本轮审查-修复-出包全部读数并结案（`41e4c40e`）
- **plans**：补记末态判据——裸跑 verify:dist 全绿且打在新树（`32543c49`）
- **ipc**：订正 listChanges/fullResyncRequired 判据的本仓豁免表述（`1d20801a`）
- **debt**：登记路径裁剪健壮性技术债 DEBT-042/043（`a678393a`）
- **plans**：落盘第 5 轮 Markdown 盘点与受跟踪归档计划（`c2a15242`）
- **plans**：补齐计划文档两条示意路径的行内去向交代（`3235f997`）
- **architecture**：订正 dist:win 链路、repair 系列与 tools 目录树，测试规模拆双轴登记（`b74f8be3`）
- **development**：补齐 sync 组件与 sync-gallery 页面树、resources 实况，提交闸门改以 verify 为主环（`15bd21f4`）
- **architecture**：补译导航防护与读流约束两节，恢复中英孪生节号 1:1（`ef49bd80`）
- **diag**：订正诊断目录为文档/喵星图/Diagnostics，排障指南按现版本与更名前分链（`f1ea78ca`）
- **api**：给插件 API 版本声明加更名括注，订正阶段 4 状态字段与 storybook 注释（`7b18ed8d`）
- **changelog**：补录 2.5.6-beta 定版后的 5 笔提交，并交代 docs/archive 引用口径（`e6d439a6`）
- **plans**：回写第 5 轮实跑读数与结案，冒烟清单补窗口与同步两格（`c8068842`）
- **plans**：落盘第 4 轮装置补轴计划与实测基线（`32577bd3`）
- **plans**：落盘第 5 轮装置收口计划（node:sqlite 轴接线 + child_process 补桩点）（`1448748f`）
- **plans**：回写第 5 轮实跑读数、变异检验与结案（`8d6f0ded`）
- **plans**：登记第 5 轮五闸门实跑读数与打包态新鲜度边界（`7166fbac`）
- **plans**：落盘第 6 轮全面审查-全量硬修-原地重打包计划与取证读数（`315f3f41`）
- **debt**：DEBT-040/042/043 转 done 并回写清偿证据与撤销条件（`33cdc58d`）
- **plans**：回写第 6 轮末态读数（全局门双绿、5 笔提交、2.5.6-beta 重打包与冒烟）（`9d25c73e`）
- **plans**：落盘搭配码面板收尾审查-提交-重打包计划（`188778f6`）
- **plans**：回写搭配码面板收尾审查与 2.5.6-beta 重打包读数（`9b7a9c2b`）
- **plans**：落盘同步图库与上游 b397e0e 对齐计划（`56c69982`）
- **nikkisync**：回写账号作用域对齐读数与契约（`133a2bd4`）
- **plans**：落盘账号作用域收尾审查与 2.5.6-beta 重打包计划（`0e05b127`）
- **plans**：回写账号作用域修复与 2.5.6-beta 重打包实测读数（`2610d490`）

### 其他变更（15）

- **nikkisync**：K3 日历断言改为从上游产物表派生最新项，闭合同步红灯（`33f75b76`）
- **守卫**：为装载链新增产物建立封闭清单闸门（修复前红灯取证）（`f4fd565c`）
- **gate**：新增 CHAIN_REQUIRED_ARTIFACTS 清单与阻断检查，pre-dist 复用同一真相源（`a90a7cfb`）
- **docs**：已结案轮次快照移入受跟踪归档目录并建账本（`2c250677`）
- **rig**：装置补轴 3b，os 的具名与命名空间导入形态同样换成 CI 取值（`fe1837c9`）
- **rig**：装置补轴 6 与原生消费者契约，sharp 装载提前到 platform 改写之前（`46d531fb`）
- **rig**：装置补轴 8，child_process 的 cwd 与 program 经同一套 toReal 翻译（`fb6f2260`）
- **sync**：私钥权限用例改按 POSIX mode 位能力门控，不再拿平台当判据（`5c8f2c6e`）
- **scripts**：recycle-helper 期望值改用被测 .cjs 同一 path 绑定，并加守卫钉住这一类（`3770bb5a`）
- **media-worker**：ffmpeg mock 不再用原生 require 写盘，产物回到 fs 同一层（`045713ba`）
- **rig**：装置第 7 轴接线，node:sqlite 的库路径经 toReal 落进沙箱（`9cf0844e`）
- **rig**：EFTYPE 两处补桩改打真 child_process 单例，不再命中轴 8 的副本（`e8d06121`）
- **nikkisync**：K3 会话面用例自收尾库文件，装置轴 7 打通后不再每轮留 180KB（`8c87ac34`）
- **guard**：新增测试侧收尾闸门，清偿两处「失败路径漏收尾」（`77fddb5a`）
- **gate**：装载链产物闸门改为按 import 图派生闭包（清偿 DEBT-040）（`40e52036`）

## [2.5.6-beta] - 2026-10-27

> tag：`MeowStarMap-2.5.6-beta`

> 版本依据：tag + package.json 2.5.6-beta

> 日期口径：官方日期 2026-10-27；tag 提交为 2026-10-28。

### 本版本亮点

- 以缺陷修复为主的全面审查定版（2.5.5 期间已多轮原地重打包，本轮改动量足以单独起版）（依据：2.x 官方变更日志）
- 新增完整搭配码面板（阶段 0–5）：把 DLL 返回的裸 networkData 结构化（依据：2.x 官方变更日志）

### 新增功能（17）

- **dist-check**：verify:dist 增加产物内容禁串闸门（`a8318e1a`）
- **gpu**：独显优先——Windows GpuPreference 注册表策略与设置开关（`aa65399d`）
- **gpu**：新增 app:gpu-status 只读探针与启动 GPU 状态摘要日志（`1d7f1df3`）
- **gpu**：诊断面板新增 GPU 状态卡（设置→日志与诊断首个分区）（`570b492b`）
- **ui**：设置开关升级果冻动效——350ms 弹簧滑动途中胶囊拉伸终点回弹、轨道灰绿渐变（`610521ab`）
- **gallery**：批量选择模式五视图收藏图标常驻与即时切换（`37bc4663`）
- **nikkisync**：C2 探针导出表与能力产物清单收紧（`c48a0377`）
- **sync**：C4 vendored 协议与域类型真相源对齐上游 b422193——漂移归零（`9bb771be`）
- **nikkisync**：C5 装载面结构跟随上游 b422193——声明与透传缝（`505718cb`）
- **nikkisync**：K1 启动阶段观测与缓存解码元数据接线（`332e0de9`）
- **nikkisync**：K2 元数据在线解析许可/隐私开关（fail-closed 同意门）（`54e5e219`）
- **nikkisync**：K3 游戏版本推断展示——静态表纯本地查询（`3c7ab847`）
- **nikkisync**：K4 连接诊断面——纯聚合观测段（`6f4e44d4`）
- **nikkisync**：K5 多 host 配对——设置键默认关、parsePairingUri 双格式、QR 备选地址（`476182be`）
- **nikkisync**：K6 额外照片目录——上游 JSON 真相源、五通道八码映射（`fb17ee58`）
- **nikkisync**：K7 扫描诊断观测面——纯计数快照并入连接诊断卡（`887103dd`）
- **nikkisync**：K8 批量删除/离线整理——回收站 helper、开关门三通道、整理队列区（`9cf6bfcd`）

### Bug 修复（26）

- **guard**：补 PackageJson 接口的 version 字段（`f35b1fcc`）
- **sync**：补齐 C3 漏改的落库默认服务器名断言（`582ffc00`）
- **dist-check**：@nikkisync 缺失诊断区分「链被 npm 清掉」与「build.files 失效」（`44ab9830`）
- **brand**：仓库 URL 随远端改名换成 MeowStarMap，清零 URL 类旧名残留（`18723e49`）
- **i18n**：反馈弹窗 QQ 群号占位值改为真实群号 635492596（`3cf4000b`）
- **recycle-bin**：清空回收站与彻底删除恢复移入系统回收站语义（`7d4459f7`）
- **gpu**：GPU 崩溃升级策略分级——clean-exit 忽略、运行期 60s 窗口两次才回退（`17f31ee0`）
- **gpu**：回退标记盖版本戳，升级后自动重试一次硬件加速（`6a6d644e`）
- **gpu**：GPU 状态探针 basic 兜底查询补超时防永久挂起（`c8112ff5`）
- **scripts**：F-2 矩阵揪出的两处既有欠账——旧名台账核账与 helper 测试元组断言（`5e308e9c`）
- **sync-gallery**：同步服务开关的失败回滚、历史值读回与主题色兜底（`08b171ac`）
- **sync**：配对二维码重生成失败即作废提案，止住每秒重试风暴（`614acdf8`）
- **nikkisync**：inspect-extra-directory 补路径白名单守卫，订正 K5/K6 契约漂移（`f4823f5d`）
- **i18n**：空串按未译回退 zh-CN，补齐 12 语包导出文案（`29709259`）
- **export**：源图读校验并入媒体授权三级口径，默认导出目录恢复白名单根（`b4968701`）
- **export**：批量导出逐文件收集失败并如实回报计数（`9288c33c`）
- **gallery**：单图导出读最新选中集，避免陈旧闭包静默导出旧集合（`b77d7548`）
- **build**：换用猫脸主源并恢复 exe 图标的 PE 资源编辑（`9f0f3438`）
- **gallery**：全屏工具栏图标改走遮罩变体，修复被 .icon-btn 压掉的对比度（`3c5ae4a1`）
- **duplicates**：重复/相似按物理文件去重，并对退化 inode 放行（`ea7799d4`）
- **e2e**：剥离透传给子进程的宿主 ELECTRON_RUN_AS_NODE，并让冒烟 describe 走 serial（`60cfe968`）
- **deps**：把 zod 与 undici 重解析到已修复版本，清除两条高危通告（`d2ae917e`）
- **test**：静默 connection 套件的 logger 落盘写，修 CI shard 5 的拆解竞态（`489ffbf9`）
- **test**：为 logger 节流套件按用例重建日志目录，消除 25 条写盘逃逸（`fb581a59`）
- **test**：静默 dir-manager 套件的 logger 落盘写，修跨用例的 logDir 冻结（`23eb77f7`）
- **test**：一并静默 connection 套件的 enforceMaxSize 真实 readdir（`37d8a062`）

### 重构改进（16）

- **ui-title**：渲染层入口标题改为喵星图，并新增界面品牌名守卫（`4da8f62a`）
- **share**：局域网分享页标题改为喵星图分享（`3931ee76`）
- **crash-guard**：应急启动弹窗自称改为喵星图 / Meow Star Map（`9ffe7edf`）
- **about**：关于页仓库标签改为 Meow Star Map，URL 三处落点未动（`acff0287`）
- **watermark**：默认水印文本与示例插件署名改为 Meow Star Map（`d9717ad1`）
- **desktop-shortcut**：桌面快捷方式文件名改为喵星图.lnk（`fed8e579`）
- **pack-identity**：包身份六字段改为 meow-star-map / 喵星图（`d556a2a8`）
- **userdata-root**：%APPDATA% 手工拼装站点跟随新包名（`216c20c6`）
- **doctor**：环境诊断横幅自称改为 Meow Star Map（`7ce73d49`）
- **diag**：运行时诊断目录落盘名改为喵星图（`0465f066`）
- **diagnostic**：%TEMP% 应急日志前缀改为 MeowStarMap（`593b1427`）
- **sync**：配对服务默认显示名改为 Meow Star Map（`a01312e8`）
- **sync**：TLS 自签证书 CN 改为 Meow Star Map Local（`3a9244bf`）
- **db**：数据库与备份文件名前缀链改为 meow_star_map（`c243bd5f`）
- **e2e**：perf-real 库名跟随 N3，打包守卫同步改锁（`f9651b62`）
- **resonance**：共振导出文件名前缀改为 meow-star-map（`3cf5e0c4`）

### 文档变更（52）

- **root**：根文档产品名更名为喵星图 / Meow Star Map（`cff516b9`）
- **development**：中英开发指南同步更名，并统一第三种英文名（`d3c656e5`）
- **plugin-api**：插件文档品牌叙述更名，保留磁盘键与历史事实（`12cb2310`）
- **tutorial/module**：教程、技术债、模块指引与插件示例 README 更名（`67d00454`）
- **plans**：入库阶段 1 更名计划与阶段 2 文档更名执行记录（`0ad07152`）
- **plans**：入库阶段 3 界面更名执行记录并更新阶段 1/2 指向（`d837def5`）
- **plans**：入库阶段 4 打包面更名执行记录并订正阶段 1/3 指向（`7ffd696e`）
- **plans**：入库阶段 5 运行时落盘名执行记录并订正阶段 1 取值（`cac6c0ec`）
- **development**：交付用户数据人工搬迁清单，插件示例水印改新名（`0daddd51`）
- **plans**：入库阶段 6 终扫与收尾执行记录并订正阶段 1 判据（`0a13c6b9`）
- **plans**：入库阶段 7 仓库链接更新与旧名终扫记录（`32aca090`）
- **plans**：入库群号修复、产物禁串闸门与 2.5.5-beta 重新打包执行记录（`3f71af9c`）
- **changelog**：2.5.5-beta 补录群号修复与产物禁串闸门（`98feceda`）
- **plans**：记录第三轮锁状态实测，标准配方仍未走通的原因已查明（`4e52ad46`）
- **plans**：第四轮逐文件哈希闭合审查，标准配方只差一个残留句柄（`4960c7aa`）
- **plans**：订正第四轮收尾现场——现役包移回 release/，并写清续做时的覆盖边界（`29749038`）
- **plans**：2.5.5 正式版定档与重打包实施计划（`6ecb23b5`）
- **plans**：2.5.5 正式版打包执行记录——四段打包链与打包态冒烟全绿（`fc06f419`）
- **md**：全仓 Markdown 盘点——归档 12 份并订正根文档失效内容（`2965cc5d`）
- **md**：解除 12 份归档文档的 git 跟踪，真正实现不入仓（`b72ef4b1`）
- **plans**：GPU 硬件加速优化执行记录——红绿证据、全量回归与独显实测结论（`bbb2ddff`）
- **plans**：GPU 轮审查收口、超时兜底修复与 2.5.5 重打包执行记录（`38c746e7`）
- **ui**：果冻开关描述与变更日志对齐——Switch 注释与 Storybook 文案纠偏、补录动效出货条目（`d76a9835`）
- **plans**：审查收口、果冻描述与日志对齐及 2.5.5 重打包执行记录（`22b684aa`）
- **plans**：批量模式收藏图标方案执行收口记录（`dc9f0854`）
- **plans**：NikkiSync 上游同步影响评估与实施计划落盘并记录批准裁示（`b8c78e9b`）
- **nikkisync**：C3 迁移 SQL 收口——零适配落档与老库重开零迁移证明（`f43faa9d`）
- **plans**：NikkiSync 兼容层阶段收口——03 执行记录与 02 §16 逐节点回填（`6402cb52`）
- **plans**：能力层收尾——04 执行记录落盘、02 §16 回填、计划文档死引用修复（`9a8a1fba`）
- **nikkisync**：补齐装载缝测试登记并订正移植面调用行号（`923f86c3`）
- **plans**：NikkiSync 上游同步阶段 5 结案报告与 02 索引回填（`c89ed5d5`）
- **nikkisync**：订正 get-pairing-code 头注释的括号笔误（`ad65b551`）
- **release**：登记本轮审查修复与 2.5.5 重打包实测（`be6f4b9c`）
- **release**：补录 Node 5 断言竞态与回归读数，登记产物对应关系（`d7c42f81`）
- **release**：登记导出修复批次审查结论与红绿读数（`695a0581`）
- **release**：补录 2.5.5 重打包与打包态复验读数（`c498eb6a`）
- **release**：补录图标替换与重打包的全量回归读数（`cde9a498`）
- **plans**：登记 2026-10-27 全仓 markdown 盘点与归档清理执行记录（`701ca3d9`）
- **plans**：归档 7 份收口轮次快照并改写保留文档的 8 处引用（`522fb345`）
- **comments**：清掉源码注释里 10 个已归档计划的死指针（`734acc7e`）
- **root**：刷新测试规模读数并清掉「尚未入仓」的过期限定语（`793cedee`）
- **guides**：订正模块指引与技术债计数，收窄集成测试「是否已实施」判据（`4e2a8d60`）
- **architecture**：订正双语四件的 24 处失真，含一处违反硬规则的反向陈述（`5d2408b7`）
- **plans**：回写本轮闸门读数与批次结果，状态改为已执行（`59b40a42`）
- **plans**：记录 Node 26 环境下五项终验全绿与 nikki 链接重建（`e24648fb`）
- **plans**：记录 CI 审计三条新披露的取证与处置计划（`e805193a`）
- **plans**：订正计划文档中 check-md-links 测试的错误路径（`2434ffd0`）
- **architecture**：回写本轮测试规模读数与依赖修复补录（`d28564fb`）
- **plans**：回写 run 24 终局读数与本轮遗留（`520588a8`）
- **plans**：记录 DEBT-039 复发性逃逸的取证与清偿计划（`61d9825d`）
- **architecture**：回写 DEBT-039 清偿读数并订正撤销判据（`baacb9fc`）
- **plans**：回写 run 26 CI 复验终局与本轮账目（`c45e3f40`）

### 其他变更（14）

- i18n(locale): 展示型应用名改为喵星图 / Meow Star Map / 喵星圖（`48522f3e`）
- **guard**：打包身份守卫补 userData 根与假路径两组（`bf311dc4`）
- **ci-rig**：CI 宿主装置工作区根改为 MeowStarMap（四站点同批）（`7a460fa6`）
- **tooling**：忽略 build:preview 落在工作区根的 worker bundle（`83652b34`）
- **guard**：新增常驻旧名终扫守卫与白名单台账（`5a9166db`）
- 版本号定档为 2.5.5，收口变更日志并同步文档声明位（`cc9da9fd`）
- **e2e**：新增 S8 GPU 状态探针与图库滚动帧间隔采样指标（`1a057808`）
- **settings**：SettingsCard 用量守卫随 GPU 状态卡更新 10→16（`6970ec46`）
- **sync-gallery**：K1 启动阶段用例改按渲染结果等待，消除断言竞态（`4da9b049`）
- **release**：版本号定为 2.5.6-beta 并补写变更日志（`fb088131`）
- 移除 package-lock.json 中的 libc 可选依赖字段（`df2ab848`）
- **deps**：为 lock 解析版本建立防回归闸门（修复前红灯取证）（`127158d8`）
- **audit**：豁免 GHSA-jr5w-w6x2-84p9 并登记 DEBT-038（electron 41 线无回移补丁）（`9451efd0`）
- **守卫**：为 logger 落盘逃逸点建立封闭集台账闸门（修复前红灯取证）（`0bb84a4e`）

## [2.5.5] - 2026-10-23

> tag：`MeowStarMap2.5.5`

> 版本依据：tag + package.json 2.5.5

> 日期口径：官方日期 2026-10-23；tag 提交为 2026-10-22。

### 本版本亮点

- 自 2.5.5-beta 定档转正，去除预发布后缀，不引入新的功能性变更（依据：2.x 官方变更日志）
- 末轮修正：反馈弹窗 QQ 群号占位值，并加产物内容禁串闸门（依据：2.x 官方变更日志）

### 新增功能（26）

- **shared**：移植 NikkiSync Protocol v1 至内部模块（`38ce64fc`）
- **database**：新增 NikkiSync 数据适配层与同步元数据表（`7b48060e`）
- **database**：新增一次性配对令牌会话表与仓储（`92b666b6`）
- **sync**：实现 NikkiSync 认证与配对服务体系（阶段3）（`774e70d1`）
- **sync**：phase 4 HTTPS sync server with NikkiSync protocol v1 + WebSocket（`015150bb`）
- **sync**：阶段5 设置 UI + 扫描器集成补全（设备管理/配对二维码/默认关闭）（`a54674f6`）
- **sync**：阶段6 E2E 联调与 JPEG 无损导出端点（含审查修复）（`d64909e4`）
- **nikkisync**：阶段1+9 装载缝、junction 链接与自包含协议真相源改造（`361d078b`）
- **nikkisync**：阶段2 主进程内嵌 PcCompanionRuntime 与只读 IPC 桥（`32986322`）
- **nikkisync**：阶段3 启用上游 LocalSyncServer 的启停与配对面（`3763c450`）
- **ipc**：新增 nikkisync 同步服务 5 条通道与 preload 桥（`b83a2883`）
- **renderer**：设置页同步服务节改接真实 NikkiSync 服务（`c5fa279c`）
- **sync**：桥接快照钉成 NikkiSync 协议 DTO 消除 unknown 承接位（`58009684`）
- **nikkisync**：查询面扩容批量资源、增量变更与搜索统计深入口（`a64bf6bb`）
- **ipc**：新增 nikkisync 批量资源与变更搜索统计五条只读通道（`dd2a3266`）
- **media**：media:// 增第4条规则放行 nikkisync 资产路径（`9b35cc53`）
- **db**：新增 asset_edits 编辑叠加层与 assetEdits 桥命名空间（`0790252d`）
- **renderer**：图库接入 nikkisync 数据源并加扫描完成自动刷新（`39bd7862`）
- **settings**：设置页加图库数据源开关并补齐 12 语言文案（`080a8aac`）
- **sync-gallery**：同步图库独立入口+分享图移植，修复审查发现的 10 处缺陷（`9dd96d50`）
- **nikkisync**：阶段6 同步元数据解析 opt-in 注入与表级隔离护栏（`8f2e9a82`）
- **sync-gallery**：同步服务从设置页迁入板块内二级子页（`676fd39f`）
- **i18n**：补齐 11 语种图片加载失败文案，让水印失败提示可见（`d71bab0b`）
- **editor**：预览改为 rAF 合帧与两档预算，像素处理卸载到 Web Worker（`a86cc2fb`）
- **sync-gallery**：工具栏新增「关于 NikkiSync」上游外链入口（`d59e6292`）
- **e2e**：性能基线按运行环境分设 dev / ci 两段（`e9a78f8a`）

### Bug 修复（20）

- **nikkisync**：展平 runtime-status 扫描器字段并修复类型/生产者不一致（`eff05021`）
- **packaging**：修复点标记改为全 main 产物树检索（`9c178899`）
- **format**：format:check 按编码约定豁免行尾（`14c5190a`）
- **nikkisync**：修复运行时停止竞态/重建丢根与两处句柄泄漏（`8d813b32`）
- **packaging**：@nikkisync 四包真正随安装包出货并加固打包态闸门（`cfa40438`）
- **media**：media:// 响应体经 Readable.toWeb 适配，根除取消竞态启动闪退（`65f1ce3f`）
- **gallery**：全屏预览鼠标翻页接线与键盘切换防抖，修复审查发现的滚轮吞并浮层缺陷（`3f568e6e`）
- **gallery**：图库四视图选中态改用 is-selected 语义类，修复 ring-offset 恒为 #fff 露白圈与描边层次互吞（`68b798c4`）
- **gallery**：选中态贴边实色环与层序抬升，修复悬停邻居遮挡（`b5ca6ef7`）
- **watermark**：放行显式选中的 logo，批量侧样式与授权同源（`75650edf`）
- **media**：完全删除照片时同步清理 X6Game\ScreenShot 同名副本（`5e1b5c07`）
- **gallery**：修复网格视图向下滚动时的逐格闪烁（`8f0e4270`）
- **gallery**：订正网格闪烁修复遗留的两处注释事实错误（`808926fe`）
- **scripts**：为裸 e2e 加误输入守卫，替代 npm 的 Missing script 报错（`8140a803`）
- **e2e**：产物与链接双守卫接入闸门，并补 CI 的 e2e 类型检查覆盖面（`514e8ab5`）
- **ci**：路径语义按三分法归位，收口 Linux CI 十片全红的宿主漂移（`94299e4e`）
- **ci**：收口自检哨兵的宿主常量假设并补 POSIX 复现装置（`18b484a6`）
- **e2e**：冒烟探针超时预算收口，并让 CI 失败自动写入注解（`234ad516`）
- **ci**：upload-artifact 升 v7、action-gh-release 升 v3，收口 Node 20 弃用告警（`351b2701`）
- **deps**：升级 storybook 到 10.6.3 修复 GHSA-f2ph-cmg5-wxc8（`e5a4bffd`）

### 重构改进（1）

- **settings**：设置页导航整合为 8 组 17 节并修复扫描与阈值两缺陷（`3f247b3b`）

### 文档变更（40）

- **sync-integration**：阶段0代码探查计划、验证脚本与探查报告副本（`e26ebe2d`）
- **sync-integration**：阶段3认证与配对体系计划（`2bd276a4`）
- **sync**：阶段6 E2E 联调计划（场景清单/环境准备/验收标准）（`b9816ac0`）
- **sync-integration**：阶段0+ NikkiSync PC Companion 运行时嵌入盘点（`9815e689`）
- **sync-integration**：阶段2 计划回填提交号、全量门禁结果与环境无关修正（`a565c9c5`）
- **sync-integration**：阶段3 启用 NikkiSync LocalSyncServer 计划与 mDNS 缺陷取证（`990211ef`）
- **sync-integration**：补 NikkiSync 域 IPC 契约与装载缝边界更新（`4239d314`）
- **sync-integration**：阶段3 回填提交号、全量门禁与端点取证结果（`e447c0da`）
- **changelog**：补录 NikkiSync 运行时内嵌阶段 2/3 变更（`e9047a06`）
- **sync-integration**：登记闸门 flaky 成因与打包复验仍未关闭（`ba190ec7`）
- **debt**：复评覆盖率与 braces 门禁实测证据（`2627396f`）
- **sync-integration**：新增阶段4 UI Bridge 数据层切换计划（`c9905496`）
- **sync-integration**：回填阶段4 执行记录与元数据无源取证（`dcc44c50`）
- **plans**：登记 2026-10-15 未提交代码复核/版本核验/重新打包计划与执行记录（`661db3a8`）
- **plans**：登记阶段5 审查/提交/版本核验/重新打包计划与执行记录（`43187294`）
- **changelog**：关闭 2.5.5 重打包遗留备注（`f124e289`）
- **plans**：登记 2026-10-16 阶段6 审查/提交/版本核验/重新打包计划（`ba0a3e33`）
- **changelog**：补录阶段6 元数据解析随 2.5.5 重新打包出货（`0427cca6`）
- **plans**：回填 2026-10-16 审查/提交/版本核验/重新打包执行记录（`6a6e5315`）
- **plans**：登记 2026-10-16 未提交变更审查/提交/版本核验/重新打包计划（`5b5ee48b`）
- **plans**：回填 2026-10-16 版本核验/重新打包执行记录（`a9fb084f`）
- **plans**：回填 2026-10-16 设置页导航审查提交与 2.5.5-beta 打包记录（`cfdbc5c7`）
- **plans**：登记 2026-10-17 未提交变更审查修复与重新打包计划（`cbd109f6`）
- **plans**：回填 2026-10-17 重新打包执行记录（`abe84763`）
- **plans**：登记 2026-10-17 选中态修复审查提交与重新打包计划（`1236ef32`）
- **plans**：回填 2026-10-17 选中态修复重新打包执行记录（`5c80a95d`）
- **md**：归档 30 个一次性文档，新增被跟踪 markdown 的死引用守护（`ebbe7bf4`）
- **root**：按实测刷新根文档，补齐 2.5.5 同步面与 worker/表结构缺口（`be996019`）
- **modules**：订正 8 份模块指引与活引用文档，新增同步集成索引（`abcd2302`）
- **plans**：登记 2026-10-17 全仓 markdown 盘点、归档清理与守护脚本执行记录（`d89b5d04`）
- **root**：测试规模读数改为本轮全量实跑值 408/6312（`0a1be735`）
- **root**：README 按 prettier 口径归一格式，不改任何文案（`23270e4f`）
- **plans**：入库 2026-10-17 图库选中态显著度与遮挡修复计划（`9bdfd25f`）
- **plans**：回填 2026-10-17 选中态修复的审查提交与重新打包记录（`3d3035dd`）
- **plans**：入库图片水印修复计划，回填二次审查的七项修复与读数（`b24ddc58`）
- **plans**：入库同图衍生文件清理与本轮审查重打包两份计划（`e6893f42`）
- **plans**：入库网格视图滚动闪烁修复计划（`8491ff76`）
- **plans**：回填网格滚动闪烁修复的红绿读数并订正失效引用（`86b4b8cd`）
- 补本轮 CI 收口计划与执行记录，订正 package.json 仓库地址（`7c6926fc`）
- 补本轮最终远端复验读数与交付判据对照（step 10 success 19s / 注解 env=ci status=final）（`530e9c09`）

### 其他变更（19）

- **sync**：阶段5 红灯先行——设备 IPC/扫描接线缺口/设置 UI 测试（含阶段5计划文档）（`9583a4df`）
- **release**：发布 v2.5.5 并同步版本号、文档与变更日志（`0de20d85`）
- **e2e**：阶段2 内嵌 Runtime 真实应用会话用例（启动/库落点/DTO 透传/before-quit 停止链）（`a4a8f6bf`）
- **packaging**：产物断言补同步服务器依赖的两个文件（`2deb8050`）
- **e2e**：阶段3 真实应用会话验同步服务与二维码出图（`0a52495e`）
- **gates**：覆盖率按 Vitest 5 口径重新基线并豁免 braces 通告（`3cdd997c`）
- **release**：发布 2.5.5-beta 并抹平 2.5.5 版本记录（`ba5184ac`）
- **release**：2.5.5-beta 补录全屏预览鼠标翻页修复并复验版本字段（`4644d776`）
- **release**：2.5.5-beta 补录图库选中态描边可见性修复（`7e9a4f0c`）
- **release**：2.5.5-beta 补录图库选中态显著度与遮挡修复（`f9d2343c`）
- **release**：2.5.5-beta 补录图片水印授权与批量样式修复（`aa7c653a`）
- **release**：2.5.5-beta 补录完全删除三目录同步清理并据此重新打包（`672d4af0`）
- **release**：2.5.5-beta 补录图片编辑器实时预览并据此重新打包（`e9b48cdc`）
- **release**：2.5.5-beta 补录同步图库上游外链入口并据此重新打包（`acdea69e`）
- **release**：2.5.5-beta 补录网格视图滚动闪烁修复并据此重新打包（`48603b94`）
- **release**：2.5.5-beta 补录 e2e 双守卫与 CI 类型覆盖面并据此重新打包（`01e48a19`）
- **release**：2.5.5-beta 补录 Linux CI 路径语义收口并据此重新打包（`a3d499c3`）
- **src**：清偿 DEBT-030 存量 BOM，删除 unicode-bom 的 warn 降级（`4e0f9d5b`）
- **e2e**：ci 段以三份 CI 样本固化为 final 并关闭 DEBT-037（`3ffee8d7`）

## [2.5.5-beta] - 2026-10-16

> tag：`NikkiGallery2.5.5-beta`

> 版本依据：tag + package.json 2.5.5-beta

> 日期口径：官方日期 2026-10-16；tag 提交为 2026-10-11。

### 本版本亮点

- 设备同步（NikkiSync 协议 v1）整装发布：sync-integration 阶段 0–6 全部产出与联调后审查修复（依据：2.x 官方变更日志）
- NikkiSync 运行时内嵌，同步元数据解析能力补齐（opt-in，默认关闭）（依据：2.x 官方变更日志）
- 设置页导航整合：9 组 23 节精简为 8 组 17 节（依据：2.x 官方变更日志）
- 全屏预览支持滚轮 / 侧键 / 边缘热区翻页，键盘切换加防抖（依据：2.x 官方变更日志）

### 新增功能（14）

- **gallery**：新增多选与选择连线组件及钩子（`959dc9a5`）
- **renderer**：新增骨架屏组件族与液态玻璃外观设置（`358099dd`）
- **gallery**：缩略图分级加载与邻居预取优化（`792dfa04`）
- **renderer**：视觉体系 v3——新增通用组件库与设计令牌并接入页面（`de19c1d8`）
- **config**：pre-commit 钩子增加 typecheck 与增量测试检查（`8ba4c405`）
- **ipc**：新增收藏夹示例域并补齐 schema 与单测（`78900ce5`）
- **lint**：增加渲染层与 IPC handler 约定护栏（`580ebb12`）
- **debt**：新增技术债注册表与 CI 跟踪检查（`89887525`）
- **renderer**：新增液态玻璃视觉体系并接入三处玻璃件（`8c2da4fa`）
- **lint**：源文件 UTF-8 无 BOM 编码护栏与技术债登记（`614fa05b`）
- **renderer**：侧边栏导航接入流体滑块指示器并修复重排错位（`a685afde`）
- **resonance**：移植上游卡池心愿单（`25452520`）
- **resonance**：移植共鸣 suit_list 一键导入衣柜（`96a37c06`）
- **scripts**：打包前新增变更日志收口闸门（`3c1cd895`）

### Bug 修复（29）

- **fullscreen**：修正 Duplicates/RecycleBin 全屏与恢复一致性（`ab64c243`）
- **decryption**：相机参数滤镜 None 处理及 IPC 读守卫（`0cd73a62`）
- 修复图库非网格视图大量条目展示异常并升级至 2.5.1（`d654b9b3`）
- **editor**：重构图片预览与导出链路消除模糊（`9febec0f`）
- **fullscreen**：修复全屏预览过渡动画卡顿与掉帧（`042152ff`）
- **recycle**：修复永久删除误弹错误Toast及清空回收站残留（`a5d154ce`）
- **media**：删除媒体时同步清理关联缩略图档位与原生 LQ（`f2fe5e26`）
- **fullscreen**：修复全屏过渡换源卡顿并完善关闭登记（Phase 2）（`25400128`）
- 修复收藏切换与撤销对 IpcResponse 的错误解包（`90964963`）
- 用迭代极值工具替换大数据数组展开求值避免栈溢出（`9536114e`）
- **startup**：统一启动诊断日志路径并修复诊断包导出卡死（`ebb2044b`）
- **main**：ffmpeg/ffprobe 增加 PE 魔数预检与 spawn 错误诊断落盘（`62cc5ec4`）
- **deps**：升级 sharp 与 xmldom 修复高危漏洞并将 lockfile 切回官方源（`f201bd10`）
- **startup**：启动扫描、索引与场景分析阶段插入精细打点（`07aebceb`）
- **ffmpeg**：修复打包版视频缩略图缺失与 spawn EFTYPE 弹窗（`b8a806c1`）
- **thumbnail**：修复打包版缩略图加载慢（ETag 协商缓存与档位回退链）（`7c29cb51`）
- **gallery**：修复 VirtualImageGrid 栈溢出并补充回归测试（`b6ae15a0`）
- **share**：修复第三方平台 Ctrl+V 无法粘贴文件（`3e960466`）
- **share**：分享图标替换为 Lucide share-2 并加固触发器防压缩（`4f1edf05`）
- **thumbnail**：统一五视图缩略图源并修复半截写入/失败覆写/损坏误标与孤儿误删（`414dfd01`）
- **thumbnail**：按需生成结果回写数据库并修复缓存命中回填与视频封面裂图（`0cbb2c98`）
- **thumbnail**：补齐错误链终点与换源竞态防护并修正批量让位相关注释（`b190247c`）
- **scanner**：harden game path discovery and legacy repair（`0115db17`）
- **recycle-bin**：软删除改为纯 DB 标记并修复回收站语义（D1-D5）（`80d910a7`）
- **thumbnail**：生成守卫改媒体口径并定向失效 media:// 缓存（`137703f8`）
- **resonance-data**：同步上游 65bb3d8f 静态快照（游戏 2.10.1，77 卡池）（`47ad6568`）
- **resonance**：剔除两条已过期的 cn 区域覆盖（`b66871a3`）
- **resonance**：整妆基底判定改用 variantType（`1a12d54a`）
- **renderer**：任务终态进度浮窗延时 3 秒自动平滑关闭（`b9b777e9`）

### 性能优化（2）

- **thumbnail**：GamePlayPhotos 低清图引用自身并补启动重绑定（`61111229`）
- **renderer**：统一按需生成 Hook 并移除原图回退兜底（`084d3ef3`）

### 重构改进（1）

- **error**：主进程清偿裸 throw 为 AppError 家族并扩展 lint 护栏（`db7a2708`）

### 文档变更（22）

- 新增多选与全屏修复规划记录（`c21f4fee`）
- **plans**：记录本次变更审查与打包计划（`5c23ec1e`）
- 统一提交规范文档引用至 .qoder/rules/project-conventions.md（`139cb0a7`）
- **diagnosis**：新增打包版扫描闪退诊断计划与报告（`3f629d2d`）
- **plans**：新增视频缩略图 spawn EFTYPE 修复实施计划文档（`7f3a90ea`）
- **plans**：新增剪贴板分享 Ctrl+V 粘贴修复实施计划文档（`bbe6e651`）
- **debt**：登记 Electron 40 EOL 供应链通告债务并立案升级专项（`a715d404`）
- **plans**：新增缩略图持久化闭环与按需生成回填实施计划（`3d608a05`）
- **plans**：新增缩略图渐进加载与审查修复实施计划文档（`fbf6ecb0`）
- **cleanup**：归档已完成历史计划与一次性修复文档（`d31626fd`）
- **cleanup**：删除重复的发布说明与教程单文件副本（`9bca5c8a`）
- **i18n**：补齐 ARCHITECTURE.en.md 附录 C 双语同步（`2bd2ca5e`）
- **agents**：新增 shared 与 services 模块级 AGENTS.md 并更新索引（`fcbfea42`）
- **plans**：归档技能路径统一、precommit 对齐与技术债复核计划（`3574da6a`）
- 修正根目录文档失效描述并归档已完成计划（`5a0b0695`）
- **plans**：补审查轮的门禁、提交与打包实测结果（`4683f896`）
- **resonance**：登记上游 2.10.1 同步取证（`04f30bba`）
- **repo**：全仓 markdown 盘点订正与轮次快照标注（`35cf5d43`）
- **review**：逐条复核后订正实测值与引用块渲染缺陷（`e31c1230`）
- **plans**：登记 2.5.3 版本核验与重新打包执行计划及实测记录（`5180b82f`）
- **changelog**：将 Unreleased 条目并入 2.5.3 版本节并同步发布规范（`76d7feeb`）
- **plans**：登记变更日志收口执行计划与实测记录（`1fdd00a2`）

### 其他变更（17）

- i18n: 同步多选与全屏相关多语言文案（`73efb9a8`）
- **favorite**：新增收藏成功路径回归测试（`f279179d`）
- **ci**：audit 豁免清单迁移至 audit-ci.jsonc 并统一本地与 CI 审计（`af450247`）
- **main**：decryption-worker 接入构建产物与打包前检查（`72bb4527`）
- 新增 .zcodeignore 排除 ZCode 上下文索引（`51cb5d91`）
- release notes 按 tag 动态读取（`eda271b9`）
- **release**：发布 v2.5.2 并同步版本号、文档与变更日志（`e2ff6225`）
- **preview**：同步预览 mock 应用版本号至 2.5.2（`c3ac29f8`）
- **release**：发布 v2.5.3 并同步版本号、文档与变更日志（`c91a37ef`）
- **repo**：忽略 Mimosa 本地反馈产物（`e3d75f2e`）
- **scripts**：补齐未跟踪的构建工具链实现使 clone 后钩子可运行（`f2975693`）
- **typecheck**：npm run typecheck 覆盖 scripts/ 工具层类型检查（`aad93063`）
- **coverage**：发布流水线新增测试覆盖率门控 job（`ac517917`）
- **repo**：忽略本地临时 lint 报告与一次性诊断脚本（`e2104b8c`）
- **deps**：升级 Electron 41/Vitest 5/Vite 6 并收敛 Node 下限真源（`fd81fef3`）
- **e2e**：新增真实数据副本测量套件并回写两轮取证（`f5ec6055`）
- 项目源代码更新（`3b0b1c9f`）

## [2.5.3] - 2026-10-11

> tag：`NikkiGallery2.5.3`

> 版本依据：tag + 官方日期

> 日期口径：官方记 2026-10-01 首发、2026-10-11 重新打包；tag 与 2.5.1/2.5.2 同指 `bed034a`（2026-09-07）。

> 说明：与 2.5.1、2.5.2 指向同一提交（`bed034a`），无独立提交区间；按官方日志，追加条目随同版本安装包一并发布。

### 本版本亮点

- 共鸣录同步至游戏 2.10.1，卡池数据更新至 77 个（依据：2.x 官方变更日志）
- 共鸣录新增「卡池心愿单」，可为心仪卡池做标记（依据：2.x 官方变更日志）

> 提交明细：当前无新增条目。

## [2.5.2] - 2026-09-30

> tag：`NikkiGallery2.5.2`

> 版本依据：tag + 官方日期

> 日期口径：官方日期 2026-09-30；tag 与 2.5.1/2.5.3 同指 `bed034a`（2026-09-07）。

> 说明：与 2.5.1、2.5.3 指向同一提交（`bed034a`），无独立提交区间，仅重新打标/重新打包。

### 本版本亮点

- 图库新增骨架屏组件族，外观设置新增「液态玻璃」风格选项（依据：2.x 官方变更日志）
- 缩略图分级加载（低/中/高档位）与滚动邻居预取，长列表更流畅（依据：2.x 官方变更日志）

> 提交明细：当前无新增条目。

## [2.5.1] - 2026-09-08

> tag：`NikkiGallery2.5.1`

> 版本依据：tag + 官方日期

> 日期口径：官方日期 2026-09-08；tag 提交为 2026-09-07。

> 说明：`NikkiGallery2.5.2`、`NikkiGallery2.5.3` 与本版本同一提交。

### 本版本亮点

- 修复图库非网格视图在约 500 条时的展示异常，并补过滤后条目计数测试（依据：2.x 官方变更日志）

### Bug 修复（1）

- **ci**：补齐语言包缺失 key 并修复 lint 违规（`bed034ac`）

### 其他变更（1）

- 豁免新披露 dev 工具链漏洞并升级 actions 至 v5（`f990f23f`）

## [2.5.0] - 2026-09-06

> tag：`NikkiGallery2.5.0`

> 版本依据：tag + 官方日期

> 日期口径：官方日期 2026-09-06；主干对应提交 `3e20217`（2026-09-07，重建基线“同步 v2.5.0 完整项目源代码与发布文档”）。

> 说明：同名 `2.5.0` 与 `NikkiGallery2.3.6` 两个 tag 指向历史重写前的旧谱系提交 `47843c2`，其内容已并入 2.3.6 一节。

### 本版本亮点

- 「共鸣录」板块正式实装（仅离线，断网 100% 可用）：共鸣记录、我的衣橱、导入导出、个人统计（依据：2.x 官方变更日志）
- 数据层新增 5 张共鸣表（幂等迁移），9 个 IPC 通道全部经 zod schema 校验（依据：2.x 官方变更日志）

### 新增功能（1）

- **preview**：新增渲染层预览入口与 IPC mock 体系（`26f89f0a`）

### Bug 修复（2）

- **app**：heal pre-existing blank video thumbnails at startup（`dcab16c4`）
- **thumbnail**：修复 GamePlayPhotos 视频缩略图为空（`5f2c8c96`）

### 文档变更（2）

- **tutorial**：新增用户使用教程并纳入版本控制（`c4644456`）
- **tutorial**：入库单文件版教程并补充子模块导航文档（`c8585a01`）

### 其他变更（5）

- **config**：初始化项目基线代码（`a89d1e4c`）
- **docs**：清理已完成的一次性计划与冗余文档（`1269e566`）
- **release**：版本号定为 2.5.0 并清理旧截图（`a7278e33`）
- remove temp commit message files（`ea5a15be`）
- 同步 v2.5.0 完整项目源代码与发布文档（`3e202173`）

## [2.3.6] - 2026-08-27

> tag：`2.3.6`、`NikkiGallery2.3.6`

> 版本依据：tag（2.x 官方变更日志未收录此版本）

> 日期口径：tag 提交日期 2026-08-27；该提交不在 `main` 血缘上（历史重写前谱系），条目取自其自身祖先链，含初始提交。

> 说明：官方 2.x 日志从 2.3.5（2026-08-01）直接跳到 2.5.0（2026-09-06），未收录 2.3.6；本版本按 tag 与提交还原，可能是仅在内部分发的构建。

### 本版本亮点

- 扫描链路早期修复：X6Game 截图/视频归属图库、虚拟账号 UID 闸门、区域级错误边界降级（依据：`e7152221`、`dcc6f48d`、`e44a30ec`）
- 稳定性：GPU 渲染回退与崩溃自恢复、启动早期崩溃可观测性（依据：`9a728f24`、`1b47e73d`）

### 新增功能（11）

- add Storybook, perf harness, i18n sync and fixes（`19fff8f6`）
- **scanner**：新增存量数据重分类脚本与诊断测试（`55454db4`）
- 更新缩略图生成、媒体工作线程、路径分类器及国际化文案（`20dc60aa`）
- 添加相册扫描器实现及游戏目录发现模块更新（`3f46c0cf`）
- **scanner**：增强游戏目录发现多源兜底与隐藏遍历（`7ac66b66`）
- **db**：add editor_metadata column for embedded XMP（`26925356`）
- scanner diagnostics, permission and i18n sync（`d32776e6`）
- 全屏查看器修复、虚拟 UID 修正与共鸣记录页（`05a180d3`）
- **crash**：启动早期崩溃可观测性与用户友好诊断目录（`1b47e73d`）
- **gpu**：GPU 渲染回退与崩溃自恢复（`9a728f24`）
- **security**：路径安全校验与权限/杀软兼容（`c40a1d95`）

### Bug 修复（11）

- bump version to 2.3.6-beta and sync scanner/gallery fixes（`d85dfd9a`）
- **scanner**：修复 X6Game 截图/视频归属图库与存量数据重分类（`e7152221`）
- 恢复流程确认释放 worker 句柄并修复分页与存量问题（`1580455c`）
- **scanner**：支持 GamePlayPhotos 遍历豁免与三渠道目录发现（`55e8482e`）
- resolve scan-log i18n import for renderer build（`0ab56807`）
- **scanner**：restore soft-deleted game-tree media on rescan（`21ebd90a`）
- **scanner**：扫描链路加 UID 闸门阻断虚拟账号注册（`dcc6f48d`）
- **gallery**：区域级错误边界降级 VirtuosoGrid 栈溢出（`e44a30ec`）
- **gallery**：底部批量操作栏按钮文字截断自适应（`034388e0`）
- **native**：预检原生模块并随包 VC++ 运行库防静默崩溃（`1ba7611a`）
- **renderer**：修复 Masonry 重叠与批量操作文本截断（`320c4ead`）

### 重构改进（2）

- **scanner**：优化路径分类器与媒体类型定义，补充重构计划文档（`e187a14c`）
- **scanner**：unify GamePlayPhotos as sole scan root（`6b63c9e3`）

### 文档变更（1）

- 记录图库栈溢出/BatchActions/虚拟UID修复方案与债务清单（`eddcd5a8`）

### 其他变更（8）

- Initial commit: 完整项目源代码（`c2aa4044`）
- sync source, i18n, tests and docs（`8fe0e92c`）
- sync source, i18n, tests, docs and build config（`fac0fbc9`）
- i18n(renderer): 同步图库板块文案并补充类型声明（`55efe71e`）
- 项目源代码更新（`946ca1a3`）
- 忽略根目录 AI 审查产物 .review_*.txt（`b51df0a0`）
- 更新 eslint 配置与依赖锁定（`a76b1ae8`）
- 项目源代码更新（`47843c2a`）

## [2.3.5] - 2026-08-01

> 版本依据：2.x 官方变更日志

> 说明：本仓库历史自 2026-08-18 起（多次重写/导入），该版本无提交明细，条目取自 2.x 官方变更日志。

### 本版本亮点

- 自定义游戏目录配置与扫描失败可视化反馈，首次扫描显著提速（依据：2.x 官方变更日志）
- 新增打包前产物校验脚本、独立启动诊断日志（`userData/diag.log`）（依据：2.x 官方变更日志）
- 搜索索引加 `schema_hash` 校验，字段变更自动全量重建；数据库迁移改为版本号模式（依据：2.x 官方变更日志）
- 修复打包后图库空白、白屏、属性面板解析失败等阻塞级缺陷（依据：2.x 官方变更日志）

> 提交明细：本版本早于本仓库 Git 历史（经历多次重写/导入），无提交条目可列，上列亮点取自 2.x 官方变更日志。

## [2.3.0] - 2026-07-30

> 版本依据：2.x 官方变更日志

> 说明：无提交明细，条目取自 2.x 官方变更日志。

### 本版本亮点

- 媒体来源智能识别（game / launcher / cloud），图库可按来源过滤（依据：2.x 官方变更日志）
- 游戏目录自动定位增强（Steam 注册表 + libraryfolders.vdf、Epic 注册表、用户数据目录），新增全盘媒体签名扫描（依据：2.x 官方变更日志）
- 进程退出稳定性重构与界面性能优化（页面切换 FPS ≥ 55）（依据：2.x 官方变更日志）
- 诊断包一键导出、桌面快捷方式自动补建（依据：2.x 官方变更日志）

> 提交明细：本版本早于本仓库 Git 历史（经历多次重写/导入），无提交条目可列，上列亮点取自 2.x 官方变更日志。

## [2.2.0] - 2026-07-10

> 版本依据：2.x 官方变更日志

> 说明：无提交明细，条目取自 2.x 官方变更日志。

### 本版本亮点

- 分享系统重构：微信 / QQ / vivo 办公套件，四层回退检测链与三态 UI（依据：2.x 官方变更日志）
- 崩溃报告系统与双格式日志管理（文本 + JSONL，按日滚动，容量上限 5GB）（依据：2.x 官方变更日志）
- 数据管理工具箱：数据库手动备份、缓存管理、一键清除（依据：2.x 官方变更日志）
- 视频支持 HTTP Range 拖拽播放；原生依赖改 `asarUnpack` 解包（依据：2.x 官方变更日志）

> 提交明细：本版本早于本仓库 Git 历史（经历多次重写/导入），无提交条目可列，上列亮点取自 2.x 官方变更日志。

## [2.1.0] - 2026-06-15

> 版本依据：2.x 官方变更日志

> 说明：无提交明细，条目取自 2.x 官方变更日志。

### 本版本亮点

- 插件系统（pluggable-electron）：插件加载、权限校验、扩展点注册（依据：2.x 官方变更日志）
- 基于 FlexSearch 的全文搜索（依据：2.x 官方变更日志）
- 自动定时 + 手动备份，5 份 LRU 保留（依据：2.x 官方变更日志）
- 经 koffi 调用 `nuan5_decryption.dll` 解密游戏参数（依据：2.x 官方变更日志）

> 提交明细：本版本早于本仓库 Git 历史（经历多次重写/导入），无提交条目可列，上列亮点取自 2.x 官方变更日志。

## [2.0.0] - 2026-05-20

> 版本依据：2.x 官方变更日志

> 说明：无提交明细，条目取自 2.x 官方变更日志。

### 本版本亮点

- 视频处理（缩略图、裁剪、0.25x–4.0x 调速、格式转换、Live Photo 导出）与水印系统（依据：2.x 官方变更日志）
- 重复检测（SHA256 + pHash 双重）与 6 维度智能分组（依据：2.x 官方变更日志）
- 角色档案多账号隔离、12 语言国际化、主题系统、HSL 调色与滤镜预设（依据：2.x 官方变更日志）
- 架构升级为多进程（主进程 + 渲染进程 + utilityProcess 工作进程）（依据：2.x 官方变更日志）

> 提交明细：本版本早于本仓库 Git 历史（经历多次重写/导入），无提交条目可列，上列亮点取自 2.x 官方变更日志。

## [1.0.0] - 2026-03-01

> 版本依据：2.x 官方变更日志

> 说明：项目首个对外发布版本，当时产品名仍为 NikkiGallery；无提交明细，条目取自 2.x 官方变更日志。

### 本版本亮点

- NikkiGallery 相册管理应用核心功能落地（依据：2.x 官方变更日志）
- Steam / Epic / 默认路径 / 全盘签名多级游戏目录定位（依据：2.x 官方变更日志）
- 图片与视频扫描、缩略图索引（better-sqlite3 + sharp + ffmpeg）（依据：2.x 官方变更日志）
- Windows 11 Fluent Design 风格 UI（毛玻璃卡片 + 圆角 + 轻阴影）（依据：2.x 官方变更日志）

> 提交明细：本版本早于本仓库 Git 历史（经历多次重写/导入），无提交条目可列，上列亮点取自 2.x 官方变更日志。

## 附录 A：tag 与版本对照

| tag | 归一化版本 | 目标提交 | 提交日期 | 是否在 main 上 |
| --- | --- | --- | --- | --- |
| 2.3.6 | 2.3.6 | 47843c2 | 2026-08-27 | 否（历史重写前谱系） |
| NikkiGallery2.3.6 | 2.3.6 | 47843c2 | 2026-08-27 | 否（历史重写前谱系） |
| 2.5.0 | 2.5.0 | 47843c2 | 2026-08-27 | 否（历史重写前谱系） |
| NikkiGallery2.5.0 | 2.5.0 | 3e20217 | 2026-09-07 | 是 |
| NikkiGallery2.5.1 | 2.5.1 | bed034a | 2026-09-07 | 是 |
| NikkiGallery2.5.2 | 2.5.2 | bed034a | 2026-09-07 | 是 |
| NikkiGallery2.5.3 | 2.5.3 | bed034a | 2026-09-07 | 是 |
| NikkiGallery2.5.5-beta | 2.5.5-beta | 3b0b1c9 | 2026-10-11 | 是 |
| MeowStarMap2.5.5 | 2.5.5 | 530e9c0 | 2026-10-22 | 是 |
| MeowStarMap-2.5.6-beta | 2.5.6-beta | c45e3f4 | 2026-10-28 | 是 |
| MeowStarMap-Setup-2.5.6 | 2.5.6 | 2610d49 | 2026-11-01 | 是 |
| MeowStarMap2.5.7-Beta | 2.5.7 | 8e02afc | 2026-11-20 | 是 |
| 3.0.0-beta | 3.0.0-beta | d1bb16f | 2026-12-12 | 是（3.0.0 beta 打包点） |

## 附录 B：版本边界判定说明

1. **版本区间取法**：可回溯到提交的版本，收录“上一版本边界提交（不含）到本版本边界提交（含）”之间、`main` 可达且非合并的全部提交；合并提交不单列，其改动已随被合并提交计入。`3.0.0-beta` 例外——它同时满足“重构起点 `d5211dd5` 之后”和“提交日期 ≥ 2026-12-03（重构启动日）”两个条件，因此 `d5211dd5` 之前、但随 #21 一并进入主干的 2.5.7 期提交不会误算进 3.0.x，剩余提交全部归 `2.5.7`。两者合计 380 条，与 `2610d490..main` 的总量守恒。
2. **开发线与主干并行**：2026-11-24～12-02 有一批 2.5.7 收口提交走在开发线，直到 #21（3.0 重组）才进入 `main`，因此在 `main` 上“出现时间”与“提交日期”不一致；本文件按提交内容与日期归属到 `2.5.7`，并在该版本说明中注明，避免把 installer 兼容层、三代目录识别等 2.5.7 期工作错记到 3.0.0-beta。
3. **日期口径**：优先采信 2.x 官方变更日志的发布日期（正式对外发布时间），tag 提交日期作为二次证据保留在“版本依据”里；只有 tag、无官方日期的版本（2.3.6）用 tag 提交日期。
4. **历史重写**：`main` 初始提交为 `a89d1e4c`（2026-09-04）。此前另有一次重写，`2.3.6` 的三个 tag 停在重写前孤立谱系 `47843c2`（33 条提交，不在 `main` 血缘上）；为不丢已发布版本，2.3.6 按该谱系自身祖先链还原。
5. **无 tag 版本**：`2.5.7` 与 `3.0.0-beta` 都没有正式 tag，边界由 `chore(release)` 提交与 package.json 版本真源确定，取证过程见 `facts.md`（`fc48881d` → 2.5.7；`177092be` + `d5211dd5` → 3.0 架构落地）。
6. **3.0.0 beta 打包点**：项目口径为“当前对外最新版本是 3.0.0 beta，打包点取主干末端 `d1bb16f`（2026-12-12）”；该点已补打注释 tag `3.0.0-beta` 作为打包凭证（此前仓库内无 `3.0.0*` tag）。以此提交为界：`d1bb16f` 及以前的 101 条归 `3.0.0-beta`，`d1bb16f..main` 的新提交归 `3.0.0`（当前 0 条；仅改动本文件的日志维护提交不计入，避免自引用）。
7. **同提交多 tag**：`NikkiGallery2.5.1/2.5.2/2.5.3` 同指 `bed034a`，条目只在可回溯区间的 2.5.1 展开，2.5.2/2.5.3 保留版本位并取官方日志条目；`2.3.6`、`2.5.0`、`NikkiGallery2.3.6` 三个 tag 同指 `47843c2`。
8. **2.5.4 未发布**：官方日志明确“`2.5.4` 未对外发布，版本号由 `2.5.3` 直接跳至 `2.5.5`（先 beta 后转正）”；`git tag -l '2.5.4*'` 亦为空，故本文件不设 2.5.4 段。
9. **2.3.6 未收录**：官方 2.x 日志从 2.3.5 直接到 2.5.0，未收录 2.3.6；本版本按 tag 还原并单独标注。
10. **产品更名**：1.0.0–2.3.x 为 NikkiGallery，2.5.x 起逐步改用「喵星图 / MeowStarMap」（安装包名 `NikkiGallery-Setup-*` → `MeowStarMap-Setup-*`），3.0 统一为喵星图。
11. **非主干分支**：`pr-21`、`pr-22`、`fix/docs-and-pr28`、`backup/*`、`feature/android-port` 上未合入 `main` 的提交不纳入本日志。
12. **破坏性变更**：主干历史中无 `!:` 标记或 `BREAKING CHANGE` 脚注的提交；3.0 的破坏性变化属架构级替换，集中在附录 C 说明。

## 附录 C：2.x → 3.0 升级与兼容性

以下内容依据 README / AGENTS.md / docs 与 2.x 官方变更日志整理，用于 2.x 用户升级时对照。当前对外最新包为 **3.0.0 beta**（打包点 `d1bb16f` · 2026-12-12），打包之后的改动归 3.0.0。

### 数据与账号

- 2.x 图库数据采用**加法式原地迁移**，不做破坏性重建；启动时自动合并旧版 wxnn-photo-manager 数据（打包态默认开启，开发态需 `MSM_LEGACY_IMPORT=1`）。
- 安装器支持识别三代安装目录（空白目录、manifest 匹配、注册表旧安装）并清理旧代残留，升级时优先落在新代目录。
- 支持旧版 SQLite WAL 数据迁移；数据库迁移为版本号模式，旧库自动回填并保持向后兼容。

### 安装与更新

- 安装器换代：2.x 早期用 electron-builder（NSIS），2.5.7 起随包发行自研 **Tauri v2 单文件安装器**，3.0 沿用并补全失败页与卸载向导。
- 更新源：2.x 末期引入 **AtomGit / GitHub 双源（默认 AtomGit）**；3.0 提供自托管更新源与插件市场。更新包做 sha512 校验。
- 签名：构建期自签名 Authenticode，安装器内嵌并导入根证书，用于校验更新包；缺失证书会产出未签名包，设置 `MSM_SIGN_REQUIRED=1` 时直接失败。

### 架构与插件兼容性

- 3.0 是架构级重写：插件从 2.x 的 pluggable-electron 扩展点改为**注册制插件平台**（manifest `.strict()` 校验、`contract:call` 单一 IPC 通道 + zod 契约），2.x 插件不能直接在 3.0 加载。
- 内核能力收缩：分享、备份/同步、共鸣等改由插件实现；插件联网须走主进程 `net:request`，读图库须走 `ctx.library`。
- 管理后台从本仓库拆分到独立私有仓库（`MeowStarMap-Admin`），客户端与安装器的匿名统计上报接口保留。

### 隐私与回退

- 照片与图库数据始终只保存在本机；唯一离机的是匿名日志与统计（客户端日活、安装器安装/卸载/安装异常计数，不含账号与图片内容）。
- 设 `MSM_TELEMETRY_DISABLED=1` 可关闭匿名统计。
- 2.x 已停止维护：`legacy/` 只读冻结，仅作迁移参考，3.0 稳定后整体删除；2.x 文档（含原 2.x 变更日志）已于 2026-12 删除，其内容由本文件承接并标注来源。

