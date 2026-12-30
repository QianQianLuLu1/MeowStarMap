# Nikki 解码器插件（nikki.decoder）

喵星图 3.0 的内置主进程插件，供图库详情、足迹地图、数据报告、相机工坊等通过 `ctx.handlers.callOther` 调用。插件没有页面或菜单，声明 `library.read`、`files.read`、`files.write`（持久化解码缓存）。调用方需要 `handlers.call` 权限。

1.2.0 对照 [RanAxro/nikki_albums 的 0abcca1](https://github.com/RanAxro/nikki_albums/tree/0abcca1136a104a5134313be5d8f15ddbdd0b4c1) 实现本地解析。保留原有 7 个处理器和结果契约 v1，新增 7 个处理器。高级功能依赖插件自建的 Windows x64 参数桥。运行时不下载文件，不访问游戏服务器。

宿主启动自动扫描完成后，会按清单 `background.afterScan` 调用 `auto-decode`：扫描图库中高清游戏原图（跳过 LowQuality 与截图），通过 `ctx.notify` 提示「开始解码 N 张照片」，随后按批增量解码（只处理无缓存或文件修改时间变化项）并写入基础结果缓存；该自动任务在侧栏「任务」页显示解码进度并支持取消，不弹常驻进度浮层。解码器以 `service` 模式启动，缓存上限 6000 张，基础结果压缩持久化到插件私有目录 `cache/media-cache.v1.json.gz`，下次启动自动恢复；地图/报告等消费方通过 `decode-cached` 统一读取缓存，不再各自触发解码任务；详情/工坊等按需调用解码。

**短码和完整参数的区别**　搭配码本身可读出时间戳与账号字节，家园码本身可读出服务器。解析完整服饰、配饰和家园摘要需要用户提供相应的本地缓存原文或备份。上游从网络补齐缓存的步骤没有接入。相机参数码可以直接离线解析。

## 调用入口

```ts
const call = (name: string, input?: unknown) => ctx.handlers.callOther('nikki.decoder', name, input)
const info = await call('info')
const one = await call('decode', { id: 123 })
const batch = await call('decode-many', { ids: [123, 456], includeDetails: true })
const camera = await call('camera-params-parse', { text: cameraCode })
const outfit = await call('share-payload-parse', { type: 'cloth-diy', text: cacheText })
```

| 处理器 | 输入 | 主要返回值 |
| --- | --- | --- |
| `info` | 无 | 原 DLL 的 `ok/abi`、参数桥的 `bridge.ok/abi`、`upstreamCommit`、`capabilities`、`supportedFormats`、`offline` |
| `decode` | `{ id, uid?, includeDetails? }` | `photo`、`exif` 与默认开启的 `details` |
| `decode-many` | `{ ids, includeDetails?, includeExif? }` | `results[]`、`summary`、`pendingIds?`。静默批量解码，本身不上报任务；默认只返回基础字段并读取 EXIF，自动解码在后台批量调用并自行上报任务进度，地图/报告只读缓存 |
| `decode-cached` | `{ ids }` | 只读统一缓存查询：返回已有基础解码结果 `results[]` 与未命中 `missingIds`，不触发文件读取、DLL 解码或任务 |
| `auto-decode` | `{ success, found, saved }`（宿主扫描完成后自动调用） | 自动枚举并批量解码高清游戏原图，返回 `total/processed/failed` |
| `camera-params-parse` | `{ text }` | 独立相机码、JSON 数组、`{"camera":[…]}`、`{"CameraParams":"…"}` 或 CSV → `cameraVersion`、`camera` |
| `share-code-parse` | `{ text, hint?, payload? }` | `type`、`normalized`、`candidates`、`result`。可附带对应搭配或家园缓存 |
| `share-payload-parse` | `{ type, text }` | 直接解析搭配或家园原文，无需先提供短码 |
| `share-history-parse` | `{ text }` | 按时间降序的 `entries[{roleId,timeStamp,shareCode}]` 和不合法条目的原始下标 `rejected[]` |
| `share-qr-parse` | `{ id }`、`{ dataBase64 }`、`{ text }` 三选一 | 从图库图片、图片字节或上游二维码 JSON 信封提取 `shareCode` |
| `params-export` | `{ items, formatVersion?, includeSensitive?, exportedAt? }` | 带 SHA-256 完整性校验的 `archive`，默认 v1，完整详情选 v2 |
| `params-import` | `{ archive }` | 对象或 JSON 字符串 → `accepted[]`、`rejected[]`、`summary` |
| `parambox-import` | `{ manifestBase64, includeSensitive? }` | 上游 MessagePack 清单 → `box: {sets,tags,items}` |
| `parambox-export` | `{ box, includeSensitive? }` | `manifestBase64`，使用上游数字键和类型编号 |
| `result-read` | `{ token, index }` | 按零基序号读取 `dataBase64`，用法见下文 |
| `cache-clear` | `{ scope? }` | 清理 `all`（默认）、`media` 或 `share-code` 缓存及相应分段结果；清理 `media`/`all` 时同时删除持久化缓存文件 |

各处理器统一返回 `ok/status/contractVersion/decoderVersion`。部分成功用 `status: 'partial'` 和 `warnings[]` 标明缺失项，失败附带 `code/error`。日志只记录处理器名、状态、错误码、数量、耗时和版本等固定字段，不写路径、UID、坐标、原码、原文或异常堆栈。

## 照片与镜头

- 图库读取从 `ctx.library.get(id)` 开始。按有效手填 UID、路径中的 9–16 位账号目录、图库记录 `accountUid` 的顺序取账号。无 UID 时尝试上游通用相机方式，成功时 `photo.uid` 为空串，归档时省略。非法手填值会触发 `UID_IGNORED`。
- 仅在主图失败或没有有效载荷时，通过 `ctx.library.list` 分页查找已入库的同名 `NikkiPhotos_HighQuality` 副本。低清图限同账号目录，`ScreenShot` 限同一游戏目录。无法排除多个账号重名时不自动选取。批次内共用查询结果，不扫描游戏目录。
- 基础 `photo` 保留原字段，包括游戏日期和时间、世界 ID、坐标、地点、天气、风向风力、拍照模式、多人和编辑标记、焦距、变焦、滤镜、光源与镜头位置。缺失坐标不会推成原点。另读 EXIF 的相机、镜头、ISO、光圈、曝光、焦距和时间。顶层未知字段只保留数量与摘要。
- `details.kind` 为 `nikki-photo`、`clock-in`、`collage` 或 `diy`。普通与打卡照片可包含 `photography`、`camera`、`nikki`、`momo`、`multiPlayer`、`normalDressing`、`tag`。可读取任务与编辑状态、服装与染色、祝福闪光、挂点变换、武器、交互物、坐骑和载具。拼图保留模板、子图布局和 `regionPictures[].oriCustomData`，最多 128 张。部分损坏时 `regionIndices` 指明保留项在原图中的位置。
- 相机行按长度和标志区分 v1（31）、v2（32 或 40）、v3（44）。未知行只保留可读基础字段并发出 `CAMERA_VERSION_UNKNOWN`。完整结果包括相机与组件变换、竖拍、光圈档位、晕影、泛光、亮度、曝光、对比度、饱和度、鲜艳度、高光、阴影、滤镜、光源、大喵动作及暖暖姿势。独立相机的 `cameraFocalLength` 是原始滑杆，`focalLength` 是毫米。照片自带的镜头数值优先。缺失相机码时 `details.camera` 仍可提供照片内的已知值。
- 单图和拼图子图都会从旧版 `NormalPhotoInfo.PhotoInfo` 或 `normal_photo_info.photo_info` 读取普通服饰。武器、坐骑、载具或任务等可选字段损坏时，保留可读内容，通过 `details.partialFields` 和 `warnings` 标出受影响的字段。
- `details.labels` 和 `camera.labels` 提供上游中文名称，原有数值和 ID 继续返回。未知 ID 用“未知”表示，无值用 `null` 表示。

## 分享码和本地原文

- `hint` 支持 `auto`（默认）、`camera`、`cloth-diy`、`home-build`。规范化全角字符、引号、零宽字符、多行与聊天文案。长码按上游规则尝试相机解码，短码按提示及尾部 `#` 选择本地校验顺序。候选最多 64 个，每个不超过 4096 字符。不同有效码同时存在时返回 `SHARE_CODE_AMBIGUOUS`。
- 相机码的 `result` 包含 `cameraVersion/camera`。搭配码包含 `timestamp/uidBytesHex`。家园码包含 `server` 及顶层 `labels.server`。附带的原文损坏时保留本地码字段，返回部分成功。
- `share-payload-parse` 的 `type` 仅接受 `cloth-diy` 或 `home-build`。搭配原文兼容 `Content.Content` 和照片 DIY 的 `Content` 信封。保留基础 `result.payload`，在 `result.details` 中提供套装、服饰分组、染色、特效、贴图、平铺、挂点及隐藏状态。支持嵌套的游戏 IdMap。损坏挂点单独剔除，未知配饰核心只留摘要。
- 家园原文提供 `name/coverImage/mapId/lastModifyTime/uid/gameArea/templateType/furnitureCount/version`。长 UID 以十进制字符串保留。只返回上游摘要，不展开家具列表。
- 分享历史原文为 `[{ "RoleID": "…", "TimeStamp": 123, "ShareCode": "…" }]`。二维码文本为 `{"Content":{"Content":"…"}}`。支持 PNG、JPEG、WebP 图片中的二维码。提取的分享码可交给 `share-code-parse` 继续验证。

## 归档与隐私

`msm.nikki.params` 使用规范化 JSON 计算 SHA-256，校验传输完整性。导入时先校验整个归档，再逐项校验。未知版本拒绝导入，部分损坏时保留合格项。

| 版本 | 条目 | 默认导出行为 |
| --- | --- | --- |
| v1（默认） | `photo-params` 的 `data`，`cloth-diy/home-build` 的 `code/local` | 省略照片 UID 与 `uidBytesHex`。保持旧行为，调用方传入的搭配 `payload` 原文仍会保留 |
| v2 | 以上三类可附带 `details`，另支持 `{kind:'camera-params', cameraVersion, data: camera}` 和小数秒 | 递归去除 UID、角色 ID、账号字节、原始路径及 `payload`。需要保留上述字段时显式传 `includeSensitive: true` |

分享码、位置、名称等业务数据仍可能识别个人，公开归档前请自行确认。处理器的本地解码结果本身可能含账号。分享码缓存仅驻留内存（最多 200 项）；基础照片解码结果（最多 6000 项）会压缩持久化到插件私有目录 `cache/media-cache.v1.json.gz`，仅保存在本机，`cache-clear({ scope: 'media' | 'all' })` 会删除该文件，卸载时由宿主清理插件私有目录；分段结果仅驻留内存。

上游 ParamBox 是独立格式，`manifest` 存集合、标签及相机、搭配、家园条目。处理器只转换清单，默认省略 `originImagePath`。清单参考上游的数字键与 0/1/2 类型编号。重复 UUID、越界文件名、未知编号会导致拒绝转换。目录备份使用下方本地工具，会保留原始路径及封面字节，适合私有备份。

## 限额和续读

宿主调用的单次 JSON 入参和返回值各不超过 1 MiB。图片和二维码文件上限 10 MiB。分享文本、参数原文和历史文本各限 256 KiB。归档导出最多 200 项，导入最多 500 项，文件不超过 512 KiB。批量解码每次最多 200 个不同 ID，25 秒软预算，静默执行；自动解码用 `ctx.notify` 告知开始数量，并在侧栏「任务」页显示进度、支持取消；`decode-cached` 每次同样最多 200 个 ID，仅读取缓存。调用方可将 `pendingIds` 作为下一批的 `ids`。

超过 1 MiB 的结果可能返回 `RESULT_CHUNKED` 和 `resultRef`。依次读取 `0..chunks-1`，将各段 Base64 分别还原成字节后拼接，再统一解码 UTF-8 和 JSON，避免多字节字符断开。令牌有效期为 120 秒，每段 512 KiB 原始字节，单份结果上限 32 MiB，同时最多 8 份、合计 48 MiB。缓存清理或淘汰后需重新解析。大于调用限额的输入请用本地工具。

## 构建和验证

使用 Node.js 22.12+ 与 Windows x64。构建参数桥需要稳定版 Rust MSVC 工具链、Visual Studio C++ 构建工具与 Windows SDK（开发机上 `cargo` 位于 `%USERPROFILE%\.cargo\bin`，未写入默认 PATH，构建前需在会话中临时前置）。运行时仅加载插件目录里的 DLL。Rust 源码及锁文件在 `native/`，生成的 `lib/nikki_params_bridge.dll` 不纳入版本管理。

面向最终用户：客户端目标平台为 Windows x64，发布包已包含编译好的 `lib/nikki_params_bridge.dll` 与 `lib/nuan5_decryption.dll`，无需安装 Rust、MSVC 或 Windows SDK。两个原生 DLL 运行时依赖 `VCRUNTIME140.dll`，即 Microsoft Visual C++ 2015–2022 Redistributable (x64)；UCRT 由 Windows 10/11 系统自带。缺少运行库时插件按设计降级（`info.bridge.ok=false`，基础照片/EXIF 仍可用，参数桥功能不可用），需要完整功能请安装 VC++ 2015–2022 x64 运行库。

```powershell
# 在插件目录运行
npm ci
npm run typecheck
npm test
npm run test:native
cargo fmt --manifest-path native/Cargo.toml --check
cargo clippy --manifest-path native/Cargo.toml --all-targets --locked -- -D warnings
npm run build
npm run smoke
node scripts/probe.mjs
```

`npm run build` 先以 `cargo build --locked --release` 构建参数桥，再生成 `dist/background.js` 和 `dist/offline.js`。开发环境重启后由宿主装配。内置发行目录沿用现有 `build:builtin` 流程，只装配后台入口、`lib/`、许可和运行依赖。CLI 只用于本地开发与离线备份，不作为宿主处理器运行。内置插件不可独立安装、禁用或卸载。

原 DLL 不可用时 `info.ok` 为假，图片解码仍尽可能返回 EXIF。参数桥不可用时 `info.bridge.ok` 为假，基础照片和搭配字段仍可用，图片识别二维码和 ParamBox 转换会返回 `BRIDGE_UNAVAILABLE`。未成功加载的库约 30 秒后可重试。

## 本地工具

```powershell
node dist/offline.js --help
node dist/offline.js info
node dist/offline.js photo .\照片.jpg 123456789
node dist/offline.js photo-json test/fixtures/photo-v3.json
node dist/offline.js camera test/fixtures/upstream-camera.txt
node dist/offline.js share .\分享码.txt .\对应缓存.json
node dist/offline.js cloth .\搭配缓存.json
node dist/offline.js home .\家园缓存.json
node dist/offline.js history .\diy_history_sharecode.json
node dist/offline.js qr .\二维码.png
node dist/offline.js archive-export .\含items的请求.json
node dist/offline.js archive-import test/fixtures/archive-v1.json
node dist/offline.js box-list .\ParamBox\manifest
node dist/offline.js box-unpack .\ParamBox .\展开
node dist/offline.js box-pack .\展开 .\新备份
node dist/offline.js box-merge .\备份一 .\备份二 .\合并结果
```

文本输入可用 `-` 从标准输入读取。本地搭配、家园、历史和二进制清单文件可达 16 MiB。默认查看结果会隐藏账号字段，使用 `--sensitive` 保留。目录命令只写到新的输出目录，不覆盖源数据，不跟随封面目录和文件链接。合并以修改时间较新的条目为准，时间相同、集合或标签重名标识时保留第一份，删除标记一起合并。缺少封面时返回 `partial` 和 `missingImages`。

## 许可

原版 `nuan5_decryption.dll` 未修改。复用的 Rust 模块、中文名称、相机样例与适配范围见 [第三方声明](NOTICE.txt)、[上游 MIT 许可](native/upstream/LICENSE) 和 [依赖许可](lib/THIRD-PARTY-LICENSES.txt)。
