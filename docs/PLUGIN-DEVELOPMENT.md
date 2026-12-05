# 插件开发指南

客户端采用「微内核 + 插件」架构：核心能力留在内核，界面与扩展功能以插件形式接入。本文面向第三方插件开发者，说明注册制加载模型、插件包格式、构建方式与运行时 API。

> 当前为 3.0 首个版本，仅支持**渲染层扩展插件**（`type: renderer` + `kind: extension`）。主进程插件、权限强制、`settings.section` / `main.handlers` 插槽尚未实现，见文末「能力现状」。
>
> 可直接构建/打包/安装的示例工程：[`meow-star-map/examples/hello-plugin`](../meow-star-map/examples/hello-plugin/) —— 页面 + 侧边栏 + 图库视图 + 契约调用，源码带逐段注释；本文的构建、注册与调试流程都以它为准。

## 加载模型：走注册，不做目录发现

插件只有经**客户端内安装**并写入受管注册表后才会被加载：

- 安装入口：客户端「设置 → 插件管理 → 安装插件」，选择一个 `.zip` 插件包
- 插件文件落盘到 `%APPDATA%/meow-star-map/plugins/<插件名>/`，登记到同目录 `registry.json`
- 渲染层只加载注册表中的插件；`plugins/` 目录下多出的文件一律忽略，不会被执行
- 启停状态单独持久化在 `userData/plugins-state.json`

未打包运行（dev / 冒烟）的 userData 是 `%APPDATA%/meow-star-map-dev`，与正式版隔离。

## 插件包结构

`manifest.json` 可位于 zip 根目录，或位于**单一**顶层目录（两种放法均可，但包内只能有一份 manifest）：

```
manifest.json
dist/index.js        # 入口，路径由 manifest.entry 指定
assets/...           # 可选，随包静态文件
```

同类插件的 zip 示例：

```
hello-plugin.zip
├─ manifest.json
└─ dist/index.js
```

### manifest.json

严格校验（`zod .strict()`），出现未知字段直接安装失败：

```json
{
  "name": "com.example.hello",
  "version": "1.0.0",
  "kind": "extension",
  "type": "renderer",
  "description": "一句话说明（可选）",
  "author": "作者（可选）",
  "homepage": "https://example.com（可选）",
  "repository": "https://github.com/example/plugin（可选）",
  "engines": { "meowStarMap": "^3.0.0" },
  "entry": "dist/index.js",
  "slots": ["page", "sidebar.entry"],
  "updateProviders": [
    {
      "id": "github",
      "label": "GitHub",
      "feedUrl": "https://github.com/example/repo/releases/latest/download/latest.yml"
    }
  ],
  "signatures": {
    "author": "<作者签名，预留>",
    "marketplace": "<插件市场签名，预留>"
  }
}
```

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `name` | 是 | 小写字母/数字/`.`/`-`，3–64 字符；不得与内置插件重名 |
| `version` | 是 | `x.y.z` |
| `kind` | 是 | 仅允许 `extension`（第三方不得声明 `core-ui`） |
| `type` | 是 | 仅允许 `renderer` |
| `description` | 否 | ≤ 200 字符，显示在插件管理页 |
| `author` | 否 | ≤ 100 字符 |
| `homepage` | 否 | 合法 URL |
| `repository` | 否 | 原作者代码仓库地址，合法 URL；仅作展示溯源，**不参与签名校验**，缺失或不符不会导致签名驳回 |
| `engines.meowStarMap` | 是 | `^x.y.z`（caret；`0.x` 锁次版本）或 `x.y.z`（完全相等） |
| `entry` | 否 | 包内相对路径，默认 `index.js`；拒绝绝对路径、盘符、`\`、`.`、`..` |
| `slots` | 否 | 声明需要的插槽，默认 `[]` |
| `permissions` | 否 | 3.0 仅记录不强制，默认 `[]` |
| `updateProviders` | 否 | 更新源声明（最多 5 个）：`{ id, label, feedUrl?, configurable? }`；`id` 为小写字母/数字/`.`/`-`（2–32），不得占用内置 `atomgit`；`feedUrl` 必须为 `https://`，返回 electron-updater 兼容的 `latest.yml`（或等价 JSON：`version` + `files[0].url/sha512(base64)/size`）。`configurable: true` 允许不声明地址，由用户在「关于」页填写（https，持久化覆盖初始值） |
| `signatures.author` | 否 | 作者对插件包的签名；3.0 仅保留字段、不校验 |
| `signatures.marketplace` | 否 | 插件市场校验安全性后签发的签名，作用同白名单；3.0 仅保留字段 |

