# 插件开发指南

客户端采用「微内核 + 插件」架构：核心能力留在内核，界面与扩展功能以插件形式接入。本文面向第三方插件开发者，说明注册制加载模型、插件包格式、构建方式与运行时 API。

> 当前为 3.0 首个版本，支持**渲染层扩展插件**（`type: renderer`）、**hybrid 插件**（渲染层 UI + 后台入口）与**纯主进程插件**（`type: main-process`）。插件后台可注册 `main.handlers` 供渲染层 RPC 调用，并可上报长任务进度/取消；插件包支持 Ed25519 作者签名与市场签名离线校验。见文末「能力现状」。 宿主能力的完整清单（契约/插槽/SDK/权限/限额）见 [`docs/HOST-CAPABILITIES.md`](HOST-CAPABILITIES.md)。
>
> 可直接构建/打包/安装的示例工程：[`meow-star-map/plugins/hello-plugin`](../meow-star-map/plugins/hello-plugin/) —— 页面 + 侧边栏入口 + 图库视图 + 契约调用；hybrid 参考：[`meow-star-map/plugins/meow-editor`](../meow-star-map/plugins/meow-editor/)；宿主本机 AI 接入参考：[`meow-star-map/plugins/nikki-photostudio-plugin`](../meow-star-map/plugins/nikki-photostudio-plugin/) —— 通过 `ctx.ai` 使用宿主统一端侧 AI；工具型 UI 参考（独立仓库）：[`QianQianLuLu1/MeowStar-Map-Plugin`](https://github.com/QianQianLuLu1/MeowStar-Map-Plugin) —— `media.actions` + `ui.openOverlay` 的模板匹配示例；本仓库另有大喵相机工坊（`plugins/nikki-photostudio-plugin`，图库入口「照片工坊 / 视频工坊」，拼图 + 信息卡 + 视频模板）、数据报告（`plugins/nikki-report-plugin`）与离线解码器（`plugins/nikki-decoder-plugin`，内置随客户端发行、不可卸载，可作 `callOther` 跨插件调用参考）。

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
  "icon": "assets/icon.png",
  "slots": ["page"],
  "settings": {
    "title": "示例设置",
    "items": [
      { "type": "switch", "key": "autoStart", "label": "自动开始", "default": true },
      {
        "type": "select",
        "key": "mode",
        "label": "模式",
        "options": [
          { "value": "fast", "label": "快速" },
          { "value": "full", "label": "完整" }
        ],
        "default": "fast"
      }
    ]
  },
  "updateProviders": [
    {
      "id": "github",
      "label": "GitHub",
      "feedUrl": "https://github.com/example/repo/releases/latest/download/latest.yml"
    }
  ],
  "signatures": {
    "author": "msm1:author:<公钥>:<签名>",
    "marketplace": "msm1:market:<kid>:<签名>"
  }
}
```

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `name` | 是 | 小写字母/数字/`.`/`-`，3–64 字符；不得与内置插件重名 |
| `version` | 是 | `x.y.z` |
| `kind` | 是 | 仅允许 `extension`（第三方不得声明 `core-ui`） |
| `type` | 是 | `renderer` / `hybrid` / `main-process`；`hybrid` 与 `main-process` 必须声明 `background` |
| `description` | 否 | ≤ 200 字符，显示在插件管理页 |
| `author` | 否 | ≤ 100 字符 |
| `homepage` | 否 | 合法 URL |
| `repository` | 否 | 原作者代码仓库地址，合法 URL；仅作展示溯源，**不参与签名校验**，缺失或不符不会导致签名驳回 |
| `engines.meowStarMap` | 是 | `^x.y.z`（caret；`0.x` 锁次版本）或 `x.y.z`（完全相等） |
| `entry` | 否 | 包内相对路径，默认 `index.js`；拒绝绝对路径、盘符、`\`、`.`、`..` |
| `icon` | 否 | 插件图标，包内相对路径，支持 png/jpg/webp/gif/svg，≤ 512KB；声明后文件必须存在。未声明或读取失败时插件管理页显示默认图标 |
| `slots` | 否 | 声明需要的插槽，默认 `[]`；`main.handlers` 仅 hybrid / main-process 可声明 |
| `permissions` | 否 | 权限声明，默认 `[]`；声明 `net.request` 时必须同时提供 `network`，网络请求会校验该权限；hybrid 调用入站监听必须声明 `net.listen`，读取媒体库必须声明 `library.read`，软删除/恢复/重命名/移动必须声明 `library.write`，物理删除必须声明 `library.delete`，从插件暂存目录导入图库必须声明 `library.import`，插件文件能力必须声明 `files.read` / `files.write`；受管 WSS 必须声明 `net.ws` 且 `network.ws: true`，网络探测需 `net.probe`，点对点传输需 `net.p2p`；使用宿主代查叠纸账号数据（奇想手账）必须声明 `paper.read`；使用宿主本机 AI 必须声明 `ai.infer` 并在 `ai.tasks` 中列出任务；每插件 Ed25519 身份固定可用（无需权限） |
| `ai` | 否 | 本机 AI 任务声明 `{ tasks: ['segment' | 'inpaint' | 'upscale'] }`；须同时声明 `ai.infer` 权限，首次使用由宿主弹窗授权。模型不随插件分发，由用户在宿主「设置 → AI 模型」下载/选择；插件不能内置模型权重或推理引擎（打包门禁拦截） |
| `listeners` | 否 | 声明入站 Listener：`{ id, transport:'https', bind?, port?, strictPort?, tls:'sync'\|'browser', origins?, discoverable? }`；最多 8 个，id/端口不能重复；声明后运行时必须用相同 id 调用 `ctx.net.serve` |
| `network` | 否 | 网络能力声明：`hosts`（固定域名）、`methods`、`ws`（允许 `ctx.net.ws` 连接 `hosts` 内的 `wss://` 地址）、`userEndpoint`（用户配置端点）、`probe`（只读探测路径）；详见「网络权限」 |
| `background` | hybrid / main-process 必填 | `{ entry, mode, protocol?, schedule?, afterScan? }`；`entry` 为包内后台入口（默认 `background.js`），`mode` 为 `job` / `scheduled` / `service` / `on-demand`，`protocol` 为对端互通协议标识（如 `NikkiSync v1`，展示在「同步」页卡片），`schedule.intervalMinutes` 仅供 `scheduled` 使用；`afterScan` 为扫描完成后宿主自动调用的 handler 名（需声明 `main.handlers`，传入 `{ success, found, saved }`；可在 handler 内用 `ctx.task.report` 在侧栏「任务」页展示进度）；`on-demand` 仅用于 handler RPC（必须声明 `main.handlers`，不支持 `listeners` / `net.listen` / `protocol`） |
| `settings` | 否 | 声明式设置项：`{ title?, description?, order?, items }`，由宿主内置 UI 统一渲染到「设置 → 插件设置」。仅允许 `switch` / `select` / `text` / `number`；禁止声明浮窗、更新检查、主题材质等类型（运行时丢弃并告警，打包门禁直接失败）。详见「声明式设置项」 |
| `updateProviders` | 否 | 更新源声明（最多 5 个）：`{ id, label, feedUrl?, configurable? }`；`id` 为小写字母/数字/`.`/`-`（2–32），不得占用内置 `atomgit`；`feedUrl` 必须为 `https://`，返回 electron-updater 兼容的 `latest.yml`（或等价 JSON：`version` + `files[0].url/sha512(base64)/size`）。`configurable: true` 允许不声明地址，由用户在「关于」页填写（https，持久化覆盖初始值） |
| `signatures.author` | 否 | 作者 Ed25519 签名（`msm1:author:公钥:签名`）；安装时校验，公钥指纹按插件名固定 |
| `signatures.marketplace` | 否 | 市场 Ed25519 签名（`msm1:market:kid:签名`）；用构建期内置公钥校验，未配置公钥时拒绝 |

引擎不匹配的插件不会在加载时直接删除，而是被禁用并在管理页标注「与当前应用版本不兼容」；升级应用后自动重新评估。

### 插件签名（Ed25519，离线）

清单支持两个签名位，安装时校验、不联网：

| 签名 | 签发方 | 作用 |
| --- | --- | --- |
| `signatures.author` | 插件作者 | 证明包内容完整；首次安装记录公钥指纹，同名插件换钥会被拒绝 |
| `signatures.marketplace` | 插件市场 | 市场审核后签发，客户端用构建期内置公钥（`MSM_MARKETPLACE_PUBKEYS`）验证，等价白名单准入 |

