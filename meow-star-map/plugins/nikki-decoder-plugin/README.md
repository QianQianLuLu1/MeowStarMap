# Nikki 解码器插件（nikki.decoder）

**内置主进程插件**：随客户端发行（打包后位于 `resources/builtin-plugins/nikki.decoder`），由宿主静态装配，设置页标记「内置」，不可禁用、不可卸载，安装包同名的第三方插件会被拒绝。

本地离线解码 Nikki 游戏照片与分享码参数，供信息卡、数据报告、足迹地图、相机工坊等插件通过 `callOther` 调用；也可作为主进程内置插件与跨插件调用的参考实现。**不发起任何网络请求**，权限仅 `library.read`。

## Handler 契约（`main.handlers`，入参/返回值 JSON ≤1MB）

| Handler | 入参 | 说明 |
| --- | --- | --- |
| `info` | 无 | DLL 自检；返回 `ok/abi/platform/contractVersion/decoderVersion/capabilities/supportedFormats`，DLL 不可用时 `ok:false` + `status:'decoder-unavailable'` |
| `decode` | `{ id, uid? }` | 单图解码；保留旧字段 `ok/photo/exif/error`，新增 `status/code/warnings/contractVersion/decoderVersion` |
| `decode-many` | `{ ids }`（≤200，去重保序） | 批量解码；返回 `results[]`、`summary`、`pendingIds?`；25s 软预算、可选任务取消（`ctx.task`）、内存缓存 300 条 |
| `share-code-parse` | `{ text, hint?, payload? }` | 分享码识别与规范化；只用 DLL 本地解析，返回 `type/normalized/candidates/result/warnings` |
| `params-export` | `{ items, includeSensitive?, exportedAt? }` | 参数归档导出（`msm.nikki.params` v1，sha256 完整性，默认脱敏） |
| `params-import` | `{ archive }`（对象或 JSON 字符串） | 归档校验与逐项导入；单条非法进 `rejected[]`，其余 `accepted[]` |
| `cache-clear` | `{ scope?: 'all' \| 'media' \| 'share-code' }` | 清理内存缓存（不落盘） |

统一状态 `status`：`ok` / `partial` / `invalid-input` / `limit-exceeded` / `not-found` / `unsupported-type` / `corrupted-format` / `version-unknown` / `decoder-unavailable` / `decoder-error` / `cancelled`。所有 handler 永不向宿主抛错；失败返回 `{ ok:false, status, code, error }`（`error` 为固定中文短句，不回显路径/载荷）。

### 图片解码（保持兼容 + 新增）

- 数据来源：宿主 `ctx.library` 给出的文件路径；UID 优先取路径中的 9–16 位数字目录，非法 `uid` 参数被忽略并给出 `UID_IGNORED` 警告，路径无 UID 时回退相机密钥
- 低清副本回退：`NikkiPhotos_LowQuality` 与 `X6Game\ScreenShot` 的文件本身不携带载荷；解出空数据（或无法解码）时自动改用同名 `NikkiPhotos_HighQuality` 副本再解一次，截图路径缺失的 UID 也从高质副本路径反推
- 照片字段：拍摄时间（游戏天/时分秒）、世界坐标、世界 ID、城市名、完整地点名、天气、拍照模式、风力（`windIntensity/windDirection`，保留 0 值）、相机参数（焦距 mm、变焦倍率、`f/x` 光圈文本、晕影、滤镜/光源与强度、镜头旋转与位置）
- 相机参数版本按结构判定（长度 + flag + 元素类型一致性）：`cameraVersion` 为 `v1`(31) / `v2`(32 或 40) / `v3`(44) / `unknown`；V2/V3 追加解析 `camera.momoAction`，V3 追加 `camera.nikkiPose`。无法匹配时不猜字段：`unknown` + `status:'partial'` + `CAMERA_VERSION_UNKNOWN` 警告，仅保留可直读字段
- 载荷格式 `photo.format`：`v3+` / `v3` / `normal` / `v1` / `unknown`；JSON 非法 → `PHOTO_JSON_INVALID` 警告 + `partial`；文件可读但无 `CameraParams` → `PARAMS_NOT_CONTAINED` 警告；相机参数解出但无法解析 → `PARTIAL_FIELDS(cameraParams)` 警告
- 未知顶层字段只留摘要 `unknownSummary: { count, sha256 }`，不进入 UI 承诺
- 同时解析 EXIF（Make/Model/Lens、ISO、光圈、曝光、焦距、拍摄时间），字段与格式化结果和宿主 `media:get-metadata` 保持一致；通常为 `null`

