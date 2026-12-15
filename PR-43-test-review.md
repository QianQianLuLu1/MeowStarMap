# PR #43 测试评估报告 · feat(client): 接入全局交互动效并向插件开放 ui.motion

- 仓库：`QianQianLuLu1/MeowStarMap`　PR：`#43`　作者：`Utaoki-henji`　head：`fc68815`（`Utaoki-henji:main`）　基线：`84b24dc`
- 变更规模：72 文件，+4935 / −2499；主进程、preload、IPC 契约、数据库均未改动
- 评估方式：隔离工作树检出 PR head，`npm ci --ignore-scripts` 安装后执行 `tsc --noEmit`、`eslint .`、`vitest run`，并在工作树内落地 11 条候选用例实测
- 结论：**功能面与文档面完整，可以合并；但插件订阅回调的异常隔离必须补（新增用例当前为红），另有 4 项测试缺口建议一并补齐**

---

## 0. 基线复现结果

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck`（`tsc --noEmit`） | 通过 |
| `npm run lint`（`eslint .`） | 通过 |
| `npm run test`（`vitest run`） | 63 文件 / 351 项：62 文件、348 项通过；`src/main/diagnostics/system-diagnostics.test.ts` 因本机未下载 Electron 二进制（`--ignore-scripts`）导入失败，**与本 PR 无关**，PR 自述 351 项全绿与该结果一致 |
| 新增候选用例 | 11 条：10 通过，1 条失败（真实缺陷，见 6.1） |

> 说明：`vitest.config.ts` 为 `environment: 'node'`，无 jsdom、无组件测试依赖，所有 DOM 行为靠 `vi.stubGlobal` 打桩（`motion/settings.test.ts`、`plugin-host/motion.test.ts` 是现有范式）。

---

## 1. 受影响模块、接口与调用链

### 1.1 宿主渲染层（新链路）

```
main.tsx:12  initMotion(hasHardwareAcceleration())
   └─ settings.ts:97 initMotion
        ├─ matchMedia('prefers-reduced-motion') + navigator.hardwareConcurrency → conditions / minimumPressure
        ├─ localStorage['msm.ui.motion.v1'] → parsePreferences
        ├─ 写 `--msm-{press,quick,release,switch,nav,panel,exit,load}` 到 documentElement.style
        └─ publish()  ← settings.ts:24
             ├─ html[data-motion]=effective、html[data-motion-<group>]=level(group)（5 组）
             ├─ 重置 FrameBudget
             └─ 遍历 listeners → 通知 Shell（useMotionSettings/useSyncExternalStore）与插件订阅者