市场公钥默认固化在 `meow-star-map/config/marketplace-pubkeys.ts`（公开信息，随仓库提供），本地与 CI 构建都会注入；轮换时把新旧 kid 一起写入并先发布客户端，再用环境变量 `MSM_MARKETPLACE_PUBKEYS` 临时覆盖。私钥只保存在管理后台，不入客户端仓库。

签名对象是**包内容摘要**：除 `manifest.json` 外所有文件按相对路径排序取 `路径\0sha256\n`，再拼上 `manifest\0<去掉 signatures 的规范化 JSON>`。因此签名写回 manifest 不会改变摘要。

令牌格式：

- 作者：`msm1:author:<base64url(公钥32B)>:<base64url(签名64B)>`
- 市场：`msm1:market:<kid>:<base64url(签名64B)>`

签名无效直接拒绝安装；未签名的插件仍可安装，管理页标注「未签名」。声明了市场签名但宿主未配置公钥时同样拒绝，避免「看起来已验证」。

**打包与签名前必须先过门禁**：所有插件（含内置插件）在 `pack`、签名或发布 zip 前，必须先在同级 `MeowStarMap-Gates` 通过宿主门禁（`npm run gate:framework`）与目标插件的插件门禁（`npm run gate -- plugin -- --plugin <插件目录>`）；任一失败不得打包或签名。`gate:all` 默认只检查 `hello-plugin`，不能替代目标插件门禁。

签名工具：

```bash
node scripts/sign-plugin.mjs --gen-key my-key.pem        # 生成 Ed25519 私钥
node scripts/sign-plugin.mjs <插件目录> --key my-key.pem  # 写入作者签名
node scripts/sign-plugin.mjs <插件目录> --key my-key.pem --kid msm --market-key market.pem
```

`homepage`、`repository` 等展示/溯源字段不参与签名内容，地址缺失或与实际仓库不一致都不会导致签名驳回。第三方重新分发他人插件时建议保留原 `repository`。

### 安装校验与限制

- zip ≤ 20MB，单文件 ≤ 20MB，解压总量 ≤ 100MB，条目 ≤ 1000
- 全部路径须为安全相对路径，越界条目（`..`、绝对路径、反斜杠、盘符）整包拒绝
- 包内必须恰好一份 `manifest.json`；`renderer`/`hybrid` 的 `entry`、`hybrid`/`main-process` 的 `background.entry`、声明了 `icon` 时的图标文件必须存在
- 与内置插件重名、重复安装相同或更低版本均拒绝（需先卸载）；只有更高版本允许覆盖，旧代码目录会先备份，失败自动回滚
- 覆盖更新只替换插件代码目录，插件启停状态、`ctx.storage`、`ctx.files`、网络授权与密钥均按插件名保留
- 安装先写临时目录、成功后改名，任何一步失败回滚；中断遗留目录会被移到 `.orphan-*`，不会永久阻塞重装

### 插件市场与宿主安装

插件市场本身是普通外部插件（[`plugins/plugin-market`](../meow-star-map/plugins/plugin-market/)），只负责浏览官方源与下载插件包，**没有安装能力**：

1. 市场用 `ctx.net.request` 拉取 `https://api.qianqianlulu.cn` 的列表与 zip（base64）；
2. 调用 `ctx.install.requestPackage(packageBase64)` 通知宿主；
3. 宿主重新解析清单、校验作者/市场签名，弹窗展示版本与来源，用户确认后覆盖或安装；
4. 返回 `installed` / `updated` / `cancelled`；渲染层插件需重新加载界面后生效。

任何第三方插件都可以使用该 API，但无法绕过宿主校验、确认弹窗与内置插件名保护。

### 自托管插件更新

作者可以自行托管插件包与更新元数据，不必依赖官方市场。推荐把更新入口以 `page.widget` 挂到「设置 → 插件管理」页：

```json
{
  "slots": ["page.widget"],
  "permissions": ["net.request"],
  "network": { "hosts": ["plugins.example.com"], "methods": ["GET"] }
}
```

```tsx
export function activate(ctx) {
  ctx.registerPageWidget({
    id: 'my-updates:panel',
    pageId: 'core:settings.plugins',
    component: MyUpdatePanel
  })
}

function MyUpdatePanel() {
  // ctx 由闭包带入；下载 zip 后转 base64，通知宿主安装/更新
  // const res = await ctx.net.request({ url, responseType: 'base64' })
  // await ctx.install.requestPackage(res.body)
  return <section>{/* 版本、检查更新、更新按钮 */}</section>
}
```

- 宿主只在用户确认后替换插件代码；作者插件不能写插件目录，也不能跳过签名校验。
- 更新源域名需在清单 `network` 声明并由用户授权；也可复用官方市场。
- 组件只在插件已启用时挂载；禁用状态的插件无法通过自身 widget 更新，需先启用或手动安装。
- 同名插件换作者签名公钥会被客户端拒绝；自行托管时务必长期保存作者私钥。

## 声明式设置项

插件设置只允许声明参数，界面统一由宿主内置 UI 渲染，保证与宿主风格一致；插件不得自行实现设置界面，也不能在设置中声明浮窗、自实现更新检查或主题/材质设置（这些只能跟随宿主内置 UI）。

```json
{
  "settings": {
    "title": "解码器",
    "description": "解码与导出参数",
    "order": 100,
    "items": [
      { "type": "switch", "key": "autoDecode", "label": "自动解码", "default": true },
      {
        "type": "select",
        "key": "quality",
        "label": "导出质量",
        "options": [
          { "value": "original", "label": "原图" },
          { "value": "high", "label": "高质量" }
        ],
        "default": "original"
      },
      { "type": "text", "key": "prefix", "label": "文件名前缀", "placeholder": "可选", "maxLength": 40 },
      { "type": "number", "key": "limit", "label": "单次上限", "default": 20, "min": 1, "max": 100, "step": 1, "unit": "张" }
    ]
  }
}
```

| 类型 | 字段 |
| --- | --- |
| `switch` | `key`、`label`、`description?`、`default`（默认 `false`） |
| `select` | `key`、`label`、`description?`、`options: [{ value, label }]`（2–20 个，value 不重复）、`default?`（必须是选项之一） |
| `text` | `key`、`label`、`description?`、`default?`（默认 `""`）、`placeholder?`、`maxLength?`（≤ 2000） |
| `number` | `key`、`label`、`description?`、`default?`、`min?`、`max?`、`step?`、`unit?` |

- 每个设置项 `key` 在插件内唯一；`settings.title` / `description` / `order` 控制「插件设置」页中的分组标题与排序。
- 值统一保存在插件命名空间 `ctx.storage` 的 `settings` 键下（对象 `{ [key]: value }`），宿主界面修改即时写入：

```js
const saved = (await ctx.storage.get('settings')) ?? {}
const limit = typeof saved.limit === 'number' ? saved.limit : 20
```

- 禁止声明浮窗（`overlay` / `float` / `window` 等）、自实现更新检查（`update` / `updater` / `check-update` 等）与主题材质设置（`theme` / `material` / `appearance` / `motion` / `style` 等）：运行时宿主丢弃这些项、把其余合法项交给设置页并记录弃用警告；打包门禁校验 `manifest.settings` 时直接失败。
- 旧插件通过 `ctx.registerSettingsSection({ component })` 自绘的设置界面在过渡期已被宿主接管覆盖：宿主不再渲染旧组件，仅保留分组标题/描述占位并提示更新插件；`registerSettingsSection` 已标记 `@deprecated`。

## 本机 AI（宿主统一入口）

插件不能自带端侧模型或推理运行时（打包门禁会拒绝 `.onnx` / `.pt` / `.safetensors` / `.gguf` / `.tflite` 等模型文件与推理引擎依赖）。需要本机 AI 时，在清单声明任务与权限，并调用宿主统一入口：

```json
{
  "permissions": ["ai.infer"],
  "ai": { "tasks": ["segment", "inpaint"] }
}
```

```js
const result = await ctx.ai.run('segment', {
  image: canvas.toDataURL('image/jpeg', 0.92)
})
// result.dataUrl 为 PNG/JPEG/WebP data URL；segment 返回同尺寸灰度蒙版，inpaint/upscale 返回图片
```

