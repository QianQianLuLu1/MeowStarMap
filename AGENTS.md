# AGENTS.md

仓库级 Agent 指引：开始任何任务前先读本文件，再按任务读对应文档。`meow-star-map/` 暂无嵌套 AGENTS.md；后续如新增，子目录规则优先。与用户当次指令冲突时以用户指令为准。修改项目结构、脚本或公共约定时，同步更新本文件。

> 本文档由贡献者@Utaoki-henji根据开发进度随时更新，具备完整的可靠性

## 0. 先读什么

- 任何任务：本文件 + `docs/DEVELOPMENT.md`（架构、命令、材质/主题、埋点）。
- 插件相关：`docs/PLUGIN-DEVELOPMENT.md` + `meow-star-map/plugins/hello-plugin/`（renderer 示例）+ `meow-star-map/plugins/nikki-photostudio-plugin/`（hybrid 参考实现）。
- 管理后台：独立私有仓库 `MeowStarMap-Admin`（不在本仓库）。
- 安装器：`meow-star-map/installer/README.md`。

## 1. 硬性规则

- 与用户沟通用中文，简洁直接；不写无关注释，不主动创建计划/分析文档。
- 只在被明确要求时提交，绝不主动 push / 合并 / 发布：
  - 「提交」= 在 `dev` 分支 commit，不推送；
  - 「提交推送」= dev commit + 快进 `main` + push 两端。
- **禁止强推主仓库**：任何 agent 不得对上游主仓库（`QianQianLuLu1/MeowStarMap`）的 `main` 分支执行 force push、`--force-with-lease`、`git reset --hard` 后推送等任何历史改写操作，也不得建议或代为执行。**自己的 fork（`Utaoki-henji/*`）不受此限**：需要整理 fork 历史时可按用户明确指示强推 fork 分支，但不得借此影响上游。上游历史确需修正时，只能提出 revert、新提交或正常合并方案，由架构开发者决定并明确授权后才可操作。
- `legacy/` 是 2.x 冻结参考（**2.x 已结束维护**），**只读**，3.0 稳定后整体删除；不要修改。其 2.x 文档（README / ARCHITECTURE / DEVELOPMENT / CHANGELOG / docs / 模块级 AGENTS.md / 示例与安装器 README）已于 2026-12 全部删除，仓库内不再保留副本；目录内只剩代码、配置与非文档资源（`legacy/resources/nikkisync/pc/` 的上游法律文本除外）。
- **宿主架构只读**：除架构开发者本人（@Utaoki-henji）外，其他人 / AI 禁止直接修改客户端宿主架构代码（`meow-star-map/src/main`、`src/preload`、`src/renderer` Shell、`src/shared` 的契约 / 插件内核 / 插件 SDK / 主题注册表，以及 `plugins-builtin/core-ui` 内置 UI）。新功能一律按 `docs/PLUGIN-DEVELOPMENT.md` 以插件形式实现（参考 `plugins/hello-plugin`）；确需宿主改动（新增插槽、契约、内核能力等）时，先向@Utaoki-henji提 issue 说明动机与方案，由@Utaoki-henji本人进行实现。
- 分享、备份/同步、共鸣一律按插件实现，不进入宿主核心；所需插件面扩展（hybrid/主进程插件、权限契约）先按上一条提 issue。
- 插件联网必须走主进程 `net:request`，不得放开渲染层 CSP 或让插件直连外网；域名授权、密钥与卸载清理由宿主负责。
- 本机 AI 统一走宿主入口：插件在 manifest 声明 `ai.tasks` 与 `permissions: ["ai.infer"]`，通过 `ctx.ai` 调用；不得在插件包内携带模型权重或推理引擎（门禁拦截），模型由用户在「设置 → AI 模型」下载/选择。
- 插件读取媒体库必须走宿主 `ctx.library`（声明 `library.read`），不得直接打开 SQLite、读取数据库文件或自行扫描图库目录；插件私有文件读写走 `ctx.files`（声明 `files.read` / `files.write`），写入不得越出宿主分配的插件目录。
- 菜单树由宿主解析：插件只声明页面 `menu` 元数据（parent/label/order/hidden），不得在 UI 插件里写死整棵侧边栏；旧 `sidebar.entry` 仅作兼容。
- 工具型插件的 UI 用 `media.actions` + `ui.openOverlay` 接入，不占菜单、不得注入 DOM 伪造入口；需要嵌进宿主页面时用 `page.widget`（声明插槽并指定 `pageId`）；参数在 manifest `settings` 中声明设置项（宿主内置 UI 统一渲染，旧 `settings.section` 自绘界面已弃用并由宿主接管覆盖；禁止声明浮窗/自实现更新检查/主题材质设置），值存 `storage` 的 `settings` 键。
- hybrid / main-process 后台代码只提供 `activate/deactivate` 入口，能力一律经宿主注入的 `ctx`（`handlers` / `events` / `task` / `net.serve()` / `storage` 等）暴露；不得自行 spawn 常驻进程或直接监听端口，job/scheduled/service 三类进程由宿主统一管理。
- `docs/plans/` 是本机进度文件（已被 `.git/info/exclude` 排除，当前不存在），不要纳入 git，如涉及多人接力，请先要求用户与其他贡献者进行沟通交接后再纳入git，并在任务完成后及时提醒用户从git中删除，仅保留历史提交记录作为快照。
- 验证、测试等非开发产生的脚本与文件禁止纳入 git。
- 不提交密钥与本地文件：`.env*`（`.env.example` 除外）、`release/`、`out/`、`*.zip`、SQLite 数据库。
- 发布签名私钥不入库：Authenticode 证书 `meowstarmap-codesign.pfx`、密码与指纹只在本机 `%USERPROFILE%\.msm-signing/`，或打包时用 `MSM_SIGN_PFX` / `CSC_LINK` + `MSM_SIGN_PFX_PASSWORD` / `CSC_KEY_PASSWORD` 提供；仓库只保留签名脚本 `meow-star-map/scripts/windows-signing.mjs` 和公钥根证书 `meow-star-map/installer/src-tauri/trust/root.cer`（须与私钥证书对应，安装器用它校验更新包）。缺证书会产出未签名包，设置 `MSM_SIGN_REQUIRED=1` 时直接失败。
- 先修根因，不用 `--no-verify`、不绕过门禁；类型/测试/格式坏了就修。
- **插件打包/签名前强制门禁**：所有插件（含内置插件）在打包、签名或发布 zip 前，必须先在 `MeowStarMap-Gates` 通过门禁审查，且审查范围必须同时包含宿主与目标插件：先跑 `npm run gate:framework`（宿主/框架完整校验，含核心路径授权与文档链接），再跑 `npm run gate -- plugin -- --plugin <插件目录>`（目标插件）；`gate:all` 默认只含 `hello-plugin` 示例，不能替代对目标插件的插件门禁。任一未通过不得打包、签名或交付插件包。
- 提交信息用 Conventional Commits：`feat(client|installer|telemetry)`、`fix`、`refactor`、`docs`、`chore`。
- `pre-commit` 默认调用同级 `MeowStarMap-Gates`（`docs:links` + `verify:staged`）；只有架构开发者邮箱可自动直通，其他贡献者缺门禁仓或缺依赖一律阻断。
- 命名：只修正项目名引用（喵星图 / MeowStarMap）；契约字段、通道名、第三方名称与历史文档保持原样，避免全仓改名。

