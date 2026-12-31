# 宿主能力表（Host Capabilities）

> 单一事实来源：本表由主仓库维护，随客户端版本更新；**原样复制**到插件示例仓库 `docs/HOST-CAPABILITIES.md`。
> 新增/变更契约、插件 SDK、插槽、权限或限制时必须同步本表，避免插件开发者按旧能力开发。
>
> 当前版本：**3.0.1**

## 1. 插件形态与生命周期

| 能力 | 入口 | 状态 | 说明 |
| --- | --- | --- | --- |
| 渲染层扩展插件 | `manifest.type = "renderer"` | 已支持 | IIFE + `MSM_PLUGIN`，React 由宿主注入 |
| hybrid 插件 | `manifest.type = "hybrid"` + `background` | 已支持 | 渲染 UI + 共享 utilityProcess 后台 |
| 纯主进程插件 | `manifest.type = "main-process"` + `background` | 已支持 | 无渲染入口，可暴露 handler/监听/定时任务 |
| 后台进程类别 | `background.mode` | 已支持 | `job` 一次性 / `scheduled`（`intervalMinutes`）/ `service` 常驻 / `on-demand` 首次 handler 调用拉起、空闲回收（仅 `main.handlers`，不支持监听/protocol）；`background.afterScan` 声明扫描完成后的自动 handler（配 `ctx.notify` 轻提示，进度在任务页显示） |
| 本机 AI | manifest `ai.tasks` + `permissions: ["ai.infer"]` | 已支持 | 安装包不携带模型；用户可在「设置 → AI 模型」下载/选择模型（主体分割 IS-Net / U²-NetP，图像消除 MI-GAN / LaMa，图像超分 Real-ESRGAN x4plus / Anime 6B），插件只通过 `ctx.ai.run` 提交图片并获取结果，不能读取模型文件或直接运行推理引擎 |
| 安装 / 卸载 / 启停 | 客户端「设置 → 插件管理」 | 已支持 | 注册制，不做目录扫描；启停需整窗重载 |
| 健康监测 | 20s `ui-ready` + 心跳 | 已支持 | 超时/异常自动禁用扩展插件，默认 UI 回滚 |
| 热卸载 | — | 不支持 | 采用整窗重载 |
| 插件市场 | 外部插件 `plugins/plugin-market` | 已支持 | 市场只下载，安装/更新由宿主校验与确认 |
| 作者自托管更新 | `ctx.install.requestPackage` + `page.widget` | 已支持 | 任意插件可挂到插件管理页，下载后交宿主安装/更新 |
| 目录发现 / 自动更新 | — | 未规划 | 仅客户端内安装与市场安装 |
| 每插件独立进程/沙箱 | — | 不计划 | 三类共享后台进程是既定设计，权限不是安全沙箱 |

## 2. 插槽（slots）

| 插槽 | 用途 | 状态 |
| --- | --- | --- |
| `page` | 注册页面，`menu` 元数据由宿主解析菜单树；`menu.icon` 可用内置图标名（`chart`/`map`/`store`/`shield` 等），声明了 `manifest.icon` 的插件也可用自己的图片 | 已支持 |
| `sidebar.entry` | 旧侧边栏入口（兼容路径） | **@deprecated**：可用但弃用中，宿主输出警告 |
| `gallery.view` | 图库布局切换（`{ id, label, component }`） | 已支持 |
| `settings.section` | 旧设置分区（自绘组件） | **@deprecated**：自绘设置界面由宿主接管覆盖；设置项改用 manifest `settings` 声明，宿主内置 UI 统一渲染 |
| `page.widget` | 嵌入指定宿主页面（`core:sync`、`core:settings.plugins`、`core:settings.diagnostics`、`core:profiles`）；同步页卡片流支持 `size: 'auto' \| 'full'`；`core:profiles` 在账号详情中渲染并传入 `profile: { uid, nickname, level, mediaCount }`、`avatar`、`onBack`（有该页小组件时宿主不再重复渲染账号头部） | 已支持 |
| `media.actions` | 照片详情/媒体上下文动作 | 已支持（单图详情浮层 + 图库多选栏；批量动作需声明 `minFiles`/`maxFiles`，图库视图会收到 `selection`） |
| `main.handlers` | 后台注册 handler 供渲染层 RPC | 已支持 |