- 支持任务：`segment`（主体分割，输入 `{ image }`，返回蒙版 data URL）、`inpaint`（图像消除，输入 `{ image, mask }`，mask 白色为待修复区域，返回图片 data URL）、`upscale`（图像超分，输入 `{ image, scale?: 2 | 4 }`）。
- 首次调用时宿主按插件版本 + 任务列表弹窗授权；用户拒绝后可在「设置 → 插件管理」重置 AI 授权。模型由宿主在「设置 → AI 模型」中下载并校验 SHA-256，用户可按任务选择模型；缺模型时调用会征得用户同意后下载，否则返回可操作提示。
- 插件只处理任务级输入输出，不接触模型文件、模型名或推理后端；宿主通过独立计算进程运行模型。模型不随安装包内置。
- 详细限制与实现见 [`HOST-CAPABILITIES.md`](HOST-CAPABILITIES.md)。

## 网络权限

插件不能直接访问外网，渲染层 CSP 保持 `connect-src 'self'`；所有请求经宿主 `net:request`。

```json
{
  "permissions": ["net.request"],
  "network": {
    "hosts": ["api.example.com"],
    "methods": ["GET", "POST"],
    "userEndpoint": { "label": "WebDAV 地址", "methods": ["PROPFIND", "PUT", "GET"] },
    "probe": { "path": "/health", "method": "HEAD" }
  }
}
```

- `hosts` 只写主机名（不含协议、路径、端口、IP）；固定域名仅允许 443。
- 固定域名在**安装时**弹授权；用户拒绝后仍可安装，但请求会被拒绝，可在插件管理页补授权。域名授权由 `net.request` 与 `net.ws` 共用，只声明 `net.ws` 的插件同样适用。
- `userEndpoint` 用于无法预知的用户端点：在插件管理页填写地址，宿主先探测（DNS/TLS/HTTP 可达，5–8s），探测通过才保存；只放行该 origin 与声明的方法。
- `probe` 可选，仅 GET/HEAD/OPTIONS，用于“测试连接”的只读路径；不携带凭据。
- 宿主强制安全规则：仅 https；公网 IP；DNS 固定到解析结果；不跟随重定向；不读 cookie/系统代理；请求/响应体与并发受限；固定域名不允许非 443 端口。
- 请求体 5MB / 响应体 20MB 是硬上限：超限直接失败并返回明确错误，不自动重试、不动态放大；请缩小分页 `limit` 或批量条数后重新请求。
- 未声明或未授权的域名直接拒绝并记审计，不做运行中弹窗。

请求 API：

```js
const res = await ctx.net.request({
  url: 'https://api.example.com/v1/items',
  method: 'GET',
  headers: { Accept: 'application/json' },
  responseType: 'json'
})
```

- `body` 为字符串；`bodyEncoding` 支持 `utf8` / `base64`；`responseType` 支持 `json` / `text` / `base64`。
- 返回 `{ status, headers, body, truncated }`；HTTP 错误状态码不会抛异常，网络/权限错误会抛异常。
- 需要认证时使用宿主托管密钥：

```js
await ctx.secrets.set('api-token', 'secret-value')
const res = await ctx.net.request({
  url: 'https://api.example.com/v1/items',
  auth: { type: 'bearer', secretId: 'api-token' }
})
```

- `ctx.secrets` 只有 `set` / `remove` / `has`，**没有读取接口**；密文由 Electron `safeStorage` 保存，仅宿主在请求时注入。
- 卸载插件会同时删除插件文件、网络授权与密钥。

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

esbuild 的 IIFE 格式不能把 bare import 映射到任意全局变量，因此用一个虚拟模块把 `react` / `react/jsx-runtime` 指向宿主注入的对象（完整实现见 [`plugins/hello-plugin/scripts/build.mjs`](../meow-star-map/plugins/hello-plugin/scripts/build.mjs)）：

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

- `react` / `react/jsx-runtime` 必须标为 external，并映射到 `MSM_HOST.*`；需要独立窗口时 `react-dom` / `react-dom/client` 同样走 external（`MSM_HOST.ReactDOM` / `MSM_HOST.ReactDOMClient`）
- 不要打包或直接 import 宿主 SDK：契约调用用 `ctx.invoke`，其它 SDK 能力从 `MSM_HOST.sdk` 读取
- 入口必须导出 `activate(ctx)`；`deactivate()` 可导出但当前不会调用（启停/卸载通过整窗重载生效）

`MSM_HOST` 结构：

| `MSM_HOST` 键 | 内容 |
| --- | --- |
| `React` | React 19 命名空间 |
| `jsxRuntime` | `react/jsx-runtime` |
| `ReactDOM` | `react-dom`（`createPortal` 等） |
| `ReactDOMClient` | `react-dom/client`（`createRoot`） |
| `sdk` | 宿主 plugin-sdk（`invoke`、`thumbnailUrl` / `photoUrl` 等运行时导出） |

### 独立窗口（可选）

需要比主窗口更大的编辑区时，插件可以把浮层里的 UI 渲染成独立原生窗口：`window.open('about:blank', 名称, 'width=…,height=…')`，把主题属性与样式复制进子窗口 `<head>`，再用 `MSM_HOST.ReactDOM.createPortal` 将同一份 React 组件挂到子窗口 `document.body`。插件代码仍运行在主窗口渲染进程，`ctx.invoke` / `ctx.handlers` 等能力照常可用。

- 宿主只允许 `about:blank` 弹窗；其它 URL 仍交给系统浏览器。
- 子窗口随主窗口关闭；首次打开失败（被拦截）应回退到 `ctx.ui.openOverlay`。
- 参考实现：[`plugins/nikki-photostudio-plugin/src/studio-window.tsx`](../meow-star-map/plugins/nikki-photostudio-plugin/src/studio-window.tsx)。

其中 `sdk.thumbnailUrl(filePath, 'low' | 'standard' | 'high')` 与 `sdk.photoUrl(filePath)` 直接生成图库视图需要的 `media://` 地址，避免插件自己拼协议字符串。

## 运行时 API

### activate(ctx)

```js
import { createElement } from 'react'

export function activate(ctx) {
  ctx.registerPage({
    id: 'gallery:hello',
    title: '第三方示例',
    component: () => createElement('div', null, 'Hello from plugin'),
    // 宿主解析菜单树；label/order/parent 只是导航元数据
    menu: { label: '第三方示例', order: 200, icon: 'store' }
  })
}
```

`ctx` 字段：

