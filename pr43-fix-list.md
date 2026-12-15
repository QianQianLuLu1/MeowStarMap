# MeowStarMap PR #43 一次性修复清单

- **PR**：https://github.com/QianQianLuLu1/MeowStarMap/pull/43 （`feat(client): 接入全局交互动效并向插件开放 ui.motion`）
- **生成时间**：2026-12-15 11:45（Asia/Shanghai）
- **清单来源**：第一轮审查 [#issuecomment-7722512592](https://github.com/QianQianLuLu1/MeowStarMap/pull/43#issuecomment-7722512592)（2026-12-15T03:38:30Z，Request changes）、第二轮审查 [#issuecomment-7722560401](https://github.com/QianQianLuLu1/MeowStarMap/pull/43#issuecomment-7722560401)（2026-12-15T03:41:05Z）。两轮重复项已合并，逐条保留原始编号便于回查。
- **核实基线**：PR 已于 2026-12-15T03:38:49Z 由 QianLu squash 合并为 `main@262441a`（父提交 `c70d112`），合并后 main 无后续提交。下列「当前核实状态」均为在 `main@262441a` 上对文件与配置的实测结果，不等同于审查评论发布时的分支状态。
- **状态取值**：仍存在 / 部分关闭 / 已关闭 / 需作者确认（含两轮口径冲突或无法仅凭代码判定）。

---

## 一、阻断合并

### 1. 与 main 冲突，且分支重复承载 #42 提交（第一轮 B1）

- **现象**：`App.tsx`、`src/shared/plugin-sdk/index.ts`、`docs/HOST-CAPABILITIES.md` 三处冲突，PR `mergeable_state: dirty`；merge-base 停在 `84b24dc`；PR 的 head 分支即 fork 的 `main`，同时包含 #42 的提交。
- **位置**：上述三个文件；`Utaoki-henji:main`（本 PR 分支）。
- **影响 / 风险**：直接合并会覆盖 #42 在 SDK 与能力表上的新增行；同一分支承载两条 PR 的提交，历史归属混乱。
- **判定依据**：第一轮 B1（本地 `merge-tree` 复现）。
- **当前核实状态**：**已关闭**。合并提交 `262441a` 的唯一父提交为 `c70d112`，冲突内容以 squash 方式落库，#42 的新增行未被回退；PR 状态已为 MERGED，`mergeStateStatus` 现为 UNKNOWN（合并后不再产生意义）。

### 2. 订阅回调缺异常隔离（第一轮 B2 = 第二轮 S2）

- **现象**：`plugins-builtin/core-ui/motion/settings.ts:33` 的 `for (const listener of listeners) listener()` 没有任何隔离，任一订阅者抛错即中断整轮遍历。
- **位置**：`settings.ts:33`（`publish()` 内），影响面为 `ctx.ui.motion.subscribe` 这一新增对外 API。
- **影响 / 风险**：`setMotionSettings()` 会直接把插件回调的异常抛给宿主调用点；根节点 `data-motion*` 已更新，但 Shell 与排在异常订阅者之后的插件收不到偏好变化，出现「偏好已切换、部分 UI 不同步」，外观页切档时会冒错。
- **判定依据**：第一轮 B2（称其为「实测唯一红灯」）、第二轮 S2（列入「合并前必须完成」）。两轮对严重度口径不一致（B2 为阻断项、S2 为必须完成项），指向同一行同一问题。
- **当前核实状态**：**仍存在**。`main@262441a` 第 33 行仍为无隔离写法；`settings.test.ts` 中无「订阅者抛错不影响后续订阅者」用例，即第一轮要求随 B2 一并合入的 C3 回归守卫同样缺失（该文件现有抛错相关用例仅为 localStorage 被拒）。

### 3. 玻璃材质硬件加速降级被删除（第一轮 B3 ≈ 第二轮 S3）

- **现象**：`src/renderer/src/theme/glass-support.ts:40` 的 `detectGlassMode()` 只判断「系统减少透明」「`backdrop-filter` 支持」「SVG 滤镜支持」，不再读取同文件第 18 行的 `hasHardwareAcceleration()`；该探测结果仅在 `src/renderer/src/main.tsx:12` 作为 `initMotion()` 的帧预算初值使用。`tokens.css` 中只剩静态的 `data-glass='blur'` / `data-glass='opaque'` 规则（202–228 行），没有滚过首屏的模糊回落。
- **影响 / 风险**：无 GPU 或软件渲染机器仍全程走 `feDisplacementMap` 全折射；PR 自带数据显示 180Hz P95 8.5–8.8ms（参考目标 ≤7）、禁 GPU + CPU 降速四倍 P95 25.6–29.5ms（超过 20ms 目标），弱机存在掉帧风险。
- **判定依据**：第一轮 B3（阻断）；第二轮 S3 将其改为「需作者给出明确结论，不一定要改代码」——两轮口径不一致，见第 7 条。
- **当前核实状态**：**仍存在**。`detectGlassMode()` 实测不引用加速探测；PR 描述仅以链接指向 `docs/UI-MOTION-TEST.md`，`docs/UI-MOTION.md` 未写入「低端机维持全折射」的显式取舍。

### 4. 扩展浮层缺 `key`（第二轮 S1，第一轮未涉及）

- **现象**：`src/renderer/src/shell/overlay-host.tsx:46` 的 `<OverlayFrame overlay={overlay} />` 未携带 `key`，其外层是 `AnimatePresence`。
- **位置**：`overlay-host.tsx:46`。
- **影响 / 风险**：上一层浮层退场 150ms 内再打开新浮层时，新浮层会被当作同一节点，可能不播入场动画，或被旧动画的 `remove()` 直接卸载。
- **判定依据**：第二轮 S1（列入「合并前必须完成」），第一轮未提出。
- **当前核实状态**：**仍存在**。`main@262441a` 第 46 行仍无 `key`。

### 5. 过程性文档入库，且缺宿主架构改动声明（第一轮 B4）

- **现象**：`docs/UI-MOTION-HANDOFF.md`（78 行）以 `84b24dc` 为基准（第 3 行），并引用仓库中不存在的 `verification/REPLAY.md`（该引用亦出现在 `docs/UI-MOTION-TEST.md:29`）；`docs/UI-MOTION-TEST.md`（81 行）为单次机器实测报告，含本机构建产物名（`index-Ddfz1BIB.js`、`core-ui-CuJLYzJu.js` 等）。PR 描述「变更 / 验证」两节未声明本次包含宿主架构改动、由架构开发者本人实施。
- **影响 / 风险**：与 `AGENTS.md` §1「不主动创建计划/分析文档」「验证、测试等非开发产生的脚本与文件禁止纳入 git」直接冲突；文档内引用不存在的文件，基准 commit 已过期；宿主架构（`src/renderer` Shell、插件 SDK、内置 UI）改动缺少声明，绕过仓库对宿主的只读约定。
- **判定依据**：第一轮 B4。第二轮未复述该条，但同时要求把 180Hz/弱机数据「落到 `docs/UI-MOTION-TEST.md`」，与该文档应移出仓库的要求互相矛盾（见第 7 条）。
- **当前核实状态**：**仍存在**。两份文档均在 `main@262441a` 的 `docs/` 下；PR 描述中仍以「文档：新增 `docs/UI-MOTION.md`、`UI-MOTION-HANDOFF.md`、`UI-MOTION-TEST.md`」形式登记，无宿主架构改动声明。

### 6. 幻灯片自动播放不受动效档位约束（第二轮 S5）

- **现象**：`plugins-builtin/core-ui/gallery/Slideshow.tsx` 第 91–95 行的 `setTimeout(..., 3000)` 自动换图不读取 `level`（同文件第 50 行已取到 `level`，仅用于过渡与动画）；对照 `HeroCarousel.tsx:121–124` 的自动轮播带 `level('gallery') === 'full'` 门控；`docs/UI-MOTION.md` 首页条目写明「暂停自动播放后仍可手动滑动」，但未把画廊全屏幻灯片列为例外。
- **影响 / 风险**：精简档与关闭档仍每 3 秒自动换图，与「精简…暂停自动轮播」的对外承诺不一致；对动效敏感用户属可见行为差异，也无统一的暂停入口约定。
- **判定依据**：第二轮 S5（「需作者给出明确结论」）。
- **当前核实状态**：**仍存在**。计时器副作用依赖为 `[file.id, hasNext, present]`，与档位无关。

### 7. 180Hz 与模拟弱机性能未达标未闭环（第一轮 B3 后半 ≈ 第二轮「未达标确认」）

- **现象**：180Hz 运动期 P95 8.5–8.8ms（参考目标 ≤7）、禁 GPU + CPU 降速四倍 25.6–29.5ms（参考目标 ≤20），60/120Hz 达标；数据集中在 `docs/UI-MOTION-TEST.md`（29–48 行表格），PR 描述「验证」节有一句「180Hz 与模拟弱机未达参考目标」。
- **影响 / 风险**：未达标项若没有固定的已知取舍记录，后续会被当成回归反复排查；而承载这些数据的 `UI-MOTION-TEST.md` 按第 5 条不应入库，导致结论无处落脚。
- **判定依据**：第一轮 B3（要求「给出修复或数据」）、第二轮 S3 与「180Hz 与模拟弱机未达标确认」（要求确认可接受并落到文档）。
- **当前核实状态**：**需作者确认（两轮口径冲突）**。PR 描述已有披露，但唯一详细落点是应被移出的测试报告，`docs/UI-MOTION.md` 中无对应取舍说明；两轮对「性能未达标是否阻断」的判定不一致。

### 8. 安装器 CI 未转绿、`mergeStateStatus = UNSTABLE`（第二轮「合并前必须完成」第 3 条）

- **现象**：第二轮发布时客户端检查（typecheck / lint / test / build）已通过，安装器（Rust fmt / test）仍 `IN_PROGRESS`，PR `mergeStateStatus = UNSTABLE`。
- **影响 / 风险**：合入前缺少完整绿灯，等于以未验证状态放行。
- **判定依据**：第二轮一、第 3 条。
- **当前核实状态**：**已关闭**。对应 run 49455808203：客户端 pass（57s）、安装器 pass（3m13s）、发布包 skipping；PR 已合并，`mergeStateStatus` 现为 UNKNOWN。

---

## 二、非阻断 / 后续

### 9. React 组件与 hook 层约 1200 行零自动化覆盖，未验证范围未登记（第一轮建议 1 ≈ 第二轮「测试影响评估」）

- **现象**：本 PR 新增的 7 个测试文件全部为纯函数/纯逻辑，且运行在无 DOM 的 node 环境：`motion/policy.test.ts`、`motion/settings.test.ts`、`gallery/gallery-layout.test.ts`、`gallery/gallery-motion.test.ts`、`gallery/hero-track.test.ts`、`gallery/scroll-motion.test.ts`、`src/renderer/src/plugin-host/motion.test.ts`。`use-gallery-window.ts`、`DialogPortal.tsx`、`DetailOverlay` 重写、`MotionSurface`、`DialogLayer` 无 DOM 级用例；`gallery-motion.test.ts` 的导入列表为 `displacement / firstBatch / geometryChanged / layoutTiming / presentedBox / viewportBox`，未覆盖 `orderMoves`。
- **影响 / 风险**：「测试全绿」不能作为交互层放行依据；第一轮点名的 `orderMoves` 边界用例仍未单独覆盖，零覆盖范围也未在仓库中显式登记为未验证区域。
- **判定依据**：第一轮建议 1；第二轮三、「测试影响评估」与 P0 补测方向 A–D（动效策略、插件契约、图库布局锚点、浮层焦点）。
- **当前核实状态**：**仍存在**。测试文件清单与导入项实测如上；仓库内未见「未验证范围」登记条目。

### 10. 门禁盲区（第二轮三、「最小门禁三项」）

- **现象**：`meow-star-map/eslint.config.mjs:15` 仅启用 `tseslint.configs.recommended`，无 `react-hooks` 与 `jsx-a11y`；`vitest.config.ts:13` 为 `environment: 'node'`（无 DOM），且无覆盖率阈值；`.github/workflows/build.yml` 客户端 job（25–50 行）只有 typecheck / lint / test / build，`plugins/*` 的 typecheck 与 build 未纳入 CI。
- **影响 / 风险**：hook 依赖错误、可访问性错误、覆盖率下滑、插件包编译失败都不会被门禁拦住。
- **判定依据**：第二轮三、门禁盲区；第二轮明确「不作为本 PR 阻断条件，但需登记为后续必办」。
- **当前核实状态**：**仍存在**。三处配置实测未变。

### 11. 插件动效使用范式文档不足（第一轮建议 2）

- **现象**：`docs/PLUGIN-DEVELOPMENT.md:374–393` 已给出 `ctx.ui.motion` 的 `get()` / `subscribe()` 用法与「计时器、自动轮播、滚动惯性必须读 `level(group)`」约束，但没有第一轮要求的告警：`get()` 返回的快照含函数 `level()`，不可序列化/持久化，且每次返回新对象，写成 `useSyncExternalStore(motion.subscribe, motion.get)` 会触发 React `getSnapshot` 缓存告警；也未给出 `useState + subscribe` 示例。
- **影响 / 风险**：插件作者按 React store 惯用法接入会出现告警或重复渲染。
- **判定依据**：第一轮建议 2。
- **当前核实状态**：**部分关闭**。用法段已具备，告警与示例缺失。

### 12. 焦点可见性边界与 CSS 侧 reduced-motion 兜底（第一轮建议 3 + 第二轮 T 系列）

- **现象**：`src/renderer/src/theme/motion.css:22` 的 `:focus-visible` 等非动效规则仍写在 `@scope ([data-msm-scope]) to ([data-msm-extension])`（第 7 行起）作用域内；非内置插件页被标记 `data-msm-extension`（`App.tsx:321`），宿主焦点样式不进入插件页；`motion.css` 全文件无 `prefers-reduced-motion` 媒体查询兜底（系统偏好只由 JS 侧 `initMotion` 读取）。
- **影响 / 风险**：插件页键盘焦点样式从此自理（非回归，但属新增面且未在插件文档点明）；JS 尚未执行或异常时，CSS 层没有最低限度的减少动效兜底。
- **判定依据**：第一轮建议 3；第二轮四、T 系列「CSS `prefers-reduced-motion` 兜底」。
- **当前核实状态**：**仍存在**。两轮描述的是同一处 CSS 边界问题，已合并为一条。

### 13. 依赖体积：`motion` 重复进入 asar（第一轮建议 4）

- **现象**：`meow-star-map/package.json:30` 的 `motion: 15.0.2` 位于 `dependencies`，而 `build.files`（66–67 行）包含 `node_modules/**/*`；渲染层已由 Vite 打包。
- **影响 / 风险**：同一份运行时代码重复进入安装包，体积增长；且没有 `dist:win` 前后的体积对比数据。
- **判定依据**：第一轮建议 4。
- **当前核实状态**：**仍存在**。依赖位置与 `build.files` 均未调整。

### 14. 实现细节遗留（第一轮建议 5）

- **现象**：
  - `src/shared/plugin-ui/liquid-glass.tsx` 的 `href` 双写仍并存：第 122 行命令式 `image.current?.setAttribute('href', url)` 与第 149 行 React prop `href={neutralMap()}`。
  - `src/renderer/src/theme/tokens.css:260` 的 `var(--msm-local-inset)` 仍无 `, 74px` 兜底（第一轮记为 259 行，合并后为 260 行）。
  - `Segmented` 的 roving tabindex 已配 `role="tablist"` / `role="tab"`（`Segmented.tsx:80`、`:96`、`:99`），此项已具备。
  - 性能阈值（P95 / 长帧）仍只存在于文档，`package.json` scripts 中无对应的基准脚本。
- **影响 / 风险**：命令式与声明式同时写同一属性存在覆盖顺序隐患；CSS 变量缺省值在未初始化时宽度计算失效；性能指标无脚本化基线，无法在 CI 中回归。
- **判定依据**：第一轮建议 5。
- **当前核实状态**：**部分关闭**（`Segmented` 一项已关闭，其余三项仍存在）。

### 15. `setMotionSettings(defaults)` 直接写入导出单例（第二轮 S6）

- **现象**：`plugins-builtin/core-ui/motion/policy.ts:12` 的 `defaults` 未冻结；`settings.ts` 的 `setMotionSettings(next)` 直接 `preferences = next`，`initMotion()` 也以 `preferences = defaults` 起步，无拷贝。
- **影响 / 风险**：外部持有或传入 `defaults` 后对返回对象的修改会反向影响全局默认偏好。
- **判定依据**：第二轮四、S4–S8 段（S6）。
- **当前核实状态**：**仍存在**。`defaults` 无 `Object.freeze`，写入路径无拷贝。

### 16. `data-msm-*` / `msm-*` 保留命名与作用域边界（第二轮 S4）

- **现象**：命名约定已写入文档：`docs/PLUGIN-DEVELOPMENT.md:359`、`:391` 与 `docs/UI-MOTION.md:60`、`:66–67` 描述了 `--msm-*`、`data-motion*`、`data-msm-*` 与 `data-msm-extension` 终止作用域；但第二轮指出的「部分选择器跨越 `data-msm-extension` 边界」在样式层未见针对性处理，本次只确认 `motion.css` 的 7 处 `@scope` 均以 `to ([data-msm-extension])` 收口，其余样式表未逐条比对。
- **影响 / 风险**：命名属于对外契约，未写入插件文档时第三方可能自造写法；跨边界选择器会让宿主样式渗入插件自绘内容。
- **判定依据**：第二轮四、S4。
- **当前核实状态**：**部分关闭**。文档面已覆盖；跨界选择器问题本次未完成逐条核实，需要人工复核。

### 17. 测试数据口径不一致（第二轮 S7 / S8）

- **现象**：`docs/UI-MOTION-TEST.md:75` 写「Vitest 共 56 个文件、320 项」，PR 描述写「63 文件、351 项」；该报告同时显示关闭档 P95 20.7ms 反而高于完整档，口径未作复核说明。
- **影响 / 风险**：报告数值不可直接作为后续对比基线，关闭档反常识的数据会掩盖真实回退。
- **判定依据**：第二轮四、S7 / S8。
- **当前核实状态**：**仍存在**（两处文字原样在库；该文档本身按第 5 条应移出仓库，结论落点需一并处理）。

### 18. T 系列细节（第二轮四）

- **现象**：`settings.ts:97` 起的 `initMotion()` 只有读取 localStorage 的局部 `try/catch`，`matchMedia` / 事件绑定等无整体包裹；「CSS `prefers-reduced-motion` 兜底」已并入第 12 条；「最低 Chromium 版本」「`flushSync` 注释」「`satisfies` 约束」三项本次未逐项核实。
- **影响 / 风险**：初始化阶段任一异常会中断整套动效初始化，且无降级路径。
- **判定依据**：第二轮四、T 系列。
- **当前核实状态**：**部分关闭 / 部分待核实**。`initMotion` 无整体保护一项仍存在，其余需逐条复核。

### 19. 需回归的用户可见行为变更未成文（第二轮三、末尾）

- **现象**：空格键语义（图片进幻灯片 / 视频播控）、精简与关闭档首页轮播不自动播放、图库错误改为 toast、瀑布流选择模式移除「预览」按钮、无 GPU 玻璃不降级、首次进入画廊直接定位、设置乐观更新回滚、`TaskOverlay` 改为引用比较，这些行为变更在仓库中没有统一清单。
- **影响 / 风险**：合并后无对照清单，容易被误报为 bug，或在后续回归中漏检。
- **判定依据**：第二轮三、末尾清单。
- **当前核实状态**：**仍存在**。`docs/UI-MOTION.md` 有部分条目涉及，但不是逐项的行为变更登记。
