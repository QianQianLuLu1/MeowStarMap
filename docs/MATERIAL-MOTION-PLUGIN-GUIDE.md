# 材质动效插件接入指南

本文适用于喵星图 3.0 客户端（MeowStarMap）的第三方 `renderer` 插件和 `hybrid` 插件的渲染界面。用户在 **设置 → 外观** 调整「高级材质」与「交互动效」后，插件应在当前页面同步响应。已有插件可直接看[最小接入示例](#最小接入示例)。

## 能力总览

| 能力 | 宿主提供 | 插件负责 |
| --- | --- | --- |
| 高级材质 | 在 `html` 上标记所选材质、可用玻璃效果和主题，提供可继承的 CSS 变量，绘制宿主玻璃表面 | 为自绘卡片、按钮等显式引用令牌，处理实底、强制色与日夜主题 |
| 交互动效 | 管理页面入场、公共浮层开合和任务进度外框，通过 `ctx.ui.motion` 提供只读偏好和预设时长 | 为自绘控件选择分组，在偏好变化时更新过渡、停止动画和计时器，保留操作结果 |

普通插件页已有宿主玻璃外框，`edgeToEdge: true` 的页面自行铺满窗口。插件页面、图库视图、设置分区、页面小组件和宿主浮层的自绘内容都有扩展边界。不要给整页或公共浮层再播放一遍入场动画。

材质档位、透明能力和动效档位分别判断。例如，关闭动效后仍可以显示玻璃，系统减少透明度后按钮也仍可以有按压反馈。渲染层接口见[宿主能力表第 3 节](HOST-CAPABILITIES.md#3-渲染层插件-sdkctx)，设置入口见[交互动效指南](UI-MOTION.md#在客户端设置动效)。

## 高级材质适配

### 先看所选档位，再看可用能力

`html[data-msm-material]` 表示用户在[高级材质设置](../meow-star-map/plugins-builtin/core-ui/components/MaterialSettings.tsx)中选择的档位，默认 `natural`（自然）。下表为[材质样式](../meow-star-map/plugins-builtin/core-ui/motion/material.css)与[规格测试](../meow-star-map/plugins-builtin/core-ui/motion/material.test.ts)中的实际值，用于核对效果。插件样式直接引用变量，避免复制这些数值。

| CSS 变量 | 真实 `real` | 自然 `natural` | 柔和 `soft` |
| --- | ---: | ---: | ---: |
| `--msm-mat-blur` 模糊半径 | `0px` | `5px` | `30px` |
| `--msm-mat-fog` 雾面混色比例 | `0%` | `3.5%` | `10%` |
| `--msm-mat-contrast` 对比度 | `1` | `1` | `0.75` |
| `--msm-mat-saturate` 饱和度 | `1` | `1` | `0.35` |
| `--msm-mat-stroke` 描边混色比例 | `72%` | `52%` | `24%` |
| `--msm-mat-edge` 下沿混色比例 | `36%` | `26%` | `12%` |
| `--msm-mat-refract` 折射倍率 | `1` | `0.65` | `0` |

- **背景滤镜**用 `--msm-mat-backdrop`。真实为 `none`，自然仅模糊，柔和按顺序应用模糊、对比度、饱和度和 `brightness(1.12)`。不要再叠一层固定模糊。
- **雾面和边缘**用 `--text-on-overlay` 与 `--msm-mat-fog` 混合出雾面，用 `--msm-mat-stroke-color` 和 `--msm-mat-edge-color` 绘制上亮下淡的 `1px` 描边。真实与自然的左侧暗弧已在 `--msm-mat-shadow` 中，柔和移除暗弧并保留软边内晕。
- **折射**由[宿主玻璃组件](../meow-star-map/src/shared/plugin-ui/liquid-glass.tsx)将基础强度乘以 `--msm-mat-refract`，作为 SVG `feDisplacementMap` 的 `scale`。组合滤镜令牌自身不含 SVG，单独引用它不会产生折射。

`html[data-glass]` 由[渲染器能力检测](../meow-star-map/src/renderer/src/theme/glass-support.ts)决定。**不透明时根节点仍有材质令牌**，因此 `var(--msm-mat-backdrop, none)` 中的备用值不会生效。插件应默认使用不透明背景，仅在允许透明时启用玻璃。

| 条件 | 宿主行为 | 插件自绘建议 |
| --- | --- | --- |
| `full`，支持模糊和 SVG 滤镜 | 真实、自然在侧栏、顶栏等具备滤镜的表面叠加 SVG 折射，柔和不折射 | 使用组合滤镜、雾面、描边和阴影，不依赖宿主的 SVG 滤镜 |
| `blur`，支持模糊但不支持 SVG 滤镜 | 真实无滤镜，自然保留 `5px` 模糊，柔和保留 `30px` 模糊及其余调色 | 继续用 `--msm-mat-backdrop`，不要给真实档补模糊 |
| `opaque`，系统要求减少透明度或不支持背景模糊 | 保留所选档位，使用实底并停用玻璃滤镜 | 使用 `--bg-opaque`，移除半透明背景层和滤镜，恢复透明后重新应用当前档位 |
| `(forced-colors: active)` | 单独启用系统色回退，`data-glass` 可能仍为 `full` 或 `blur` | 用独立的媒体查询去掉滤镜，使用 `Canvas`、`CanvasText` 和 `Highlight` 保留对比与焦点 |

系统关闭透明效果时，宿主依据 `prefers-reduced-transparency: reduce` 检测并监听变化。不同平台能否将系统设置传给渲染器，以宿主实际实现为准。[交互动效指南的配置说明](UI-MOTION.md#配置与性能)把缺少 SVG 时的回退概括为模糊，上表补充了真实档的例外。[开发指南](DEVELOPMENT.md#渲染层界面与主题)中提到的 `5px` 上限也不适用于当前柔和档。

### 保留扩展边界，复用继承的令牌

宿主在 `[data-msm-scope]` 内选取内置表面。透明材质的公共规则从 `@scope (html[data-msm-material]:not([data-glass='opaque'])) to ([data-msm-extension])` 开始，真实和自然另有同边界的折射规则。实底与强制色有各自的回退规则。**作用域截止会限制选择器匹配，CSS 自定义属性仍沿 DOM 继承。**

- 保留宿主已有的 `data-msm-extension=""`。自绘根节点可再包一层带该属性和插件专属类名的容器，尤其是自行创建的 Portal 内容。把插件选择器限定在自己的容器下，不要伪造 `data-msm-scope`、复用内置类名或改写 `html` 属性。
- 同时提供日间与夜间样式。默认使用[主题令牌](../meow-star-map/src/renderer/src/theme/tokens.css)中的 `--text-primary`、`--bg-secondary`、`--border-subtle` 等，按需用 `html[data-theme='night']` 覆盖局部样式。内置日间 ID 为 `default`，夜间为 `night`。跟随系统时根上写入已解析的主题 ID，勿只依据系统深浅色判断。
- 当前[渲染层 SDK](../meow-star-map/src/shared/plugin-sdk/index.ts)没有材质读写或订阅接口。普通 DOM 由 CSS 响应即可。画布若需重绘，可用 `MutationObserver` 观察 `html` 上的 `data-msm-material`、`data-glass` 和 `data-theme`，并监听强制色媒体查询，卸载时清理监听。不要读写宿主偏好存储或引用宿主私有 SVG ID。
- [点触光感](../meow-star-map/plugins-builtin/core-ui/motion/material-settings.ts)默认开启，宿主跳过扩展内容。控件分组关闭、实底或强制色生效时，内置控件也不触发光感。插件无法通过动效档位推断用户是否开启了点触光感。

## 交互动效适配

### 用分组的实际档位做决定

`ctx.ui.motion` 由[渲染层桥接](../meow-star-map/src/renderer/src/plugin-host/motion.ts)提供，读取无需额外权限，也无需发起 IPC。`ctx.ui.motion.get()` 同步返回独立快照，修改快照不会更改宿主设置。

| 快照成员 | 含义 |
| --- | --- |
| `mode` | 用户选择的 `auto`（默认，自动）、`full`（完整）、`reduced`（精简）或 `off`（关闭） |
| `effective` | 全局生效档位。只有 `auto` 跟随 `prefers-reduced-motion: reduce`，命中时为 `reduced`，否则为 `full`。手动档直接生效 |
| `groups` | 五个分组的布尔开关，默认全开。全局关闭时仍保留分组选择 |
| `reason` | 自动模式因系统偏好精简时为「系统已开启减少动态效果」，其余情况为空字符串 |
| `level(group)` | 分组关闭时返回 `off`，开启时返回 `effective`。决定某项交互时优先使用这个值 |

例如，用户选择完整并单独关闭图库时，`effective` 仍为 `full`，`level('gallery')` 为 `off`。慢帧和硬件能力影响后台调度，不会改变视觉档位。详见[动效适配约定](PLUGIN-DEVELOPMENT.md#动效适配约定)和[策略实现](../meow-star-map/plugins-builtin/core-ui/motion/policy.ts)。

在 React 之外，可以把同步逻辑写成插件自己的 `refresh()` 函数。先调用一次 `refresh()` 应用初始状态，再用 `const off = ctx.ui.motion.subscribe(refresh)` 订阅变化。回调没有参数，每次都要重新读取 `ctx.ui.motion.get().level('gallery')` 等所需档位。销毁视图时调用 `off()`。

| 分组 | 使用场景 | 根属性 |
| --- | --- | --- |
| `controls` 控件与表单 | 按钮、开关、输入框 | `data-motion-controls` |
| `navigation` 页面与导航 | 插件内部页签、导航指示器 | `data-motion-navigation` |
| `overlays` 弹窗与浮层 | 自绘菜单、弹层 | `data-motion-overlays` |
| `feedback` 加载与操作结果 | 进度、占位、成功或错误反馈 | `data-motion-feedback` |
| `gallery` 图库与媒体 | 缩略图、自动轮播、惯性滚动 | `data-motion-gallery` |

`html[data-motion]` 对应 `effective`，各组根属性对应 `level(group)`。在具体元素上使用 `data-msm-motion="controls"` 等分组标记，值填组名。不要把生效档位写进分组标记，也不要在插件中改写宿主根属性。

**扩展隔离有一个容易忽略的例外。** 普通控件的内置交互样式到扩展边界为止，但[动效样式表](../meow-star-map/src/renderer/src/theme/motion.css)对显式分组标记还有全局选择器。以标记了 `controls` 的按钮为例，精简时 CSS 过渡只保留透明度、背景色、边框色和文字颜色，时长 `100ms`，延迟归零，CSS 动画关闭。关闭时过渡和 CSS 动画均停用。标记不会自动创建完整档动效，也不会停止插件的 JS 计时器或 Web Animations API 动画。

### 复用时长，按档位降级

`ctx.ui.motion.durations` 是冻结的毫秒数对象。[初始化逻辑](../meow-star-map/plugins-builtin/core-ui/motion/settings.ts)从同一份 `motionMs` 向根节点写入带 `ms` 单位的 CSS 变量。预设不会随关闭自动变为零。

| `durations` 字段 | 毫秒 | CSS 变量 | `durations` 字段 | 毫秒 | CSS 变量 |
| --- | ---: | --- | --- | ---: | --- |
| `press` | 80 | `--msm-press` | `nav` | 250 | `--msm-nav` |
| `quick` | 120 | `--msm-quick` | `panel` | 240 | `--msm-panel` |
| `release` | 180 | `--msm-release` | `exit` | 150 | `--msm-exit` |
| `switch` | 200 | `--msm-switch` | `load` | 180 | `--msm-load` |

- **完整 `full`** 可使用位移、缩放和回弹。连续操作时取消或接续上一次动画。
- **精简 `reduced`** 保留短淡入或颜色变化，移除大幅位移、弹性和持续装饰动画，暂停自动轮播及惯性滚动。
- **关闭 `off`** 立即显示终态，保留键盘焦点、选中状态、进度数值、错误信息和操作结果。用户主动播放媒体仍可用。
- **插件自身禁用动效** 时，局部按 `off` 处理，不影响宿主和其他插件。档位变化或组件卸载时清理在途动画、定时器和帧回调。业务完成不能依赖 `animationend`、`transitionend` 或固定延时。

## 最小接入示例

将下面的代码放进已有插件的 React 19 + TypeScript 渲染入口即可注册示例页。已有 `activate` 时，将注册语句合入原入口，并换成自己插件的页面 ID 和样式前缀。`DemoContext` 仅描述本例使用的 SDK 成员，便于独立复制，无需导入宿主源码。

点击「客户端版本」可展开或收起信息。完整档按压缩放并过渡底色，精简档仅变色，关闭时直接切换。勾选「关闭本页动效」可单独验证插件自己的禁用逻辑。

```tsx
import { useEffect, useId, useState, useSyncExternalStore, type ComponentType } from 'react'

type DemoContext = {
  ui: {
    motion: {
      get(): { level(group: 'controls'): 'full' | 'reduced' | 'off' }
      subscribe(listener: () => void): () => void
      durations: { readonly release: number }
    }
  }
  invoke(channel: 'app:get-info', input: undefined): Promise<{ version: string }>
  registerPage(page: { id: string; title: string; component: ComponentType; menu: { label: string } }): void
}

const css = `
  .orbit-demo {
    display: grid; justify-items: start; gap: 12px; margin: 16px; padding: 16px;
    color: var(--text-primary); background: var(--bg-opaque);
    border: 1px solid var(--border-subtle); border-radius: 16px;
    backdrop-filter: none; box-shadow: none;
  }
  @media (forced-colors: none) {
    html[data-msm-material]:is([data-glass="full"], [data-glass="blur"]) .orbit-demo {
      background: color-mix(in srgb, var(--text-on-overlay) var(--msm-mat-fog), transparent);
      border-color: var(--msm-mat-stroke-color);
      border-bottom-color: var(--msm-mat-edge-color);
      box-shadow: var(--msm-mat-shadow);
      backdrop-filter: var(--msm-mat-backdrop, none);
    }
  }
  .orbit-demo button {
    color: inherit; background: var(--bg-secondary); padding: 6px 12px;
    border: 1px solid var(--border-subtle); border-radius: 8px;
  }
  html[data-theme="night"] .orbit-demo button { border-color: var(--border-strong); }
  .orbit-demo button[aria-expanded="true"] { background-color: var(--accent-soft); }
  .orbit-demo button[data-orbit-level="full"]:enabled:active { scale: 0.97; }
  .orbit-demo :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (forced-colors: active) {
    .orbit-demo, .orbit-demo button { background: Canvas; color: CanvasText; border-color: CanvasText; }
    .orbit-demo :focus-visible { outline-color: Highlight; }
  }
`

function DemoPage({ ctx }: { ctx: DemoContext }) {
  const motion = ctx.ui.motion
  const controls = useSyncExternalStore(motion.subscribe, () => motion.get().level('controls'))
  const [quiet, setQuiet] = useState(false)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('读取中…')
  const detailsId = useId()

  useEffect(() => {
    let active = true
    ctx.invoke('app:get-info', undefined).then(
      info => { if (active) setMessage(`当前版本 ${info.version}`) },
      () => { if (active) setMessage('无法读取客户端版本') }
    )
    return () => { active = false }
  }, [ctx])

  const level = quiet ? 'off' : controls
  const transition = level === 'full'
    ? `scale ${motion.durations.release}ms var(--msm-spring), background-color var(--msm-quick) var(--msm-ease)`
    : level === 'reduced' ? 'background-color 100ms ease-out' : 'none'

  return (
    <section data-msm-extension="" className="orbit-demo">
      <style>{css}</style>
      <label>
        <input type="checkbox" checked={quiet} onChange={e => setQuiet(e.currentTarget.checked)} />
        关闭本页动效
      </label>
      <button type="button" aria-expanded={open} aria-controls={detailsId}
        data-msm-motion={quiet ? undefined : 'controls'} data-orbit-level={level}
        style={{ transition }} onClick={() => setOpen(value => !value)}>
        客户端版本
      </button>
      <p id={detailsId} hidden={!open} role="status">{message}</p>
    </section>
  )
}

export function activate(ctx: DemoContext) {
  ctx.registerPage({
    id: 'orbit:appearance',
    title: '材质与动效示例',
    menu: { label: '材质与动效示例' },
    component: () => <DemoPage ctx={ctx} />
  })
}
```

示例中有三个细节值得保留。

1. `motion.get()` 每次创建新对象。`useSyncExternalStore` 的快照函数返回稳定的档位字符串，不能直接传 `motion.get` 作为快照函数。React 会在卸载时调用 `subscribe` 返回的取消函数。
2. `data-orbit-level` 和 `.orbit-demo` 是插件自己的标记。局部禁用时移除按钮的 `data-msm-motion`，避免宿主精简规则的 `!important` 重新开启颜色过渡，并用 `transition: none` 立即停止过渡。示例只复用材质令牌，不创建宿主专用的 SVG 折射和点触光感。
3. 只有读取版本使用[契约调用](PLUGIN-DEVELOPMENT.md#契约调用)。`ctx.invoke('app:get-info', undefined)` 经过[预加载桥](../meow-star-map/src/preload/index.ts)调用[已有契约](../meow-star-map/src/shared/contracts/domains/app.ts)。材质和动效都在渲染层读取，不需要额外通道。

## 自查清单

| 检查操作 | 通过标准 |
| --- | --- |
| 在同一张有纹理的背景上切换真实、自然、柔和，分别检查日间和夜间 | 真实无模糊，自然轻磨砂，柔和降低对比度与饱和度。文字、描边、焦点和选中态清晰，主题切换无需重新打开页面 |
| 在支持模糊但无 SVG 折射的环境检查三档 | 真实无滤镜，自然与柔和保留各自滤镜。插件不依赖宿主私有滤镜 ID |
| 关闭系统透明效果，或在无法模糊的环境检查，再恢复透明 | 实底无背景滤镜，所选档位保留。恢复后自动使用当前档位 |
| 单独开启系统强制色 | 即使 `data-glass` 未变也使用系统色，键盘焦点、选中与禁用状态仍可识别 |
| 在自动模式切换系统减少动态，再切到手动完整、精简、关闭 | 只有自动模式跟随系统。精简无大幅移动，关闭无残留动画，操作结果不丢失 |
| 逐组关闭五个分组，再关闭并恢复总开关 | 只影响对应分组，总开关保留分组选择。宿主外框和插件内容无需重复播放 |
| 在精简档勾选示例的局部禁用项，连续点击，再取消勾选 | 禁用时连颜色过渡也停止，仍可用键盘展开内容，恢复后跟随宿主当前分组 |
| 动画期间切换档位、切走页面，禁用插件并重载 | 不遗留计时器、订阅、在途动画或全局样式，其他插件与宿主不受影响 |

自动化验证可参考 [core-ui 材质规格测试](../meow-star-map/plugins-builtin/core-ui/motion/material.test.ts)，按档位提取 CSS 规则块，断言令牌、滤镜组合、实底回退和扩展边界。另用[策略测试](../meow-star-map/plugins-builtin/core-ui/motion/policy.test.ts)和[插件桥接测试](../meow-star-map/src/renderer/src/plugin-host/motion.test.ts)的写法检查分组关闭、系统偏好与取消订阅。最后在渲染器里查看实际计算样式，尤其是 `backdrop-filter` 和 `transition-duration`。

## 常见问题

### 材质不生效

先检查 `html` 上的 `data-msm-material`、`data-glass` 和强制色状态。用 `getComputedStyle(document.documentElement).getPropertyValue('--msm-mat-backdrop')` 读取根令牌，再对照插件元素的 `backdrop-filter` 计算值。真实档的组合滤镜本来就是 `none`。均匀底色、完全不透明的前景层或已被外框模糊的背景也会让档位差异难以辨认。

### 动效开关无效

核对具体控件的 `level(group)`、订阅是否仍有效、插件是否缓存了旧快照。只读 `mode`、只查系统媒体查询或只套用时长变量都会漏掉分组开关。若 CSS 已关闭但内容仍在移动，检查 `Element.animate()`、`requestAnimationFrame`、定时器及第三方动画库是否已停止。

### 第三方扩展被样式隔离

这是宿主保护扩展自绘内容的预期行为。保留 `data-msm-extension`，把需要的变量写进插件自己的选择器。若某个按钮在精简档仍有过渡，检查它是否显式带有 `data-msm-motion`。不要通过移除扩展边界来获取内置控件效果。

### 日间与夜间表现不同步

检查是否写死了颜色、缓存了首次读取的计算值，或把 `system` 当成了根上的主题 ID。优先使用语义令牌，检查夜间选择器能否匹配当前元素。使用[独立窗口](PLUGIN-DEVELOPMENT.md#独立窗口可选)时，子文档不会继承主窗口的 CSS 变量。除初次复制样式外，还应同步之后的主题、材质和动效根属性变化，关闭窗口时解除监听。