| 字段 | 说明 |
| --- | --- |
| `manifest` | 已校验的完整清单 |
| `ai` | `ctx.ai.run(task, input)`：宿主统一本机 AI 入口（`segment` / `inpaint` / `upscale`）；需 manifest `ai.tasks` + `ai.infer`，模型由宿主下载、选择与运行 |
| `registerPage(page)` | `{ id, title, component, edgeToEdge?, menu? }`；id 不得以保留前缀 `core:` 开头。`edgeToEdge: true` 表示页面自行铺满窗口（沉浸首屏类页面），壳层不再注入顶栏/侧边栏内边距。`menu: { parent?, label?, icon?, order?, hidden? }` 只声明导航元数据，菜单树由宿主解析；`icon` 取宿主内置图标名（`chart` / `map` / `store` / `shield` 等），未知名称回落默认图标 |
| `registerSidebarEntry(entry)` | **旧兼容路径**：叶子 `{ pageId, label, order? }` 或分组；新插件不要在 UI 里拼整棵菜单树，改用 `registerPage` 的 `menu` 元数据，宿主会合并旧入口 |
| `registerGalleryView(view)` | `{ id, label, component, order? }`；需在清单 `slots` 中声明 `gallery.view`；id 不得以 `core:` 开头。`component` 接收 `{ files, onOpen, onToggleFavorite, onLoadMore, loadingMore, density?, selection? }`，只负责渲染，数据与分页由宿主提供：`density` 为卡片密度（`sm`/`md`/`lg`），`selection` 为批量选择模式（不支持可忽略）。示例实现见 [`HelloGalleryView`](../meow-star-map/plugins/hello-plugin/src/index.jsx) |
| `registerTheme(theme)` | `{ id, label, description?, isDark? }` 注册主题（`isDark` 表示夜间主题）。注册只交付元信息，样式由插件在 `activate` 中注入（如 `document.head.append` 一个 `<style>`，渲染层 CSP 允许内联样式）。**主题切换由宿主接管**：宿主统一写 `html[data-theme]`，因此插件**必须提供日间与夜间两套样式**——默认态一套、`html[data-theme='night']`（或 `html[data-theme='<id>']`）一套，只做一套会在用户切主题时失效；令牌写法可参考内置 `night` 主题。用户从未在「外观」里选过主题时，安装插件后默认继承该插件注册的第一套主题，卸载后回落内置「日间 · 暖暖」 |
| `invoke(channel, input)` | 契约调用，见下节 |
| `registerSettingsSection(section)` | **@deprecated**：设置项改在 manifest `settings` 中声明，由宿主内置 UI 渲染；旧自绘组件已被宿主接管覆盖并记录弃用警告，仅保留元信息占位 |
| `registerMediaAction(action)` | `{ id, label, order?, when?, run(files) }`；宿主注入详情浮层等媒体上下文，不占菜单 |
| `registerPageWidget(widget)` | `{ id, pageId, component, order?, size? }`；把组件挂到指定宿主页面（`core:sync`、`core:settings.plugins`、`core:settings.diagnostics`、`core:profiles`），需在清单 `slots` 声明 `page.widget`；id 不得以 `core:` 开头。`size` 为卡片占用尺寸：`'auto'`（默认，按内容自适应）或 `'full'`（横向占满整行；当前由同步页响应式卡片流消费）。`core:profiles` 的小组件渲染在账号详情页，额外收到 `profile: { uid, nickname, level, mediaCount }`、`avatar` 与 `onBack` 属性；存在该页小组件时宿主不再重复渲染账号头部，由小组件负责账号头部与返回入口 |
| `storage.get/set/remove(key)` | 插件命名空间 JSON 存储，宿主持久化、限额、卸载清理 |
| `ui.openOverlay(descriptor)` / `ui.closeOverlay(id?)` | 宿主浮层；用于解码器这类没有菜单入口的工具 UI |
| `ui.openMediaDetail(mediaId)` | 打开宿主图库的全屏媒体详情预览（与双击图库照片一致，含照片工坊等媒体动作） |
| `ui.motion` | 宿主只读动效偏好：`get()` 返回 `{ mode, effective, groups, reason, level(group) }` 快照，`subscribe(fn)` 订阅变化并返回取消函数，`durations` 为预设时长（ms，与根节点 `--msm-*` 同源）。用于让插件自绘内容跟随「自动 / 完整 / 精简 / 关闭」与分组开关，见「动效适配约定」 |
| `net.request(input)` | 宿主代理网络；只能访问已授权域名/端点，见「网络权限」 |
| `net.p2p` | 渲染层点对点传输：`ctx.net.p2p.connect({ role: 'sender' | 'receiver', transferBytes? })` 返回受管会话（`send/onMessage/onStateChange/onOpen/onClose/createOffer/createAnswer/setRemoteDescription/addIceCandidate/dtlsFingerprints/close`）；仅声明 `net.p2p` 时注入，授权、上传预算与日志由宿主处理 |
| `install.requestPackage(packageBase64)` | 请求宿主安装/更新插件包；宿主重新解析清单、校验签名并弹窗确认后才落盘，返回 `cancelled` / `installed` / `updated`。插件自身没有写插件目录的能力 |
| `secrets.set/remove/has` | 宿主托管密钥，只写不读；供 `net.request` 的 `auth` 引用 |
| `handlers.call(name, payload?)` | 调用本插件后台注册的 handler（渲染层 ↔ 后台 RPC），返回 JSON 值；无需轮询 storage |
| `handlers.callOther(plugin, name, payload?)` | 跨插件调用：调用方清单须声明 `handlers.call` 权限；被调用插件须在 `main.handlers` 插槽下注册 |
| `events.on(name, listener)` | 订阅本插件后台 `ctx.events.emit(name, payload)` 推送的事件；返回取消订阅函数 |

主题令牌约定：插件页面**只能用语义令牌**（`text-ink` / `bg-surface` / `border-line` 等）或 `var(--*)`，不要写死颜色；硬编码白色/黑色会让夜间主题失效。

### 动效适配约定

宿主的全局交互动效（设置 → 外观 → 交互动效）**不进入插件自绘内容**：插件页面、图库视图、设置分区、页面小组件与浮层的外框容器由宿主管理（页面入场、浮层开合退场、任务进度），容器内的自绘控件、过渡与计时器由插件自行负责；宿主在扩展外层标记 `data-msm-extension`，内置动效样式作用域到此终止。

插件要让自绘内容跟随宿主偏好，使用 `ctx.ui.motion`（只读，无需权限）：

```js
const motion = ctx.ui.motion
const state = motion.get()
// state.mode：用户档位 auto | full | reduced | off
// state.effective：生效档位 full | reduced | off（auto 已按系统减少动态解析）
// state.groups：五组开关 controls / navigation / overlays / feedback / gallery
// state.level('gallery')：该组实际生效档位；分组关闭或全局关闭时为 'off'
console.log(state.effective, state.level('controls'), motion.durations.switch)

const off = motion.subscribe(() => {
  // 偏好变化时同步插件自己的计时器、轮播、滚动或动画开关
})
```