## 3. 渲染层插件 SDK（`ctx`）

| API | 状态 | 说明 |
| --- | --- | --- |
| `manifest` / `invoke(channel, input)` | 已支持 | 契约调用，通道见第 6 节 |
| `registerPage / registerGalleryView / registerSettingsSection / registerMediaAction / registerPageWidget / registerSidebarEntry / registerTheme` | 已支持（`registerSettingsSection` 与 `sidebar.entry` @deprecated） | 暂存后提交；id 不得使用 `core:` 前缀；`registerPageWidget` 支持 `size: 'auto' \| 'full'` 声明同步页卡片占用尺寸；设置项请用 manifest `settings` 声明，违规项（浮窗/更新检查/主题材质）运行时丢弃并告警、打包门禁失败 |
| `storage.get/set/remove` | 已支持 | JSON，单值/单插件总量 ≤ 512KB，卸载清理 |
| `ui.openOverlay / closeOverlay` | 已支持 | 单层浮层，ESC/遮罩关闭 |
| `ui.openMediaDetail(mediaId)` | 已支持 | 打开宿主图库的全屏媒体详情页（与双击图库照片一致，含插件媒体动作） |
| `ui.motion` | 已支持 | 只读宿主动效偏好：`get()`（mode / effective / groups / reason / level(group)）、`subscribe(fn)` 变化订阅、`durations` 预设时长（与根节点 `--msm-*` 同源）；宿主负责页面/浮层/任务进度外框，插件自绘内容按偏好自行适配，见 PLUGIN-DEVELOPMENT「动效适配约定」 |
| `net.request` | 已支持 | 仅 https；域名/端点需授权；含 SSRF 防护与限额 |
| `net.p2p` | 已支持 | 渲染层受管 DataChannel：授权、上传确认线与速率预算由宿主执行；仅声明 `net.p2p` 时注入 |
| `install.requestPackage(packageBase64)` | 已支持 | 所有插件可用；请求宿主安装/更新插件包，宿主重解析、验签、确认后落盘；返回 `cancelled` / `installed` / `updated` |
| `secrets.set/remove/has` | 已支持 | safeStorage 加密，只写不读 |
| `handlers.call(name, payload?)` | 已支持 | 调用本插件后台 handler；入参/出参 ≤ 1MB，30s 超时 |
| `handlers.callOther(plugin, name, payload?)` | 已支持 | 跨插件调用；调用方需 `handlers.call` 权限 |
| `events.on(name, listener)` | 已支持 | 订阅本插件后台 `ctx.events.emit` 推送（≤ 256KB） |
| `plugin://<插件>/__files__/<路径>` | 已支持 | 渲染层直接展示插件私有目录中的图片（仅 webp/png/jpg/jpeg，`no-store`）；安装目录资源仍走 `plugin://<插件>/<路径>` |
| `ai.run(task, input)` | 已支持 | 宿主统一端侧 AI：`task` 为 `segment` / `inpaint` / `upscale`，输入输出为图片/蒙版 data URL；需声明的 `ai.tasks` 与 `ai.infer` 权限，首次使用弹窗授权，模型由宿主下载校验并按任务选用；插件不接触模型与推理运行时 |

## 4. 后台插件 SDK（`ctx`）