引擎不匹配的插件不会在加载时直接删除，而是被禁用并在管理页标注「与当前应用版本不兼容」；升级应用后自动重新评估。

### 签名设计（预留）

清单预留两个签名位，方向是**离线校验、不依赖网络**：

| 签名 | 签发方 | 作用 |
| --- | --- | --- |
| `signatures.author` | 插件作者 | 证明包内容完整、来源可追溯 |
| `signatures.marketplace` | 插件市场 | 市场完成安全审核后签发，等价白名单准入 |

客户端计划内置市场公钥，安装时用公私钥验证市场签名（离线可用）；作者签名用于内容校验与作者身份确认。3.0 尚未实现校验，字段仅随清单保存到注册表。

`homepage`、`repository` 等展示/溯源字段不参与签名内容，地址缺失或与实际仓库不一致都不会导致签名驳回。第三方重新分发他人插件时建议保留原 `repository`。

### 安装校验与限制

- zip ≤ 20MB，单文件 ≤ 20MB，解压总量 ≤ 100MB，条目 ≤ 1000
- 全部路径须为安全相对路径，越界条目（`..`、绝对路径、反斜杠、盘符）整包拒绝
- 包内必须恰好一份 `manifest.json`，且 `entry` 指向的文件必须存在
- 与内置插件重名、同版本重复安装均拒绝；**升级需先卸载再安装**
- 安装先写临时目录、成功后改名，任何一步失败回滚；中断遗留目录会被移到 `.orphan-*`，不会永久阻塞重装

## 构建插件

插件在渲染进程中执行，React 与 jsx-runtime 由宿主注入，不要打进包里。产物只需要满足两点：**IIFE 格式**、**全局名 `MSM_PLUGIN`**。rollup 与 esbuild 都可以，示例项目用的是依赖更少的 esbuild。

### rollup

```js
// rollup.config.mjs（需要 @rollup/plugin-babel + @babel/preset-react 编译 JSX）
import { babel } from '@rollup/plugin-babel'

export default {
  input: 'src/index.jsx',
  external: ['react', 'react/jsx-runtime'],
  output: {
    file: 'dist/index.js',
    format: 'iife',
    name: 'MSM_PLUGIN',
    globals: {
      react: 'MSM_HOST.React',
      'react/jsx-runtime': 'MSM_HOST.jsxRuntime'
    }
  },
  plugins: [
    babel({
      babelHelpers: 'bundled',
      extensions: ['.js', '.jsx'],
      presets: [['@babel/preset-react', { runtime: 'automatic' }]]
    })
  ]
}
```

### esbuild（示例项目采用）

esbuild 的 IIFE 格式不能把 bare import 映射到任意全局变量，因此用一个虚拟模块把 `react` / `react/jsx-runtime` 指向宿主注入的对象（完整实现见 [`examples/hello-plugin/scripts/build.mjs`](../meow-star-map/examples/hello-plugin/scripts/build.mjs)）：

```js
import { build } from 'esbuild'

const hostRuntime = {
  name: 'msm-host-runtime',
  setup(build) {
    build.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, (args) => ({
      path: args.path,
      namespace: 'msm-host'
    }))
    build.onLoad({ filter: /.*/, namespace: 'msm-host' }, (args) => ({
      contents:
        args.path === 'react'
          ? 'module.exports = MSM_HOST.React'
          : 'module.exports = MSM_HOST.jsxRuntime',
      loader: 'js'
    }))
  }
}

await build({
  entryPoints: ['src/index.jsx'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'iife',
  globalName: 'MSM_PLUGIN',
  jsx: 'automatic',
  plugins: [hostRuntime]
})
```

宿主最终执行等价于：

```js
new Function('MSM_HOST', source + '\n;return MSM_PLUGIN')(MSM_HOST)
```

因此：

- `react` / `react/jsx-runtime` 必须标为 external，并映射到 `MSM_HOST.*`
- 不要打包或直接 import 宿主 SDK：契约调用用 `ctx.invoke`，其它 SDK 能力从 `MSM_HOST.sdk` 读取
- 入口必须导出 `activate(ctx)`；`deactivate()` 可导出但当前不会调用（启停/卸载通过整窗重载生效）