- `full`：正常播放插件自己的过渡/回弹；`reduced`：只保留短淡入与颜色变化，去掉大幅位移、自动轮播和惯性滚动；`off`：直接显示最终状态，保留焦点、选中态、进度数值与操作结果。
- JS 驱动的计时器、自动轮播、滚动惯性必须读 `level(group)`，不要只依赖 `prefers-reduced-motion`（用户在「完整」档会忽略系统偏好，在「关闭」档会忽略系统未开启）。CSS 过渡可读取根节点 `html[data-motion]`、`html[data-motion-<分组>]` 属性或 `var(--msm-press|quick|release|switch|nav|panel|exit|load)`。
- 不要修改宿主偏好或伪造 `data-motion*` 属性；卸载时取消自己的 `subscribe` 与计时器。
- [MeowStar-Map-Plugin 的入口文件](https://github.com/QianQianLuLu1/MeowStar-Map-Plugin/blob/main/src/index.jsx) 展示了读取 `ctx.ui.motion` 的最小用法。

注册采用**暂存后提交**：激活期间贡献先进入暂存区，`activate` 成功返回后才整体落地。提交失败或激活抛错，本插件无任何贡献生效，并上报健康异常。

### hybrid 后台插件

```json
{
  "type": "hybrid",
  "entry": "index.js",
  "permissions": ["net.listen", "library.read"],
  "background": { "entry": "background.js", "mode": "service", "protocol": "NikkiSync v1" }
}
```

后台入口导出 `activate(ctx)`（可选 `deactivate()`）：

```js
export async function activate(ctx) {
  ctx.log('info', 'sync service starting')
  const options = await ctx.storage.get('options')
  await ctx.storage.set('lastStart', Date.now())
  const page = await ctx.library.list({ limit: 50 })
  ctx.log('info', `library page: ${page.items.length}`)

  const { port, addresses } = await ctx.net.serve({
    port: 27124,
    onRequest(request) {
      if (request.url === '/v1/server') {
        return { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' }
      }
      return { status: 404, body: 'not found' }
    },
    onWebSocket(socket) {
      socket.onMessage((data) => socket.send(data))
    }
  })
  ctx.log('info', `sync listening on ${port} (${addresses.join(', ')})`)
}

export async function deactivate() {}
```

- 宿主按 `mode` 把插件加载进 **job / scheduled / service / on-demand** 四类共享后台进程；同一进程可承载多个插件，卸载/停用会调用 `deactivate`。
- 生命周期：`service` 启动后常驻（会显示托盘并关闭窗口隐藏节流）；`job` 在 `activate` 完成后由宿主停用（一次性任务需在 `activate` 内 await 完成）；`scheduled` 在清单声明 `background.schedule.intervalMinutes`（1–1440），宿主按间隔停用/重启插件；`on-demand` 仅用于 handler 型插件，首次 `ctx.handlers.call` 时才拉起共享后台进程，无进行中的 handler 调用且无 `ctx.task.report({ state: 'running' })` 长任务约 5 分钟后回收进程，下次调用按需重启。
- 扫描后任务：清单声明 `background.afterScan` 的已启用后台插件，会在每次自动/手动扫描成功完成后被宿主调用对应 handler（同一插件上一轮未结束时跳过）；宿主的 `ctx.task` 进度统一显示在侧栏「任务」页（不弹浮层），插件可用 `ctx.notify(message)` 发一条自动消失的轻提示告知开始（例如「开始解码 N 张照片」）。
- 兼容说明：旧清单若使用 `scheduled` 但未声明 `schedule`，且仅声明 `main.handlers`（无 `listeners` / `protocol`），运行时会按 `on-demand` 处理并记录提示；新插件请直接声明 `mode: "on-demand"`，`scheduled` 必须提供 `schedule.intervalMinutes`。
- 后台能力当前提供 `ctx.storage`、`ctx.log`、`ctx.handlers`、`ctx.events`、`ctx.task`、`ctx.notify`、`ctx.tls.identity()`、`ctx.net.serve()`、`ctx.net.ws`、`ctx.net.probe`、`ctx.identity`、`ctx.files` 与 `ctx.paper`；TLS 私钥由宿主持有，插件只拿到 `{ fingerprintSha256, certificatePem }`，用于配对二维码/证书固定。
- **叠纸账号代查（`ctx.paper`）**：需 `paper.read` 权限；使用宿主已保存的叠纸账号会话在主进程请求奇想手账接口，令牌与 Cookie 不出主进程。`ctx.paper.notebook()` 返回奇想手账原始响应（JSON 或 Snappy 压缩 JSON 的 base64）；`ctx.paper.suitList()` 返回官方套装列表 `main/suit/list` 的原始 JSON 文本（套装名称、卡池、部件与进化信息）。未登录返回 `{ loggedIn: false }`；失败返回 `{ loggedIn: true, status?, error }`。插件不需要声明 `net.request` 或网络域名。
- 只读媒体库（`ctx.library`，需 `library.read`）：`list` / `get` / `getMany` / `count`；其中 `getMany(ids)` 一次最多 500 个 id，适合批量任务减少逐条 RPC 开销。
- **受管 WSS（`ctx.net.ws`）**：后台不能自行建 WebSocket，统一用 `ctx.net.ws.open(url)` 拿到连接 id，再 `send/close`，事件经 `onEvent` 订阅 `open/message/close/error`；地址必须落在 `network.hosts` 且 `network.ws: true`，并已获域名授权（与 `net.request` 共用授权记录，`net.ws` 插件无需声明 `net.request`），未授权时提示到插件管理页补授权（渲染层 CSP 不透传 `wss`）。宿主负责退避重连（1s×2ⁿ 至 30s）、单插件最多 2 条连接、单条消息 ≤ 1MB。
- **网络探测（`ctx.net.probe({ force? })`）**：只读、带缓存，返回 NAT 映射类型、出口与网络路径、IPv6 可用性、UDP 可达性、置信度、上行预算与今日/本月用量；失败时返回降级结果而非抛错。
- **插件身份（`ctx.identity`）**：`.summary()` 返回 `{ publicKey, fingerprint }`（32B Ed25519 公钥与 SHA-256 指纹，base64url）；`.sign(purpose, dataBase64)` 用不可导出的私钥签名，签名消息为 `purpose + "\0" + data`，`purpose` 限 `[A-Za-z0-9._-]{1,64}`、数据 ≤ 64KB。私钥按插件名持久化在 `{userData}/plugins/identities/`，卸载插件时由宿主清除。
- **handler RPC（`main.handlers`）**：后台 `activate` 中调用 `ctx.handlers.register(name, fn)` 注册处理器（需在清单 `slots` 声明 `main.handlers`）；渲染层用 `ctx.handlers.call(name, payload)` 直接调用，`await` 得到返回值。handler 名限 `[a-zA-Z0-9._-]`，入参与返回值须可 JSON 序列化且不超过 1MB（大对象走 storage/files），宿主 30s 超时；插件停止/后台退出会让进行中的调用 reject。参考实现：`plugins/nikki-decoder-plugin` 的后台 handler。
- **后台→渲染层事件（`ctx.events`）**：后台 `ctx.events.emit(name, payload)` 推送给本插件的渲染层（同插件的多个窗口都会收到），渲染层用 `ctx.events.on(name, listener)` 订阅；事件名限 `[a-zA-Z0-9._-]`，payload 须可 JSON 序列化且不超过 256KB。跨插件不互通。
- **长任务（`ctx.task`）**：后台调用 `ctx.task.report({ label, percent, message, state })` 上报各自的长任务，宿主在侧栏「任务」页与宿主扫描任务一起展示进度与「取消」按钮；`state` 为 `running` 时更新，`done`/`cancelled` 移出列表，`error` 保留并显示「关闭」按钮。用户取消时宿主发送取消信号，插件用 `ctx.task.onCancel(fn)` 监听或 `ctx.task.isCancelled()` 轮询，自行停止并上报 `cancelled`。
- **瞬时通知（`ctx.notify(message)`）**：后台向宿主发一条自动消失的轻提示（≤ 200 字），用于自动任务开始等告知；与 `ctx.task` 独立，不显示取消按钮。
- **纯主进程插件（`type: main-process`）**：无渲染层入口，只需要 `background`（entry/mode 同 hybrid），适合只提供 handler/监听/定时任务的插件；可被其他插件通过 `callOther` 调用（调用方需 `handlers.call` 权限）。`service` 模式同样会驻留托盘。
- 推荐在 manifest 先声明 Listener，运行时只绑定 handler：

```json
{
  "permissions": ["net.listen", "library.read"],
  "listeners": [
    { "id": "sync", "port": 27124, "bind": "lan", "tls": "sync" },
    {
      "id": "web",
      "port": 27125,
      "bind": "loopback",
      "strictPort": true,
      "tls": "browser",
      "origins": ["https://nikkicube.pages.dev"],
      "discoverable": true
    }
  ]
}
```

```ts
await ctx.net.serve({ id: 'web', onRequest, onWebSocket })
```

- manifest 已声明 `listeners` 时，宿主以声明为准（端口/bind/tls/origins/strictPort），运行时 id 必须匹配；未声明时仍兼容旧行为，由 `ctx.net.serve` 参数直接声明。
- `ctx.net.serve({ id?, port?, browser?, bind?, origins?, strictPort?, onRequest, onWebSocket })` 由宿主启动 HTTPS + WebSocket 监听（默认端口 27124，占用时 +1 重试），返回 `{ listenerId, port, addresses }`；同一插件可多次调用，用不同 `id` 声明多个 Listener，`bind` 可选 `lan` / `loopback`。`addresses` 为可访问 IPv4，插件只处理协议：
  - 必须在清单 `permissions` 声明 `net.listen`；首次监听由宿主弹出授权窗并持久化结果，拒绝后不再询问；插件升级版本或卸载重装会重新征求。
  - `browser: true` 使用独立的本地 CA 签发的浏览器可信证书，适合把本机数据服务直接提供给网页；默认（不传）仍是 NikkiSync 的 `wxnn.local` 自签证书，两者互不影响。
  - 浏览器服务首次启用会额外弹窗，经用户同意后把「MeowStarMap 本地 CA」加入 CurrentUser 受信任根证书；叶子证书 SAN 覆盖 `localhost`、`127.0.0.1`、`wxnn.local`，浏览器服务只监听 `127.0.0.1`，建议使用 `https://127.0.0.1:<port>`。根证书私钥仅保存在本机 `{userData}/browser-tls`，CA 私钥优先用 safeStorage 加密。
  - Chrome/Edge 读取 Windows 根证书库；Firefox 使用独立证书库，不保证自动信任。浏览器可能要求重启后才能识别新根证书。多个 Listener 之间端口不能冲突，端口回退后需要把实际 `port` 告知用户/网页。CORS、Private Network Access、配对 token、来源校验和限流仍需插件自行处理。
  - 开发机独立 mock/服务：在客户端仓库运行 `npm run dev-cert`，生成 `~/.meowstarmap/dev-cert` 下的 Dev CA 与 `localhost` / `127.0.0.1` 叶子证书并安装 CurrentUser 根信任；`--no-install` 只生成证书，`--reset` 重建。该 Dev CA 仅用于开发机，不得分发；正式运行时仍使用 `browser: true` 的宿主本地 CA。
  - 面向固定网页时传 `origins` 与 `strictPort`：`origins` 只写 `https://host[:port]`，不带路径或尾斜杠；宿主只对这些 Origin 返回 CORS 头并处理 `OPTIONS`/Private Network Access 预检，其他浏览器 Origin 直接 403；`strictPort: true` 端口占用时启动失败，不再 +1 漂移。示例：`ctx.net.serve({ browser: true, port: 27125, strictPort: true, origins: ['https://nikkicube.pages.dev'], onRequest })`。
  - 宿主提供固定发现端点 `https://127.0.0.1:27126/.well-known/meowstarmap/services`：只在有浏览器服务运行时监听，返回当前服务的 `{ plugin, listenerId, version, title, url, transports, origins, auth:'plugin' }`，不包含 token。网页先发现 `url`，再由插件完成配对鉴权；没有服务时发现端口会停止监听；27126 被占用时只记录提示，不切换端口。
  - 本地 CA 根证书安装到 CurrentUser 后不会在卸载时自动删除；需要移除时用证书管理器按指纹删除。
  - 网页媒体服务仍由插件定义：建议 `GET /v1/catalog` 返回带 `sources` 的媒体目录（`protocol` + `url` + `priority`），`GET /v1/media/:id` 直接返回 `{ file: mediaPath }` 复用宿主 Range；Bearer token/配对码由插件校验，`origins` 不能代替鉴权。Phase 1 先只提供 `https` source，后续再加 `moq` source，由插件按 `priority` 决定顺序。

#### 网页媒体服务 Phase 1（只读契约）

暖立方等网页第一版按下面契约接；宿主已提供 HTTPS、CORS/PNA、固定端口、Range 和本地 CA，插件负责鉴权、目录结构和数据适配。

```json
// manifest 关键字段
{
  "type": "hybrid",
  "background": { "entry": "background.js", "mode": "service" },
  "permissions": ["net.listen", "library.read"]
}
```

```ts
const token = await ctx.storage.get<string>('pairingToken')

await ctx.net.serve({
  browser: true,
  port: 27125,
  strictPort: true,
  origins: ['https://nikkicube.pages.dev'],
  async onRequest(request) {
    if (request.headers.authorization !== `Bearer ${token}`) {
      return { status: 401, body: 'unauthorized' }
    }
    if (request.url === '/v1/catalog') {
      const page = await ctx.library.list({ limit: 100 })
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          items: page.items.map((item) => ({
            id: item.id,
            name: item.fileName,
            kind: item.fileType,
            sources: [
              {
                protocol: 'https',
                url: `https://127.0.0.1:27125/v1/media/${item.id}`,
                priority: 0
              }
            ]
          })),
          nextCursor: page.nextCursor
        })
      }
    }
    const thumbId = Number(request.url?.match(/^\/v1\/thumbnail\/(\d+)$/)?.[1])
    if (thumbId) return { status: 200, thumbnail: { mediaId: thumbId, quality: 'standard' } }
    const id = Number(request.url?.match(/^\/v1\/media\/(\d+)$/)?.[1])
    const item = id ? await ctx.library.get(id) : null
    if (!item) return { status: 404, body: 'not found' }
    return {
      status: 200,
      // mimeOf：插件按 fileExt 映射 image/jpeg、video/mp4 等
      headers: { 'content-type': mimeOf(item.fileExt) },
      file: item.filePath
    }
  }
})
```

- 网页先请求 `https://127.0.0.1:27126/.well-known/meowstarmap/services` 发现插件实际 `url`（端口回退时也能拿到），再访问该 URL；发现接口不含 token，`origins` 仍由各插件服务声明。
- 网页只访问插件返回的 `https://127.0.0.1:<port>`；`origins` 只允许暖立方域名，宿主自动处理 `OPTIONS`/PNA。
- 配对 token 由插件自己的 UI 生成/展示，存 `ctx.storage`；每请求校验 Bearer，不依赖 Origin。
- `sources` 顺序由插件决定；Phase 1 只有 `https`，后续可加 `moq` 并调整 `priority`。
- `GET /v1/media/:id` 返回 `{ file }`，Range、路径校验和实际文件读取由宿主完成；插件需给 `content-type`。
- Phase 1 浏览/读取已可用；软删除/恢复、重命名、移动、物理删除/清空回收站与路径式导入已提供（`library.write` / `library.delete` / `library.import`）。批量改写已入库文件内容仍待宿主补齐。
  - Windows 打包环境若未找到放行规则，授权窗提供「允许并添加防火墙规则」（UAC 提权，仅放行专用/私有网络的入站）；用户取消 UAC 不影响监听，只是局域网设备可能无法连接。
  - 内置 UI 的「同步」一级页面按提供方分卡，以响应式卡片流排列：每张卡展示运行状态、监听地址/端口与证书指纹，并可「重新授权」；插件可经 `page.widget` 在所属卡片内嵌入配对/设备等界面，并可用 `size: 'full'` 声明卡片横向占满整行（默认按内容自适应），便于同时接入多个同步平台。 未注册 `page.widget` 的提供方会在卡内展示清单 `description`，若提供方声明了可见菜单页面则附带「打开」直达按钮。
  - 请求体上限 1MB：超限立即返回 413 和明确错误，不自动重试/放大；插件应减少分页或批量参数。`onRequest` 返回 `{ status, headers?, body?, bodyEncoding?, file?, thumbnail? }`。
  - 缩略图由宿主托管：返回 `{ thumbnail: { mediaId, quality?: 'low'|'standard'|'high' } }`，宿主校验媒体后按“原生缩略图 → 内存映射 → 磁盘 hash 缓存 → 生成”查找，命中不调用 sharp；插件不需要也不应该返回缩略图路径。`file` 与 `thumbnail` 输出都要求清单声明 `library.read`。
  - `file` 必须是已入库媒体路径，宿主负责读取校验与 `Range`/206；JPEG 转码后续补。
  - WebSocket 只传字符串消息，连接/关闭由宿主管理。
  - 每个 `id` 对应一个 Listener；同一插件可运行多个，不同插件也可同时监听，端口冲突由宿主直接报错。