## 2. 仓库地图

- `meow-star-map/`：客户端，Electron 41 + React 19 + TypeScript + electron-vite + better-sqlite3 + sharp + zod + Tailwind。
  - `src/main/` 主进程：`logging/` 日志、`telemetry/` 埋点、数据库、扫描、媒体、更新、插件宿主；
  - `src/preload/` 桥；`src/renderer/` Shell + 内置 UI；
  - `src/shared/` 契约（zod）、插件内核、插件 SDK、主题注册表；
  - `plugins-builtin/` 内置插件；`plugins/hello-plugin/` renderer 示例、`plugins/custom-update-source/` 更新源外部插件、`plugins/plugin-market/` 插件市场外部插件、`plugins/host-doctor/` 宿主检查外部插件、`plugins/nikki-decoder-plugin/` 离线解码插件（源码工程，已内置随包发行、不可卸载，`callOther` 参考）、`plugins/nikki-photostudio-plugin/` 大喵相机工坊（图库入口：照片工坊 = 拼图 + 信息卡/水印 + 模板推荐；视频工坊 = 视频模板逐帧合成）、`plugins/nikki-map-plugin/` 足迹地图（游戏坐标渲染）、`plugins/nikki-report-plugin/` 年度/月度报告；
  - `installer/` 自研 Tauri v2 安装器（独立构建）。
- `meow-star-map-admin/`：已拆分至独立私有仓库 `MeowStarMap-Admin`，本仓库不再包含。
- `docs/DEVELOPMENT.md`：架构、材质/主题、埋点、全部脚本与 Vite 命令的集中说明。
- `docs/PLUGIN-DEVELOPMENT.md`：插件包格式、构建、运行时 API。
- `legacy/`：旧项目全量代码，只读。

## 3. 常用命令

逐条说明集中在 `docs/DEVELOPMENT.md` 的「脚本与 Vite 命令」，这里只列入口。

```bash
# 客户端（meow-star-map/）
npm run dev / build / preview        # electron-vite：main/preload/renderer
npm run icons:build / icons:check    # 应用图标真源 resources/icons/icon-master.png → 全端派生资源与一致性校验
npm run rebuild:electron             # 首次安装或升级 Electron 后重建原生模块
npm run dist:win                     # 发布包；需先设 MSM_TELEMETRY_URL
npm run test / typecheck / lint

# 安装器（meow-star-map/installer）
npm run dev / build / dev:web / build:web
cd src-tauri && cargo test && cargo fmt --check
```

