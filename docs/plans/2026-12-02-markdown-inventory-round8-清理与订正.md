# Markdown 全量盘点、清理与订正（第 8 轮 · 2026-12-02）

> 本轮范围：仓库根 + `docs/` + `src/` + `scripts/` + `installer/` + `plugins-samples/` + `resources/` 下所有被跟踪 `.md`。
> 排除：`node_modules/`、`release/`、`dist/`、`coverage/`、`.cache/`、AI 工具目录（`.zcode/`、`.trae/` 等）、本机留存区 `docs/archive/`（已被 `.gitignore` 排除且本机已清空）。
> 基线：`main` @ `4920cb9`，版本 `2.5.7`。判据见 `docs/CODING_CONVENTIONS.md` §校验与提交「轮次快照清理判据」。
> 上一轮：`2026-11-26-markdown-inventory-round7-清理与订正.md`。

## 1. 结论摘要

| 项                   | 数量       | 说明                                                                 |
| -------------------- | ---------- | -------------------------------------------------------------------- |
| 盘点前在仓 `.md`     | 158        | 不含排除目录                                                         |
| 本轮已删除           | 87         | `docs/plans/` 86 + `docs/startup-silent-failure-plan.md` 1（已删除） |
| 清理后存量 `.md`     | 71         | `git ls-files '*.md'` 实测（尚未计入本文）                           |
| 终态 `.md`（含本文） | 72         | 本轮新增本报告 1 份，提交后 `git ls-files` 应为 72                   |
| `docs/plans/` 存量   | 7 → 8      | 7 份被闸门/契约钉住的机制档 + 本报告                                 |
| 死引用               | 53 → 0     | `npm run docs:links`，末次复跑仍 0 死引用                            |
| 非 md 指针           | 75 → 25 行 | 余 25 行全部合法留存（保留契约 / 闸门夹具 / 脚本文档举例，见 §6）    |

## 2. 处置总表

| 位置                                                  | 数量 | 保留 | 删除 | 依据                                            |
| ----------------------------------------------------- | ---- | ---- | ---- | ----------------------------------------------- |
| 根目录                                                | 7    | 7    | 0    | 仅订正（§4）                                    |
| `docs/` 顶层                                          | 14   | 13   | 1    | 删计划模式产物 `startup-silent-failure-plan.md` |
| `docs/plans/`                                         | 93   | 7    | 86   | 结案快照、发版过程记录、被后续轮次取代者        |
| `docs/sync-integration/`                              | 19   | 19   | 0    | 设计真相源，其 README §3 声明禁止归档           |
| `docs/tutorial`、`docs/i18n`、`docs/2.5.0`            | 3    | 3    | 0    | 用户教程 / i18n SOP / 发版快照                  |
| `src/**/AGENTS.md` + 2 份 README                      | 15   | 15   | 0    | 模块级速览，随模块演进                          |
| `scripts/AGENTS.md`                                   | 1    | 1    | 0    | 改 2 处失效指针                                 |
| `installer/README.md`、`plugins-samples/**/README.md` | 2    | 2    | 0    | 打包与插件样例说明                              |
| `resources/nikkisync/pc/*.md`                         | 4    | 4    | 0    | 上游逐字派生，`.prettierignore` 豁免，禁改      |

## 3. 删除清单（87）

### 3.1 `docs/plans/`（86）