| API | 状态 | 说明 |
| --- | --- | --- |
| `log(level, message)` | 已支持 | 写入主进程日志 |
| `storage.get/set/remove` | 已支持 | 同上 |
| `handlers.register(name, fn)` | 已支持 | 需 `main.handlers` 插槽；返回值 JSON ≤ 1MB |
| `events.emit(name, payload?)` | 已支持 | 推送给本插件渲染层，≤ 256KB |
| `task.report({ label, percent, message, state })` | 已支持 | 统一在侧栏「任务」页展示插件长任务进度与取消；`done`/`cancelled` 移出列表，`error` 保留待关闭 |
| `task.onCancel(fn)` / `task.isCancelled()` | 已支持 | 用户取消信号 |
| `notify(message)` | 已支持 | 瞬时轻提示（≤ 200 字，自动消失）；扫描后自动任务用轻提示告知开始，进度在任务页查看 |
| `tls.identity()` | 已支持 | 返回 `{ fingerprintSha256, certificatePem }`，私钥宿主保管 |
| `identity.summary()` / `identity.sign(purpose, dataBase64)` | 已支持 | 每插件 Ed25519 身份，私钥不可导出；签名消息 `purpose\0 + data`，卸载清除 |
| `net.ws.open(url)` / `send` / `close` / `onEvent` | 已支持 | 宿主代连 WSS，地址限 `network.hosts` 且需 `net.ws`；退避重连、每插件 ≤ 2 条、单条 ≤ 1MB |
| `net.probe({ force? })` | 已支持 | 只读网络探测（NAT 类型/出口/IPv6/UDP/上行预算/用量），带缓存，失败返回降级结果 |
| `net.serve({ id?, port?, browser?, bind?, origins?, strictPort?, onRequest, onWebSocket })` | 已支持 | 多 Listener HTTPS+WS 监听；`id` 区分同一插件监听器，`bind` 选 `lan`/`loopback`；`browser: true` 使用本地 CA；`origins` 由宿主处理 CORS/PNA，`strictPort` 禁止端口回退 |
| 浏览器本地服务证书 | 已支持 | 独立本地 CA + 叶子证书（SAN `localhost` / `127.0.0.1` / `wxnn.local`），仅监听 `127.0.0.1`；根证书装入 CurrentUser 受信任根，不影响 NikkiSync 自签证书；卸载不自动删除该根证书 |
| 插件 HTTP 缩略图响应 | 已支持 | `onRequest` 返回 `{ thumbnail: { mediaId, quality? } }`；宿主优先原生缩略图/内存映射/磁盘 hash 缓存，全部未命中才生成，插件不接触缩略图路径；`file`/`thumbnail` 均需 `library.read` |
| 浏览器服务发现 | 已支持 | `GET https://127.0.0.1:27126/.well-known/meowstarmap/services`，仅在实际有浏览器服务时监听；只返回 endpoint 元数据，不含 token，鉴权仍由插件负责；27126 被占用时只提示，不切换端口 |
| Listener 声明 | 已支持 | manifest `listeners` 声明 id/transport/bind/port/strictPort/tls/origins/discoverable；运行时 `ctx.net.serve({ id })` 绑定 handler，同一插件可多 Listener |
| `library.list/get/getMany/count` | 已支持 | 只读媒体库分页/单条/批量（最多 500 个 id）/计数，需 `library.read` |
| `library.trash(ids)` / `restore(ids)` | 已支持 | 宿主软删除/恢复媒体记录（1–500 个），需 `library.write`；文件仍由宿主管理 |
| `library.rename(id, fileName)` / `transfer(ids, mode, targetDir)` | 已支持 | 宿主重命名/复制/移动文件并维护库内路径与撤销历史，需 `library.write` |
| `library.import({ items, removeSource? })` | 已支持 | 把 plugin-files 暂存文件迁入图库：宿主重算 sha256 去重、重名加序号、解析图片宽高、可写标签/相册/来源，默认移走暂存文件；单次 ≤ 50 项，需 `library.import` |
| `library.permanentDelete(ids)` / `emptyTrash()` | 已支持 | 宿主物理删除/清空回收站，需 `library.delete`；带失败熔断与记录保留 |
| `files.list/stat/readBase64/writeBase64/appendBase64/remove` | 已支持 | 插件私有目录；读取 ≤ 16MB，单次写入/追加 ≤ 8MB，暂存文件 ≤ 2GB；需 `files.read` / `files.write` |
| `paper.notebook()` | 已支持 | 用宿主已保存的叠纸账号会话查询奇想手账，返回原始 Snappy/JSON 响应 base64；需 `paper.read`，令牌不出主进程 |
| `paper.suitList()` | 已支持 | 用宿主已保存的叠纸账号会话读取官方套装列表 `main/suit/list`，返回原始 JSON 文本；需 `paper.read`，令牌不出主进程 |

## 5. 权限