`MSM_HOST` 结构：

| `MSM_HOST` 键 | 内容 |
| --- | --- |
| `React` | React 19 命名空间 |
| `jsxRuntime` | `react/jsx-runtime` |
| `sdk` | 宿主 plugin-sdk（`invoke`、`thumbnailUrl` / `photoUrl` 等运行时导出） |

其中 `sdk.thumbnailUrl(filePath, 'low' | 'standard' | 'high')` 与 `sdk.photoUrl(filePath)` 直接生成图库视图需要的 `media://` 地址，避免插件自己拼协议字符串。

## 运行时 API

### activate(ctx)

```js
import { createElement } from 'react'

export function activate(ctx) {
  ctx.registerPage({
    id: 'gallery:hello',
    title: '第三方示例',
    component: () => createElement('div', null, 'Hello from plugin')
  })
  ctx.registerSidebarEntry({
    pageId: 'gallery:hello',
    label: '第三方示例',
    order: 200 // 可选，默认 100，小的靠前
  })
}
```

`ctx` 字段：

| 字段 | 说明 |
| --- | --- |
| `manifest` | 已校验的完整清单 |
| `registerPage(page)` | `{ id, title, component, edgeToEdge? }`；id 不得以保留前缀 `core:` 开头。`edgeToEdge: true` 表示页面自行铺满窗口（沉浸首屏类页面），壳层不再注入顶栏/侧边栏内边距 |
| `registerSidebarEntry(entry)` | 叶子 `{ pageId, label, order? }` 或分组 `{ label, order?, children: [{ pageId, label, order? }] }`；引用的页面必须已注册或同一插件内同时注册 |
| `registerGalleryView(view)` | `{ id, label, component, order? }`；需在清单 `slots` 中声明 `gallery.view`；id 不得以 `core:` 开头。`component` 接收 `{ files, onOpen, onToggleFavorite, onLoadMore, loadingMore, density?, selection? }`，只负责渲染，数据与分页由宿主提供：`density` 为卡片密度（`sm`/`md`/`lg`），`selection` 为批量选择模式（不支持可忽略）。示例实现见 [`HelloGalleryView`](../meow-star-map/examples/hello-plugin/src/index.jsx) |
| `registerTheme(theme)` | `{ id, label, description?, isDark? }` 注册主题（`isDark` 表示夜间主题）。注册只交付元信息，样式由插件在 `activate` 中注入（如 `document.head.append` 一个 `<style>`，渲染层 CSP 允许内联样式）。**主题切换由宿主接管**：宿主统一写 `html[data-theme]`，因此插件**必须提供日间与夜间两套样式**——默认态一套、`html[data-theme='night']`（或 `html[data-theme='<id>']`）一套，只做一套会在用户切主题时失效；令牌写法可参考内置 `night` 主题。用户从未在「外观」里选过主题时，安装插件后默认继承该插件注册的第一套主题，卸载后回落内置「日间 · 暖暖」 |
| `invoke(channel, input)` | 契约调用，见下节 |

主题令牌约定：插件页面**只能用语义令牌**（`text-ink` / `bg-surface` / `border-line` 等）或 `var(--*)`，不要写死颜色；硬编码白色/黑色会让夜间主题失效。

注册采用**暂存后提交**：激活期间贡献先进入暂存区，`activate` 成功返回后才整体落地。提交失败或激活抛错，本插件无任何贡献生效，并上报健康异常。

### 契约调用

所有 IPC 走单一通道 `contract:call`，按 zod 契约校验入参/出参：

```js
const plugins = await ctx.invoke('plugins:list', undefined)
await ctx.invoke('plugins:set-enabled', { name: 'com.example.other', enabled: false })
```

当前可用通道：`plugins:*`、`health:*`，以及业务域 `media:*`、`categories:*`、`profiles:*`、`history:*`、`settings:*`、`diagnostics:*`、`scanner:*`、`import:*`、`app:get-info`、`update:*`（通道表见 `src/shared/contracts/index.ts`）。第三方插件不能自行注册新通道；插件间协作请通过公开通道或未来 `main.handlers` 插槽（未实现）。

### 生命周期与健康监测

主进程在窗口加载完成后，为每个已启用的渲染层插件布置 20s 就绪 watchdog：