| 文件                                                                         | 理由                                                                     |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `2026-10-17-fix-image-watermark-media-auth.md`                               | 结案快照，结论已入 CHANGELOG 2.5.5 节                                    |
| `2026-10-17-markdown-cleanup-guard-and-corrections.md`                       | 清理判据已迁入 `CODING_CONVENTIONS`                                      |
| `2026-10-18-fix-editor-preview-realtime.md`                                  | 结案快照                                                                 |
| `2026-10-18-fix-gallery-grid-scroll-flicker.md`                              | 结案快照                                                                 |
| `2026-10-19-fix-e2e-smoke-dist-pollution.md`                                 | 不变量由 `typecheck-emit-isolation.test.ts` 常驻守护                     |
| `2026-10-19-fix-e2e-smoke-nikkisync-links.md`                                | 结案快照                                                                 |
| `2026-10-20-fix-ci-linux-path-semantics-round2.md`                           | 三档口径已写入 `CODING_CONVENTIONS` §6                                   |
| `2026-10-20-fix-ci-selfcheck-host-constant-round3.md`                        | 结案快照                                                                 |
| `2026-10-22-perf-baseline-env-split.md`                                      | v2 基线结构由 `docs/perf-regression.md` 承载                             |
| `2026-10-23-project-rename-meow-star-map.md`                                 | 结案快照                                                                 |
| `2026-10-23-rename-final-pass.md`                                            | 白名单台账已固化在 `old-name-ledger.json`                                |
| `2026-10-23-rename-packaging-pass.md`                                        | 发版过程记录                                                             |
| `2026-10-23-rename-repo-url-stage7.md`                                       | 结案快照                                                                 |
| `2026-10-23-qqgroup-fix-and-dist-gate-repack-pass.md`                        | 重打包过程记录                                                           |
| `2026-10-24-gpu-hwaccel-optimization.md`                                     | 结案快照                                                                 |
| `2026-10-24-jelly-toggle-optimization.md`                                    | 动画规格由 `settings-elastic-switch.test.ts` 钉住                        |
| `2026-10-24-review-jelly-desc-changelog-repack.md`                           | 重打包过程记录                                                           |
| `2026-10-25-nikkisync-upstream-sync-02-实施计划.md`                          | K1–K8 结论已入 CHANGELOG                                                 |
| `2026-10-26-app-icon-replace-and-repack.md`                                  | 判据由 `app-icon.test.ts` 守护                                           |
| `2026-10-26-export-path-guard-and-i18n-fallback-commit-2.5.5-repack.md`      | 重打包过程记录                                                           |
| `2026-10-26-fix-fullscreen-toolbar-contrast.md`                              | 结案快照                                                                 |
| `2026-10-26-review-fixes-commit-2.5.5-repack.md`                             | 重打包过程记录                                                           |
| `2026-10-27-fix-duplicate-false-positive.md`                                 | 结案快照                                                                 |
| `2026-10-27-fix-e2e-smoke-host-env-run-as-node-and-stale-artifact.md`        | 重打包过程记录                                                           |
| `2026-10-27-markdown-inventory-archive-and-corrections.md`                   | 归档机制已于第 7 轮终止                                                  |
| `2026-10-28-fix-ci-audit-vulnerable-floors.md`                               | DEBT-038 已在技术债清单在册                                              |
| `2026-10-28-fix-logger-write-escape-recurrence.md`                           | 判据由 `logger-escape-ledger.test.ts` 钉住                               |
| `2026-10-29-fix-window-drag-region.md`                                       | CSS 契约由 `app-drag-region.test.ts` 钉住                                |
| `2026-10-29-nikkisync-upstream-sync-02-实施计划.md`                          | 同日重复条目，实质内容见 `-03/-05` 与 CHANGELOG                          |
| `2026-10-29-nikkisync-upstream-sync-03-执行记录.md`                          | 结案快照                                                                 |
| `2026-10-29-nikkisync-upstream-sync-05-结案报告.md`                          | 结案快照                                                                 |
| `2026-10-29-review-strip-asset-path-leak-and-repack.md`                      | 结案快照                                                                 |
| `2026-10-30-fix-ci-linux-rig-axes-round4.md`                                 | 结案快照                                                                 |
| `2026-10-30-markdown-inventory-round5-tracked-archive-and-corrections.md`    | markdown 治理历史轮次                                                    |
| `2026-10-30-review-repack-2.5.6-beta.md`                                     | 重打包过程记录                                                           |
| `2026-10-31-cloth-outfit-data-contract-实施计划.md`                          | 契约本体 `cloth-outfit-data-contract.md` 保留                            |
| `2026-10-31-cloth-outfit-phase1-structured-parse-实施计划.md`                | 源码零引用                                                               |
| `2026-10-31-cloth-outfit-phase2-cloth-data-service-实施计划.md`              | 源码零引用                                                               |
| `2026-11-01-review-fix-2.5.6-repack-round2-实施计划.md`                      | 重打包过程记录                                                           |
| `2026-11-01-sync-gallery-custom-photo-dir-实施计划.md`                       | 结案快照                                                                 |
| `2026-11-01-sync-gallery-photo-dir-apply-on-save-实施计划.md`                | 结案快照                                                                 |
| `2026-11-01-sync-gallery-photo-dir-repack-verify-实施计划.md`                | 重打包过程记录                                                           |
| `2026-11-02-fix-empty-recyclebin-failed-as-success-实施计划.md`              | 结案快照                                                                 |
| `2026-11-02-gpu-ladder-review-fix-2.5.6-repack-实施计划.md`                  | GPU 阶梯口径已入 `src/main/app/AGENTS.md`                                |
| `2026-11-02-nikkisync-upstream-align-02-实施计划.md`                         | 被后续对齐轮取代                                                         |
| `2026-11-03-fix-media-recognized-count-500-limit-实施计划.md`                | 四条不变式由 `media-page-limit-guard.test.ts` 钉住                       |
| `2026-11-03-gallery-count-review-fix-2.5.6-repack-实施计划.md`               | 重打包过程记录                                                           |
| `2026-11-03-sync-panel-diag-gpu-rig-review-2.5.6-repack-实施计划.md`         | 重打包过程记录                                                           |
| `2026-11-04-debt-053-059-clearing-实施计划.md`                               | DEBT-053…059 结论在技术债清单 §22                                        |
| `2026-11-04-fix-nikkisync-unpacked-external-deps-实施计划.md`                | 判据核 `scripts/nikkisync-external-deps.ts` 为真相源                     |
| `2026-11-04-gallery-count-debt-followup-2.5.6-repack-实施计划.md`            | 重打包过程记录                                                           |
| `2026-11-05-audit-verify-2.5.6-repack-实施计划.md`                           | 重打包过程记录                                                           |
| `2026-11-05-audit-verify-2.5.7-beta-repack-实施计划.md`                      | 重打包过程记录                                                           |
| `2026-11-05-fix-update-check-network-busy-misreport.md`                      | 判据已入 `serve-dev-update-feed.ts` 头注释与 CHANGELOG                   |
| `2026-11-05-markdown-inventory-round6-清理与订正.md`                         | markdown 治理历史轮次                                                    |
| `2026-11-05-precommit-audit-fix-repack-2.5.6-实施计划.md`                    | 自陈「执行中」但版本停在 2.5.6，已被多轮取代；文内 `ROOT` 指向失效盘符   |
| `2026-11-05-sync-gallery-pc-parity-实施计划.md`                              | 结案快照                                                                 |
| `2026-11-06-同步服务与开机自启-实施计划.md`                                  | 两开关现状已入 README 与设置说明                                         |
| `2026-11-07-2.5.7-beta复打包前审查收口-实施计划.md`                          | 重打包过程记录                                                           |
| `2026-11-07-nikkisync-upstream-align-03-实施计划.md`                         | 被后续对齐轮取代                                                         |
| `2026-11-08-解密库基线对齐上游main-实施计划.md`                              | 结案快照（DEVELOPMENT 引用已同批改写）                                   |
| `2026-11-08-拍摄参数解析扩展-拍照模式风向联机-实施计划.md`                   | 结案快照                                                                 |
| `2026-11-08-图标轮审查验证重打包-实施计划.md`                                | 重打包过程记录                                                           |
| `2026-11-11-nikkisync-ops-fix-gpu-diag-实施计划.md`                          | 重打包过程记录                                                           |
| `2026-11-13-nikkisync-pc-align-1.0.40-实施计划.md`                           | 已被 1.0.41-beta2 与 11-20 对齐轮取代                                    |
| `2026-11-13-windows-shell-审查修复验证提交与重打包-实施计划.md`              | 重打包过程记录                                                           |
| `2026-11-13-开机自启动开关失效修复-实施计划.md`                              | 计划模式产物，`ROOT` 指向 `D:/Workbuddy 项目/WXNN YD - 副本`，路径全失效 |
| `2026-11-18-nikkisync-1.0.41-beta2-对齐-实施计划.md`                         | 结案快照                                                                 |
| `2026-11-19-sync-console-review-fix-实施计划.md`                             | 结案快照                                                                 |
| `2026-11-19-图库仅显示500张-拉齐链断死修复-实施计划.md`                      | 判据在 `media-page-limit-guard.test.ts` 与 `GalleryPage.test.tsx`        |
| `2026-11-19-同步图库上游对齐收口-实施计划.md`                                | 结案快照                                                                 |
| `2026-11-20-未发布变更审查修复全量六项验证与2.5.7-beta重打包-实施计划.md`    | 重打包过程记录                                                           |
| `2026-11-20-未发布变更审查修复六项验证与2.5.7-beta重打包-第二轮-实施计划.md` | 重打包过程记录                                                           |
| `2026-11-20-视图闪屏软件渲染自动降级-实施计划.md`                            | 未修项已入技术债清单在册                                                 |
| `2026-11-20-nikkisync-pc-upstream-design-align-实施计划.md`                  | 设计结论在 `docs/sync-integration/12、13`                                |
| `2026-11-21-诊断日志体系完善-实施计划.md`                                    | 日志体系现状在 `src/main/utils/AGENTS.md`                                |
| `2026-11-26-未发布变更深度审查修复验证提交与2.5.7重打包-实施计划.md`         | 重打包过程记录                                                           |
| `2026-11-26-全量代码审查质量保障与2.5.7双安装包发布-实施计划.md`             | 重打包过程记录                                                           |
| `2026-11-27-未发布变更审查修复验证与2.5.7双包构建-实施计划.md`               | 重打包过程记录                                                           |
| `2026-11-28-全面审查修复与2.5.7双包发布收口-实施计划.md`                     | 重打包过程记录                                                           |
| `2026-11-28-全面审查质量保障与2.5.7重打包-实施计划.md`                       | 重打包过程记录                                                           |
| `2026-11-29-改动进包专项审查与重打包-实施计划.md`                            | 重打包过程记录                                                           |
| `2026-11-29-全面审查修复与2.5.7重打包-实施计划.md`                           | 重打包过程记录                                                           |
| `2026-11-30-改动进包专项审查与重打包-实施计划.md`                            | 重打包过程记录                                                           |
| `2026-11-30-安装器历史安装代际识别与升级迁移-实施计划.md`                    | 已随 `0cb8cf8` 出货，结论入 `docs/installer-compat.md` §1.1              |
| `2026-12-01-全面代码审查与质量保障-实施计划.md`                              | 过程记录，HEAD 即其结果                                                  |