- `ctx.registerPageWidget({ id, pageId, component, size? })` 可把插件 UI 嵌进宿主页面（需 `page.widget` 插槽）；例如同步插件把配对二维码与设备管理挂到内置「同步」页（`core:sync`），不再占用独立菜单或设置分区；档案增强插件可挂到 `core:profiles`，组件收到当前账号 `profile: { uid, nickname, level, mediaCount }`、`avatar`、`onBack`，渲染在账号详情页并负责合并后的账号头部/返回（`id` 仍不得以 `core:` 开头）。同步页卡片流支持 `size: 'full'` 让宿主卡片横向占满整行，不声明则按内容自适应。
- `ctx.library` 提供媒体库访问（读需 `library.read`，写需 `library.write`）：
  - `list({ cursor?, limit?, includeDeleted? })`：按有效更新时间（`updated_at`，缺失时回退 `modified_at`）+ id 稳定分页，默认 200、最大 500；返回 `nextCursor`，默认排除回收站，`includeDeleted` 可取删除墓碑。
  - `get(id)`：单条记录；`count()`：总数与回收站数量。
  - `trash(ids)` / `restore(ids)`：宿主软删除/恢复 1–500 条记录并广播 `media:updated`；只改数据库状态，不移动或删除物理文件。
  - `rename(id, fileName)`：宿主校验文件名并保留扩展名，更新库内路径与撤销历史。
  - `transfer(ids, mode, targetDir)`：`copy`/`move` 到目标目录；移动会更新库内路径并记录撤销历史。
  - `import({ items, removeSource? })`：把 `ctx.files` 内暂存文件（下载完成的原图/视频）迁入图库，需 `library.import`。`items[]` 每项支持 `path`（plugin-files 相对路径）、`fileName?`、`sha256?`、`tags?`、`albumKey?`、`source?`；宿主重算 sha256 去重，重名追加 ` (n)`，图片解析宽高，默认移走暂存文件（`removeSource: false` 时复制），逐项返回 `imported` / `duplicate` / `failed` 与入库后的媒体记录。单次最多 50 项。
  - `permanentDelete(ids, skipSystemTrash?)` / `emptyTrash(skipSystemTrash?)`：物理删除/清空回收站，需 `library.delete`；宿主处理系统回收站失败与记录保留。
  - 字段含 `filePath/fileName/fileType/fileSize/width/height/duration`、`createdAt/modifiedAt/updatedAt/sha256`、`favorite/rating/tags/notes/albumKey`、删除与异常标记、`editorMetadata` 原文与缓存缩略图路径；不提供任意 SQL 或改写入库文件内容。
  - 插件不得直接打开 SQLite 数据库或自行扫描图库目录；媒体库访问统一经此接口，宿主负责边界。文件路径仅用于按需读取/导出源文件，HTTP 输出仍由宿主校验。