1. Shell 依次 `activate` 各插件
2. 每个插件激活成功后，Shell 代发 `health:ui-ready`，watchdog 解除
3. 激活抛错 / 超时 → 弹窗定责，默认按异常处理
4. 插件页面渲染时抛错 → ErrorBoundary 捕获并上报 `health:plugin-error`
5. 判定落地：扩展插件被禁用并持久化原因（下次启动不再加载）；管理页可手动重新启用

建议：`activate` 只做轻量注册，耗时初始化放到激活之后异步执行，避免拖过 20s 窗口。同一次上报后插件会被禁用，恢复正常需在插件管理页重新启用。

## 开发与调试流程

建议直接从示例工程起步，改 `manifest.json` 的 `name` / `version` 与 `examples/hello-plugin/src/index.jsx`：

```bash
cd meow-star-map/examples/hello-plugin
npm install
npm run watch     # 监听 src/index.jsx，自动重建 dist/index.js
npm run pack      # 构建并压成 release/<name>-<version>.zip

# 安装验证：客户端 → 设置 → 插件管理 → 安装插件 → 选择 zip
# 安装成功后窗口自动重载，侧边栏/页面/图库视图出现即接入成功
```

示例的打包脚本按平台调用系统自带能力（Windows 用 .NET ZipFile，macOS/Linux 用 `zip`），条目名统一为正斜杠——反斜杠条目会被安装器按不安全路径整包拒绝。

升级同一个插件时需先卸载再安装（同版本或旧包未卸载会被拒绝）；每次改动先升 `manifest.version`。

调试要点：

- 打包运行下可用 `Ctrl+Shift+I` 打开 DevTools，查看插件 `console` 输出与执行异常
- 直接在 `%APPDATA%/meow-star-map-dev/plugins/registry.json` 观察注册结果；手动改该文件不会让未安装目录加载
- 插件被自动禁用时，管理页会显示 `健康监测：...` 或引擎不兼容原因
- 页面组件返回值受 ErrorBoundary 保护，但渲染错误会导致插件被禁用，优先在开发期排掉

## 安全模型

- 注册制阻断了「往目录里丢文件即执行」的注入路径，但插件代码在渲染进程内运行，**拥有与主界面同等的应用权限**（可调用全部已注册契约通道）。只安装可信来源的插件包
- 为执行插件 IIFE，渲染层 CSP 放开了 `'unsafe-eval'`；这是当前动态加载方案的必要代价，后续若改为受限沙箱会同步收紧
- `permissions` 字段已进入清单但 3.0 不做校验与隔离
- `signatures` 字段已预留但 3.0 不校验；落地后：市场签名作白名单准入（内置公钥离线验证），作者签名作内容完整性校验
- 主进程插件（需要 Node 能力）尚不支持，以免第三方代码直接获得主进程权限

## 能力现状

| 能力 | 状态 |
| --- | --- |
| 渲染层扩展插件安装/卸载/启停 | 已支持 |
| `page`、`sidebar.entry` 插槽 | 已支持 |
| `gallery.view` 插槽（图库布局切换） | 已支持 |
| 更新源声明（`updateProviders`，核心仅内置 AtomGit） | 已支持（注册/选择/检查/下载校验/安装；`configurable` 源支持用户自定义地址） |
| 主题注册（`ctx.registerTheme`） | 已支持（注册 / 进入外观列表 / 未选过主题时默认继承 / 停用后回落日间；样式由插件注入，**须同时覆盖日间与夜间**，切换由宿主接管） |
| `settings.section`、`main.handlers` 插槽 | 仅清单可声明，注册不生效 |
| `permissions` 声明与强制 | 仅记录 |
| 作者签名 / 市场签名校验（离线公私钥） | 仅保留字段 |
| 主进程 / hybrid 插件 | 不支持（安装时拒绝） |
| 运行时热卸载 | 不支持（整窗重载） |
| 插件市场 / 自动更新 | 未规划 |

### 插件化规划

- 分享、备份/同步、共鸣计划以扩展插件提供，不并入宿主核心。
- 这些能力依赖网络、文件系统、凭据/权限等能力；当前首个版本仅支持渲染层插件，落地前需先扩展插件面（hybrid/主进程插件、`permissions` 强制与相关契约通道）。
- 在能力面就绪前，核心不内置这些功能，避免把网络与文件权限直接塞进宿主。