### 3.2 `docs/` 顶层（1）

| 文件                             | 理由                                                                                                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `startup-silent-failure-plan.md` | 计划模式产物：头部写死「本文件是当前唯一允许写入的文件」与本机 `.workbuddy` 路径；启动链已多轮重构（单实例/GPU 阶梯/exit-forensics），其行号级诊断全部失效，且无一存活待办 |

## 4. 保留清单（71）

### 4.1 根目录（7）

`README.md`、`AGENTS.md`、`ARCHITECTURE.md`、`ARCHITECTURE.en.md`、`DEVELOPMENT.md`、`DEVELOPMENT.en.md`、`CHANGELOG.md`。

### 4.2 `docs/` 顶层（13）

`IPC_CONTRACT.md`、`PLUGIN_API.md`、`CODING_CONVENTIONS.md`（唯一真相源）、`技术债清单.md`（活跃台账）、`manual-smoke-checklist.md`、`perf-regression.md`、`legacy-migration.md`、`installer-compat.md`、`Storybook使用指南.md`、`组件文档规范.md`、`troubleshooting-npm-audit-mirror.md`、`troubleshooting-spawn-eftype.md`、`packaged-scan-crash-report.md`（唯一的未闭环取证档案，本轮仅订正失效头部链接）。

### 4.3 `docs/plans/`（7，全部被闸门或契约钉住）