| 权限 | 强制 | 说明 |
| --- | --- | --- |
| `net.request` | 是 | 必须同时声明 `network`；域名/端点授权后可用 |
| `net.ws` | 是 | 受管 WSS；必须同时声明 `network.ws: true`，且只连 `network.hosts` 内的 `wss://` |
| `net.probe` | 是 | 只读网络探测 |
| `net.p2p` | 是 | 点对点传输；首次使用弹窗授权，上传按预算确认 |
| `net.listen` | 是 | 首次监听弹窗授权，按插件版本持久化；`browser: true` 另需一次根证书安装授权 |
| `library.read` | 是 | 只读媒体库 |
| `library.write` | 是 | 软删除/恢复、重命名、复制/移动媒体文件 |
| `library.delete` | 是 | 物理删除/清空回收站；比 `library.write` 更危险 |
| `library.import` | 是 | 把插件暂存文件迁入图库（写库 + 移出插件目录） |
| `files.read` / `files.write` | 是 | 插件私有文件目录 |
| `handlers.call` | 是 | 跨插件 handler 调用 |
| `paper.read` | 是 | 使用宿主已保存的叠纸账号会话代查奇想手账；令牌由宿主保管，不暴露给插件 |
| 其他声明 | 否 | 仅记录，不代表能力存在；权限不是安全沙箱 |

## 6. 契约通道（`contract:call`）

| 域 | 代表性通道 | 状态 |
| --- | --- | --- |
| app | `app:get-info` / `app:diagnostics` | 已支持；诊断含系统版本、Windows 激活、宿主签名与 app.asar 哈希 |
| window | `window:get-state/minimize/toggle-maximize/close/set-fullscreen/raise-popups` | 已支持（raise-popups 置顶插件独立窗口） |
| media | `media:list/get/get-metadata/facets/set-rating/set-tags/set-notes/set-favorite/set-category/set-account/rename/reveal/export/transfer/restore/permanent-delete`、`media:save-image`（PNG/JPEG/WebP/GIF）、`media:render-video`、`media:render-timeline` | 已支持；`media:render-video` 把透明叠加图合进单个视频（可选 `startMs/endMs/outputHeight/crf/audio` 剪辑压缩）；`media:render-timeline` 由宿主 FFmpeg 合成主轨片段（照片/视频、裁切、倍速、8 种转场）、指定时段的透明 PNG 图层（字幕/水印）与配乐混音；均依赖 FFmpeg |
| tools | `tools:ffmpeg:status` / `tools:ffmpeg:install` | 已支持；FFmpeg 不打进安装包，首次使用时下载到 `{userData}/tools/ffmpeg`（无管理员）；构建期 `MSM_FFMPEG_SOURCES` 注入多个候选源（`url#sha256`），运行时测速选最快、失败自动切换，运行期同名环境变量可覆盖 |
| categories | 分类树增删改查与排序 | 已支持 |
| profiles | 游戏档案列表/新增/删除 | 已支持 |
| scanner | `scanner:status/start/stop/detect-roots/...` | 已支持 |
| import | 导入根列表/添加/移除/启用；`import:pick-directory` | 已支持；后台触发时宿主先把主窗口带到前台，取消/完成/异常后恢复原隐藏、最小化、置顶与焦点状态 |
| system | `system:fonts:list` / `system:fonts:install` / `system:fonts:read` | 已支持；字体族列表、当前用户字库安装（写 `%LOCALAPPDATA%\Microsoft\Windows\Fonts` + HKCU，无需管理员）、读取字体文件供 `FontFace` 预览 |
| settings | 通用设置读写（含首页样式 `homeMode`、大屏轮播来源 `heroSource` 与自定义轮播媒体 `heroCustomIds`） | 已支持 |
| paper / map | `paper:status/login/logout`、`map:overview/sync` | 已支持；登录在独立弹窗打开叠纸账号授权页面（`myl.nuanpaper.com`），令牌只保存在主进程持久分区并由主进程调用 `myl-api.nuanpaper.com`；工作台读取登录后的账号信息（昵称/等级/头像）与收集进度，支持发起游戏数据同步；已安装的暖暖档案插件可经后台 `paper.read` 代查奇想手账/套装列表，增强工作台档案卡并在游戏档案账号详情展示套装抽数（插件缺失时静默隐藏） |
| history | 操作历史与撤销 | 已支持 |
| diagnostics | 日志/崩溃目录与清理 | 已支持 |
| update | 更新源配置、检查、下载安装 | 已支持 |
| health | `health:ui-ready` / `health:plugin-error` | 已支持 |
| plugins | 插件列表/安装/卸载/启停/入口源码/安装包/网络与监听/存储/密钥/handler | 已支持 |
| tasks | `tasks:list` / `tasks:cancel` / `tasks:dismiss` | 已支持；任务页统一展示宿主扫描任务与插件长任务，可取消运行中任务或关闭失败记录 |
| ai | `ai:models` / `ai:model-select` / `ai:model-download` / `ai:model-remove` / `ai:grants` / `ai:grant-revoke` / `ai:run` | 已支持；模型目录下载管理、按任务选择、插件授权与统一推理 |
| net | `net:request` | 已支持 |