### 分享码（`share-code-parse`）

- `hint`：`auto`（默认）/ `cloth-diy` / `home-build`，只影响尝试顺序，不跳过 DLL 校验
- 规范化候选：NFKC、去零宽字符与全角空格、统一换行、去控制字符、trim、剥一层成对引号/括号、多行逐行、去空白变体、行内 8 位以上类码 token；候选 ≤4096 字符、最多 64 个，重复去重保序
- 最终 `normalized` 是 DLL 本地解析唯一接受的候选原文；多个不同有效码 → `SHARE_CODE_AMBIGUOUS`（不猜）；无有效码 → `INVALID_SHARE_CODE`；空文本 → `SHARE_CODE_EMPTY`
- 搭配码本地字段：`result.timestamp`（正整数或 `null`）、`result.uidBytesHex`（仅本地 RPC 返回，不写日志、默认不进导出）；家园码：`result.server`（正整数或 `null`）
- 可附带 `payload`（用户导入/备份的搭配码原始参数文本，≤256KB）做结构化解析：`Content.Content` 信封校验、IdMap `[:k:v,...]` 预归一化、`wearingClothes` 十位服饰 ID 拆解（`species/state/clothType/outfitFeature`）、`patternData/nsHiddenData` 数值表、`wearingDIYInfos` 自定义配饰 `CoreData` 判别为 `Hair` / `GeneralRgba` / `SpecialEffect` / `PatternCreation` / `PatternCreationExt`，无法判别的只留 `coreDigest: { count, sha256 }`。payload 非法时本地字段照常返回，`status:'partial'` + `PAYLOAD_INVALID`
- 明确不绑定、不调用 DLL 的 `cloth_diy_decode_network` / `home_build_decode_network`（静态守卫测试覆盖）

### 参数归档（`params-export` / `params-import`）

```json
{
  "format": "msm.nikki.params",
  "formatVersion": 1,
  "decoderVersion": "1.1.0",
  "exportedAt": "可选 ISO 时间",
  "items": [
    { "kind": "photo-params", "id": 1, "data": { "format": "v3+", "cameraVersion": "v3", "worldId": 1, "...": "..." } },
    { "kind": "cloth-diy", "code": "规范化码", "local": { "timestamp": 1700000000 }, "payload": "可选原始参数文本" },
    { "kind": "home-build", "code": "规范化码", "local": { "server": 42 } }
  ],
  "integrity": { "algorithm": "sha256", "value": "<hex>" }
}
```

- 完整性：对 `{ format, formatVersion, decoderVersion, exportedAt?, items }` 的规范化 JSON（键按字典序递归排序）计算 sha256；导出字节级确定
- 脱敏：`photo-params.data.uid` 与 `cloth-diy.local.uidBytesHex` 仅在 `includeSensitive: true` 时输出
- 限额：导出 1–200 项、序列化后 ≤512KB；导入 ≤500 项、≤512KB；归档条目与顶层严格校验（未知键拒绝）
- 版本：`formatVersion` 主版本 >1 → `version-unknown` / `ARCHIVE_VERSION_UNSUPPORTED`，整体拒绝不部分接受
- 导入分类：格式错误 `ARCHIVE_INVALID_FORMAT`、完整性失败 `ARCHIVE_INTEGRITY_FAILED`、超限 `ARCHIVE_TOO_LARGE`；单条非法进 `rejected[{ index, code, error }]`，其余进 `accepted[{ index, item }]`，部分成功 `status:'partial'`，全部非法 `ok:false` + `ARCHIVE_ITEM_INVALID`

### 稳定字段（供上层筛选索引，其余字段仅展示）