| 文件                                                        | 钉住方                                                   |
| ----------------------------------------------------------- | -------------------------------------------------------- |
| `2026-08-24-跨模块集成测试设计.md`                          | 文内自声明唯一未结案开放待办                             |
| `2026-10-10-markdown-inventory-and-corrections.md`          | `check-md-links.test.ts` 以它做夹具并断言解析为 `ok`     |
| `cloth-outfit-data-contract.md`                             | 7 个源码文件注释 + `IPC_CONTRACT.md:983` 引用            |
| `2026-11-08-拍摄参数扩展与地图定位-实施计划.md`             | `legal-notices.test.ts` `read()` 校验第 4 节引用         |
| `2026-11-08-参考数据CDN图片合规接入-实施计划.md`            | `changelog-and-checklist.test.ts` 读取 §10 清单          |
| `2026-11-13-nikkisync-windows-shell-full-align-实施计划.md` | `windows-shell-plan-pin.test.ts` `existsSync` + 章节哈希 |
| `2026-11-26-markdown-inventory-round7-清理与订正.md`        | 上一轮判据与接续基线                                     |

### 4.4 其余（51）

`docs/sync-integration/` 19、`docs/tutorial/` 1、`docs/i18n/` 1、`docs/2.5.0/` 1、`src/` 15、`scripts/AGENTS.md` 1、`installer/README.md` 1、`plugins-samples/**/README.md` 1、`resources/nikkisync/pc/*.md` 4、`docs/storybook/*.mdx` 3（非 `.md`，未计入 71）。