- `ctx.files` 提供宿主托管的插件私有目录（`{userData}/plugin-files/<插件名>`）：`list(path?)`、`stat(path)`、`readBase64(path)`、`writeBase64(path, dataBase64)`、`appendBase64(path, dataBase64)`、`remove(path)`；路径必须是目录内相对路径，读 16MB / 单次写或追加 8MB / 单个暂存文件 2GB 上限；`write/append/remove` 需 `files.write`，其余需 `files.read`；卸载时整体删除。`appendBase64` 只做分块暂存，不等于导入图库，也不会绕过 1MB HTTP 请求体上限。
- 插件私有目录中的图片可在渲染层用 `plugin://<插件名>/__files__/<相对路径>` 直接展示（仅 `.webp/.png/.jpg/.jpeg`，`no-store`，越界路径返回 404），适合远程相册缩略图缓存；无需经 base64 IPC。安装目录随包图片仍是 `plugin://<插件名>/<相对路径>`。
- hybrid 的渲染层入口仍按普通插件加载；后台代码在 utilityProcess 中运行，拥有 Node 能力，**只安装可信插件**。
- 插件不得自行 spawn 常驻进程或直接 `https.createServer`；入站监听统一走 `ctx.net.serve()`，进程生命周期由宿主管理。

### 菜单树

菜单由**宿主**维护骨架并解析，不由默认 UI 插件写死：

- 插件只给页面声明 `menu: { parent?, label?, icon?, order?, hidden? }`。
- 宿主维护分组（当前内置 `settings`）、分组顺序和图标注册表，聚合成 `MenuNode[]`。
- Shell 通过 `useShellChrome().menu` 把解析后的树交给 UI 插件；默认 Sidebar 只是通用渲染器。
- 旧的 `registerSidebarEntry` 仍会合并，供 3.0 前插件兼容；新插件优先用页面 `menu` 元数据。

### 工具型插件（无菜单入口）

解码器这类插件不需要出现在侧边栏：

```js
ctx.registerMediaAction({
  id: 'decoder.decode',
  label: '解码',
  when: { fileTypes: ['image'] },
  run(files) {
    ctx.ui.openOverlay({
      title: '解码器',
      component: DecoderPanel,
      props: { files },
      size: 'lg'
    })
  }
})

// 设置项在 manifest.json 的 settings 中声明，值存于插件 storage 的 'settings' 键
await ctx.storage.set('settings', { outputDir: '...' })
```

- 动作用 `media.actions` 声明；宿主在单图详情浮层与图库多选栏注入，按 `when.fileTypes/minFiles/maxFiles` 过滤。批量动作需显式声明 `minFiles`（可大于 1）和足够的 `maxFiles`；`run(files)` 会收到全部选中媒体，未声明 `maxFiles` 时默认 1，不会出现在多选栏。图库视图组件（包括插件注册的布局）会收到 `selection` 属性，可复用宿主的选择状态；插件自身不需要再实现一套多选。
- UI 用 `ctx.ui.openOverlay` 显示；层级、遮罩、关闭、ESC 由宿主处理。
- 插件生成的图片用 `ctx.invoke('media:save-image', { suggestedName, mimeType, dataBase64 })` 保存：不带 `targetDir` 时宿主弹保存框；批量导出先经 `import:pick-directory` 选目录，再带 `targetDir` 逐张写入（重名自动加序号）。单张上限 48MB，PNG/JPEG/WebP/GIF。`import:pick-directory` 由网页/插件在后台触发时，宿主会先把主窗口临时带到前台再弹目录选择框，取消、完成或异常后恢复原本的隐藏/最小化/置顶/焦点状态。
- 视频叠加合成用 `ctx.invoke('tools:ffmpeg:status')` 检查 FFmpeg（首次用 `tools:ffmpeg:install` 触发下载到用户目录，不随安装包分发），再用 `ctx.invoke('media:render-video', { id, overlayBase64, width, height, suggestedName, startMs?, endMs?, outputHeight?, crf?, audio? })` 把透明 PNG 逐帧合进视频并另存 MP4（可选裁剪范围、720/1080/4K 高度限制、CRF 与保留原声）。`overlayBase64` 不超过 48MB；FFmpeg 未就绪时返回 `message` 而不抛错。
- 多片段/字幕/配乐视频用 `ctx.invoke('media:render-timeline', { width, height, fps: 30, fit, crf, audio, clips, layers?, music?, suggestedName })`：`clips` 为主轨素材（`mediaId/startMs/durationMs/rate/transition/overlapMs`），`layers` 为指定 `startMs..endMs` 的透明 PNG 图层（字幕等，base64 单个 ≤ 16MB），`music` 为可选 base64 配乐（mp3/wav/m4a/flac，支持音量/淡入淡出/循环）；同样依赖 FFmpeg，返回 `{cancelled, path?, message?}`。
- 需要本机字体（水印、字幕等）时用 `system:fonts:list` 取字体族列表；`system:fonts:install` 让用户选 TTF/OTF/TTC 并安装到当前用户字库（复制到 `%LOCALAPPDATA%\Microsoft\Windows\Fonts` + 写 HKCU 注册表，不需要管理员权限）；`system:fonts:read` 只读字体目录内的文件，供 `FontFace` 立即预览新导入字体。安装仅对当前用户生效。
- 设置项用 manifest `settings` 声明（见「声明式设置项」），由宿主内置 UI 统一渲染；旧 `registerSettingsSection` 自绘界面已弃用并被宿主接管。
- 参数、最近目录等用 `ctx.storage` 持久化；卸载插件会清空该插件的存储。
- 不得通过 DOM 注入伪造工具栏入口。

### 契约调用

所有 IPC 走单一通道 `contract:call`，按 zod 契约校验入参/出参：

```js
const plugins = await ctx.invoke('plugins:list', undefined)
await ctx.invoke('plugins:set-enabled', { name: 'com.example.other', enabled: false })
```

当前可用通道：`plugins:*`、`net:request`、`health:*`，以及业务域 `media:*`、`categories:*`、`profiles:*`、`history:*`、`settings:*`、`diagnostics:*`、`scanner:*`、`import:*`、`system:*`、`app:get-info`、`app:diagnostics`、`update:*`（通道表见 `src/shared/contracts/index.ts`）。第三方插件不能自行注册新通道；插件间协作请通过公开通道或 `main.handlers`（`callOther`，需 `handlers.call` 权限）。

### 生命周期与健康监测

主进程在窗口加载完成后，为每个已启用的界面插件（renderer / hybrid）布置 20s 就绪 watchdog：

1. Shell 依次 `activate` 各插件
2. 每个插件激活成功后，Shell 代发 `health:ui-ready`，watchdog 解除
3. 激活抛错 / 超时 → 弹窗定责，默认按异常处理
4. 插件页面渲染时抛错 → ErrorBoundary 捕获并上报 `health:plugin-error`
5. 判定落地：扩展插件被禁用并持久化原因（下次启动不再加载）；管理页可手动重新启用

建议：`activate` 只做轻量注册，耗时初始化放到激活之后异步执行，避免拖过 20s 窗口。同一次上报后插件会被禁用，恢复正常需在插件管理页重新启用。

## 开发与调试流程

建议直接从示例工程起步，改 `manifest.json` 的 `name` / `version` 与 `plugins/hello-plugin/src/index.jsx`：

```bash
cd meow-star-map/plugins/hello-plugin
npm install
npm run watch     # 监听 src/index.jsx，自动重建 dist/index.js
npm run pack      # 构建并压成 release/<name>-<version>.zip

# 安装验证：客户端 → 设置 → 插件管理 → 安装插件 → 选择 zip
# 安装成功后窗口自动重载，侧边栏/页面/图库视图出现即接入成功
```

示例的打包脚本按平台调用系统自带能力（Windows 用 .NET ZipFile，macOS/Linux 用 `zip`），条目名统一为正斜杠——反斜杠条目会被安装器按不安全路径整包拒绝。

本地打包的未签名插件通过文件选择安装；同名插件更新由宿主覆盖升级并保留插件数据。每次改动先升 `manifest.version`。正式打包或签名前必须先通过 `MeowStarMap-Gates` 的宿主门禁与目标插件门禁（见上文「插件签名」）；插件门禁会核对图标与菜单图标、贡献字段完整性、`slots`/`listeners` 声明，以及权限与源码实际能力是否一致（漏声明或声明未使用都会失败）。

调试要点：

- 打包运行下可用 `Ctrl+Shift+I` 打开 DevTools，查看插件 `console` 输出与执行异常
- 直接在 `%APPDATA%/meow-star-map-dev/plugins/registry.json` 观察注册结果；手动改该文件不会让未安装目录加载
- 插件被自动禁用时，管理页会显示 `健康监测：...` 或引擎不兼容原因
- 页面组件返回值受 ErrorBoundary 保护，但渲染错误会导致插件被禁用，优先在开发期排掉

## 弃用与兼容