```

- 全局样式：`theme/motion.css:7` `@scope ([data-msm-scope]) to ([data-msm-extension])`，把按压/焦点/过渡限定在宿主与内置 UI，扩展内容以 `data-msm-extension` 为终止边界。
- 标记契约（新增 10 个，宿主与插件都可能依赖）：`data-motion`、`data-motion-<group>`、`--msm-*`、`data-msm-scope`、`data-msm-extension`、`data-msm-motion`、`data-msm-surface`、`data-msm-sample`、`data-msm-inset`、`data-msm-thumbnail`、`--msm-local-inset`。
- 帧预算：`sampleMotion()` 由 scroll/pointerdown/keydown/resize/animationstart/transitionstart 触发；`getWorkPressure()`（0/1/2）只影响图库屏外挂载批次（`firstBatch` 16/8/4）。

### 1.2 插件面：`ctx.ui.motion`（本 PR 的核心对外接口）

| 层 | 位置 | 说明 |
| --- | --- | --- |
| 类型契约 | `src/shared/plugin-sdk/index.ts:186-224` | `pluginMotionModes`、`pluginMotionGroups`、`PluginMotionState`、`PluginMotionDurations`、`PluginMotionApi` |
| 上下文接口 | 同文件 `:257` | `RendererPluginContext.ui.motion: PluginMotionApi`（无权限门控，所有渲染层插件可用） |
| 桥接实现 | `src/renderer/src/plugin-host/motion.ts:12` | `createMotionApi()`：`get()` 返回新快照、`subscribe()` 转 `subscribeMotion`、`durations` 为模块级 `Object.freeze({...motionMs})` |
| 注入点 | `src/renderer/src/App.tsx:186` | 每个插件激活时 `motion: createMotionApi()`，但数据源是模块级单例 `settings.ts` 快照 |
| 文档 | `docs/PLUGIN-DEVELOPMENT.md`「动效适配约定」、`docs/HOST-CAPABILITIES.md`、`docs/UI-MOTION*.md` | 约定：插件自绘内容自行适配、不得伪造 `data-motion*`、卸载时取消订阅 |

**对宿主的影响**：CPU 侧新增 rAF 短采样（≥200ms 窗口、可见时才有）、`@property --msm-local-inset` 插值、`LazyMotion(domAnimation)` 静态引入 `motion@15.0.2`（lock 新增 `motion`/`framermotion`/`motion-dom`/`motion-utils` 4 个运行时包）。PR 自述未压缩渲染 JS +16.4KB（对基线 +444KB）、CSS 68.3KB。

**对插件的影响（结论：加性、无破坏，但有 3 个使用面约束）**

1. **纯加性**：只新增 `ui.motion` 只读成员与 3 个常量数组，未改任何既有字段/通道；老插件 bundle 不受影响（`ctx.ui` 其余成员未变）。
2. **样式边界**：非内置插件页面容器被标记 `data-msm-extension`（`App.tsx:321`），宿主控件样式、焦点环、`aria-busy` 光标等**不再进入插件页面**。这不是回归（该样式本次才引入），但插件页面的键盘焦点可见性从此完全由插件自理，属于体验/可访问性不一致点。
3. **数据面契约**：`html[data-motion*]`、`--msm-*` 与 `get()/durations` 同源（同一 `motionMs` 与同一 `snapshot`），CSS 与 JS 两条读取路径必定一致——这是本设计最强的点，建议用测试锁死（见 4.1-C1、4.2-S1）。

### 1.3 图库与浮层（内部重构，行为面广但接口未变）

- 四视图共用 `gallery-layout.ts`（`preloadMargins`/`stableColumns`/`masonryCache`/`gridLayout`/`timelineLayout`/`firstVisible`）与 `use-gallery-window.ts` 虚拟视口；`gallery-motion.ts` 负责位移接续、错峰、屏外批次。
- 滚轮惯性改为按时间衰减（`scroll-motion.ts` + `use-wheel-scroll.ts`），并在 `[data-msm-extension]` 上退回原生滚动。
- `DialogLayer`（`gallery/DialogPortal.tsx`）统一焦点捕获/归还/Esc；`MotionSurface` 用 `inert` + `pointer-events:none` 处理退场。
- `liquid-glass.tsx` 复用同几何法线贴图（公开接口不变）；`glass-support.ts` 拆出 `hasHardwareAcceleration()` 并缓存。

### 1.4 未受影响（无需回归）

主进程（`src/main/**`）、preload、`src/shared/contracts/**`、数据库与迁移、扫描/媒体管线、插件清单校验、安装器。

---

## 2. 需要回归验证的场景清单

### A. 动效设置（新增功能，必测）

| # | 场景 | 期望 |
| --- | --- | --- |
| A1 | 四档 auto/full/reduced/off 逐个切换 | 立即生效；`full` 忽略系统减少动态；`off` 只保留焦点/结果/进度 |
| A2 | 五组开关逐个关闭再打开 | 仅该组退化；`off` 档时开关禁用；`reason` 文案与档位匹配 |
| A3 | 系统 `prefers-reduced-motion` 开/关 | 仅 `auto` 跟随并在解除后恢复；显式 `full` 不变 |
| A4 | 刷新/重启持久化 | `msm.ui.motion.v1` 回读一致；分组选择不被覆盖 |
| A5 | 「恢复默认」 | 回到 auto + 五组全开 |
| A6 | localStorage 写入失败 | 页面提示「仅本次运行有效」，功能不崩 |
| A7 | 预览弹窗（开/关/Esc/遮罩） | 与当前档位一致；关闭后焦点回到「预览弹窗动效」按钮 |

### B. 壳层与控件

| # | 场景 | 期望 |
| --- | --- | --- |
| B1 | 侧栏三态展开/收起连续连点 | 宽高/圆角与内容区同步，无逐帧抖动；`reduced/off` 直接落位 |
| B2 | 页面切换（含快速连点、首页↔画廊同一滚动面） | 从当前画面接续，无空白帧；固定定位页只淡入 |
| B3 | 按钮/开关/分段/下拉 | 按压 0.97、释放回弹；`off` 只变明暗；键盘操作与焦点环不丢 |
| B4 | 滚动指示条 | 滚动出现、静止淡出、可拖动；`off` 不做过渡 |
| B5 | 状态栏/标题栏提示 | 结果反馈 `role=status`，错误 `role=alert`，动画不阻塞操作 |

### C. 浮层与焦点（回归重点）

| # | 场景 | 期望 |
| --- | --- | --- |
| C1 | 确认框 / 扫描框 / 媒体详情 / 扩展浮层 开合 | 打开归还初始焦点，关闭归还触发元素；Esc 与遮罩关闭 |
| C2 | 每 40ms 反复开合 10 轮（`off` 档尤其） | 无残留弹层、无 `inert` 卡死、无不可点击透明层 |
| C3 | 多模态层叠（加载中直接开详情） | 只有一层 `role=dialog[aria-modal]`，Tab 循环限定最上层 |
| C4 | 退场（150ms）期间点击/滚动 | 不接受输入，且不误触下层 |

### D. 图库（改动最大，必测）

| # | 场景 | 期望 |
| --- | --- | --- |
| D1 | 四视图（瀑布/网格/列表/时间线）互切 | 同一媒体 ID + 相对偏移恢复阅读位置；无重复/丢卡 |
| D2 | 窗口宽度跨越断点（含 8px 回差）与密度切换 | 不重复挂载；跨列有过渡帧但不空白 |
| D3 | 万条媒体滚动、快速跳远、反向滚动 | 预加载带换算正常；反向立即反向，惯性可被点击/键盘打断 |
| D4 | 触控板/高精度滚轮/横向滚动 | 不被劫持（`isWheelStep` 判为原生）；扩展视图区域内一律原生 |
| D5 | 缩略图加载、比例补齐、收藏/备注/分页追加 | 图片加载淡入不重复；元数据刷新不触发二次排版动画 |
| D6 | 窗口 resize 实时重排、最大化/还原 | 阅读锚点不丢；`getWorkPressure` 只改屏外批次，可见卡片不受影响 |
| D7 | 压力 0/1/2 | 每批屏外新增 16/8/4；关闭档 60Hz 仍可用 |

### E. 扩展边界（本次新增约束，必测）

| # | 场景 | 期望 |
| --- | --- | --- |
| E1 | 装一个真实第三方插件，切到其页面 | 页面正常渲染；宿主关闭动效时插件自绘动效仍按自己的实现运行 |
| E2 | 第三方 `gallery.view` / `page.widget` / `settings.section` / `overlay` | 外框由宿主管理，内部样式不被宿主 `@scope` 命中 |
| E3 | 插件读 `ctx.ui.motion` | `get()` 快照与实际档位一致；`subscribe` 回调在切档时恰触发一次；`durations` 与 `--msm-*` 数值相同 |
| E4 | 插件订阅回调抛异常 | **不得**影响其他插件与宿主发布（当前不满足，见 6.1） |
| E5 | 插件启用/禁用/卸载 | 禁用走整页 reload，无残留订阅；卸载后无该插件样式与订阅 |

### F. 性能与显示条件（按 `docs/UI-MOTION-TEST.md` 复测）

| # | 场景 | 期望 |
| --- | --- | --- |
| F1 | 60/120Hz 万图六场连续交互 | 运动期 P95 ≤20 / ≤10.5ms |
| F2 | 180Hz、CPU 4× 降速、禁用 GPU | 已知未达标，需确认不劣化于文档数值 |
| F3 | 100%–200% 缩放、1024×768–1600×1000 | 无横向溢出，卡片尺寸有效 |
| F4 | 日间/夜间/跟随系统 | 语义令牌不破；玻璃材质分档正确 |

---

## 3. 建议补充的测试用例（已实测）

运行命令（工作目录 `meow-star-map/`）：

```bash
npx vitest run plugins-builtin/core-ui/motion src/renderer/src/plugin-host/motion.test.ts \
  plugins-builtin/core-ui/gallery/gallery-motion.test.ts
# 全量：npm run test；类型：npm run typecheck；风格：npm run lint
```

### 3.1 `src/renderer/src/plugin-host/motion.test.ts`（插件桥接，3 条）

**C1 SDK 契约与策略常量不得漂移**（防止 `pluginMotionGroups` 与 `groups` 各自演化）

```ts
it('只暴露读取入口与时长，SDK 档位/分组与 core-ui 策略一致', async () => {
  const { createMotionApi } = await import('./motion')
  const sdk = await import('@shared/plugin-sdk')
  const policy = await import('@plugins/core-ui/motion/policy')
  const motion = createMotionApi()

  expect(Object.keys(motion).sort()).toEqual(['durations', 'get', 'subscribe'])
  expect(Object.keys(motion.durations).sort())
    .toEqual(['exit', 'load', 'nav', 'panel', 'press', 'quick', 'release', 'switch'])
  expect([...sdk.pluginMotionModes]).toEqual([...policy.modes])
  expect([...sdk.pluginMotionGroups]).toEqual([...policy.groups])
})
```

**C2 多插件共享同一份偏好，退订只影响自己（含重复退订幂等）**

```ts
it('多个插件各自持有入口但共享同一份偏好，退订只影响自己', async () => {
  const { createMotionApi } = await import('./motion')
  const { defaults } = await import('@plugins/core-ui/motion/policy')
  const { setMotionSettings } = await import('@plugins/core-ui/motion/settings')
  const first = createMotionApi()
  const second = createMotionApi()
  const firstListener = vi.fn()
  const secondListener = vi.fn()
  const unsubscribe = first.subscribe(firstListener)
  second.subscribe(secondListener)

  setMotionSettings({ ...defaults, mode: 'off' })
  expect(firstListener).toHaveBeenCalledTimes(1)
  expect(secondListener).toHaveBeenCalledTimes(1)
  expect(second.get()).toMatchObject({ mode: 'off', effective: 'off' })

  unsubscribe()
  unsubscribe()
  setMotionSettings(defaults)
  expect(firstListener).toHaveBeenCalledTimes(1)
  expect(secondListener).toHaveBeenCalledTimes(2)
  expect(first.get().mode).toBe('auto')
})
```

**C3 订阅回调异常隔离**（当前失败，对应 6.1 必须修）

```ts
it('单个插件订阅回调抛错不阻断其他插件与宿主发布', async () => {
  const { createMotionApi } = await import('./motion')
  const { defaults } = await import('@plugins/core-ui/motion/policy')
  const { setMotionSettings } = await import('@plugins/core-ui/motion/settings')
  const motion = createMotionApi()
  const survivor = vi.fn()
  motion.subscribe(() => { throw new Error('boom') })
  motion.subscribe(survivor)

  expect(() => setMotionSettings({ ...defaults, mode: 'reduced' })).not.toThrow()
  expect(survivor).toHaveBeenCalledTimes(1)
  expect(root.dataset.motion).toBe('reduced')
})
```

### 3.2 `plugins-builtin/core-ui/motion/settings.test.ts`（4 条，需先把 `document` 桩提为可变对象）

前置改造：`const doc = { ...target, documentElement: root, hidden: false }` 并在 `beforeEach` 中 `doc.hidden = false`、`vi.stubGlobal('document', doc)`（原桩为内联新对象，无法翻转 `hidden`）。

**S1 CSS 变量与 `motionMs` 同源**（当前 `style.setProperty` 只 mock 未断言）

```ts
it('启动时把预设时长写入根节点 CSS 变量，与 motionMs 同源', async () => {
  const { initMotion } = await import('./settings')
  const { motionMs } = await import('./policy')
  dispose = initMotion(true)
  const written = Object.fromEntries(
    root.style.setProperty.mock.calls.map(([key, value]) => [key, value])
  )
  for (const [key, value] of Object.entries(motionMs)) {
    expect(written['--msm-' + key]).toBe(value + 'ms')
  }
  expect(Object.keys(written)).toHaveLength(Object.keys(motionMs).length)
})
```

**S2 跨窗口 storage 事件与坏值回退**

```ts
it('其他窗口写入偏好时跟随，非法值与无关键回退默认', async () => {
  const { initMotion, getMotionSettings } = await import('./settings')
  dispose = initMotion(true)
  const handler = listeners.get('storage') as ((event: StorageEvent) => void) | undefined
  const storageEvent = (key: string | null, value: string | null) =>
    handler?.({ key, newValue: value } as StorageEvent)

  storageEvent('msm.ui.motion.v1', JSON.stringify({ mode: 'off', groups: { gallery: false } }))
  expect(root.dataset.motion).toBe('off')
  expect(getMotionSettings().level('gallery')).toBe('off')
  storageEvent('msm.ui.motion.v1', 'broken')
  expect(root.dataset.motion).toBe('full')
  expect(getMotionSettings().level('gallery')).toBe('full')
  storageEvent('other-key', JSON.stringify({ mode: 'off' }))
  expect(root.dataset.motion).toBe('full')
})
```

**S3 扩展区域输入不触发帧采样**（插件页不再影响宿主预算）

```ts
it('扩展自绘区域的输入不采样，仅壳层与内置输入触发帧采样', async () => {
  const { initMotion } = await import('./settings')
  dispose = initMotion(true)
  class FakeElement {
    constructor(private readonly chain: string[]) {}
    closest(selector: string) { return this.chain.includes(selector) ? {} : null }
  }
  vi.stubGlobal('Element', FakeElement)
  const pointerdown = listeners.get('pointerdown') as ((event: Event) => void) | undefined
  const fire = (chain: string[]) =>
    pointerdown?.({ target: new FakeElement(chain) } as unknown as Event)

  fire(['[data-msm-extension]', '[data-msm-scope]'])
  expect(frames.size).toBe(0)
  fire(['[data-msm-scope]'])
  expect(frames.size).toBe(1)
})
```

**S4 页面隐藏不采样、隐藏时取消在途帧**

```ts
it('页面隐藏时不启动采样，隐藏时取消在途帧', async () => {
  const { initMotion, sampleMotion } = await import('./settings')
  dispose = initMotion(true)
  doc.hidden = true
  sampleMotion()
  expect(frames.size).toBe(0)
  doc.hidden = false
  sampleMotion()
  expect(frames.size).toBe(1)
  doc.hidden = true
  const visibility = listeners.get('visibilitychange') as ((event: Event) => void) | undefined
  visibility?.({} as Event)
  expect(frames.size).toBe(0)
})
```

### 3.3 `plugins-builtin/core-ui/motion/policy.test.ts`（2 条阈值/钳位边界）

```ts
it('慢帧判定按严格大于取比例与 1.65 倍阈值', () => {
  expect(slowSample([27.5, 16, 16, 16], 16.67)).toBe(false)
  expect(slowSample([27.6, 16, 16, 16], 16.67)).toBe(false)
  expect(slowSample([27.6, 27.6, 16, 16], 16.67)).toBe(true)
})

it('把参考周期约束在 4.17–16.67ms，稳定高频不误判、持续低频才升压', () => {
  const high = new FrameBudget()
  const frames = (period: number) => Array(24).fill(period)
  for (let i = 0; i < 4; i++) expect(high.record(frames(2), i * 200)).toBe(false)
  expect(high.pressure).toBe(0)

  const low = new FrameBudget()
  expect(low.record(frames(33.3), 0)).toBe(false)
  expect(low.record(frames(33.3), 200)).toBe(true)
  expect(low.pressure).toBe(1)
})
```

### 3.4 `plugins-builtin/core-ui/gallery/gallery-motion.test.ts`（2 条：`orderMoves` 与视口/锚点边界，当前这两个导出无任何用例）

```ts
it('重排时先补偿左侧空位，同位移项保持媒体顺序', () => {
  const tiles = [
    { id: 1, index: 0, left: 0, top: 0, width: 100, height: 100 },
    { id: 2, index: 1, left: 120, top: 0, width: 100, height: 100 },
    { id: 3, index: 2, left: 0, top: 120, width: 100, height: 100 }
  ]
  const from = new Map([
    [1, { left: 0, top: 0, width: 100, height: 100, moving: false, opacity: 1 }],
    [2, { left: 240, top: 0, width: 100, height: 100, moving: false, opacity: 1 }],
    [3, { left: 120, top: 120, width: 100, height: 100, moving: false, opacity: 1 }]
  ])
  expect(orderMoves(tiles, from, 0).map(tile => tile.id)).toEqual([2, 3, 1])
})

it('视口判定与锚点回落覆盖整块滑出与越过边界的空区间', () => {
  expect(inViewport({ left: 0, top: -10, width: 10, height: 10 }, 900)).toBe(false)
  expect(inViewport({ left: 0, top: -100, width: 10, height: 1000 }, 900)).toBe(true)
  expect(inViewport({ left: 0, top: 900, width: 10, height: 10 }, 900)).toBe(false)
  const tiles = [
    { id: 1, index: 0, left: 0, top: 0, width: 100, height: 50 },
    { id: 2, index: 1, left: 0, top: 60, width: 100, height: 50 }
  ]
  expect(firstVisible(tiles, 200, 900)).toBeUndefined()
  expect(firstVisible(tiles, 20, 900)?.id).toBe(2)
  expect(firstVisible(tiles, 55, 40)?.id).toBe(2)
  expect(firstVisible([{ id: 9, index: 0, left: 0, top: -40, width: 100, height: 100 }], 0, 900)?.id).toBe(9)
})
```

> 实测：以上 11 条中 10 条通过（`tsc --noEmit` 与 `eslint` 对新增用例均无告警），仅 3.1-C3 失败，即 6.1 描述的真实缺陷。

---

## 4. 现存测试缺口

1. **无 DOM/组件测试基建**：`environment: 'node'`，无 jsdom / @testing-library。`MotionSurface`（`inert`、`pointer-events:none`、`off` 档 `progress.jump` + `queueMicrotask` 释放节点）、`DialogLayer`（焦点捕获/归还/Tab 循环）、`use-gallery-window`、`use-wheel-scroll`、`useBriefNotice`、`Feedback` 全部零覆盖。本次改动的风险面（浮层与焦点、惯性与虚拟化）恰恰集中在这里，只能靠离屏脚本人工回归。若短期不引入 jsdom，至少要把 `DialogPortal`/`MotionSurface` 的纯逻辑（如"何时释放节点""何时设 inert"）抽成纯函数再测。
2. **性能与视觉证据不在仓库内**：`docs/UI-MOTION-TEST.md` 引用的 `verification/*.json`、`visual.html` 属于交接包，不在 git 中，CI 无法复现，也无法防回归（180Hz、模拟弱机已明确未达标，但没有阈值守卫）。
3. **`glass-support.ts` 无测试**：`hasHardwareAcceleration()` 改为模块级缓存后，探测结果不再影响玻璃分档（`detectGlassMode` 去掉了该条件），属于行为变更，缺少"无 GPU 时仍为 full/blur"的断言。
4. **`liquid-glass.tsx` 缓存策略无测试**：法线贴图复用（最大 32 张、300 万像素）与"只复用有效最新结果"无任何用例，且它是 `src/shared` 公共 UI，插件浮层也走它。
5. **`timelineLayout` 的内部 `cached` 仅按列数命中**：`useMemo` 依赖 `files` 会重建工厂，目前安全；一旦有人在视图里把工厂提出 `useMemo`，就会出现陈旧布局。建议在 `gallery-layout.test.ts` 增加"同工厂换数据必须重算"的守护用例，把该约束固化。
6. **插件面契约仅靠 TS**：`ctx.ui.motion` 的注入位置在 `App.tsx` 内联装配，没有可单测的装配函数；`docs/HOST-CAPABILITIES.md` 与 SDK 之间也无一致性校验（这次靠 3.1-C1 补上了常量层）。
7. **文档数值与代码数值漂移无守卫**：`UI-MOTION.md` 的 80/120/180/200/240/250/150 等预设与 `policy.ts` 的 `motionMs` 双写，改一处忘一处不会报错。

---

## 5. 风险提示

| 等级 | 风险 | 说明与建议 |
| --- | --- | --- |
| **高** | 插件订阅回调异常会打断整条发布链 | `settings.ts:33` `for (const listener of listeners) listener()` 无 try/catch。任一插件回调抛错 → `setMotionSettings()` 抛出（外观页切换会冒错），且**后续插件与本轮其余订阅者收不到通知**，`data-motion*` 已改而部分 UI 未同步。修复：单个回调 try/catch + 记录日志（实测打补丁后 3.1-C3 转绿）。 |
| 中 | `get()` 快照含函数，非可序列化 | `PluginMotionState.level` 是函数；插件若 `ctx.storage.set('motion', motion.get())` 会静默丢 `level`，若走 `structuredClone` 会直接报错。建议在 `PLUGIN-DEVELOPMENT.md` 明示"快照只用于读取，不要持久化"。 |
| 中 | `get()` 每次返回新对象，误用于 `useSyncExternalStore` 会死循环 | 插件最自然写法 `useSyncExternalStore(motion.subscribe, motion.get)` 会触发 React "getSnapshot should be cached" 警告/重渲染风暴。建议文档给出正确范式（`useState + subscribe`）或直接提供 `useMotionState()`。 |
| 中 | 第三方插件页失去宿主焦点环 | `data-msm-extension` 阻断 `motion.css:22` 的 `:focus-visible`。当前不是回归，但与内置页不一致；建议文档明确"插件需自备焦点样式"，并在 `hello-plugin` 给一个最小示例。 |
| 中 | `initMotion` 的 `dispose` 不清空 `listeners` | 开发态 HMR 时 `main.tsx` 会重新 `initMotion`，旧模块实例上的插件订阅成为死订阅。生产不受影响，建议 `dispose` 里 `listeners.clear()`。 |
| 低 | `resolveMotion` 返回的 `groups` 与 `preferences.groups` 同引用 | 宿主侧 `getMotionSettings().groups` 是可变的偏好对象，任何就地修改会同时改变 `level()` 结果；插件侧因 `createMotionApi` 拷贝而免疫。建议冻结或以拷贝返回。 |
| 低 | `getWorkPressure` 的恢复节奏依赖"连续 5 个稳定窗口 + 3s" | 已有用例覆盖，但缺少"长时间持续慢帧不继续升压超过 2"的上界断言（现实现有 `pressure < 2` 保护，建议补一条）。 |
| 低 | 依赖新增 4 个运行时包（`motion`/`framer-motion`/`motion-dom`/`motion-utils`） | 版本已锁定 15.0.2（good），MIT；关闭动效仍有静态体积成本（文档已说明）。建议在发布说明中提示包体变化。 |
| 低 | `180Hz` 与模拟弱机未达参考目标 | 文档已如实披露；建议作为已知限制保留，并为后续优化留一条可量化的复测入口。 |

---

## 6. 建议动作（按优先级）

1. 修 `settings.ts` 的订阅异常隔离，并合入 3.1-C3（必做，已给出验证过的补丁形态）。
2. 合入 3.1/3.2/3.3/3.4 共 10 条绿用例（纯增量，不动实现）。
3. 在 `PLUGIN-DEVELOPMENT.md` 补两句：快照不可持久化；`get()` 不适用于 `useSyncExternalStore` 的 `getSnapshot`。
4. 若本 PR 允许扩大范围，优先给 `DialogLayer`/`MotionSurface` 补 jsdom 组件测试；否则在 `UI-MOTION-TEST.md` 的"未验证范围"里显式登记"浮层与焦点无自动化覆盖"。
5. 交换接包时把 `verification/` 的关键阈值（P95、长帧比例）落成仓库内脚本或 CI 阈值文件，避免性能仅靠文档记忆。

---

## 7. 复现步骤

```bash
git worktree add -b pr43-review /tmp/pr43 fc68815
cd /tmp/pr43/meow-star-map
npm ci --ignore-scripts          # 不下载 Electron 二进制，仅跑单测/类型/lint
npx tsc --noEmit                 # 通过
npx eslint .                     # 通过
npx vitest run                   # 62/63 文件通过，348/351 项通过；system-diagnostics 仅因缺 Electron 二进制失败
# 落地本报告第 3 节用例后再跑一次：11 条新增，10 通过 / 1 失败（C3）
```

> 本流程未向 PR 分支推送任何提交；仅在 PR 中发布汇总评论。