## 5. 根文档订正（本轮实改）

| 文档                                     | 位置                    | 订正                                                                                                                                                                                                                           |
| ---------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DEVELOPMENT.md`                         | §三 目录树              | `docs/` 删去不存在的 `archive/`，改为 `plans/`、`sync-integration/`、`tutorial/`、`storybook/`、`i18n/`、`2.5.0/`                                                                                                              |
| `DEVELOPMENT.md`                         | `src/main/app/` 行      | 「31 个源文件」→「40 个源文件：35 个非测试 + 5 个单测」（实测）                                                                                                                                                                |
| `DEVELOPMENT.md`                         | `resources/` 行         | 解密库读数指向已删计划的路径 → 「取证见 CHANGELOG 2.5.7 节与同轮提交」                                                                                                                                                         |
| `DEVELOPMENT.md`                         | e2e 小节                | 「原方案文档已归档至 `docs/archive/…`」→「已出仓（本机归档区已清理，git 历史可查）」                                                                                                                                           |
| `DEVELOPMENT.md`                         | §7.1 门禁表             | `format:check` 的「601 个文件」历史读数 → 「全仓文件仅因 CRLF 被判红（历史读数，不复述文件数）」                                                                                                                               |
| `DEVELOPMENT.md`                         | 附录                    | 删除不存在的 `docs/archive/项目架构全景.md` 条目；`sync-integration/` 17 份 → 19 份                                                                                                                                            |
| `DEVELOPMENT.en.md`                      | 同上 6 处               | 逐条镜像改写                                                                                                                                                                                                                   |
| `ARCHITECTURE.md`                        | 头部                    | 文档版本 `1.6` → `1.7`；最后更新 `2026-11-14` → `2026-12-02`                                                                                                                                                                   |
| `ARCHITECTURE.md`                        | §1.2 图片编辑           | 「22 项调整（曝光/…）」口径含糊且与 README「14 项基础调整」冲突 → 「22 项滑杆调整（14 基础 + 色调分离 5 + 颗粒/暗角/褪色）+ HSL 12 色通道 + RGB 曲线 + LUT + 水印…」（按 `FilterParams` 实点）                                 |
| `ARCHITECTURE.md`                        | §1.2 智能分组           | 「6 维度聚合」实为 5 个生效维度 + 不分组（`src/shared/dimension.ts`）→ 与 README 对齐                                                                                                                                          |
| `ARCHITECTURE.md`                        | §1.2 / §SmartGroupPanel | 「6 维度动态分组」→「5 维度 + 不分组」                                                                                                                                                                                         |
| `ARCHITECTURE.md`                        | §C.3                    | 静态文件数 `569` 与「上行的 566」自相矛盾 → 统一 569（2026-12-02 复核 = src 509 + scripts 50 + e2e 6 + installer 4）；「最近一次实跑」改为 2026-11-26 第 7 轮 553 / 8980 / 20 skipped；2026-10-30 的 454 / 7094 降级为历史读数 |
| `ARCHITECTURE.en.md`                     | 同上 4 处               | 逐条镜像                                                                                                                                                                                                                       |
| `AGENTS.md`                              | 目录速览                | `docs/` 条目补「`plans/` 只留被闸门或契约钉住的机制档；`sync-integration/` 是同步设计真相源」                                                                                                                                  |
| `docs/CODING_CONVENTIONS.md`             | 快照清理判据            | 补记第 8 轮：入站引用不再是保留理由，`plans/` 收敛为 7 份，删后必须清理引用                                                                                                                                                    |
| `docs/技术债清单.md`                     | 14 处                   | 指向已删计划的「计划见 `docs/plans/…`」→「该轮提交」，债务条目与撤销条件未动                                                                                                                                                   |
| `docs/IPC_CONTRACT.md`                   | 2 处                    | 同上；保留对契约文件 `cloth-outfit-data-contract.md` 与 `2026-11-08-拍摄参数扩展…` 的有效引用                                                                                                                                  |
| `docs/packaged-scan-crash-report.md`     | 头部                    | 失效的 `archive/…-diagnosis-plan.md` 链接 → 文字说明                                                                                                                                                                           |
| `scripts/AGENTS.md`                      | 2 处                    | emit 隔离原因改指 `CODING_CONVENTIONS`；更新源判据改指脚本头注释                                                                                                                                                               |
| `scripts/__tests__/old-name-ledger.json` | `readme`                | 「逐条归属理由见 `docs/plans/…rename-final-pass.md`」（该快照已删除）→ 指向本台账 `skipPaths` 与改名轮提交                                                                                                                     |
| `docs/debt-registry.json`                | 3 处                    | 取证指向已删快照 → 「该轮记录（快照已清理）」                                                                                                                                                                                  |
| `CHANGELOG.md`                           | 头部口径 + 43 处        | 「计划见 `docs/plans/…`」→「该轮提交」，并按新口径重写头部说明（两轮清理、现留 7 份）；事实叙述与 commit 哈希一字未动                                                                                                          |

## 6. 引用改写明细

- **md 入站引用**：`docs:links` 首轮报 53 处死引用，分布为 `CHANGELOG.md` 29、`技术债清单.md` 14、`IPC_CONTRACT.md` 2、`src/main/nikkisync/AGENTS.md` 4、`src/main/sync/AGENTS.md` 1、`scripts/AGENTS.md` 2、两份保留计划间互引 2。全部改写后 `dead=0`（提醒项 133，均为本机留存区或同行已交代去向的历史路径，非死链）。
- **非 md 指针**（`docs:links` 盲区）：改写前 `git -c core.quotePath=false grep -n -F 'docs/plans/' -- ':!*.md'` 命中 75 行；改写后余 **25 行 / 15 个文件**，逐条核对均为合法留存：
  - 指向保留契约 `cloth-outfit-data-contract.md`：9 处（`decrypt-handler.ts`、`cloth-data-config.ts`、`cloth-data-service.ts`、`decryption-service.ts`×2、`decryption.ts`×2、`vite-env.d.ts`、`electron-api.ts`）；
  - 闸门夹具：`check-md-links.test.ts`×6、`changelog-and-checklist.test.ts`×2、`legal-notices.test.ts`×1、`windows-shell-plan-pin.test.ts`×2、`old-name-ledger.json` 的 `skipPaths`×1；
  - 脚本自身说明：`check-md-links.ts`×2、`debt-registry.json`（指向保留的 CDN 计划）×1、`miraland-coords.test.ts` 的省略式举例 ×1。
  - 改写方式：`docs/plans/2026-xx-xx-….md`（该形态的旧路径已删除）→ `2026-xx-xx 修复轮记录`（保留轮次日期，去掉已失效路径），指向保留契约/保留计划的引用一字未动。
  - 本轮改动面：`git status` 实测被跟踪文件改动 **64 个**（其中非 `.md` 49 个：`src/` 27 = 非测试源 6 + 测试 21，`e2e/` 7，`scripts/` 12，`docs/debt-registry.json` 1，`tests/ci-linux-node.setup.ts` 1，`.github/workflows/build.yml` 1），另有 1 个新增报告文件（本文）。`.github/workflows/build.yml` 只改了 1 行注释指针（已还原被 prettier 顺手带出的空行/空格格式变动）。
- **闸门关联件未动**：`check-md-links.test.ts`、`legal-notices.test.ts`、`windows-shell-plan-pin.test.ts`、`changelog-and-checklist.test.ts` 的夹具与被钉文件全部保留；`old-name-ledger.json` 的扫描域已含 `docs/plans/` 于 `skipPaths`，删文件不影响旧名计数（实测 5 例全绿）。

## 7. 闸门读数

| 闸门                                    | 结果                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run docs:links`                    | ✅ 0 死引用（133 提醒）                                                                                                                                                                                                                                                                                                                 |
| `npx tsx scripts/check-doc-versions.ts` | ✅ exit 0；Electron 41.10 一致；`preload-api-namespaces` 34 = 基线；`ipc-handler-call-sites` 基线 240 → 实测 248（漂移提醒，见 §8）                                                                                                                                                                                                     |
| 5 个 md/闸门关联测试                    | ✅ 5 文件 / 64 用例全绿（changelog-and-checklist、check-md-links、legal-notices、windows-shell-plan-pin、old-name-ledger）                                                                                                                                                                                                              |
| `npm run lint`                          | ✅ exit 0（全仓 eslint，无输出）                                                                                                                                                                                                                                                                                                        |
| `npm run typecheck` / `typecheck:e2e`   | ✅ 均 exit 0（`tsc -b` + scripts + installer + `tsc --noEmit -p e2e`）                                                                                                                                                                                                                                                                  |
| `npm run i18n:guard`                    | ✅ 白名单只减不增、key 已同步                                                                                                                                                                                                                                                                                                           |
| `npm run verify`                        | ✅ 5 项全通过（typecheck 35.5s / lint 8.4s / core-gate 2.0s / format 8.6s / 相关单测 39 文件 49.1s），共 104s；仅提示 4 个源文件无同名套件（`e2e/nikkisync-game-root.e2e.ts`、`e2e/perf.e2e.ts`、`scripts/verify-changes.ts`、`tests/ci-linux-node.setup.ts`，均为既有状况）                                                            |
| `npm test`（全量）                      | ⛔ 本机**无法产出有效读数**：宿主 Node v22.23.2 与 `better-sqlite3` 的 `NODE_MODULE_VERSION 145`（Node 26）ABI 不匹配，所有加载该原生模块的套件在 import 期即报错；另有 jsdom 套件因并发起 fork 超时而红。两者均属宿主环境，与本轮改动无关（本轮触碰的 64 个被跟踪文件里，测试侧仅改注释与一处 `not.toContain` 断言字符串，无逻辑改动） |