以下能力仍可用，但**不推荐新插件使用**；宿主会在首次使用时输出明确警告：

| 能力 | 替代方案 | 状态 |
| --- | --- | --- |
| `ctx.registerSidebarEntry` | `registerPage` 的 `menu` 元数据 | 弃用中，触发 `[MeowStarMap][deprecated]` 警告 |
| manifest `slots: ["sidebar.entry"]` | 不需要声明；页面菜单由 `registerPage.menu` 决定 | 弃用中，激活时警告 |
| 未声明 manifest `listeners`、直接用 `ctx.net.serve({ port, browser, ... })` | manifest `listeners` 声明 + `ctx.net.serve({ id })` | 兼容路径，首次 serve 时写 warn 日志 |
| `ctx.registerSettingsSection({ component })` 自绘设置界面 | manifest `settings` 声明设置项，宿主统一渲染 | 过渡期宿主接管覆盖（旧组件不渲染，仅占位），激活时写 deprecation 警告；违规设置项运行时丢弃并告警、打包门禁失败 |

警告只用于提示迁移，不会阻断运行；新插件请直接使用替代方案。

## 安全模型

- 注册制阻断了「往目录里丢文件即执行」的注入路径，但插件代码在渲染进程内运行，**拥有与主界面同等的应用权限**（可调用全部已注册契约通道）。只安装可信来源的插件包
- 为执行插件 IIFE，渲染层 CSP 放开了 `'unsafe-eval'`；这是当前动态加载方案的必要代价，后续若改为受限沙箱会同步收紧
- `permissions` 中的 `net.request`、`net.listen`、`library.read`、`library.write`、`library.delete`、`library.import` 与 `files.*` 已在主进程强制校验；其余权限仍只记录，插件代码仍在渲染进程内，不能视为安全沙箱
- hybrid 后台代码运行在宿主管理的 utilityProcess 中，拥有 Node 能力；目前按“可信插件”处理，不是强隔离沙箱
- `signatures` 已实际校验：作者签名保证内容完整并钉住公钥，市场签名用构建期内置公钥离线验证；未签名插件仍允许安装（管理页标注）
- `main-process` 插件不进入 Electron 主进程，而是运行在宿主管理的共享 utilityProcess 后台中（与 hybrid 后台同类），只通过 `main.handlers` 暴露 JSON handler；跨插件调用需调用方声明 `handlers.call`，仍按可信插件模型处理，不是强沙箱

## 能力现状

| 能力 | 状态 |
| --- | --- |
| 渲染层扩展插件安装/卸载/启停 | 已支持 |
| `page` 插槽 + 页面 `menu` 元数据（宿主解析菜单树） | 已支持 |
| `sidebar.entry` 插槽（旧兼容） | **@deprecated**：已支持但弃用中，首次使用输出警告 |
| `gallery.view` 插槽（图库布局切换） | 已支持 |
| 更新源声明（`updateProviders`，核心仅内置 AtomGit） | 已支持（注册/选择/检查/下载校验/安装；`configurable` 源支持用户自定义地址） |
| 主题注册（`ctx.registerTheme`） | 已支持（注册 / 进入外观列表 / 未选过主题时默认继承 / 停用后回落日间；样式由插件注入，**须同时覆盖日间与夜间**，切换由宿主接管） |
| `settings.section` 设置分区 | **@deprecated**：自绘设置界面已由宿主接管覆盖；新插件改用 manifest `settings` 声明设置项（宿主内置 UI 统一渲染） |
| `page.widget` 页面小组件 | 已支持（按 `pageId` 挂到宿主页面；同步页按提供方分卡并支持 `size: 'full'` 整行声明，插件管理页可挂自托管更新入口，诊断页按插件折叠，游戏档案页账号详情接收 `profile` 属性） |
| `media.actions` 媒体动作 | 已支持（单图详情浮层 + 图库多选栏） |
| 宿主浮层 `ui.openOverlay` | 已支持（单层，ESC/遮罩关闭） |
| 媒体详情 `ui.openMediaDetail` | 已支持（复用图库全屏详情页，按媒体 id 打开） |
| 插件存储 `ctx.storage` | 已支持（JSON、限额、卸载清理） |
| `main.handlers` 插槽 | 已支持：后台注册 handler，渲染层 `ctx.handlers.call` 直调；跨插件 `callOther` 需 `handlers.call` 权限 |
| 长任务进度/取消 `ctx.task` | 已支持：侧栏「任务」页统一展示进度、取消信号、取消监听、失败关闭 |
| 扫描后任务 `background.afterScan` | 已支持：扫描完成后自动调用指定 handler（需 `main.handlers`），可配合 `ctx.task`/`ctx.notify` |
| 瞬时通知 `ctx.notify` | 已支持：≤ 200 字、自动消失，不显示取消按钮 |
| 宿主本机 AI `ctx.ai` | 已支持：`ai.infer` + `manifest.ai.tasks`，插件授权、模型下载/选择、统一推理；插件不得自带模型 |
| 后台→渲染层事件 `ctx.events` | 已支持：同一插件内推送，256KB 上限，按事件名订阅 |
| 纯主进程插件 `type: main-process` | 已支持：无渲染入口，后台常驻/定时/一次性运行，可暴露 handler |
| `permissions` 声明与强制 | `net.request` / `net.listen` / `library.read` / `library.write` / `library.delete` / `library.import` / `files.read` / `files.write` / `handlers.call` 已强制；其余仅记录 |
| 网络请求（`ctx.net.request`） | 已支持：https、固定域名授权、用户端点探测、SSRF 防护、限额、审计 |
| 宿主托管密钥（`ctx.secrets`） | 已支持：safeStorage 加密、只写不读、请求时注入 |
| 插件卸载 | 已支持：删除插件文件、网络/监听授权、密钥与存储（整窗重载生效） |
| 作者签名 / 市场签名校验（离线 Ed25519） | 已支持：安装时校验；作者公钥首次记录，市场公钥构建期内置 |
| hybrid 插件（渲染层 + 后台入口） | 已支持：service 常驻、job 一次性、scheduled 支持 intervalMinutes 周期重启、on-demand 按需拉起并空闲回收 |
| 后台 TLS 身份 `ctx.tls.identity()` | 已支持（宿主生成/持久化自签证书，插件只拿指纹与证书） |
| 入站 HTTPS/WS `ctx.net.serve()` | 已支持（多 Listener、`id`/`bind`、端口回退、HTTP/WS 桥、局域网地址） |
| 浏览器本地服务 `web serve` | 已支持（`browser: true` 本地 CA 可信证书、CurrentUser 根信任、独立浏览器授权；CORS/PNA/鉴权仍归插件） |
| 监听权限 `net.listen` | 已支持（清单声明；首次监听弹窗授权并持久化到插件版本） |
| 媒体库 `ctx.library` | 已支持（`library.read` 元数据；`library.write` 软删除/恢复/重命名/移动；`library.delete` 物理删除；`library.import` 路径式入库） |
| 插件私有文件 `ctx.files` | 已支持（`files.read`/`files.write`；受控目录、配额、卸载清理；图片可经 `plugin://<插件>/__files__/` 展示） |
| Windows 防火墙 | 已支持（授权窗内显式添加规则，UAC 提权；卸载不自动删除规则） |
| 后台驻留 | 已支持（存在启用的 `service` 类 hybrid / main-process 插件时显示托盘；关闭窗口仅隐藏，托盘可显示主窗口或退出） |
| 媒体流（Range/文件响应） | 已支持（仅已入库路径）；JPEG/EXIF 导出由插件实现（参考插件已提供），宿主不提供通用转码 |
| 运行时热卸载 | 不支持（整窗重载） |
| 插件市场 / 自动更新 | 未规划 |

### 插件化规划

- 分享、备份/同步、共鸣计划以扩展插件提供，不并入宿主核心。
- 网络、权限校验、宿主托管密钥、插件存储、插件文件目录、设置分区、页面小组件、媒体动作、宿主浮层、hybrid 后台进程与 job/scheduled/on-demand 调度、TLS 身份、入站 HTTPS/WS、监听授权、局域网地址、Windows 防火墙授权、托盘驻留、只读媒体库与已入库文件 Range 流已经提供；媒体转码/导出归插件实现（参考插件已自带 JPEG/EXIF），宿主不另做通用转码。后台进程按既定设计共享（不做每插件 worker 隔离，插件代码非安全沙箱）。
- 在剩余能力面就绪前，核心不内置这些功能，避免把文件权限直接塞进宿主。