- 图片：`worldId / place / city / weather / photoMode / taken.{day,hour,minute,second} / camera.{filterId,lightId,focalLength}`
- 搭配码：`type / timestamp / clothes[].{id,clothType,state,species,outfitFeature}`
- 家园码：`type / server`

### 版本模型

| 维度 | 字段 | 说明 |
| --- | --- | --- |
| 结果契约 | `contractVersion` | 当前 `1`，只做加法 |
| 解码器 | `decoderVersion` | 与 `manifest.json` / `package.json` 版本一致（测试强制同步） |
| 图片载荷/相机参数 | `photo.format`、`photo.cameraVersion` | `v1/v2/v3/unknown` |
| 归档格式 | `formatVersion` | 当前 `1` |
| 游戏版本 | 不硬编码 | 不支持的结构返回 `unknown`/`partial`，调用方提示升级；README 兼容范围为相机参数 V1–V3、搭配码/家园码本地字段、搭配码载荷当前结构 |

### 错误分类与隐私

- DLL 状态映射（`src/errors.ts` 单一真源）：2/3/4/5/7/12 → `DLL_BAD_PAYLOAD`/`corrupted-format`；8/11 → `INVALID_SHARE_CODE`/`invalid-input`；9 → `INVALID_UID`；6 → `DLL_IO`；1 → `DLL_NULL_POINTER`；10 → `NETWORK_DISABLED`（正常不可达）；未知状态保守回落 `decoder-error`
- DLL 缺失/ABI 不匹配/加载失败 → `decoder-unavailable`，失败结果缓存 30 秒；DLL 懒加载，`activate` 不加载 DLL
- 日志白名单字段：`event/handler/status/code/elapsedMs/count/formatVersion/kind`；**不记录**路径、UID、码串、坐标、原始载荷、异常堆栈
- 缓存仅内存：图片键含 `id + modifiedAt + 解码器/契约版本`（上限 300）；码键为 `sha256(规范化码)`（上限 200）；`cache-clear` 可清理

### 限额

文件 ≤10MB；`decode-many` ≤200 个 id、25s 软预算；`share-code-parse.text` / `payload` ≤256KB；候选 ≤64 个、每个 ≤4096 字符；归档导出 ≤200 项 / 导入 ≤500 项、≤512KB。

## 依赖与构建

运行时依赖：`koffi ^3.1.1`、`exifr ^7.1.3`（随包外置）与 `zod ^4.6.7`（打进 `dist/background.js`）。开发依赖：`typescript`、`esbuild ^0.28.2`、`@types/node`、`vitest ^5.1.2`。平台：Windows x64（原生库限制）；其他平台 `info` 返回失败，调用方应降级到 EXIF/文件时间。

```powershell
cd "D:\项目\软件\MeowStarMap\meow-star-map\plugins\nikki-decoder-plugin"
npm install                 # 首次或依赖变更后
npm run typecheck           # tsc --noEmit
npm test                    # vitest run（合成夹具，真实 DLL 相关用桩）
npm run build               # esbuild → dist\background.js
npm run smoke               # 真实 DLL：info / decode / share-code-parse / params 回环 / cache-clear
node scripts\probe.mjs      # DLL 本地导出符号与 ABI 探针（不绑定联网函数）
```

开发生成 `dist/` 后重启 dev 即可加载；发行时由客户端根目录 `npm run build:builtin`（`dist:win` 自动调用）把入口、原生库与运行时依赖平铺到 `build/builtin-plugins/nikki.decoder`，再随 `extraResources` 打进安装包。插件类型为 `main-process`、`scheduled` 模式，无页面/菜单入口，常驻但不出托盘。`npm run pack` 仅用于历史 zip 产物，发布不再需要。回滚：替换插件构建产物即可，无磁盘数据迁移。

## 许可

`lib/nuan5_decryption.dll` 来自 [RanAxro/nikki_albums](https://github.com/RanAxro/nikki_albums)（MIT），黑盒调用、未修改；koffi、exifr、zod 均为 MIT。完整声明见 `NOTICE.txt`。