## 7. 宿主事件（`contract:event`）

| 事件 | 载荷 | 状态 |
| --- | --- | --- |
| `scanner:progress` / `scanner:complete` | 扫描状态/结果 | 已支持 |
| `media:updated` | `{ reason }` | 已支持 |
| `plugins:task` | 插件长任务进度 | 已支持 |
| `plugins:notice` | 插件瞬时通知 | 已支持 |
| `ai:model-progress` | 本机 AI 模型下载进度 | 已支持 |
| `plugins:event` | 插件后台推送事件 | 已支持 |
| `settings:changed` | 通用设置更新后的完整设置对象 | 已支持 |
| `window:state` / `window:resized` / `window:fullscreen` | 窗口状态 | 已支持 |

## 8. 限制与配额

| 项目 | 上限 |
| --- | --- |
| 插件 zip | 20MB；解压总量 100MB；条目 ≤ 1000；单文件 ≤ 20MB |
| 渲染层入口源码（IPC） | 10MB |
| `ctx.storage` | 单值/单插件总量 512KB |
| handler 入参/返回值 | 各 1MB；调用超时 30s |
| 插件事件 payload | 256KB |
| 网络请求体/响应体 | 5MB / 20MB；超限直接失败，不自动重试或放大，插件应减少分页/批量 |
| 入站 HTTP 请求体（`net.serve`） | 1MB；超限立即 413，插件应减少分页/批量 |
| `ctx.files` 单文件读取/写入 | 16MB / 8MB |
| `media:save-image` 单张图片 | 48MB（PNG/JPEG/WebP/GIF） |
| `media:render-video` 叠加图 | 48MB（透明 PNG；输出 MP4 可选保留原声） |
| `media:render-timeline` | 主轨最多 72 片段；定时图层最多 48 个、单个 PNG 12MB（base64 16MB）；配乐 base64 上限 180MB（约 128MB 音频）；输出 MP4 上限 2 GiB |
| `ai:run` 输入输出 | 单个 data URL ≤ 24 MiB 字符；分割图片 ≤ 4096px / 1600 万像素；模型文件 ≤ 512MB |

## 9. 签名与来源

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 作者签名（Ed25519） | 已支持 | 安装校验；公钥指纹按插件名固定，换钥拒绝 |
| 市场签名（Ed25519） | 已支持 | 构建期内置公钥（默认在 `config/marketplace-pubkeys.ts`，可用 `MSM_MARKETPLACE_PUBKEYS` 覆盖）；未配置时拒绝 |
| 未签名插件 | 允许 | 管理页标注「未签名」 |
| 更新源声明 | 已支持 | `updateProviders` 仅提供 feed 描述符，下载与校验在主进程 |

## 10. 已知未实现 / 暂缓

- 运行时热卸载（需整窗重载）；自动更新未规划；插件市场由外部插件提供。
- 浏览器本地服务提供证书信任、固定端口和可选 Origin/CORS/PNA 处理；服务发现、配对鉴权与 source 优先级仍由插件处理。
- 任务页统一展示宿主扫描任务与插件后台 `ctx.task`；扫描状态契约仍走 `scanner:*`。
- `permissions` 非安全沙箱；后台为共享 utilityProcess。
- 首页支持大屏模式（默认照片/随机/自定义轮播）与工作台模式（叠纸账号登录 + 收集进度）；叠纸账号密码不在本应用内处理，仅在官方页面登录后捕获会话令牌。
- i18n 暂缓；2.x 进阶能力（pHash、编辑器、分享、备份/共鸣、水印/解密等）为独立插件规划，不在宿主核心；视频转码以 `media:render-video`（FFmpeg 叠加合成）与 `media:render-timeline`（主轨 + 定时图层 + 配乐）提供最小载体。