## 4. 验证矩阵（完成对应改动前执行）

| 改动范围 | 必跑 |
| --- | --- |
| 客户端 | `npm run typecheck`、`npm run lint`、`npm test` |
| 安装器 Rust / 前端 | `cargo test`、`cargo fmt --check`（前端跑 build 验证） |
| 插件 / 示例 | 客户端全量检查 + 示例 `npm run build`；sync 参考插件另跑 `npm run typecheck` 与 `npm run smoke`；清单由 `manifest.test.ts` 校验 |
| UI 改动 | 尽量实际启动应用验证；无法验证要明确说明 |

## 5. 客户端架构约定

- 三进程：main / preload / renderer。所有 IPC 走单一通道 `contract:call` + `src/shared/contracts` 的 zod 契约；不要新增旁路通道。
- 插件注册制：只有安装进 `userData/plugins/registry.json` 的插件会加载，不做目录扫描；manifest `.strict()`，第三方仅允许 `kind: extension`，`type` 可为 `renderer`、`hybrid` 或 `main-process`（后两者必须提供 `background` 入口）。内置插件（默认 UI 与解码器）由宿主静态装配，不可安装同名包、不可禁用/卸载。开发环境（未打包运行）启动时会把本仓库 `plugins/` 下已具备构建产物的扩展插件自动同步安装进 dev userData 并注册（跳过 `hello-plugin` 示例、`com.example.*` 与内置插件，详见 `docs/DEVELOPMENT.md`），示例插件按需手动安装。
- 插件构建：产物 IIFE、全局名 `MSM_PLUGIN`、入口导出 `activate(ctx)`；React / jsx-runtime 由宿主 `MSM_HOST` 注入，不得打进包；页面/视图 id 不得使用 `core:` 前缀；`gallery.view` / `page.widget` 等贡献需在 manifest `slots` 声明；`activate` 只做轻量注册（20s 健康窗口）。
- 样式只用语义令牌（`text-ink` / `bg-surface` / `border-line` 等），必须同时兼容日间与夜间主题；日间玻璃保持亮色，深色玻璃只属于夜间主题。硬编码颜色会直接破坏主题。
- 内置 UI 与 Shell 的动效由 `plugins-builtin/core-ui/motion/` 和 `src/renderer/src/theme/motion.css` 管理。保留扩展自绘边界，详见[交互动效指南](docs/UI-MOTION.md)。
- 日志：主进程统一 `LogEntry`（time/level/scope/event/message/data）写入 `{userData}/logs/main.log`（JSON Lines）。埋点只由观察者从白名单日志事件（当前 `app.launch`）抽取，经有界队列后台发送；失败只记日志，不阻塞启动。
- 埋点边界：上报入口不鉴权；服务端有界队列（202 / 429 / 413、`INSERT IGNORE` 幂等、关停前排空队列）。端点必须构建期注入 `MSM_TELEMETRY_URL`（客户端 `electron.vite.config.ts`，安装器 `option_env!` + `build.rs`）。安装异常 payload 必带 `installDir`、错误摘要与日志末行，不做路径脱敏。
- 项目定位：**喵星图 3.0** —— 全新架构、全新 UI 交互、能力更强；2.x 维护已结束，3.0 是正常的大版本升级而非续作。上游作者 QianLu，改 About/文档时不要突出核心贡献者 henji。

## 6. 管理后台（独立仓库）

- 管理后台与插件平台已拆分至独立私有仓库 `MeowStarMap-Admin`，本仓库不再包含其代码、命令与接口约定；相关规则见该仓库 README。

## 7. 安装器约定

- Tauri v2（Rust）+ React/Vite：`npm run dev` 自动执行 `dev:web`（Vite 1420）；`npm run build` 先执行 `build:web`。
- 埋点任何失败都不能影响安装结果；用户取消不计为安装异常；托管卸载只由真正完成删除的子进程上报一次。
- 修改 Rust 后跑 `cargo test` 与 `cargo fmt --check`。
- 快捷方式必须写入 `IconLocation="<exe>,0"` 与 `System.AppUserModel.ID=com.qianlu.meow-star-map`，与客户端 `app.setAppUserModelId` 保持一致；卸载项 `DisplayIcon` 指向主程序图标索引 0。图标真源与派生规则见 `docs/DEVELOPMENT.md`。

## 8. 文档与提交

- 公共 API、命令、架构变化必须同步文档：`docs/DEVELOPMENT.md`（命令与架构集中处）、相关 README（保持精炼，只加入口/链接）、`docs/PLUGIN-DEVELOPMENT.md`（插件面变化）。
- 注释只写「为什么」，不写手册式长段落；能靠命名表达的不写注释。
- 提交前跑完第 4 节对应验证；提交只包含本次任务相关文件，避免把无关改动混进来；未经要求不 push。