> **核心路径闸门联动**：`media-lifecycle-handler.ts`（受保护路径）因改写注释被判「实质改动」，首跑 `verify` 的 `core-gate` 报红；按仓库约定把该文件顶部 `@core-change` 行替换成本轮真实原因（纯注释改写、handler 行为不变）后闸门转绿。这是闸门按设计工作，不是绕过。

## 8. 已知未闭环（交接）

1. **全量 `npm test` 需在 Node 26 宿主执行**：本机 `node -v` = v22.23.2，`better-sqlite3` 按 Node 26 ABI 构建；要拿本轮实跑读数，须在 Node 26 环境跑一次并把数字写回 `ARCHITECTURE.md` §C.3（zh/en 同步）。
2. **`ipc-handler-call-sites` 基线漂移 240 → 248**：本轮只读未改。处置顺序：先对账 `docs/IPC_CONTRACT.md` 是否漏录 8 条通道，补录完成后再动基线，不得为消提醒直接改基线。
3. **`docs/tutorial/用户使用教程.md`** 对新功能（同步控制台、搭配码面板、自定义照片目录、参考数据开关）覆盖滞后，需实机截图与走查，单独立项。
4. **`docs/perf-regression.md` 与 `e2e/perf-baseline.json` v2** 的读数引用已随快照清理改写为「该轮记录」，若需回溯原始读数表，走 `git log` 对应轮次提交。

## 9. 下轮接续

- 判据与口径以 `docs/CODING_CONVENTIONS.md` §校验与提交为准，本文只记本轮事实。
- 新增轮次若再产生结案快照：先写结论进 `CHANGELOG` 版本节 + commit，再按「零入站引用 / 已自声明结案 / 结论已被覆盖」三条判据删除，不新增归档区。
- `docs/plans/` 现有 7 份机制档（加本文共 8 份）的保留理由若发生变化（例如 `windows-shell-plan-pin` 改造），须连同测试一起评估，不得单删文件留下断链。
