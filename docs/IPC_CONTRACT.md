# IPC 响应契约文档

## 1. 机制概述

### 1.1 双层 success 结构

项目 IPC 通信采用**双层 success 包装**，理解此结构是避免「扫描失败」类 bug 的关键。

```
主进程 handler 返回值
  ↓ wrapHandler 包装
IpcResponse<T> = { success: true, data: T } | { success: false, error: IpcError }
  ↓ ipcRenderer.invoke 传输
preload call<T>() 解包
  ↓ success=true → 返回 data（丢弃外层 success）
  ↓ success=false → 抛出 IpcError
前端拿到的值 = handler 的原始返回对象
```

### 1.2 关键约束

**前端拿到的值是 handler 的原始返回对象**，不包含外层 `IpcResponse.success`。

如果前端代码检查 `res.success`，则 handler 的返回值**必须包含 `success: true` 字段**。否则 `res.success` 为 `undefined`（falsy），前端会误判为失败。

> `settings:set` 的返回体（含 `launchAtLogin` 分支的 `synced` / `skipped`）与失败语义见本文 §19。

### 1.3 preload `call()` 解包逻辑

```ts
// src/main/preload.ts
async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as IpcResponse<T>
  if (res && res.success) {
    return res.data  // ← 返回内层 data，外层 success 被丢弃
  }
  if (res && !res.success && res.error) {
    throw new IpcError(res.error.code, res.error.message, ...)
  }
  throw new IpcError('IPC_MALFORMED_RESPONSE', ...)
}
```

### 1.4 `wrapHandler` 包装逻辑

```ts
// src/main/ipc/validator.ts
wrapHandler(ctx, schema, handler) =>
  async (...args) => {
    try {
      const data = await handler(parsedArgs)  // handler 返回值
      return { success: true, data }          // 包装为 IpcResponse
    } catch (e) {
      return { success: false, error: ... }
    }
  }
```

## 2. 重复/相似检测域 IPC 契约

以下通道的返回值**必须包含 `success: true`**，因为前端 `DuplicatesPage.tsx` 会检查此字段。

> **本节范围**：仅覆盖重复/相似检测与回收站删除链路。`res.success` 这一「内层 success」约定在全仓并非只有本节这些通道——分类、编辑器、诊断、设置、批量操作等页面同样存在检查（检索方式：`grep -rn "\.success" src/renderer`）。这些通道未在此逐一列举，改动任何 handler 返回值前必须自行确认其调用方是否读 `success`；本节不构成完整通道清单。

### 2.1 `media:findDuplicates`

| 属性         | 值                                              |
| ------------ | ----------------------------------------------- |
| 通道         | `media:findDuplicates`                          |
| Handler 文件 | `src/main/ipc/handlers/duplicate-handler.ts`    |
| 参数         | 无                                              |
| 返回类型     | `ScanResult`（`src/shared/types/duplicate.ts`） |

**返回值结构**：

```ts
{
  success: true,           // ← 必须！前端检查此字段
  duplicates: DuplicateItem[][],  // 重复分组
  bestItemIds: (number | null)[], // 每组推荐保留的文件 id
  totalGroups: number,
  totalFiles: number,
  wastedBytes: number,
  scannedFiles: number,
  cancelled?: boolean      // 用户取消时为 true
}
```

### 2.2 `media:findSimilar`

| 属性         | 值                                         |
| ------------ | ------------------------------------------ |
| 通道         | `media:findSimilar`                        |
| Handler 文件 | `src/main/ipc/handlers/similar-handler.ts` |
| 参数         | `{ threshold?: number }`（默认 5）         |
| 返回类型     | `ScanResult`                               |

**返回值结构**：

```ts
{
  success: true,
  duplicates: DuplicateItem[][],
  bestItemIds: (number | null)[],
  totalGroups: number,
  totalFiles: number,
  wastedBytes: number,
  scannedFiles: number,
  threshold: number,       // 相似检测特有：实际使用的阈值
  hashedFiles: number,     // 相似检测特有：已计算 pHash 的文件数
  cancelled?: boolean
}
```

### 2.3 `media:generatePhash`

| 属性         | 值                                               |
| ------------ | ------------------------------------------------ |
| 通道         | `media:generatePhash`                            |
| Handler 文件 | `src/main/ipc/handlers/similar-handler.ts`       |
| 参数         | 无                                               |
| 返回类型     | `PhashResult`（`src/shared/types/duplicate.ts`） |

**返回值结构**：

```ts
{
  success: true,
  message: string,         // 'pHash 补算完成'
  processed: number,       // 本次处理的文件数
  total: number            // 总待处理文件数
}
```

### 2.4 `media:markDuplicates`

| 属性         | 值                                                        |
| ------------ | --------------------------------------------------------- |
| 通道         | `media:markDuplicates`                                    |
| Handler 文件 | `src/main/ipc/handlers/duplicate-handler.ts`              |
| 参数         | 无                                                        |
| 返回类型     | `MarkDuplicatesResult`（`src/shared/types/duplicate.ts`） |

**返回值结构**：

```ts
{
  success: true,
  message: string,           // '重复标记完成'
  markedDuplicates: number,  // 标记为重复的文件数
  totalGroups: number        // 重复分组数
}
```

### 2.5 `media:softDelete`

| 属性         | 值                                                  |
| ------------ | --------------------------------------------------- |
| 通道         | `media:softDelete`                                  |
| Handler 文件 | `src/main/ipc/handlers/media-lifecycle-handler.ts`  |
| 参数         | `number[]`（媒体 id 数组，`mediaIdArrayBulk` 校验） |
| 返回类型     | 内联类型                                            |

**返回值结构**：

```ts
{
  success: true,   // ← 必须！渲染端 4 处调用方检查此字段（见下）
  message: string  // '已将 N 个文件移至回收站'
}
```

**行为（回收站语义修复 D1 / D2 / D3）**：

- 软删除**不再搬动磁盘文件**：仅写 DB 标记 `is_deleted = 1` + `deleted_at` + `delete_origin = 'user'`，文件保留在原路径。「恢复」（`media:restore`）= 翻转标记并置 `delete_origin = NULL`，因此缩略图与打开均正常。原实现先调 `file:delete`（`shell.trashItem` 移入 Windows 系统回收站），而 Electron 无还原 API → 恢复只能翻转标记、文件实体回不来，表现为裂图与被完整性校验标记 `is_missing = 1`。
- `delete_origin` 三态与重扫复位口径（唯一真源 `src/main/scanner/rescan-restore-sql.ts`）：`'user'` = 用户主动删除，重扫 UPSERT **不得**复位（否则「删了又回来」）；`'root'` = `softDeleteByRootPath`（移除扫描源且清空记录）的整批软删，重扫重新发现后允许复位回图库；`NULL` = 升级前存量记录，按修复前行为复位，不引入回归。谓词为 `游戏目录树 AND COALESCE(delete_origin, '') <> 'user'`（游戏树条件整体带括号，保证 `OR` 不泄漏到顶层）。
- 检查 `res.success` 的调用方共 **6 处**（行号随改动漂移，按 `mediaAction.softDelete(` 调用点检索为准）：`src/renderer/hooks/useFileOperations.ts` 的单文件软删与批量软删两处、`src/renderer/pages/DetailPage.tsx`、`src/renderer/components/gallery/FullscreenViewer.tsx`，以及重复页 `src/renderer/pages/DuplicatesPage.tsx` 的单项删除与整组删除两处。其中详情页与全屏查看器原走 §2.9 `media:delete`（硬删 DB 行 + 搬文件），记录根本进不了回收站；改走本通道后删除项才真正出现在回收站（D3）。
- 详情页与全屏查看器按数据源分流：`nikkisync.assetId` 为非空字符串时，调用 `assetEdits.set(assetId, { isHidden: true })` 隐藏同步资产，不把字符串资产 id 转成本地媒体 id；否则调用 `mediaAction.softDelete([Number(file.id)])`。两条失败路径都保留当前条目与视图，并用 `extractUserMessage(error, fallback)` 优先展示 `IpcError.userMessage`。
- `media:permanentDelete`（§2.7）阶段 1 的 `softDeleteForPermanentDelete` 同样写 `delete_origin = 'user'`：物理删除失败、文件仍在的条目留在回收站供重试，且不会被重扫复位。
- 已知类型漂移（登记 DEBT-011 / DEBT-012，本次不改代码）：preload 侧声明为 `call<{ message: string }>`（`src/main/preload/api/media-action.ts:27`）少列 `success`，渲染端 `src/renderer/vite-env.d.ts:467` 声明为 `{ success: boolean; message: string }`（与 handler 实际返回一致）。运行期无危害——`call()` 原样透传 handler 的 data。

### 2.6 `file:deletePermanent`

| 属性         | 值                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------- |
| 通道         | `file:deletePermanent`                                                                    |
| Handler 文件 | `src/main/ipc/handlers/file.ts`                                                           |
| 参数         | `string[]`（绝对路径数组，`filePathArrayBulk` 校验 + `assertMediaDeletePath` 三级白名单） |
| 返回类型     | `{ success: boolean; message: string }`（`FileService.deletePermanent`）                  |

**确认语义（#fix-permanent-delete-error-toast）**：二次确认由渲染端 ConfirmDialog 承担（调用方：图库 `GalleryPage`）。主进程**不再弹出原生 `dialog.showMessageBox`**（原实现重复确认，且取消时向渲染端抛 `IPC_CANCELED` 误报错误）。渲染端按 preload `call()` 契约消费：成功收到 `{ success, message }`，失败抛 `IpcError`。

### 2.7 `media:permanentDelete`

| 属性         | 值                                                               |
| ------------ | ---------------------------------------------------------------- |
| 通道         | `media:permanentDelete`                                          |
| Handler 文件 | `src/main/ipc/handlers/media-lifecycle-handler.ts`               |
| 参数         | `number[]`（媒体 id 数组，`mediaIdArrayBulk` 校验）              |
| 返回类型     | `{ message: string; deletedCount: number; failedCount: number }` |

**返回值结构**：

```ts
{
  message: string,      // 成功 '已彻底删除 N 项'；部分失败 '已移入系统回收站 N 项（M 项移入失败，已保留记录供手动处理）'
  deletedCount: number, // 已处理（移入系统回收站或本已不存在）并硬删 DB 的记录数
  failedCount: number   // 移入系统回收站失败且文件仍存在的项数（渲染端据此判定部分失败）
}
```

**确认语义与行为（#fix-permanent-delete-error-toast / #fix-empty-recyclebin-system-trash）**：

- 二次确认由渲染端 ConfirmDialog 承担（调用方：回收站 `RecycleBinPage`、重复页 `DuplicatesPage`）。主进程**不再弹出原生 `dialog.showMessageBox`**，也不再抛 `IPC_CANCELED`。
- 三阶段事务不变（软删标记 → 移入系统回收站 → 硬删 DB）；阶段 4：对已删除记录的缩略图执行 best-effort 清理，范围见下方 #fix-gallery-delete-thumbnail-cleanup 行为变更，失败仅记录日志不影响返回值。
- **#fix-gallery-delete-thumbnail-cleanup 行为变更**：阶段 4 清理范围从「仅缓存目录内 thumbnail 列指向的单一文件」扩展为两类：① 缓存缩略图三档位（thumbnail 位于缓存目录内 → 引用文件 + `${hash}.jpg`/`${hash}_low.jpg`/`${hash}_high.jpg`）；② 游戏原生 LQ 文件（由 `file_path` 经 `resolveNativeThumbnailPath` 严格推导：须同时命中 `\X6Game\Saved\GamePlayPhotos\` 与 `\NikkiPhotos_HighQuality\` 目录段，thumbnail 列不作依据），并联动硬删该 LQ 的 DB 记录（LQ 文件本身也是入库媒体记录，避免悬空记录）。返回值结构不变。
- **#fix-empty-recyclebin-system-trash 行为变更**：阶段 2 恢复 `shell.trashItem`（移入系统回收站）——回收站页确认文案自项目基线起承诺「文件会先移至系统回收站，之后无法从本应用恢复」，`a5d154c` 改 `fsp.unlink` 与该承诺矛盾，且 `80d910a`（软删除改纯 DB 标记、文件留在原位）后 unlink 会永久删除用户文件。`a5d154c` 的动机（Shell API 大批量 94.5% 瞬时失败）是旧双回收站架构产物（当时文件在删除时已被搬走，清空打的是空路径），前提已消失。三态判定（成功/missing/failed）与重试/熔断/聚合日志机制沿用 `_trash-utils.ts` 不变，失败项保留 DB 记录供重试，不 fallback 永久删除。
- 渲染端按 preload `call()` 契约消费：成功收到 data，失败抛 `IpcError`；部分失败以 `failedCount > 0` 判定。

### 2.8 `media:emptyRecycleBin`

| 属性         | 值                                                                                     |
| ------------ | -------------------------------------------------------------------------------------- |
| 通道         | `media:emptyRecycleBin`                                                                |
| Handler 文件 | `src/main/ipc/handlers/media-lifecycle-handler.ts`                                     |
| 参数         | `force?: boolean`（`wrapHandler` + `z.tuple([z.boolean().optional()])`；零实参亦合法） |
| 返回类型     | `{ message; movedCount; missingCount; failedCount; forceDeletedCount }`                |

**返回值结构**：

```ts
{
  message: string,      // 为空 '回收站为空，无需清理'；成功 '已清空回收站（共 N 项）'；部分失败 '已移入系统回收站 N 项（M 项移入失败，已保留记录供手动处理）'；
                        // force 全成功 '已彻底删除 N 项'；force 部分失败 '已彻底删除 N 项（M 项删除失败，文件仍保留在磁盘）'
  movedCount: number,   // 成功移入系统回收站的文件数（#fix-empty-recyclebin-system-trash 起恢复本语义；a5d154c 至该修复前曾为物理删除数）；force 模式下恒为 0
  missingCount: number, // 文件已不存在（原路径 ENOENT）的项数
  failedCount: number,  // 移入系统回收站失败且文件仍存在的项数（DB 记录保留供重试，渲染端据此判定部分失败）
  forceDeletedCount: number // #fix-empty-recyclebin-failed-as-success 新增：force 下成功永久删除的项数；非 force 恒为 0
}
```

**`force` 参数（#fix-empty-recyclebin-failed-as-success）**：

- 缺省 / `false` ⇒ 与历史行为逐字一致（逐项 `shell.trashItem`）。`z.tuple([z.boolean().optional()])` 同时接受 `[]` 与 `[undefined]`，旧调用方 `call('media:emptyRecycleBin')` 不受影响；判据已由 `src/main/ipc/validator.test.ts` 用**真实 zod** 钉住（`media.test.ts` 的 mock-validator 不执行 schema，覆盖不到这条）。
- `true` ⇒ 逐项 `fsp.unlink` 直接永久删除，**不调用 `shell.trashItem`、单次尝试不重试**。只允许在渲染端就「不经过系统回收站、不可恢复」完成显式二次确认后传入（`RecycleBinPage` 的 `recycleBin.emptyForce` 出路）。
- **默认路径绝不自动升级为 force**：`shell.trashItem` 失败时保留 DB 记录的 B1 不变式在 force 下同样成立（unlink 失败且文件仍在 ⇒ 记录保留），因此不存在"偷偷永久删除用户文件"的路径。
- 动因（真机取证，`.cache/trash-probe` 分离实验）：`shell.trashItem` 的失败可以是**卷级**的——同一 Electron 进程在 C 盘可正常移入回收站（空格与非 ASCII 路径同样正常），而 H 盘连刚新建的 ASCII 无空格文件也返回 `Failed to perform delete operation`。这类卷上「清空回收站」重试永远不会成功，主进程按 B1 正确保住数据，但用户没有任何出路。

**确认语义与行为（#fix-empty-recyclebin-system-trash / 回收站语义修复 D5）**：

- 二次确认完全由渲染端 `ConfirmDialog` 承担（与 `media:permanentDelete` 同构）；主进程不再弹原生 `dialog.showMessageBox`，无取消路径（原「用户取消抛 `IPC_CANCELED`」行为已移除）。
- 文件处理：对每条软删除记录的 `file_path` 执行 `shell.trashItem` **移入系统回收站**（与确认文案「文件会先移至系统回收站，之后无法从本应用恢复」一致；`a5d154c` 至 `#fix-empty-recyclebin-system-trash` 间曾为 `fsp.unlink` 物理删除，详见 §2.7 行为变更注记）；软删除记录经 `getSoftDeletedMediaPaths` 返回（含 `thumbnail` 列）。三态判定沿用 `_trash-utils.ts`：成功 / missing（仅删 DB）/ failed（文件仍存在，DB 保留供重试）。
- 阶段 4（本次新增）：对已删除 DB 记录的缩略图执行 best-effort 清理，范围同 §2.7 的 #fix-gallery-delete-thumbnail-cleanup 行为变更（缓存三档位 + 严格推导的原生 LQ 及其 DB 记录）。
- 渲染端按 preload `call()` 契约消费：成功收到 data（不含 `success` 字段），失败抛 `IpcError`；`RecycleBinPage` 消费 `message` 与 `failedCount`——`failedCount > 0` 判**业务失败**（红 Toast + 点亮「重试清空」与「跳过系统回收站，直接彻底删除」出路），不得只看 `call()` 未抛错就当成功（#fix-empty-recyclebin-failed-as-success 的原始缺陷正是读了 `message` 却没读 `failedCount`）。

### 2.9 `media:delete`

| 属性         | 值                                                 |
| ------------ | -------------------------------------------------- |
| 通道         | `media:delete`                                     |
| Handler 文件 | `src/main/ipc/handlers/media-lifecycle-handler.ts` |
| 参数         | `number`（单条媒体 id，`schemas.mediaId` 校验）    |
| 返回类型     | `{ deleted: true }`                                |

**行为（#fix-gallery-delete-thumbnail-cleanup）**：硬删单条 DB 记录（`hardDelete`）后，对其关联缩略图执行 best-effort 清理，范围同 §2.7 的 #fix-gallery-delete-thumbnail-cleanup 行为变更（缓存三档位 + 由 `file_path` 严格推导的游戏原生 LQ 文件及其 DB 记录）。调用方：**仅**图库/详情页的**永久删除**链路（`file:deletePermanent` 成功后调用，`src/renderer/hooks/useFileOperations.ts:292`）；插件面的权限名见 `plugin-bridge-handler.ts`。详情页与全屏查看器的删除已改走 §2.5 `media:softDelete`（回收站语义修复 D3），**不再**调用本通道——原先它们「先移入系统回收站 + 硬删 DB 行」，记录直接消失、应用回收站里找不到。缩略图清理失败仅记录日志，不影响返回值。

### 2.10 `media:list`

| 属性         | 值                                                                               |
| ------------ | -------------------------------------------------------------------------------- |
| 通道         | `media:list`                                                                     |
| Handler 文件 | `src/main/ipc/handlers/media-handler.ts`                                         |
| 参数         | 单个可选对象（zod 内联校验，`pageSize` 上界 **500**，越界即 `VALIDATION_ERROR`） |
| 返回类型     | `{ files, total, typeCounts?, page, pageSize, hasMore, nextCursor }`             |

**`typeCounts?`（本轮新增，向后兼容的可选字段）**：`{ image: number; video: number }`，与 `total` **同一 WHERE 子句、同一时机**（仅首页计算，续页不返回）由 `MediaRepository.countMediaByType()` 按 `file_type` GROUP BY 得出。

- 存在理由：渲染层原先把「已加载分页数组的长度」当识别数量——首屏只有一页，故状态栏与侧栏的「图片 / 视频」数恒等于 `MEDIA_PAGE_SIZE = 500`（该轮提交的 R-1）。
- **口径**：只回填 `image` / `video` 两个键。`file_type` 存在历史第三种取值（如 `live_photo`），它们计入 `total` 但不进本字段，因此 **`image + video` 可能小于 `total`**，这是两个字段各自的口径，不是缺陷。展示「共 N 个」用 `total`，展示「图片 X · 视频 Y」用 `typeCounts`，两者不互相推导。
- 不复用 `profile:getStats` 的 `getProfileBaseStats()`：它的 WHERE 只有 `account_uid + is_deleted`，不含 `hideDuplicates` / `corruptedOnly` / `mediaSource` / `galleryHighQualityOnly`，与图库列表不同口径。
- `pageSize` 的 500 上界**本轮有意保持不变**：它是防止渲染层一个数字就把主进程同步 SQLite 打成几十 MB 结构化克隆的真实闸门。需要更深取数时，调用方应按 `nextCursor` 逐页续取（见 `src/renderer/stores/mediaStore.ts` 的 `fetchMediaFromDatabase`），而不是抬高上界。判据由 `scripts/__tests__/media-page-limit-guard.test.ts` 钉住。

**已知类型漂移（本轮只登记不清偿）**：`src/shared/types/electron-api.ts` 的 `MediaListResult` 声明的是 `items`，而本 handler 实际返回 `files`；渲染层靠 `src/renderer/vite-env.d.ts` 中对 `media.list` 的内联声明才对上。合并两份类型属独立重构，需另立计划。

## 3. 共享类型定义

所有跨进程共享的类型定义在 `src/shared/types/duplicate.ts`，通过 `src/shared/types/index.ts` 统一导出。

| 类型                   | 用途                                | 消费方                                  |
| ---------------------- | ----------------------------------- | --------------------------------------- |
| `DuplicateItem`        | 重复/相似检测中的单条媒体项         | handler 返回 → preload → DuplicatesPage |
| `ScanResult`           | findDuplicates / findSimilar 返回值 | handler → preload → DuplicatesPage      |
| `PhashResult`          | generatePhash 返回值                | handler → preload → DuplicatesPage      |
| `MarkDuplicatesResult` | markDuplicates 返回值               | handler → preload → DuplicatesPage      |

## 4. 新增 Handler 检查清单

新增 IPC handler 时，逐项检查：

- [ ] handler 返回值是否需要 `success` 字段？（前端是否检查 `res.success`）
- [ ] 返回值类型是否提取到 `src/shared/types/` 下？
- [ ] preload 泛型标注是否使用了共享类型？
- [ ] 单元测试是否验证了内层 `data.success`？
- [ ] 是否有 `simulateCall` 集成测试验证 preload 解包后的值？
- [ ] 本文档是否已更新对应通道的契约？

## 5. 历史教训

**2026-07-31 「扫描失败」bug**：handler 返回值缺少 `success` 字段，导致前端 `res.success` 为 `undefined`（falsy），所有扫描操作均被误判为失败。根因是 IPC 双层 success 结构中，内层 data 的 `success` 字段与外层 IpcResponse 的 `success` 字段容易混淆，且测试仅验证了外层。

## 6. 收藏夹域（示例）

### 6.1 `favorites:list`

| 属性         | 值                                           |
| ------------ | -------------------------------------------- |
| 通道         | `favorites:list`                             |
| Handler 文件 | `src/main/ipc/handlers/favorites-handler.ts` |
| 参数         | 无                                           |
| 返回类型     | `{ favorites: FavoriteItem[] }`              |

**返回值结构**：

```typescript
{
  favorites: Array<{
    id: number
    media_id: number
    created_at: string
  }>
}
```

### 6.2 `favorites:add`

| 属性         | 值                                           |
| ------------ | -------------------------------------------- |
| 通道         | `favorites:add`                              |
| Handler 文件 | `src/main/ipc/handlers/favorites-handler.ts` |
| 参数         | `mediaId: number`                            |
| 返回类型     | `{ id: number }`                             |

**返回值结构**：

```typescript
{
  id: number // 新创建的收藏记录 ID
}
```

**错误处理**：

- 媒体已在收藏夹中：抛出 `ValidationError`

### 6.3 `favorites:remove`

| 属性         | 值                                           |
| ------------ | -------------------------------------------- |
| 通道         | `favorites:remove`                           |
| Handler 文件 | `src/main/ipc/handlers/favorites-handler.ts` |
| 参数         | `mediaId: number`                            |
| 返回类型     | `{ removed: boolean }`                       |

**返回值结构**：

```typescript
{
  removed: true
}
```

**错误处理**：

- 收藏夹中不存在该媒体：抛出 `NotFoundError`

## 7. 共鸣录域（卡池心愿单，同步上游 65bb3d8f 新增）

### 7.1 `resonance:setWishlist`

| 属性                   | 值                                                                        |
| ---------------------- | ------------------------------------------------------------------------- |
| 通道名                 | `resonance:setWishlist`                                                   |
| 参数                   | 单个位置参数：`{ version: 1, entries: [{ bannerId: number }] }`           |
| 参数校验               | `resonanceSetWishlistArgs = z.tuple([resonanceBannerWishlistSchema])`     |
| 返回值（`data`）       | `{ wishlist: { version: 1, entries: [{ bannerId }] } }`（落库后的最新值） |
| 前端检查 `res.success` | 否——`call()` 只透出 `data`，渲染层用 `try/catch` + `IpcError` 分支        |
| 校验失败错误码         | `VALIDATION_ERROR`                                                        |

- 语义为**全量覆盖**：`entries: []` 即清空心愿单（非增量）。
- 非法入参：`version ≠ 1`、`entries` 非数组、`bannerId` 非 1..999999 的整数、条目数超过 `MAX_WISHLIST_ENTRIES`（200）→ zod 拒绝，不触达数据库。
- 「卡池是否真实存在」不在此层判定：由渲染层 `normalizeBannerWishlist()`（`src/renderer/utils/resonance/bannerWishlist.ts`）按本地静态快照 `BANNER_DATA` 过滤，保持离线特性。
- 回传条目按 `banner_id` 升序（表内无时间列，排序键固定以保证重载顺序稳定）；渲染层以回传值覆盖本地状态，乐观更新失败时回滚。
- 契约实现位置：`src/main/ipc/handlers/resonance-handler.ts`、`src/main/preload/api/resonance.ts`、`src/shared/types/resonance.ts`、`src/renderer/vite-env.d.ts`。

### 7.2 共鸣录既有通道的向后兼容扩展

本次未改名、未改既有字段语义，仅新增**可选**字段：

| 通道                     | 新增可选字段                                            | 说明                                                        |
| ------------------------ | ------------------------------------------------------- | ----------------------------------------------------------- |
| `resonance:getData`      | `wishlist`                                              | 旧调用方读取时缺省为空表，`ResonanceGetDataResult` 向后兼容 |
| `resonance:commitImport` | `wishlist` + `includeWishlist`                          | 与既有 `wardrobe` / `includeWardrobe` 同构，仅末批携带覆盖  |
| `resonance:export`       | 载荷 `bannerWishlist`（`resonanceExportPayloadSchema`） | 与上游导出格式对齐；上游同字段亦为可选，缺失即不导出        |

`resonance:commitImport` 的空批次 `refine` 守卫已同步放宽：仅携带 `includeWishlist: true` + `wishlist` 的末批视为有效批次（此前仅记录段与 wardrobe 可使其通过）。

## 8. NikkiSync 域（sync-integration 阶段 2 查询面 + 阶段 3 服务面 + 阶段 4 查询面扩容）

补齐阶段 1/2 欠下的同步义务：`nikkisync:*` 与 `sync:*` 两组通道此前未入本契约。
实现位置：`src/main/ipc/handlers/nikkisync-handler.ts`、`src/main/preload/api/nikkisync.ts`、
`src/shared/types/electron-api.ts`（形状快照）、`src/renderer/vite-env.d.ts`（镜像声明）。

命名口径：`nikkisync:` 道用 **kebab-case** 动作（本域一致），历史 `sync:` 道用 camelCase（保持不动以免破坏兼容）。
两组通道的返回值都由 `wrapHandler` 包成 `IpcResponse`，preload 的 `call<T>()` 只透出 `data`；
渲染层一律 `try/catch` + `IpcError`，不检内层 `res.success`。

### 8.1 查询面（阶段 2，响应体 = NikkiSync 协议 DTO，内嵌层零转换）

> **零转换口径（2026-10-31 起）**：上游 `mapAssetSummary` 自 b397e0e 起在资产行追加
> `sourcePath` / `sourceFolder`（本机绝对路径与其父目录）以及 `thumbnailSha256`/`previewSha256`/
> `fullPreviewResourceId`/`fullPreviewSha256`/`mediaFingerprint`/`sizeBytes`；本仓 IPC 一律原样透出，
> 与已配对 LAN 设备收到的 `/v1/assets` 形状一致。vendored `AssetSummary`
> （`src/shared/sync/protocol.ts`）已同步登记这 8 个可选键，由 `protocol-drift.test.ts` 与上游
> `dist/src/index.d.ts` 机械比对。
>
> `get-resource` 与 `get-resource-records` 的 `mode:'path'` **按设计返回绝对路径原值**——它是
> `media://` 授权的唯一出口（`registerNikkiSyncResourcePaths` 靠它建表）。

| 通道                         | 入参                                                                    | 出参                                                                                                             | 失败码                                                   |
| ---------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `nikkisync:runtime-status`   | 无                                                                      | `{state, dbPath, linkReady, scannerStatus?, installation?, lastScan?, tables?, sync?, metadata?, error?, hint?}` | `PRECONDITION_FAILED`（句柄未装配）                      |
| `nikkisync:start-scan`       | `{gameRoot?, path?}`                                                    | 上游 `ScanResult` 原样                                                                                           | `VALIDATION_ERROR` / `NOT_FOUND` / `PRECONDITION_FAILED` |
| `nikkisync:get-assets`       | `{limit=100 (1..500), cursor?, type?, afterRevision?, includeDeleted?}` | `{items, nextCursor?, libraryRevision}`                                                                          | 同上                                                     |
| `nikkisync:get-asset-detail` | `assetId: string(1..128)`                                               | `mapAssetDetail` 结果                                                                                            | `VALIDATION_ERROR` / `NOT_FOUND`                         |
| `nikkisync:get-resource`     | `{assetId, resourceId, mode='meta'\|'path'}`                            | `MediaResource` 或上游 `source_path` 原值                                                                        | 同上                                                     |

### 8.1.1 查询面扩容（阶段 4，仍零转换；为图库数据层切换而加）

实现位置同上。响应类型出处是 `src/shared/sync/protocol.ts`（本仓协议契约唯一真相源），
`electron-api.ts` 只以 `import type` 别名引用，**不再重列字段名**。

| 通道                             | 入参                                                         | 出参                                                                                                                                                                                                                                                                                                                                                                | 失败码                                                   |
| -------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `nikkisync:get-resource-records` | `{assetIds: string(1..128)[] (1..500), mode='meta'\|'path'}` | `meta` → `{byAsset: {[assetId]: MediaResource[]}}`；`path` → `{byAsset: {[assetId]: {[resourceId]: 上游 source_path 原值}}}`；无资源的资产给 `[]` / `{}`，不静默丢弃                                                                                                                                                                                                | `VALIDATION_ERROR` / `PRECONDITION_FAILED`               |
| `nikkisync:get-changes`          | `{after: int(>=0), limit=1000 (1..1000)}`                    | `{changes: ChangeRecord[], libraryRevision, fullResyncRequired}`；判据与上游 `LocalSyncServer.listChanges` 逐字一致：`after < accounts.revision()`（用户改同步账号作用域）**或** `after < minimumJournalRevision() - 1`（日志已被裁掉）时 `fullResyncRequired=true` 且 `changes` 为空；日志表为空且无账号作用域变更（`minimum` 为 `undefined`、revision=0）不判全量 | `VALIDATION_ERROR` / `NOT_FOUND` / `PRECONDITION_FAILED` |
| `nikkisync:search-suits`         | `{query: string(1..128)，不得全空白}`                        | `SuitSearchResponse`（`{query, items}`）                                                                                                                                                                                                                                                                                                                            | `VALIDATION_ERROR` / `PRECONDITION_FAILED`               |
| `nikkisync:search-clothing`      | 同上                                                         | `ClothingSearchResponse`                                                                                                                                                                                                                                                                                                                                            | 同上                                                     |
| `nikkisync:profile-stats`        | 无                                                           | `ProfileStatsResponse`（`{libraryRevision, dictionary?, topSuits, topClothing}`）                                                                                                                                                                                                                                                                                   | `PRECONDITION_FAILED`                                    |

契约要点：

- **`query` 原串下传**：`trim` 与空判由上游索引内部负责，本层刻意不加 `.trim()`；但**全空白在本层即拒**——
  一旦放行，搜索源装配（`listSuitSearchAssets` 无 LIMIT）会为一个无意义查询摊平整库资产。
- `get-resource-records` 的存在理由是**往返次数**：一页 500 资产若逐条 `get-resource` 就是 500 次 IPC。
  外层容器 `byAsset` 由本仓组装，容器内每一项仍是上游 `mapResourceRow` / `resources.source_path` 原值。
- 上游 `AssetListQuery` **不支持** `uid` / `state` / 文本过滤（只有 `cursor/limit/type/afterRevision/includeDeleted`），
  故档案与关键字过滤属渲染层职责；要加服务端过滤条件属破坏性变更，须另起通道 + 迁移期双写。
- `path` 模式给的是绝对路径原值，**仅供**渲染层拼 `media://` URL；该路径能否被真正读取由
  `src/main/app/media-protocol.ts` 的白名单判定，本域不做授权、不做规整、不承诺文件仍存在。

### 8.1.2 推送事件（阶段 4）

| 事件                        | 方向            | 载荷 | 触发时机                                                                                                                                                                                                                                                          |
| --------------------------- | --------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nikkisync:library-changed` | main → renderer | 无   | `nikkisync:start-scan` / `nikkisync:set-sync-account-selection` / `nikkisync:set-extra-directory-source` / `nikkisync:add-extra-directory` / `nikkisync:remove-extra-directory` **成功返回后**推给发起方（`event.sender`）；作用域类通道见 8.1.5 / 8.2.5 各自小节 |

要点：

- 只在扫描成功时发：扫描失败时库可能处于中间态，通知反而会让 UI 刷出半截结果。
- 发送失败（窗口已关）或没有 `sender`（CLI / 探针复用同一 handler）一律**静默跳过**，
  绝不因为一次通知失败就把已经成功的扫描判成失败。
- 渲染层（`GalleryPage` 的 useEffect 4）收到后先用 `nikkisync:get-changes` 判有没有真的变化，
  无变化则不整表重取，避免用户滚到的位置被无意义刷新顶掉。
- 载荷刻意留空：变化内容由 `get-changes` 权威给出，事件只表示「去问一次」。

### 8.1.3 `runtime-status.metadata` 可选段（阶段 6，向后兼容的纯增字段）

通道、入参、包装器**都不变**：`nikkisync:runtime-status` 仍是 `wrapHandlerNoArgs` 的逐字透传，
preload 侧 `getRuntimeStatus()` 签名不变，因此不触发核心路径闸门、不改 `preload.test.ts` 键清单。
新增的只是 `NikkiSyncRuntimeStatus` 上的一个可选键（遵循「新增字段可选、旧字段语义不变」）：

| 字段         | 形状                                                                                                                                          | 出处与含义                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `enabled`    | `boolean`                                                                                                                                     | 主进程侧对该开关的最终判定（env 优先于设置项）                                                      |
| `endpoint`   | `string`                                                                                                                                      | 实际下传给上游解析器的 https 端点；**只来自主进程常量**，渲染层无法注入                             |
| `counters?`  | `{ordinaryPhotos, withNativeToken, withCompleteEnvelope, resolved, failed, pending, withOutfit, withCamera, motionPhotos, failureCategories}` | 上游 `metadataResolutionDiagnostics()` 原样透传，**全部是聚合计数**：不序列化行、原始信封或错误原文 |
| `lastDrive?` | `{passes, resolved, aborted, failed}`                                                                                                         | 最近一次扫描后驱动的统计；未开启或从未驱动时缺省                                                    |

要点：

- `counters` 只在**建会话时**与**每次驱动收尾后**各取一次，**不在** `status()` 里现取：
  那是两条带 `json_extract` 的全表聚合，而该通道会被 UI 轮询。
- 会话拆除后 `status()` 不再带 `metadata` 段（没有会话就没有快照）；在途驱动的结果只能从日志读，
  不能拿一个已关闭的库的计数继续对外称「当前状态」。
- 该段是**阶段 6 新增、阶段 6b 之前不完整**的：`counters.withOutfit` 会随解析增长，
  但上游 `dressing.clothes` 是裸 ID 数组，`search-suits` / `search-clothing` 仍返回空 `items`
  （需要本地字典 manifest）。不要把 `withOutfit > 0` 读成「搜索已经可用」。

### 8.1.4 `runtime-status.startupStages` 可选段（K1，向后兼容的纯增字段）

通道、入参、包装器都不变；新增 `NikkiSyncRuntimeStatus.startupStages?`：
`Array<{stage: string, at: string}>`。要点：

- 只记录本仓编排下**真实完成**的阶段，取值域 `scanner`（scanner.start 成功）、
  `runtime-ready`（start 完成）、`lan-listen`（server.start 成功）、`cached-metadata`
  （缓存解码 runOnce 完成）。上游六阶段中的 `dictionary-enrichment` / `background-services`
  在本仓编排下不会发生，**永不出现**。
- 同会话同阶段幂等（只记一次）；记录随会话生命周期，会话拆除（stop / 换根重建）即清空。
- 阶段抛错即未完成：`cachedMetadataRunOnce` 抛错时 `cached-metadata` 不出现，错误只落
  主进程 warn 日志，不影响启动/扫描结果。
- 缺省语义：尚未启动、启动中断在首个阶段完成之前、或会话已拆除 ⇒ 键缺省。UI 据此
  区分「还没开始」与「进行到一半」。

### 8.1.5 `runtime-status.scanDiagnostics` 可选段（K7，向后兼容的纯增字段）

通道、入参、包装器都不变；新增 `NikkiSyncRuntimeStatus.scanDiagnostics?`：
上游 `scanner/ScanDiagnostics.js` 的 `scanDiagnosticSummary(scanner)` 返回值**逐字透传**，
形状 `{lastScan?: {filesObserved, resourcesAccepted, resourcesIgnored, assetsCreated,
assetsUpdated, assetsDeleted, errorCount}, timestamp, status, installationFound,
scanRootCount, automaticRootCount, extraRootCount}`。要点：

- **纯计数观测面**：上游承诺绝不序列化路径/UID/文件名/原始错误/参数，可直接进 IPC；
  本仓不发明修复按钮、不新增协议动作（上游 1.0.23 的 live index repair 无用户可调用 API）。
- 刷新时机：仅**扫描成功返回后**由 manager 调一次并缓存；`status()` 读缓存值，
  轮询不触发上游聚合。未扫描 ⇒ 键缺省（不拿旧值伪装成当前值）。
- 记录随会话生命周期，会话拆除（stop / 换根重建）即清空。
- 老链接（上游包内无 `ScanDiagnostics.js` 深入口产物）⇒ 会话不挂诊断面 ⇒ 键恒缺省。

### 8.2 服务面（阶段 3，后端是上游 `LocalSyncServer`，本仓只做启停与配对面）

| 通道                           | 入参                                    | 出参                                                                                                                                                                                                                                                    | 失败码                                                                                          |
| ------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `nikkisync:server-status`      | 无                                      | `{available, running, host, port, secure?, serverId?, mdnsEnabled, tlsFingerprintSha256?, serverCertificatePem?, lanHost?, pairedDeviceCount?, inspirationV1?, error?}`                                                                                 | 不抛：句柄未装配时 `{available:false, running:false, host:'', port:0, mdnsEnabled:false}`       |
| `nikkisync:start-server`       | 可选 `{port? (1..65535), mdnsEnabled?}` | 同 `server-status`（`available:true`）                                                                                                                                                                                                                  | `VALIDATION_ERROR`；`PRECONDITION_FAILED`（含 `PORT_IN_USE`）；`INTERNAL_ERROR`（其它启动失败） |
| `nikkisync:stop-server`        | 无                                      | 同 `server-status`（`running:false`）                                                                                                                                                                                                                   | `PRECONDITION_FAILED`                                                                           |
| `nikkisync:get-pairing-code`   | 无                                      | `{content, expiresAt, serverId, host, port, tlsFingerprintSha256, hosts?}`（`content` = 上游 `buildPairingUri()`：单 host 为 `NS1\|` 七段串，注入多 host 时为 `nikki-sync://pair?...` 新格式；`hosts` 由 `parsePairingUri` 解出，单 host 形态不含该键） | `PRECONDITION_FAILED`（服务未运行，上游原生文案）                                               |
| `nikkisync:get-paired-devices` | 无                                      | `Array<{deviceId, deviceName, platform, appVersion?, pairedAt, lastSeenAt}>`（仅未撤销；不含公钥/凭据哈希）                                                                                                                                             | `PRECONDITION_FAILED`                                                                           |
| `nikkisync:revoke-device`      | `deviceId: string(1..128)`              | 撤销后的同一列表                                                                                                                                                                                                                                        | `VALIDATION_ERROR` / `NOT_FOUND` / `PRECONDITION_FAILED`                                        |

契约要点（不得凭实现细节臆造）：

- `secure` 只在真实监听时出现；未运行时 `host/port` 回落**配置值**，好让 UI 能把「配置端口 + `PORT_IN_USE`」显示出来。
- `mdnsEnabled` 表示**配置意图**：上游 `MdnsAdvertiser` 静默吞掉所有 socket 错误，因此它不能证明广播已生效，UI 与验收都不得把它当发现证据。
- **`inspirationV1?` 只在为真时出现**（上游 589b932 的 `/v1/inspiration` 面）：主进程观测的是装载事实
  `server.inspirations` 是否存在，而非读取上游能力位——上游的 `serverInfo()` 是私有方法，能力位没有
  公开读取面，下钻私有实现会让升级变成静默失效。两者的等价由链接态用例钉住
  （`sync-server.linked.test.ts` 同时断言 HTTP 广告位与实例存在）。**键缺席只说明当前装载的构建没有
  这一面，不是用户关掉了它**，渲染层因此不留「未启用」行。
- `serverCertificatePem` 是公开材料（自签证书，不含私钥），供客户端在 pin 指纹之外做第二重核对。
- `start-server` 改端口会**重建内嵌会话**（上游把 `LocalSyncServerConfig` 冻结在构造期），调用方应预期一次 SQLite 重开与扫描器重新发现。
- 撤销是软删（上游 `PairingRepository.revoke` 写 `revoked_at`），**不踢**已建立的 WebSocket 连接；该设备后续签名请求由上游鉴权返回 401。
- **K4 `diagnostics?` 可选段**：`{running, host, port, secure?, mdnsEnabled, pairedDeviceCount?,
tlsFingerprintTail8?, connectionHosts?, lastError?, updatedAt}`——本仓自建观测面，只聚合既有
  状态快照，**不做任何主动网络探测**（不 ping、不扫端口、不扫子网；上游 1.0.22 的诊断主体在其
  C# windows-shell，不可复用）。指纹为尾 8 位摘要（完整值见 `tlsFingerprintSha256`）；
  `connectionHosts` 由 K5 接线后给出（≤8）。

### 8.2.1 在线解析同意（K2，上游 `MetadataOnlineConsent` 的读写面）

| 通道                             | 入参                                               | 出参                                                                                            | 失败码                                                                                                                         |
| -------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `nikkisync:get-metadata-consent` | 无                                                 | `{enabled, policyVersion, recipients: [{name, endpoint, fields}]}`（endpoint 由上游脱敏后透出） | `PRECONDITION_FAILED`（会话未装配或解析关闭 ⇒ 同意面不存在）                                                                   |
| `nikkisync:set-metadata-consent` | `{enabled: boolean, policyVersion: string(1..64)}` | 更新后的同意状态（同 get）                                                                      | `VALIDATION_ERROR`（入参非法或 policyVersion 与当前策略不符，上游中文原生文案改写为英文不透传）；`PRECONDITION_FAILED`（同上） |

契约要点：

- `policyVersion` 必须取 `get-metadata-consent` 展示值**原串**带回（上游逐字比对，防「看旧文案点新同意」）。
- 同意面仅在「解析开启（`nikkisync.metadataResolverEnabled`）的会话」上存在；关闭解析 ⇒ 两通道
  `PRECONDITION_FAILED`（渲染层据此隐藏同意块，不当作错误弹给用户）。
- fail-closed：同意文件不存在（首次安装）或损坏（非法 JSON）⇒ `enabled:false`；同意文件持久化于
  `{userData}/nikkisync/metadata-online-consent.json`（0600，上游原子写）。
- 撤回（`enabled:false`）即时生效：上游 `setEnabled(false)` 内部即 `abortPending()` 中止在途出站请求。
- 未同意时零出站：上游 `guard()` 包装的解析器在 `resolve` 首行即抛，失败计数归入既有 `metadata.counters.failureCategories`。

### 8.2.2 游戏版本推断（K3，上游 `GameVersionCalendar` 静态表，纯本地无出站）

| 通道                             | 入参                                | 出参                                              | 失败码                                                                 |
| -------------------------------- | ----------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| `nikkisync:resolve-game-version` | 可选 `{capturedAt?: string(1..64)}` | `{version?, effectiveAt?}`（两键缺省 = 无法推断） | `VALIDATION_ERROR`（capturedAt 超长）；`PRECONDITION_FAILED`（未装配） |

契约要点：

- **不做日期格式校验**：ISO 8601 之外的输入原样下传，由上游判缺省返回空结果、不抛错（纯查询无副作用）。
- 推断边界以上游静态表为准（1.0=2024-12-05 起，维护开服时刻为界）；渲染层对推断值标注「（推断）」，
  metadata 自带版本优先、推断值并列或补位。

### 8.2.3 额外照片目录（K6，上游 `ExtraScanDirectories`；仅作用于同步库扫描器）

| 通道                                   | 入参                                                                                | 出参                                                                                                                                                       | 失败码                                                                                    |
| -------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `nikkisync:get-extra-directories`      | 无                                                                                  | `{directories: [{id, path, mode, source?}], automaticRoots, busy, scannerStatus}`（**中文 `message` 已剔除**；`source` 为 1.0.27 来源标注，缺省 = 未标注） | `PRECONDITION_FAILED`（未装配/未挂面）                                                    |
| `nikkisync:inspect-extra-directory`    | `{path: string(1..4096)，必须绝对路径，且须是已登记目录；source?: 'spinning_momo'}` | `{id, roots, images, videos, limited}`（**中文 `hint` 已剔除**；`source` 只允许 `spinning_momo`，用于「添加旋转吧大喵目录」）                              | `VALIDATION_ERROR`；`PATH_FORBIDDEN`（未登记路径）；`PRECONDITION_FAILED`（见映射表）     |
| `nikkisync:add-extra-directory`        | `{id: string(1..128)}`（预检返回的 id）                                             | 同 get（更新后状态）                                                                                                                                       | 同上映射                                                                                  |
| `nikkisync:remove-extra-directory`     | `{id: string(1..128)}`                                                              | 同 get                                                                                                                                                     | 同上映射                                                                                  |
| `nikkisync:set-extra-directory-source` | `{id: string(1..128), source: 'spinning_momo' \| 'other'}`                          | 同 get（更新后状态；上游同步刷新账号来源分组）                                                                                                             | `VALIDATION_ERROR`（含 `invalid_source`）；`PRECONDITION_FAILED`（`directory_not_found`） |
| `nikkisync:rescan-extra-directories`   | 无                                                                                  | 同 get                                                                                                                                                     | 同上映射                                                                                  |

契约要点：

- 目录清单持久化在上游 0600 JSON（`{userData}/nikkisync/extra-scan-directories.json`，
  `{version, directories, retiredRoots}`）——**上游文件即单一真相源**，不落本仓设置键。
- 上限 16、模式折叠、重叠判定全部由上游实现承担，zod 不重复设上限（避免双真相源）。
- `inspect` 的 `path` 受路径白名单约束：`dialog:selectDirectory` 显式选中的目录（登记的
  userPickedDir）短路放行，其余一律 `assertFileReadPath`——未登记的绝对路径返回
  `IPC_PATH_FORBIDDEN` 且不调上游句柄。判据与 `scanner:start` / `settings:set` 的扫描根短路
  逐字一致（提案随后可被 `add` 提升为长期扫描根，其内容会经 `media://` 可读，故这一步不能省）。
- 上游十错误短码映射：`invalid_directory` / `choose_subfolder` / `thumbnail_only` /
  `choose_photo_folder` / `already_covered` / `invalid_source` → `VALIDATION_ERROR`；
  `directory_unavailable` / `too_many_directories` / `selection_expired` /
  `directory_not_found` → `PRECONDITION_FAILED`。
- **1.0.41（上游 6bdab4b）**：映射产生的 `AppError` 附带 `details: {upstreamCode: <短码>}`
  结构化透传。确认提案过期时，preload 以普通对象传递 `code/message/details`，保留跨隔离桥的短码。渲染层据此在
  `selection_expired` 时收起提案预览并提示重新选择（`syncService.extraDirectories.selectionExpired`），
  其余拒绝保留预览可重试；不得以 message 字符串匹配替代。
- **1.0.41 幂等回执**：上游 `add`（confirm）成功后保留提案回执（TTL 续期），同一 id 重复
  confirm 幂等返回当前 state（桌面端丢失首次响应可安全重发）；`remove` 目录后对应回执作废，
  再 confirm 返回 `selection_expired`。语义全部由上游承担，本仓只透传。
- **仅作用于 NikkiSync 同步库扫描器**，不影响本地图库自有扫描目录（`customScanPaths`）。
- 来源标注（`source`）是 1.0.27 新增：`spinning_momo` 让该目录的照片进入「旋转吧大喵」
  账号分组；`other` 显式排除（未标注时上游仍按路径自动识别 `SpinningMomo` / `旋转吧大喵`）。
  仅 `mode: 'images'` 的目录可标注。
- `set-extra-directory-source` 成功后推送 `nikkisync:library-changed`：来源分组变化属作用域变更
  （已勾选账号的资产会进出作用域），本地图库据此按 `get-changes` 的 `fullResyncRequired` 重取，
  与 `set-sync-account-selection` 同一口径。

### 8.2.4 整理队列（K8，上游 `DeletionQueue` 的 PC 管理面；破坏性能力，开关默认开）

| 通道                                | 入参                                      | 出参                                                                                                                | 失败码                                                |
| ----------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `nikkisync:get-organizer-queue`     | 无                                        | `{items: [{id, assetId, state, online, files[{name,size,folder?}], count}], activity}`（**中文 `message` 已剔除**） | `PRECONDITION_FAILED`（开关关/未装配）                |
| `nikkisync:decide-organizer-item`   | `{id: /^[a-zA-Z0-9-]{16,64}$/, approve}`  | 批准/拒绝后的队列行列表（同样剔除 message）                                                                         | `VALIDATION_ERROR`；`PRECONDITION_FAILED`；`CANCELED` |
| `nikkisync:approve-organizer-items` | `{ids: string[] 1..500}`（id 正则同上游） | `{items, approved, skipped}`（items 剔除 message；重复 id 由上游 `invalid_ids` 拒绝，本层不去重）                   | 同上映射                                              |

契约要点：

- **开关门**：三通道先读 `nikkisync.organizerEnabled`（渲染层白名单键，自 N1 起默认
  **true**，与上游 PC 端干净安装一致；见 `src/main/ipc/handlers/nikkisync-handler.ts` 的
  `getSetting<boolean>('nikkisync.organizerEnabled', true)`）。用户仍可在同步服务页显式
  写入 `false` 关闭该破坏性能力，关闭时三通道一律 `PRECONDITION_FAILED`（错误文案指向
  同步服务页开关）；未装配会话同样 `PRECONDITION_FAILED`。
- **删除语义**：上游确认链 `preparing→pending→PC decide/approveMany→confirming→queued→
executing（逐文件 sha256+size 复核后经回收 helper 送 Windows 回收站）→recycled`；
  文件变化 ⇒ `changed` 不执行；中断 ⇒ 构造期标记 `failed` 不自动重放。可逆性 =
  Windows 回收站可恢复；本仓不入应用内回收站（数据源与索引体系不同）。
- 上游四错误短码映射：`not_pending` / `invalid_ids` → `VALIDATION_ERROR`；
  `phone_offline` → `PRECONDITION_FAILED`；`stopping` → `CANCELED`。
- 回收 helper：上游 `DeletionQueue` 经 `NIKKISYNC_RECYCLE_HELPER` env 调用
  `--recycle-file <path> <sha256> <size>`（构建见 `scripts/build-recycle-helper.cjs`，
  打包经 extraResources 落 `{resourcesPath}/nikkisync/`）；helper 未构建/失败 ⇒
  上游抛 `recycle_unavailable`，任务标 `failed`，**绝不退化为永久删除**。
- 11 态枚举（UI i18n 映射）：`preparing/pending/confirming/queued/checking/executing/
recycled/failed/changed/cancelled/rejected`；未知态回退原样展示。
- 手机端协同前提：NikkiSync App ≥ 1.0.21（OrganizerPage 随 1.0.21 发布）。

### 8.2.5 账号同步作用域（K9，上游 `AccountSyncSettings`，1.0.27 新增）

| 通道                                   | 入参                                                        | 出参                                                                                               | 失败码                                                                     |
| -------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `nikkisync:get-sync-accounts`          | 无                                                          | `{all: boolean, accounts: [{uid, count, selected, samples: string[]}]}`（**中文 `label` 已剔除**） | `PRECONDITION_FAILED`（未装配 / 会话无 accounts）                          |
| `nikkisync:preview-sync-account`       | `{assetId: string(1..128)}`                                 | `{resourceId, mimeType, sourcePath?}`（上游资源行只投影这三键）                                    | `VALIDATION_ERROR` / `NOT_FOUND` / `PRECONDITION_FAILED`                   |
| `nikkisync:set-sync-account-selection` | `{uids: string[] \| null}`（元素 ≤64，≤200 条；语义交上游） | 保存后的同 get 形状                                                                                | `VALIDATION_ERROR`（zod 或上游 `invalid_accounts`）/ `PRECONDITION_FAILED` |
| `nikkisync:set-extra-directory-source` | 见 8.2.3                                                    | 见 8.2.3                                                                                           | 见 8.2.3                                                                   |

契约要点：

- **三态语义（上游 `AccountSyncSettings`）**：`null`（显式全部）= 全部账号；`undefined`
  （从未保存）= 全部；`[]` = 一个都不同步。`all` 字段即 `selection === undefined`。
- `uid` 取值域（上游 `validKey` 单真相源）：`''`（未识别 UID 的照片）、1–32 位纯数字、
  `'source:spinning_momo'`（旋转吧大喵目录的照片）。本层只做长度/数量界，非法值由上游
  `invalid_accounts` 拒绝并映射 `VALIDATION_ERROR`。
- 保存上游先去重排序；与当前选择相同则**不写 journal、不 bump revision**（幂等）。
  真正变更会 bump revision，令 `get-changes` 的 `fullResyncRequired` 触发客户端全量重同步；
  handler 在保存成功后同时推送 `nikkisync:library-changed`，本地图库据此重取。
- `accounts[].label` 是上游中文文案（`UID x` / `未识别 UID 的照片` / `旋转吧大喵`），
  handler 剔除；渲染层按 `uid` + i18n 生成文案（`src/**` 禁中文硬编码）。
- `preview` 是唯一显式投影：上游返回完整 DB 资源行（`resource_id` / `mime_type` /
  `source_path` / `role` 等），本通道只取 UI 需要的三键，供账号样例缩略图
  （`previewSyncAccount` → `toFileUrl(sourcePath)`）。返回前主进程把该 `source_path`
  以 revision 中立的单条登记写入 `media://` 授权表（`registerNikkiSyncResourcePath`）——
  样例走的是账号作用域自己的读仓储，不在 `get-resource-records` 的登记链上，不补登记
  会被 `media://` 第 4 条规则拒绝（真机裂图）。
- 会话未建 `accounts`（老链接 / 未装配）⇒ `PRECONDITION_FAILED`，渲染层隐藏整节，不崩页。
- `sourceGroups()` 是上游读路径上的写操作（来源指纹变化时写 `app_settings` /
  `change_journal`）；本仓不加锁、不缓存，逐字沿用。

### 8.2.6 照片目录自定义（2026-11-01 新增；gameRoot 替代默认路径 + K6 手输预检）

| 通道                        | 入参                                    | 出参                                                                                         | 失败码                                                                                                                                                                                                |
| --------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nikkisync:get-game-root`   | 无                                      | `{gameRoot: string}`（`''` = 未设置，走上游自动发现游戏安装根）                              | 无（只读设置数据库；非字符串历史脏值回退 `''`）                                                                                                                                                       |
| `nikkisync:set-game-root`   | `{path: string(1..512)，必须绝对路径}`  | `{gameRoot, writable, applied, needRestart, applyError?}`（`writable` 仅提示——只读目录合法） | `VALIDATION_ERROR`（非绝对/不存在/非目录）；`PATH_FORBIDDEN`（系统敏感目录、不可读）                                                                                                                  |
| `nikkisync:reset-game-root` | 无                                      | `{applied, needRestart, applyError?}`（清空回默认自动发现，同样当场生效）                    | 无                                                                                                                                                                                                    |
| `nikkisync:admit-directory` | `{path: string(1..4096)，必须绝对路径}` | `{path}`（校验通过并登记同步域专用集合，见下）                                               | 同 `set-game-root`；另**新增盘根闸**：`D:\`、`C:/`、`\`、`/`、`//`、`///`、`\\nas\share` 等盘根/UNC 根形态 ⇒ `VALIDATION_ERROR`（拒于盘根判据本身，不落库不登记；`set`/`reset-game-root` **不收窄**） |

契约要点：

- **替代默认路径的语义**：设置键 `nikkisync.gameRoot`（安全敏感键，`settings:set` 拒绝并指向
  本通道）有两个消费点：① 启动时 `buildSessionOptions` 读它装配会话默认快照；② set/reset 落库
  后**当场**调 `runtime.applyGameRoot(gameRoot)`——刷新该快照 + 换根整会话重建 + 一次全量扫描
  （`ScannerService` 缓存 installation，换根只能重建），成功即 `applied:true / needRestart:false`
  并广播 `nikkisync:library-changed`（与 `start-scan` 同判据：**只在成功后发**）。空串 = 回退上游
  `game-directory-discovery`（`reset-game-root` 传 `''`，内部归一为「不下发 `selectedInstallRoot`」）。
- **`needRestart` 语义于 2026-11-01 订正**：由「恒 `true`（只持久化、等重启）」改为「未能当场
  生效才 `true`」；`applied` / `applyError` 是**新增可选字段**，旧调用方读不到即按 `needRestart`
  走重启兜底，向后兼容。`applyError` 三值：`runtime-unavailable`（Runtime 未装配 / 未建链）、
  `installation-not-found`（该目录解析不出游戏安装根——上游要求 `<root>\X6Game` + 游戏主程序）、
  `scan-failed`（其他重建/扫描故障）。三种情况下**值都已持久化**，下次进程仍按消费点 ① 生效，
  不把已成功的保存改判为失败；且都不广播 `library-changed`（库未变化）。
- **校验口径**：绝对路径（win32 正则，与 inspect 同款）→ **盘根/UNC 根形态闸**（`isBareDirectoryRoot`
  纯串形态判定，不触磁盘，`admit-directory` 专属、先于一切 IO；2026-11-01 二轮新增）
  → `isSensitivePath` 系统敏感目录黑名单
  → 存在 + 目录 → `R_OK` 可读必过；`W_OK` 可写探测 **fail-open**（仅 `writable:false` 提示，
  不阻断、也不阻断生效——照片源目录扫描只读，Program Files 等不可写位置本身合法，系统敏感目录才拒绝）。
- `admit-directory` 供 K6 手输路径使用：校验全过后只登记**同步域专用集合**
  `pathGuard.registerSyncPhotoDir`，唯一消费方是 `nikkisync:inspect-extra-directory` 的
  `isSyncPhotoDir` 短路；失败不登记。**刻意不写** `userPicked`/`userPickedDirs`/`roots`——
  这三者是 `scanner:start` / `settings:set`(customScanPaths) / `assertMediaAccessPath` /
  `media://` 规则 0 的**前缀**短路判据，而本通道入参由渲染层给出、没有「用户在对话框显式选中」
  这一授权前提；写进去等于一次 `admit(D:\)` 就让整盘免检（信任级别与 `dialog:selectDirectory`
  **不同**，后者以真实系统对话框手势为凭）。手输目录扫出的照片仍按 `media://` 第 4 条规则
  （`resource-allowlist` 精确授权表）读图，与本通道的登记无关。
- gameRoot 通道**不**登记 pathGuard、不扩权：运行时扫描器在主进程直接读文件，扫出的照片经
  `resource-allowlist` 授权 `media://`，与上游自动发现同一条授权链。换根重建同样**不**因 `applyGameRoot`
  顺带把局域网同步服务启起来：只有原本在监听时才按同配置复原（`runtime-manager.applyGameRoot` 内）。
- 入库路径即后续 `start-scan` 的 `gameRoot` 上界（512），两处同规避免双真相源。

### 8.2.7 灵感库（N4，上游 `/v1/inspiration*`，v1.0.29 新增）

后端逐字复用上游 `InspirationRepository`（`LocalSyncServer` 构造期必建的
`server.inspirations` 同一引用），本仓不实现任何 HTTP 路由；会话面经
`runtime-facade` 的活动会话注册表取得，句柄未装配 / 老链接会话无该面 ⇒
`PRECONDITION_FAILED`。渲染层消费方：`SyncServicePage` → `SyncInspirationPanel`
（`<details>` 折叠 + 首次展开才拉列表）。

| 通道                              | 入参                                                                                      | 出参                                                                             | 失败码                                                                                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nikkisync:inspiration-list`      | `{after?: string(≤64), limit?: number(1..100，缺省 100)}`                                 | `{items: [{revision, entry}], nextCursor: string \| null}`（上游 `list()` 原样） | `VALIDATION_ERROR`（limit 越界 / `invalid_cursor` / `invalid_limit`）；`PRECONDITION_FAILED`（未装配 / 会话无面）                                    |
| `nikkisync:inspiration-save`      | `{entry: unknown, baseRevision: number(≥0)}`（条目形态交上游 `validate()` 单真相源）      | `{revision, entry}`（上游 `save()` 原样）                                        | `VALIDATION_ERROR`（入参非法 / `invalid_entry` / `missing_image`）；`PRECONDITION_FAILED`（`conflict` 乐观锁冲突 / 未装配）                          |
| `nikkisync:inspiration-image-put` | `{sha256: /^[a-f0-9]{64}$/, mimeType: 必须以 image/ 开头, bytesBase64: string}`（≤15MiB） | `{ok: true}`                                                                     | `VALIDATION_ERROR`（非 image / 超 15MiB / 坏 sha256 / `too_large` / `invalid_image` / `image_hash` / `image_type`）；`PRECONDITION_FAILED`（未装配） |
| `nikkisync:inspiration-image-get` | `{sha256: /^[a-f0-9]{64}$/}`                                                              | `{mimeType, bytesBase64}`（上游 `image().bytes` 转 base64）                      | `VALIDATION_ERROR`（坏 sha256）；`NOT_FOUND`（图片不存在）；`PRECONDITION_FAILED`（未装配）                                                          |

契约要点：

- 对齐上游 `InspirationRoutes.ts:8-37`：GET list(limit 1..100 默认 100)、POST
  save(entry, baseRevision)、PUT /images/{sha256} 上限 15MiB、mimeType 必须
  `image/` 开头、sha256 正则 `^[a-f0-9]{64}$`；错误短码 `conflict` /
  `too_large` / `invalid_entry` 由主进程映射，不透传渲染层。
- 图片字节在 IPC 上以 base64 字符串承载（contextBridge 不传 Buffer）；15MiB 上限由
  主进程 zod 先行拦截，上游 `putImage()` 再校验真实 sha256 与图片魔数（双真相源，缺一不可）。
- `save` 的乐观锁：`baseRevision` 取自当前条目 `revision`，不符时上游抛 `conflict`
  （映射 `PRECONDITION_FAILED`），面板内联提示后由用户重读重试。软删走同一条通道：
  `entry.deletedAt` 非 0 时上游 `validate()` 清空 images。
- 会话 `inspirations` 面由 `runtime-facade.createRuntimeSession` 挂出；会话重建
  （换根 / 端口变更）自动改指新仓储，句柄上不缓存旧引用。
- 渲染层消费方：`src/renderer/pages/sync-gallery/SyncInspirationPanel.tsx`（列表 /
  新建 / 编辑 / 删除 / 图片），挂载于 `SyncServicePage` 的灵感状态行下。

### 8.2.8 PC 端控制页 / 微信画廊（N7，上游 `desktop/*` + `wechat/*`）

后端复用上游 `createDesktopControlServer` 与 `WeChatGalleryService`（本仓不重写
HTTP/协议）：本机控制页根路径 `/` 免 token 返回内嵌 token 的页面，API 才校验
`x-nikkisync-desktop-token`；dashboard `listen(随机端口, '127.0.0.1')`。服务由
`app/nikkisync-runtime-setup.ts` 按 `options.pcCompanion.wechatGallery` /
`desktopControl` 开关装配，挂到 `ctx.nikkisyncRuntime.pcCompanionServices` 可选面；
句柄未装配 / 服务未启动 ⇒ `PRECONDITION_FAILED`。渲染层消费方：
`SyncServicePage` 的「PC 端」分区。

| 通道                      | 入参 | 出参                                                                                   | 失败码                                                             |
| ------------------------- | ---- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `nikkisync:desktop-open`  | 无   | `{url: string}`（本机 `http://127.0.0.1:{port}/`；渲染层经 `shell.openExternal` 打开） | `PRECONDITION_FAILED`（服务未装配 / 未监听）                       |
| `nikkisync:wechat-start`  | 无   | `{status, qrSvg}`（上游 `WeChatGalleryService.start()` 的状态与二维码 SVG）            | `PRECONDITION_FAILED`（服务未装配）；上游错误归一 `INTERNAL_ERROR` |
| `nikkisync:wechat-stop`   | 无   | `{status}`（上游 `stop()` 后的状态）                                                   | `PRECONDITION_FAILED`（服务未装配）                                |
| `nikkisync:wechat-status` | 无   | `{status}`（上游 `status()` 只读快照）                                                 | `PRECONDITION_FAILED`（服务未装配）                                |

#### 8.x Windows 外壳能力（2026-11-13 全量对齐，全部 opt-in / 默认关闭）

6 个开关：`nikkisync.shell{IconUpdate,ProgramUpdate,Tray,Support,NetworkRepair,Hotspot}Enabled`，
全部默认 `false`。**开关为 false 时对应通道一律返回 `{status:'disabled'}` 且零网络、零子进程、
零托盘对象**；签名私钥与 CNB 上传凭据不在本仓，真实签名通道未配置时返回
`{status:'unavailable'}`，绝不伪造成功。所有动作入参经 zod 白名单校验
（`confirm?: boolean`、`id?: string(1..128)`），非法入参返回 `VALIDATION_ERROR`。

| 通道                             | 入参                         | 出参                                                                                                                                                                         | 失败码                                |
| -------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `nikkisync:shell-status`         | 无                           | `NikkiSyncShellStatusInfo`（6 个开关 + `trayActive` + `localPhotoResolverActive`；后两键是**真实观测**——托盘句柄 / 会话本地解析器挂载，缺席缺省 `false`，不是设置开关）      | 无（只读快照，恒成功）                |
| `nikkisync:icon-update-check`    | `NikkiSyncShellActionInput?` | `NikkiSyncShellActionResultInfo`（本构建无签名 feed ⇒ 恒 `{status:'unavailable'}`）                                                                                          | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:icon-update-activate` | `NikkiSyncShellActionInput`  | 同上：`confirm!==true` ⇒ `{status:'confirmation-required'}` 对象；`confirm===true` ⇒ `{status:'unavailable'}`（无已暂存签名增量）。**不抛 PRECONDITION_FAILED**              | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:program-update-check` | `NikkiSyncShellActionInput?` | 同上（本构建无签名 feed ⇒ 恒 `{status:'unavailable'}`）                                                                                                                      | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:program-update-stage` | `NikkiSyncShellActionInput`  | 同上（`status=staged` 时附 `candidatePath` 的**文件名**，不含绝对路径；生产无签名 feed 时 `unavailable`）                                                                    | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:program-update-apply` | `NikkiSyncShellActionInput`  | 同上：`confirm!==true` ⇒ `{status:'confirmation-required'}` 对象；`confirm===true` ⇒ `{status:'unavailable'}`（本仓不做 EXE 原地自替换）。**不抛 PRECONDITION_FAILED**       | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:support-submit`       | `NikkiSyncShellActionInput`  | 同上（`status=submitted` 时附 `issue` 与回执；网关未配置 ⇒ `{status:'unavailable'}` 对象，不抛错）                                                                           | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:network-repair`       | `NikkiSyncShellActionInput?` | 2026-11-19 起接线真实防火墙枚举/修复（`runNetworkConflict` repair 别名，journal 持久化）；opt-in 关闭 ⇒ `{status:'disabled'}`，无 deps 注入时仍诚实 `{status:'unavailable'}` | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:hotspot-toggle`       | `NikkiSyncShellActionInput`  | 2026-11-19 起映射 `controlHotspot`（`confirm===true` ⇒ start、`false` ⇒ stop，startedHere 持久化）；opt-in 关闭 ⇒ `{status:'disabled'}`                                      | `VALIDATION_ERROR` / `INTERNAL_ERROR` |

#### 8.2.8.1 同步控制台新增通道（2026-11-19 PC 对齐轮，上游 6bdab4b / v1.0.41-public-beta.2）

| 通道                              | 入参                                       | 出参                                                                                                                                                                                                              | 失败码                                |
| --------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `nikkisync:library-overview`      | 无                                         | `NikkiSyncLibraryOverviewInfo`（`available` + 上游 `DesktopStatusService` 计数 `assets?/pairedDevices?/firstRun?`；PC 服务缺席 ⇒ `{available:false}` 不抛）                                                       | `INTERNAL_ERROR`                      |
| `nikkisync:restart-server`        | 无                                         | `NikkiSyncServerStatusInfo`（`restartSyncService`：stop → 重建会话 + 全量扫描 → 原本在监听则复原 LAN；失败归一进状态不上抛；运行时缺席 ⇒ `{available:false,...}`）                                                | `INTERNAL_ERROR`                      |
| `nikkisync:network-auth`          | `{action:'authorize'\|'revoke'\|'status'}` | `NikkiSyncNetworkAuthResultInfo`（`status` + `ruleGroup="MomoCamera LAN Authorization v1"`；TCP/LocalSubnet/Private,Public，绝不动 Domain；非管理员自提权，UAC 拒绝 ⇒ `elevation-declined`）                      | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:network-conflict`      | `{action:'inspect'\|'repair'\|'restore'}`  | `NikkiSyncNetworkConflictResultInfo`（`status` + `conflicts?/changed?/canRestore?`；journal 经 safeStorage 加密落 `{userData}/nikkisync/network-repair-journal.json`，无 journal restore ⇒ `nothing-to-restore`） | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:hotspot-control`       | `{action:'start'\|'stop'\|'status'}`       | `NikkiSyncHotspotControlResultInfo`（`status` + `state{active,startedHere}` + `ssid?/password?`；WinRT TetheringManager，stop 仅关自开热点，startedHere 落 `{userData}/nikkisync/hotspot-state.json`）            | `VALIDATION_ERROR` / `INTERNAL_ERROR` |
| `nikkisync:open-hotspot-settings` | 无                                         | `{opened:true}`（固定常量 `ms-settings:network-mobilehotspot`，不放宽 `shell:openExternal` 的 http/https 白名单）                                                                                                 | `INTERNAL_ERROR`                      |

`network-auth` / `network-conflict` 同受 `nikkisync.shellNetworkRepairEnabled` opt-in 门、`hotspot-control` 同受 `nikkisync.shellHotspotEnabled` 门（默认全关；关闭 ⇒ `{status:'disabled'}` 零子进程）。端口取自主进程 `syncStatus().port`，不由渲染层传入。真机 netsh/热点执行需管理员/无线网卡，单测以 execFile 桩断言命令串与纯解析器替代（not-run 如实标记）。

推送事件 `nikkisync:shell-event`（main → renderer，`subscribe` 语义，返回退订函数）：
载荷 `NikkiSyncShellEventInfo { type, message?, percent? }`，阶段为
`checking / downloading(percent) / staged / error / rolled-back`。**不新增 `ipcMain.handle`**，
故 handler 注册面计数仍为 52 条。

契约要点：

- 上游 7 个深入口（`desktop/DesktopControlServer.js` / `DesktopStatusService.js`、
  `wechat/WeChatGalleryService.js` / `GalleryRuntime.mjs` / `WeChatIconProvider.js`、
  `RuntimeMemoryMaintenance.js`、`server/GameVersionUpdateService.js`）一律经
  `resolveDeepEntryUrl` **变量式动态 import** 装载，产物存在性由
  `verify-nikkisync-link.ts` 的 `LOAD_CHAIN_ROOTS` / `NIKKISYNC_CAPABILITY_ARTIFACTS` 守护。
- 组装顺序对齐 `windows-app.ts:196-245`，shutdown 顺序对齐 `:247-254`
  （`wechat.stop()` → `dashboard.close()`；`runtime.stop()` 由 `manager.stop()` 负责）；
  每一步独立 `try/catch`，绝不卡住退出链。
- 资源路径（4 份 legal 文档 / 品牌图 / 3 个 PS 脚本）由
  `scripts/stage-nikkisync-pc-assets.ts` 从 UP 暂存到 `resources/nikkisync/pc/` 后
  由入参注入，**不用上游 `import.meta.dirname` 拼路径**；qrSvg 用本仓 `qrcode`，
  ffmpeg/ffprobe 取本仓依赖导出的路径（零新增 npm 依赖）。
- **会话上下文（C1）**：装配必须在 `manager.start()` **之后**执行，由只读
  `NikkiSyncRuntimeHandle.pcCompanionContext()` 取到 `state.session` 的真实
  `runtime.database` / `scanner.getScanRoots()` / `pairingUri(host)`，逐字下传给
  `DesktopStatusService`、`createIndexedPreviewSource` 第二参与控制页
  `createPairingUri`。会话未建 / database 形态异常 ⇒ 返回 `undefined`，装配层
  warn 并跳过服务（不伪造空 database、不伪造资产）；扫描根只保留字符串路径，
  配对串工厂抛错或返回非字符串一律回落空串（配对仍由
  `nikkisync:get-pairing-code` 提供）。此前「空 database + 空串配对 + 空照片源」
  的三处降级已消除，微信画廊可列出真实照片。
- 渲染层：打开控制页走既有 `electronAPI.shell.openExternal(url)` 桥；二维码 SVG 经
  data URL 渲染；桥面方法缺席时静默降级为不可用提示，不弹全局 toast。

### 8.3 历史 `sync:` 域（移植面，阶段 3 起不再自启）

`sync:getStatus` / `startServer` / `stopServer` / `createPairingQr` / `listDevices` / `revokeDevice`
六条通道**原样保留**以维持兼容（`src/main/ipc/handlers/sync-handler.ts`），其后端是 `src/main/sync/`
的自有实现，数据源是本 App 的 `media_files` 库，与 8.2 的 NikkiSync 库是两份数据。
阶段 3 起设置页的「同步服务」节改接 8.2，移植面服务不再自启
（`PORTED_SYNC_AUTOSTART_ENABLED = false`；组装仍在，`ctx.syncEvents` 被 App 自有写路径依赖）。

## 9. asset-edits 域（sync-integration 阶段 4 · 资产编辑叠加层）

实现位置：`src/main/ipc/handlers/asset-edits-handler.ts`、`src/main/preload/api/asset-edits.ts`
（新命名空间 `electronAPI.assetEdits`，`electronAPI` 键数由 33 → 34）、
`src/main/database/asset-edits-repository.ts`（DDL 单一事实源 `ASSET_EDITS_DDL_STATEMENTS`，
由 `connection.ts` 幂等执行）。

| 通道                     | 入参                                                      | 出参                                         | 失败码                                     |
| ------------------------ | --------------------------------------------------------- | -------------------------------------------- | ------------------------------------------ |
| `asset-edits:list`       | `assetIds: string(1..128)[]`（≤500，与一页资产同界）      | `{ edits: AssetEditsInfo[] }`                | `VALIDATION_ERROR` / `PRECONDITION_FAILED` |
| `asset-edits:set`        | `{ assetId: string(1..128), patch: AssetEditsPatchInfo }` | `{ edit: AssetEditsInfo \| null }`           | `VALIDATION_ERROR` / `PRECONDITION_FAILED` |
| `asset-edits:listHidden` | `{ limit: int(1..500), offset: int(0..1000000) }`         | `{ edits: AssetEditsInfo[], total: number }` | `VALIDATION_ERROR` / `PRECONDITION_FAILED` |

契约要点：

- **这组通道不属于 NikkiSync 协议 DTO**，因此 handler **允许**塑形：`0/1 → boolean`、
  `tags` JSON 文本 → `string[]`。塑形口径必须与 `media_files` 的同名字段一致，
  否则「切换数据源」会连带「切换行为」。`tags` 脏数据（非法 JSON）降级为 `[]`，不抛错。
- 归键是 NikkiSync 的 `asset_id`（TEXT），**不是** `media_files.id`。两者不可混用：
  `mediaAction:*` 仍以 `media_files.id` 为准，只服务本地数据源。
- `updatedAt` 由主进程生成，渲染层不传（避免客户端时钟漂移影响排序与冲突判定）。
- **`set` 是部分合并**：未给的字段保留既有值（新行按列默认值落库），显式 `undefined`
  键不覆盖既有值。`deletedAt` 不接受渲染层传入——`isHidden=true` 落首次隐藏时间戳
  （重复隐藏不刷新），`isHidden=false` 清空，未给 `isHidden` 保留既有值。
- **`listHidden`** 供回收站 nikkisync 分支取数：只回 `is_hidden=1` 的行，
  `deleted_at DESC, asset_id ASC` 排序（SQLite DESC 下 NULL 沉底），`total` 为隐藏集总数。
- 旧库未迁移（缺 `asset_edits` 表）时读取如实回退为空列表；写入则 `PRECONDITION_FAILED`。
- 回填 `media_files → asset_edits`（按归一化路径匹配）的纯函数已在仓储层实现并单测
  （`planAssetEditSeed`），但**尚未接线任何通道**：需要 `media_files` 与 assets 两侧
  分页游标对拉，属独立一步，见 `docs/sync-integration/04-ui-bridge-plan.md` §16.3。

## 10. 水印域（2026-10-17 图片水印修复补录）

实现位置：`src/main/ipc/handlers/watermark.ts`、`src/main/preload/api/watermark.ts`
（命名空间 `electronAPI.watermark`）、`src/main/services/watermark-service.ts`。

| 通道                       | 入参                                         | 出参（`data`，即渲染层拿到的对象）                     | 失败码                                                   |
| -------------------------- | -------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| `watermark:apply`          | `config`、`filePaths[]`、`targetDir`         | `{ success, message, processed, cancelled?, taskId? }` | `VALIDATION_ERROR` / `PATH_FORBIDDEN` / `INTERNAL_ERROR` |
| `watermark:saveTemplate`   | `name(≤128)`、`config`（JSON 字符串 ≤256KB） | `{ success: true, id: number }`                        | `VALIDATION_ERROR` / `PRECONDITION_FAILED`               |
| `watermark:loadTemplates`  | 无参                                         | 行数组（DB 未就绪为 `[]`）                             | `INTERNAL_ERROR`                                         |
| `watermark:deleteTemplate` | `id`（正整数）                               | `{ deleted: true }`                                    | `VALIDATION_ERROR` / `PRECONDITION_FAILED`               |
| `watermark:progress`       | 主进程 → 渲染层推送                          | `{ current, total }`                                   | —                                                        |

契约要点：

- **`watermark:saveTemplate` 的返回值必须含内层 `success: true`**：调用方
  `src/renderer/components/editor/WatermarkPanel.tsx` 判的是 `result.success`，而 §1.2 已说明
  `call<T>()` 会剥掉外层 `IpcResponse.success`。此前 handler 只返回 `{ id }`，该判断恒为
  `undefined` → 点「保存」后输入框不清空、列表不刷新、无任何提示（DB 行其实已插入）。
  修复与回归用例见该轮提交。
- `watermark:deleteTemplate` 返回 `{ deleted: true }`，调用方以 `try/catch` + `IpcError` 判定成功，
  **不读** `success`。但 `src/renderer/vite-env.d.ts:421` 把它声明成了
  `Promise<{ success: boolean; message?: string }>`，与实现不符——运行期无危害（`call()` 原样透传
  `data`），属类型漂移，后续按 §4 清单修正声明即可，不得反向给 handler 加 `success` 字段来迁就类型。
- `watermark:apply` 的 `config` 在 IPC 层只做存在性检查（`z.record(z.string(), z.unknown())`），
  业务校验在 `WatermarkService.applyBatch` 内（平铺间距必须为正数——`tileSpacingX/Y ≤ 0` 曾分别导致
  水印静默缺失与主进程死循环冻结）。**`config.image.path`（图片水印 logo）自 2026-10-17 起必须经
  `assertMediaAccessPath(ctx, logoPath)`**（`src/main/ipc/media-read-guard.ts`：用户显式选择的文件 →
  已入库媒体 → PathGuard 兜底），未授权时整次批量以 `IPC_PATH_FORBIDDEN` 失败、不触达 `applyBatch`。
  收紧前 service 直接 `fsp.readFile` 该路径，渲染进程可指任意绝对路径把私人图片字节合成进导出文件
  （原 plan §8 E3 待办，就此关闭）。连带行为：重启后套用存下来的旧模板时，位于未索引目录的 logo
  不再被授权，需重选图片——渲染层已有失败可见提示与重选引导（plan §8 E1）。
- 编辑器内的图片水印**不走本域通道**：预览与导出由渲染层 canvas 完成
  （`src/renderer/utils/imageProcessor.ts` 的 `applyWatermark`），只有画廊批量「添加水印」走
  `watermark:apply`。canvas 链路经 `media://` 取 logo 字节（授权口径见
  `src/main/app/media-protocol.ts` 的 `isMediaPathAllowed` 规则 0），service 链路用 `fs` 直读但
  以同一口径的 `assertMediaAccessPath` 前置校验——两条链路的 logo 授权判据同源。

## 11. 路径白名单归一口径（2026-10-20 Linux CI 修复补录）

- 本轮**未新增/改名任何通道，未改任何方法签名与 `IpcResponse`/`IpcError` 结构**，仅订正既有通道的前置校验归一口径，故按契约同步义务在此登记。
- `src/main/ipc/validator.ts` 的 `PathGuard`（`assertFileReadPath` / `assertFileWritePath` 的白名单判定，以及 `isUserPicked` / `isUserPickedDir` 短路）改为**固化 `path.win32` 语义**，与同层黑名单 `isSensitivePath`（`src/main/utils/ipc-validate.ts`）口径一致。原因：白名单原先读宿主 `path`，CI 的 ubuntu runner 上 `path.posix.isAbsolute('D:\…')` 为 false，使所有 Windows 形态已授权路径被判为「路径不在白名单内」（错误码 `IPC_PATH_FORBIDDEN` 不变，只是不再误报）。
- 判据语义不变：非绝对路径（含 `relative/a.jpg`）、未登记路径、系统敏感目录仍返回 `IPC_PATH_FORBIDDEN`；`details.path` 仍经 `maskPath` 脱敏，仅在非 Windows 宿主下分隔符形态不同。

## 12. app:gpu-status（2026-10-24 GPU 硬件加速优化新增）

- **通道**：`app:gpu-status`（无入参，`wrapHandlerNoArgs` 包装，只读、无副作用）。
  注册于 `src/main/ipc/handlers/app-handler.ts`，实现委托 `src/main/app/gpu-status.ts` 的
  `collectGpuStatus()`；preload 侧暴露为 `window.electronAPI.app.getGpuStatus()`。
- **返回**（`GpuStatusSummary`，类型真相源 `src/shared/types/electron-api.ts`）：
  `hardwareAcceleration{enabled, reason: 'default'|'user-disabled'|'crash-fallback'|'retry-after-update'}`、
  `fallback{active, consecutiveFailures, fallbackVersion, compatLevel?}`、
  （`compatLevel` 为 2026-11-02 新增的**可选**字段：兼容档位 0 硬件加速 / 1 禁用硬件加速 /
  2 最大兼容（GPU 进程不再启动）；旧载荷缺省视为 0，通道名与既有字段语义不变，向后兼容）
  `discretePreference{mode: 'auto'|'high-performance', registry: 应用结果|null}`、
  `featureStatus: Record<string,string>|null`（chrome://gpu 同源特性状态）、
  `gpus: GpuDeviceSummary[]|null`、`activeGpu: string|null`（auxAttributes.glRenderer）、
  `electronVersion`、`platform`。
- **容错契约**：`getGPUInfo('complete')` 3s 超时竞速 → 降级 `'basic'` → 再失败
  `gpus`/`activeGpu`/`featureStatus` 为 `null`（软件回退态 GPUInfo 缺失不抛错）；
  调用方（设置→日志与诊断的 GPU 状态卡、启动日志摘要）对 null 一律显示「不可用」。
- **消费方**：`src/renderer/pages/settings/diagnostics-sections.tsx`（GPU 状态卡）、
  `src/main/app/window-manager.ts`（did-finish-load 后记一行摘要日志）。

## 13. 文件导出域与同族写通道（2026-10-26 导出修复补录）

- 本轮**未新增/改名任何通道，未改任何入参 schema 与返回形状**（`file:export` / `file:saveAs` /
  `file:copy` / `file:move` / `file:rename` / `file:batchRename` 的参数与 `IpcResponse` 结构不变），
  仅订正源路径的前置校验口径与默认导出目录的白名单恢复，故按契约同步义务在此登记。
- **源图读校验统一到 `assertMediaAccessPath`**（`src/main/ipc/media-read-guard.ts`，三级：
  `pathGuard.isUserPicked` → `isMediaPathAllowed`（DB 已索引 `file_path` / 已索引 `source_path`
  下媒体扩展名 / 原生缩略图）→ `assertFileReadPath` 兜底）。落点：
  `file-export-handler.ts` 的 `file:export` / `file:saveAs`、`file.ts` 的 `file:copy`、
  `file-rename-handler.ts` 的 `file:move` / `file:rename` / `file:batchRename`。
  原先这些通道对**源文件**用裸 `assertFileReadPath`，而该校验在目标目录写校验**之前**执行，
  于是「导出到默认目录」与「选择目录导出」以同一个 `IPC_PATH_FORBIDDEN` 失败；已入库媒体并不
  必然命中 PathGuard——官方启动器默认装在 `C:\Program Files\InfinityNikki Launcher\...`，
  命中 `isSensitivePath` 黑名单，而 `isAllowed` 的判定顺序是「黑名单先于 roots」，登记扫描根
  也不放行，表现为图库里（`media://`）看得见、导不出。与 §11 的 `PathGuard` win32 归一是两个
  独立缺陷，本轮不动那部分。
- **放宽面有界**：只放行「DB 已索引媒体 ∪ 用户经系统对话框显式选过的路径」，其余未入库路径
  仍由 `assertFileReadPath` 判 `IPC_PATH_FORBIDDEN`、`details.path` 仍经 `maskPath` 脱敏。
  由 `file-export-handler.test.ts` 的 E3 / X1 与 `file.test.ts` 的 D6 钉住；目标目录写校验
  一律保持 `assertFileWritePath` 不变。刻意**不用** `assertMediaReadPath`：它保留
  `isSensitivePath` 前置闸门与 realpath 复检，对 Program Files 安装形态仍会回落拒绝。
- **`export.defaultDir` 进入 pathGuard 恢复源**：`refreshPathGuardRoots`
  （`src/main/app/media-update.ts`）在既有三类（`media_files.source_path` /
  `app_settings.customScanPaths` / `import_roots`）之外新增第 4 类 `app_settings.export.defaultDir`
  （仅非空字符串才登记）。`roots` 与 `userPicked` 都是进程内存态、重启即空，而导出时的默认目录
  是从设置读出的字符串、不再经过对话框，缺了恢复源就无人把它装回白名单——默认目录不在用户
  主目录/扫描根下（如 `D:\导出`）时，重启后 `file:export` 的目标写校验必然 `IPC_PATH_FORBIDDEN`。
  不构成自助扩权：写入端 `export:setDefaultDir` 必须先过 `assertFileWritePath`，而
  `assertAllowed` 的 `op` 只影响文案、读写共用同一 `isAllowed` 判定集，故登记后判定范围不变。

## 14. 游戏参数解密域 · 服饰数据查询通道（2026-10-31 搭配码面板阶段 2 新增）

- **通道**：`decrypt:lookupCloth`（`wrapHandler` 包装）。注册于 `src/main/ipc/handlers/decrypt-handler.ts`
  （Group 5），service 实现在 `src/main/services/cloth-data-service.ts`（数据源配置
  `cloth-data-config.ts`）；preload 侧暴露为 `window.electronAPI.decrypt.lookupCloth(ids)`。
- **入参**：`ids: number[]`——正整数（zod 复用 `schemas.positiveIntId`）、非空、单次 ≤ 50；
  违规返回 `IPC_VALIDATION_ERROR`。service 内部再去重（保持首次出现顺序）。
- **返回**（`LookupClothDataResponse`，类型真相源 `src/shared/types/electron-api.ts`）：
  `{ ok: true, data: Record<string, ClothDataInfo> }`——键为服饰 ID 十进制字符串；
  `ClothDataInfo = { name?, iconUrl?, tags?, styleScore?, raw? }`（全字段可选，查询失败/未收录为空对象）。
- **容错契约（静默降级，永不 reject）**：数据源为第三方 gongeo.us（选型与降级链见
  `docs/plans/cloth-outfit-data-contract.md` §6）。超时（4s）/网络错误/5xx/解析失败 → 空对象且**不缓存**
  （可重试）；404/400（确认未收录）→ 空对象且**负缓存**（防重试风暴）；ID 位数既非 10（单品）也非
  5（套装）→ 空对象。进程内 Map-LRU（默认 500 条），同会话同 ID 不重复发起网络请求；
  不做磁盘缓存（阶段 3）。出站请求统一过 URL 安全守卫（仅 http/https + host 白名单 +
  拒绝 localhost/环回/私网/保留地址）。
- **消费方**：阶段 4 搭配码面板 UI——2026-10-31 起 `ShareCodeDecoderDialog` clothDiy tab 已接入
  （解码成功且含 structured 时批量补名称/图标，查询失败按 #id 兜底降级）。
- **存量缺口备注**：decrypt 域既有 4 通道（`decrypt:decodeFile` / `decrypt:encodeCameraParams` /
  `decrypt:decodeClothDiy` / `decrypt:decodeHomeBuild`）先于本文登记流程存在、至今未在本文登记，
  本轮按最小改动原则不顺带补录，待该域下次实质变更时一并补齐。

## 15. 游戏参数解密域 · 搭配码网络结果缓存清理通道（2026-10-31 搭配码面板阶段 3 新增）

- **通道**：`decrypt:clearClothCache`（`wrapHandlerNoArgs` 包装，无参）。注册于
  `src/main/ipc/handlers/decrypt-handler.ts`（Group 6），service 实现在
  `src/main/services/cloth-diy-cache.ts`；preload 侧暴露为
  `window.electronAPI.decrypt.clearClothCache()`。
- **背景契约（读侧）**：`decodeClothDiyShareCode` 的网络成功结果按 `sha256(codeStr.trim())` hex
  落盘 `<userData>/cloth-diy-cache/<hash>.txt`（原子写，value 为原始 networkData 字符串、
  无 TTL）；再次解码同码时命中缓存即跳过子进程网络解码。本通道是该缓存的唯一清理入口。
- **入参**：无。
- **返回**（`ClearClothCacheResponse`，类型真相源 `src/shared/types/electron-api.ts`）：
  `{ ok: true, data: { clearedCount, clearedSize } }`。
- **容错契约**：缓存目录不存在 → `{clearedCount: 0, clearedSize: 0}`（视为已清空）；
  单文件 stat/unlink 失败 → 跳过该文件并 warn、继续清其余；目录枚举失败 → 上抛，
  由 `handleError` 转为 `IPC_INTERNAL_ERROR`。写缓存侧永不阻塞解码主流程（失败仅 warn）。
- **消费方**：阶段 4 搭配码面板 UI / 设置页（本通道登记时尚无渲染层调用方；preload 类型面已就绪）。

## 16. 游戏参数解密域 · `decrypt:decodeClothDiy` 响应新增 `structured`（2026-10-31 搭配码面板阶段 1）

- **通道**：`decrypt:decodeClothDiy`（既有通道，注册于 `src/main/ipc/handlers/decrypt-handler.ts`
  Group 3；本轮未改通道名、入参与外层 `IpcResponse`）。
- **变更**：handler 内层 `data` 新增可选字段
  `structured?: { poseId?: number; clothes: Array<{ id: number; clothType: number; state: number; species: number; outfitFeature: number }> } | null`
  （类型真相源 `src/main/types/decryption.ts` 的 `ClothDiyStructuredOutfit`；共享副本见
  `src/shared/types/electron-api.ts`）。三态语义：
  - `networkData` 缺省（离线/网络失败）⇒ `structured` 缺省；
  - 网络数据存在但解析失败 ⇒ `structured: null`，`networkData` 原样保留供 UI 折叠展示；
  - 解析成功 ⇒ 投影对象：`wearingClothes` 保持原顺序，非有限数/≤0 的 ID 跳过，`PoseId` 仅保留正整数。
- **兼容性**：纯新增可选字段，旧消费方忽略即可；`data.networkData` 的语义与形状不变
  （共享类型历史声明为 `unknown`，消费方以 `typeof === 'string'` 收窄）。
- **消费方**：`ShareCodeDecoderDialog` clothDiy tab（阶段 4 起）。
- **存量缺口**：decrypt 域既有 4 通道仍按 §14 备注待下次实质变更时补齐；本节只登记本次新增字段。

## 17. 自动更新域 `app:update*` 通道与 `errorKind` 归类（2026-11-05 检查更新误报修复补录）

该组通道此前**完全没写进契约文档**，本轮改动 `UpdatePayload` 结构，按契约同步义务一次性补录。

- **通道清单**（注册于 `src/main/ipc/handlers/app-handler.ts`，`check/download/install` 均为
  `wrapHandlerNoArgs`；preload 侧 `window.electronAPI.app.*`，见 `src/main/preload/api/app.ts`）：
  | 通道                                                                                           | preload 方法                  | 返回（`IpcResponse.data`） |
  | ---------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------- |
  | `app:update:check`                                                                             | `checkUpdate()`               | `{ checking: true }`       |
  | `app:update:download`                                                                          | `downloadUpdate()`            | `{ downloading: true }`    |
  | `app:update:install`                                                                           | `installUpdate()`             | `{ installing: true }`     |
  | `app:getUpdateSource`（§24）                                                                   | `getUpdateSource()`           | `{ source }`               |
  | `app:setUpdateSource`（§24）                                                                   | `setUpdateSource(source)`     | `{ saved, source }`        |
  | `app:update`（主→渲染推送）                                                                    | `onUpdate(cb)`（`subscribe`） | `UpdatePayload`            |
  | 弹窗「确定」按钮复用既有 `shell:openExternal`（§参数校验 `schemas.httpUrl`），本轮未改该通道。 |
- **安装器路径安全约束（2.5.7 Tauri 更新链路）**：`app:update:install` **不接受**渲染层传入的安装器路径；
  主进程只保存 electron-updater `downloadUpdate()` 返回或 `update-downloaded.downloadedFile` 提供的可信路径，
  经 `src/main/app/external-installer.ts` 校验（绝对路径、拒绝 UNC 与符号链接、`.exe`、存在且非空，并在 spawn 前
  再次核对 dev/ino/size/mtime）后，以 `--updated --force-run` 启动 Tauri 安装器。无可信下载文件时返回
  `IPC_PRECONDITION_FAILED`（`main.error.updateInstallerNotReady`），并推送一次 `errorKind: 'install'` 错误，不再调用 electron-updater 的 `quitAndInstall()`。
- **安装器启动失败错误码**：路径校验、同步 spawn 异常与子进程异步 error 统一归一为
  `APP_INSTALLER_LAUNCH_FAILED`（`InstallerLaunchError`，`ErrorCategory.Internal`）；渲染端通过可选
  `errorKind: 'install'` 选择安装专属文案。旧事件缺少 `errorKind` 时仍按 `network` 兼容处理。
- **载荷变更**：`UpdatePayload`（真相源 `src/shared/types/electron-api.ts`）新增**可选**字段
  `errorKind?: 'network' | 'source' | 'install'`，仅在 `stage: 'error'` 时有意义。通道名、方法签名、
  `IpcResponse`/`IpcError` 结构、其余字段语义均不变；旧事件不带 `errorKind` 时渲染层按 `network`
  处理，故原「当前网络繁忙」提示逐字保持。`src/renderer/components/common/UpdateDialog.tsx` 内不再
  抄副本类型，改为从 shared 引入并再导出（消除 §7 常见陷阱所列的多处副本漂移）。
- **归类口径**（`src/main/app/update-error-class.ts`，纯函数）：`network` = 连不上更新源（Node
  DNS/拒连/超时码、TLS 证书、`net::ERR_*`、HTTP 5xx/408/429/403/407）；`source` = 连得上但更新源未就绪
  （`ERR_UPDATER_CHANNEL_FILE_NOT_FOUND` / `NO_PUBLISHED_VERSIONS` / `LATEST_VERSION_NOT_FOUND` /
  `INVALID_RELEASE_FEED`、其余 4xx）；`install` = 本地安装器路径校验、spawn 同步异常或子进程异步 error
  导致安装器无法启动。安装上下文优先判为 `install`，即使错误文本含网络信号也不得误报网络。
  403/407 归 `network`：GitHub 限流返 403（与 429 同为
  「现在连不上」），归 `source` 会把限流误报成更新源未就绪。传输层信号**先于** `ERR_UPDATER_` 前缀判定，因为
  `GitHubProvider` 会把 DNS 失败包装进 `ERR_UPDATER_LATEST_VERSION_NOT_FOUND` 的 message；
  兜底方向取 `source`（兜底 `network` 正是本轮要消灭的误报形状）。
- **行为变化（需调用方注意）**：`app:update:check` 在更新器未初始化（典型为开发版未开假更新源）时，
  由「静默 no-op 但仍返回 `{checking:true}`」改为失败 `IPC_PRECONDITION_FAILED`
  （`main.error.updaterNotInit`）。唯一调用方 `src/renderer/pages/settings/about-sections.tsx`
  已用 try/catch 承接，其 catch 里那条「接口不可用时兜底打开仓库」的跳官网分支此前不可达、现在生效。
- **i18n 新增键**：`settings.about.updateSourceUnavailable`（渲染层 source 分支正文）、
  `main.error.updaterNotInit`（主进程 AppError 消息）；12 个语言包已全部补齐，`npm run i18n:guard` 通过。
- **消费方**：`UpdateDialog`（挂在 `src/renderer/App.tsx`）、`AboutInfoSection`（设置→关于）。
- **钉住测试**：`src/main/app/update-error-class.test.ts`（23 例，含「被包装的 DNS 失败必须判
  network」的顺序契约）、`src/main/app/auto-update.test.ts`（17 例，观测面为 `sendToRenderer` 入参）、
  `src/renderer/components/common/UpdateDialog.test.tsx`（17 例，含 render 型分流与 5 条回归锁）。

## 18. 外部参考数据域 `refdata:*`（2026-11-08 拍摄参数扩展与地图定位阶段 1 新增；同日阶段 5 增 `resolve-image`）

- **背景**：对标上游 RanAxro/nikki_albums（MIT，main @ dc1b30b）的热更参考数据管线。v1.db
  为 aes-gcm-filebox（AES-256-GCM + HKDF）加密的 protobuf，含世界地图瓦片模板与坐标换算
  参数、各类图片 CDN 地址模板；授权与合规约束见 `docs/plans/2026-11-08-拍摄参数扩展与地图定位-实施计划.md` §2。
- **契约实现位置**（四件套）：
  - handler：`src/main/ipc/handlers/reference-data-handler.ts`
  - service：`src/main/services/reference-data-service.ts`（解密 `reference-data/filebox-cipher.ts`、
    proto schema `reference-data/nuan5-config-proto.ts`）；阶段 5 图片面另见
    `src/main/services/reference-image-service.ts` + 授权/地址纯函数 `reference-data/image-url.ts`
  - preload：`src/main/preload/api/reference-data.ts` → `window.electronAPI.referenceData`
  - 类型真相源：`src/shared/types/electron-api.ts`（WorldMapTileInfo / NetworkImageTemplateInfo /
    ReferenceDataStatus / ReferenceImageStatus / ReferenceImageResolveResult）
- **通道表**（前四条 `wrapHandlerNoArgs` 包装、无入参；第五条 `wrapHandler` + zod 元组）：

  | 通道                                  | 入参                                           | 返回 `data`                                 | 语义                                                                                                                           |
  | ------------------------------------- | ---------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
  | `refdata:get-status`                  | —                                              | `ReferenceDataStatus`                       | 管道状态：`available`（v1.db 索引就绪）、`packages[]`（各包 versionId，未装为 null）、`lastCheckedAt`、`lastError`、`updating` |
  | `refdata:refresh`                     | —                                              | `ReferenceDataStatus`                       | 手动检查更新（绕过失败冷却）；镜像地址取设置键 `referenceData.manifestBaseUrl`（空串 = 上游官方站点）                          |
  | `refdata:get-world-map-tiles`         | —                                              | `{ tiles: WorldMapTileInfo[] }`             | 世界瓦片模板 + 坐标换算参数（urlTemplate/minZoom/maxZoom/地图宽高/originalPoint/pxPreUnit）                                    |
  | `refdata:get-network-image-templates` | —                                              | `{ templates: NetworkImageTemplateInfo[] }` | 10 类图片 CDN 地址模板（light/filter/momoPose/cloth/clothOutfit/diyPattern/clothType/clothProp/clothTag/nikkiPose）            |
  | `refdata:resolve-image`               | `(kind: NetworkImageTemplateKind, id: number)` | `ReferenceImageResolveResult`               | 阶段 5：按类别与取值解析一张 CDN 图片，返回**本机缓存路径**（非远端 URL）；镜像取设置键 `referenceData.imageMirrorBaseUrl`     |

- **容错契约（查询面 fail-soft）**：数据不可用（未下载/损坏/离线）时查询通道返回**空数组**而非错误；
  `available:false` 即降级态信号。`refdata:refresh` 永不 reject——失败经 `lastError`（含阶段标签
  manifest/download/checksum/decrypt/cache）与日志诊断，本地缓存保留继续服务。
  `refdata:resolve-image` 同样**永不 reject**：不可用时返回 `{ path: null, status }`，
  `status` 取 `cached`/`fetched`/`unauthorized`/`not-found`/`cooldown`/`error`/`disabled`
  （语义见 `ReferenceImageStatus` 注释）；渲染层据 `path` 决定占位、据 `status` 记日志。
  入参非法（kind 不在枚举内、id 非正整数）才回 `IPC_VALIDATION_ERROR`。
- **数据语义**：`NetworkImageTemplateInfo` 的最终 URL = `baseUrl.replaceAll(replace, 实际值)`
  （上游 `getImageUrl` 同款）；`WorldMapTileInfo` 为坐标换算的纯参数面，换算公式由阶段 4 实采校准。
- **阶段 5 图片面授权与合规**（事实来源：RanAxro/nikki_albums **#20** 与
  dastrokes/gongeo.us-nikki-tracker **#218**，均已直读原文）：

  | 主机                  | 类别                                                                            | 请求标识（UA）                                             | 处置                                                |
  | --------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------- |
  | `cdn.nikkialbums.com` | light/filter/momoPose/nikkiPose/diyPattern/clothType/clothProp/clothTag（8 类） | 主进程 fetch 头 `MeowStarMap/<应用真实版本>`               | 经 `refdata:resolve-image` + 应用层缓存             |
  | `cdn.gongeo.us`       | cloth/clothOutfit（及既有衣橱 6 类）                                            | 固定串 `MeowStarMap`（`app/cdn-user-agent.ts` webRequest） | **既有热链，不经本通道**（解析返回 `unauthorized`） |
  | 其他任意主机          | —                                                                               | —                                                          | 授权不明 → fail-closed 不接入                       |

  两套 UA 规则按主机各自独立、不混用；授权判定按 **resolved URL 的实际 hostname**（注册表
  `AUTHORIZED_REFERENCE_IMAGE_HOSTS` 为封闭集），不按 kind 硬编码信任，故 v1.db 数据漂移到
  未授权域时安全默认不接入。`cloth`/`cloth_outfit` 经 #20 明确不在 RanAxro 授权范围（归
  gongeo.us 作者，已由 #218 批准走既有路径）。

- **缓存布局**：`<userData>/reference-data/`（`meta.json` 仅诊断信息；`packages/<id>/<versionId>`
  空标记文件为版本真相源，对齐上游机制）；损坏自愈 = 删包待重下。
  阶段 5 图片缓存另落 `<userData>/reference-data/reference-images/<sha256(kind:id)>.<ext>`：
  有效期 7 天（超期重取）、0 字节或非图片魔数视为损坏（删除后重取一次）、404/403/410 进
  30 分钟负缓存、网络/5xx/校验失败进 5 分钟 per-key 冷却、同 key 并发 in-flight 去重。
  该目录由 `app/media-protocol.ts` 的 `isMediaPathAllowed` **规则 5** 放行供图（过媒体扩展名
  闸门 + realpath 复检），渲染层只引用 `media://file?path=<缓存文件>`，**永不直连 CDN**——
  因此 `cdn-user-agent.ts` 与 CSP `img-src` 均无需改动。
- **消费方**：`refdata:resolve-image` 由 `renderer/hooks/useReferenceImage.ts` 按需调用
  （`components/common/ReferenceImage.tsx` → `CameraInfoPanel` 的灯光/滤镜/暖暖动作/大喵动作行）；
  懒加载、不预取、不批量。其余三条查询通道本登记时尚无渲染层调用方（地图 UI 属后续阶段）。
- **钉住测试**：`reference-data-service.test.ts`（20 例）、`filebox-cipher.test.ts`（8 例）、
  `nuan5-config-proto.test.ts`（5 例）、`reference-data-handler.test.ts`（22 例）、
  `reference-data/image-url.test.ts`（48 例）、`reference-image-service.test.ts`（32 例）、
  `app/__tests__/media-protocol.test.ts` 规则 5 组（11 例）。

---

## 19. settings:set / launchAtLogin 响应契约（2026-11-13 开机自启动修复补录）

### 19.1 通道与返回体

`settings:get` / `settings:set`（常量见 `src/shared/types/ipc.ts:503-504`）的**通道名、方法名、
`electronAPI` 键集合均未变**；`launchAtLogin` 仍在 `RENDERER_PREF_KEYS` 白名单
（`src/shared/settings-keys.ts`，键名常量 `SETTING_KEY_LAUNCH_AT_LOGIN`）。本次只调整
`settings:set` 成功返回体的可选字段：

| 分支                              | 返回体                                           | 说明                                                      |
| --------------------------------- | ------------------------------------------------ | --------------------------------------------------------- |
| 通用 key                          | `{ saved: boolean }`                             | 语义与历史一致，无新增字段                                |
| `launchAtLogin`（打包态同步成功） | `{ saved: true, synced: true }`                  | 写入 OS 登录项后回读校验通过                              |
| `launchAtLogin`（dev 态）         | `{ saved: true, synced: false, skipped: 'dev' }` | `app.isPackaged !== true` 时不写 OS，但不再谎报「已生效」 |
| `launchAtLogin`（同步失败）       | 无返回体，抛 `AppError.internal` → `IpcError`    | `error.code = IPC_INTERNAL_ERROR`，带 `userMessage`       |

`synced` / `skipped` 为**可选、向后兼容**字段；旧调用方只读 `saved` 不受影响。
前端拿到的是 handler 原始返回对象（§1.2）——历史上 `src/renderer/vite-env.d.ts` 把
`settings.set` 误声明为 `Promise<{ success: boolean }>`，本次纠正为
`Promise<{ saved: boolean; synced?: boolean; skipped?: 'dev' }>`，
`src/main/preload/api/settings.ts` 的 `call<T>` 泛型同步对齐。

### 19.2 失败语义（不再谎报成功）

`launchAtLogin` 分支顺序：布尔校验 → 读旧值 → `dbManager.setSetting` →
`syncLoginItemSetting` → 成功返回；OS 同步抛错 / 写入后 `getLoginItemSettings()` 回读不一致 /
回读非布尔，一律先 `setSetting(key, previous)` **回滚 DB**，再抛 `AppError.internal`。
失败经 `wrapHandler` → `IpcResponse{success:false,error}` → preload `call()` 抛 `IpcError`
→ 渲染层 `saveLaunchAtLogin` 的既有 `catch` 回滚开关并弹 error toast。
参数校验边界（非布尔 / 超长 key / >1MB value）仍沿用既有 zod + 序列化校验。

### 19.3 dev 态、回读盲区与历史 Run 值名

- `app.isPackaged !== true` 时**不调用** `setLoginItemSettings`、不清理历史项（护栏：
  避免把 `electron.exe` 写进 `HKCU\...\Run`）；返回 `skipped:'dev'`，渲染层给专门提示，
  不显示 `launchAtLoginOn/Off` 成功 toast。
- Electron 41 Windows 下 `setLoginItemSettings` 的 Run 值名缺省取 `AppUserModelId()`，
  而 `app.getLoginItemSettings(options)` 的 options **没有 `name` 参数**
  （`node_modules/electron/electron.d.ts:1255` / `LoginItemSettingsOptions`）。
  因此主路径**不传 `name`**，保证写入/删除/回读同名；历史遗留值名只用
  `setLoginItemSettings({ openAtLogin:false, name })` 单独清理，不参与回读。
  **回读校验发现不了旧名残留**，两者是独立路径。残留值名由
  `app.getLoginItemSettings().launchItems` 按 exe 路径与 `scope === 'user'` 动态识别
  （不猜测值名、不误删第三方项），枚举异常只留痕并返回空名单；证据链与真机验收边界见
  本次修复的实施计划文档（2026-11-13 开机自启动开关失效修复）§10。
- 启动期（`src/main/app/lifecycle.ts` 阶段 8）先比对 OS 实际状态，一致则跳过写入；
  读失败保守仍同步一次；整体失败不阻塞启动链，仅 `logStartupError` 留痕。

---

## 20. shell 域（2026-11-14 盘点补录；windows-shell 轮次落地、此前未成节登记）

`src/main/ipc/handlers/shell-handler.ts` 的 `registerShellHandlers()` 注册 3 条系统外壳通道，
preload 侧对应 `src/main/preload/api/shell.ts` 的 `electronAPI.shell` 命名空间
（`shellAPI`，2026-11-13 windows-shell 对齐轮新增，故 api/ 计 34 个命名空间）：

| 通道                     | preload 方法                | 入参（zod）        | 返回（`IpcResponse.data`） | 行为                                                                                          |
| ------------------------ | --------------------------- | ------------------ | -------------------------- | --------------------------------------------------------------------------------------------- |
| `shell:openExternal`     | `shell.openExternal(url)`   | `schemas.httpUrl`  | `{ opened: true }`         | `shell.openExternal` 打开外部链接；失败抛 `AppError.internal`（`main.shell.error.*` i18n）    |
| `shell:openPath`         | `shell.openPath(dirPath)`   | `schemas.filePath` | `{ opened: true }`         | 资源管理器打开目录；`assertShellPathSafe` + `assertNotExecutablePath`（T01，可执行/脚本拦截） |
| `shell:showItemInFolder` | `shell.showItemInFolder(p)` | `schemas.filePath` | `{ opened: true }`         | 定位并选中文件；Electron 内置 API，仅 Windows/macOS 支持                                      |

三条通道均为**系统级定位语义**：入参仅做绝对路径 + 系统敏感目录黑名单校验
（`assertShellPathSafe`，`shell-handler.ts:16`），不走媒体库 PathGuard 白名单；
`openPath` 额外拦截可执行/脚本路径（等效双击防护）。失败一律抛 `AppError.internal`
→ `IpcError`，渲染层按既有 `catch` 分支处理，无静默失败路径。

## 21. 取证目录统一：log/crash setDir/resetDir 语义变更与 exportZip manifest 1.2（2026-11-17 收口补全）

日志与崩溃目录属「问题取证清单」，强制统一到取证根（`utils/forensics-dir.ts` 单一真相源：
打包态且安装目录可写 = `<exe 所在目录>\Diagnostics`；否则回落 `Documents\喵星图\Diagnostics`
→ homedir → tmpdir 三级链）。**通道名与返回结构不变，语义变更如下**：

| 通道             | preload 方法        | 入参（zod）        | 返回（`IpcResponse.data`，DirOpResult）                         | 行为                                                                 |
| ---------------- | ------------------- | ------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------- |
| `log:setDir`     | `log.setDir(dir)`   | `schemas.filePath` | `{ success: false, needRestart: false, message: <已统一说明> }` | 不再写盘/持久化；统一目录不支持自定义（`registerUnifiedDirHandler`） |
| `log:resetDir`   | `log.resetDir()`    | 无                 | `{ success: true, needRestart: false, message: <已统一说明> }`  | 清 `logDir` 历史键（幂等）；统一目录每次启动现算，无需重启           |
| `crash:setDir`   | `crash.setDir(dir)` | `schemas.filePath` | 同 `log:setDir`                                                 | 同上                                                                 |
| `crash:resetDir` | `crash.resetDir()`  | 无                 | 同 `log:resetDir`                                               | 清 `crashDir` 历史键                                                 |

`backup:setDir/resetDir`、`cache:setDir/resetDir` 语义不变（仍走 `registerSetDirHandler`）。
设置页日志/崩溃区的「修改目录」按钮已移除，路径展示（`log:getDir` / `crash:getDir` /
`log:getDirectoryPath`）返回统一目录实际值。

`log:exportZip` 内容升级（manifest `diagnosticVersion: '1.2'`）：读取侧全部走取证根，
新增收集 `heartbeat.json` / `last-exit.json` / `second-instance-ack.json` / `boot-ok.marker` /
`logs/scan-log.jsonl` / `nikkisync/`（5 个聚合诊断文件白名单）；`system-info.json` 增
`forensics: { root, source: 'install' | 'fallback' }`；`contents`/`missing` 仍按实际入包如实登记。

## 22. log:exportZip 完整契约（2026-11-21 诊断日志体系完善）

| 通道            | preload 方法              | 入参（zod）                                                                                                       | 返回（`IpcResponse.data`）                                  |
| --------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `log:exportZip` | `log.exportZip(options?)` | 可选单对象：`{ description?: string(≤2000), attachLogs?: boolean, attachSystemInfo?: boolean }`；无参调用完全兼容 | `{ success: boolean, message?: string, filePath?: string }` |

语义约定（三入口——设置页日志区、FeedbackDialog、sync 控制台 AboutView/底栏/ConnectView——共用）：

- **取消**：用户在保存对话框点取消 ⇒ 主进程 `throw AppError.canceled` ⇒ 渲染层收到
  `IpcError`，`code === IPC_ERROR_CODES.CANCELED`（`'IPC_CANCELED'`）。**不存在 `canceled`
  返回字段**（历史类型漂移已清除）；渲染层一律对该码静默，不得误报「导出失败」。
- **成功**：`success: true`，`filePath` 为落盘绝对路径，Toast 展示真实路径。
- **失败**：`success: false` + `message`；导出恒 settle（archiver 进程内流式 + 60s 超时兜底）。
- `options.description`/勾选写入包内 `feedback.txt`；勾选仅记录用户意愿，**不裁剪包内容**
  （诊断包恒含全部日志种类）。
- 类型单一真相源：`shared/types/electron-api.ts` 的 `LogExportOptions` / `LogExportZipResult`；
  `renderer/vite-env.d.ts` 经 `import()` 类型引用，不再内联副本。

诊断包 manifest 升级 `diagnosticVersion: '1.3'`（2026-11-21，P2）：

- `missing` 由 `string[]` 改为 `{ name, reason }[]`，`reason ∈ absent | unreadable | collected-from-fallback`；
- 新增 `bootId`（与主日志行/heartbeat/last-exit 同源，`utils/boot-id.ts`）与可选
  `fallbackSources`（应急落点文件 → 原始路径映射）；
- 新增收集：`feedback.txt`（有描述时）、`diag.log.old`（轮转历史）、`chromium-debug.highlights.txt`
  （chromium 日志截断时提取全文件 FATAL/exit_code 行 ≤500 行）、`nikkisync-userdata/`
  （userData 侧 network-repair-journal.json / hotspot-state.json 跨目录收集）、`fallback/`
  （logger 极端兜底与 startup-diagnostic tmpdir 应急落点，存在才收）；
- `diag.log` 读取改走 `getDiagLogPathValue()` 真实写路径（应急态不漏收）。

## 23. IPC 可观测性单点拦截器（2026-11-21 诊断日志体系完善 P5）

全部 `ipcMain.handle` 注册都经 `app/ipc-setup.ts` 的 `setupIPC()`，故在其入口安装一次
**常驻幂等包装**（`ipc/ipc-observability.ts` 的 `installIpcObservability(ipcMain)`）即覆盖
所有通道（含晚注册），**不改变任何通道的入参/返回契约**，47 个 handler 文件零迁移。

拦截器行为（全程 fail-open，观测自身异常绝不影响业务响应）：

| 情形                                                        | 动作                                                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 响应 `success === false` 且 `code === IPC_CANCELED`         | 静默（用户取消属正常交互）                                                      |
| 响应 `success === false` 且 `code === IPC_VALIDATION_ERROR` | `logger.warn('[IPC] validation failed: <channel>', { code, message, details })` |
| 响应 `success === false`（其余错误码）                      | `logFault('ipcError', Error(message), { channel, code, details })`              |
| listener 抛错（wrap* 家族之外）                             | 记 `ipcError` fault 后**原样重抛**                                              |
| 耗时 > 500ms（`IPC_SLOW_THRESHOLD_MS`）                     | `logger.warn('[IPC] slow: <channel> elapsed=<ms>ms')`                           |
| 成功且 ≤500ms                                               | **零写盘**（热路径仅两次 `performance.now()`）                                  |

配套留痕点：

- `PathGuard.assertAllowed` 拒绝时 `logger.warn('[PathGuard] deny <op>', { path 完整, op, sensitive })`
  ——日志侧记全量路径（已授权不脱敏）；IPC 错误 `details` 仍走 `maskPath`（对外契约不变）。
  `media-read-guard` 的全部拒绝分支最终落到该单点，无需逐处加日志。
- `settings:set` 在值大小校验后记录 `[Settings] <key>: <old> → <new>`（单值序列化 >1KB
  截断，纯体积约束）；读旧值失败 fail-open，不影响写入。

## 24. 更新源切换 `app:getUpdateSource` / `app:setUpdateSource`（2026-12-03 自定义更新源）

- **背景**：检查更新原先只认 electron-builder 从 `build.publish` 生成的 GitHub provider。
  本轮将其改为运行期可切换的两源，并**默认 AtomGit**（用户裁决）：
  - GitHub `https://github.com/QianQianLuLu1/MeowStarMap/releases`（GitHubProvider，原有链路）；
  - AtomGit `https://atomgit.com/gcw_UrA9sdDn/MeowStarMap/releases`（GenericProvider 优先 + 手动比对兜底）。
- **单一真相源**：`src/shared/update-sources.ts` 导出 `UpdateSource = 'atomgit' | 'github'`、
  `UPDATE_SOURCE_DEFAULT = 'atomgit'`、两源 releases URL 与仓库坐标、`ATOMGIT_RELEASES_API`、
  `normalizeUpdateSource(unknown)`。主进程、preload 类型、关于页、更新弹窗全部引用此处，
  禁止再各自抄 URL（本轮已删除 `about-sections.tsx` / `UpdateDialog.tsx` 各自的 `GITHUB_URL` 常量）。
- **通道契约**（注册于 `src/main/ipc/handlers/app-handler.ts`；preload 见 `src/main/preload/api/app.ts`）：

  | 通道                  | preload 方法                                | 入参           | 返回（`IpcResponse.data`） | 校验                                                                |
  | --------------------- | ------------------------------------------- | -------------- | -------------------------- | ------------------------------------------------------------------- |
  | `app:getUpdateSource` | `app.getUpdateSource()`                     | 无（无参包装） | `{ source: UpdateSource }` | —                                                                   |
  | `app:setUpdateSource` | `app.setUpdateSource(source: UpdateSource)` | 单个枚举字符串 | `{ saved: true, source }`  | `schemas.updateSource`（zod enum，越界值 → `IPC_VALIDATION_ERROR`） |

- **持久化**：键 `update.source`（`src/shared/settings-keys.ts` 的 `SETTING_KEY_UPDATE_SOURCE`），
  走既有 `ctx.dbManager.getSetting/setSetting`（SQLite settings 表，非 electron-store），重启保持。
  该键**刻意不进** `RENDERER_PREF_KEYS`：值决定出站目标与安装包来源，只允许经专用通道写入，
  避免 `settings:set` 只落库不换 provider 造成「显示已切换、实际仍在旧源」。
- **主进程语义**（`src/main/app/auto-update.ts`）：
  - `initAutoUpdater` 读持久化值（读失败 fail-open 回落 `atomgit`）；GitHub 立即
    `setFeedURL({ provider: 'github', owner, repo })`；AtomGit 延后到检查期（feed base 依赖 release 资产，见下）。
  - `checkForUpdates` 按源分派：GitHub → 重配 provider 后 `autoUpdater.checkForUpdates()`；
    AtomGit → 先读元数据再决定 generic 或手动比对；dev 假源生效期（见下）一律走本地 feed。
  - `downloadUpdate` 在 AtomGit 手动比对分支（无 channel 文件）前置失败
    `IPC_PRECONDITION_FAILED`（`main.error.updateManualDownloadRequired`），不调用 electron-updater，
    避免"无 updateInfo 状态下抛内部错误"或"点了下载没反应"。
- **AtomGit 为何是两级策略（实测结论）**：
  - `GET https://atomgit.com/api/v5/repos/gcw_UrA9sdDn/MeowStarMap/releases` 匿名可读，当前返回 `[]`；
    仓库页显示 `Release 0` / `Tag 12`，`releases/download/2.5.7/latest.yml` 为 404 ——
    **目前不具备 electron-updater 兼容的 generic 目录结构**，且 12 个既有 tag 全非合法 semver。
  - 因此实现为：元数据里只要有 `latest.yml`（macOS `latest-mac.yml`）资产，就以该资产父 URL 作
    GenericProvider base（`files[].url` 相对解析即落在同一 tag 目录），下载/校验/安装全部复用
    electron-updater；没有该资产时按 `tag_name` 解析版本号与 `app.getVersion()` 手动比对
    （`src/main/app/atomgit-release.ts`，稳定版口径同 `allowPrerelease=false`），
    有新版则推 `stage:'available'` 并附 `downloadUrl`，下载交回浏览器。
  - 元数据请求 12s 超时（`ATOMGIT_METADATA_TIMEOUT_MS`），URL 过 `assertSafeRemoteUrl`，
    资产仅接受 http/https（防止外链被喂 `file:` / `javascript:`）。
- **载荷变更**：`UpdatePayload` 新增**可选** `downloadUrl?: string`，仅 AtomGit 手动比对分支的
  `available` 携带。旧客户端忽略该字段，行为与「无外链」一致；其余字段语义不变。
- **失败归类**：沿用 §17 的 `errorKind`（`src/main/app/update-error-class.ts`，未改）。
  AtomGit 元数据 0 Release / 只有预发布 → 抛 `code='ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'` ⇒ `source`；
  HTTP 5xx/403/429 → 挂 `statusCode` ⇒ `network`；超时 → `ETIMEDOUT` ⇒ `network`；
  DNS/拒连原样上抛，由 `cause` 链识别 ⇒ `network`。
- **dev 假源优先级**：`!app.isPackaged && MEOW_DEV_UPDATE_FEED=1` 时 `devFeedActive=true`，
  任何源都**不** `setFeedURL`、也不请求 AtomGit 元数据，始终使用仓库根 `dev-app-update.yml`
  的 `provider: generic`（`http://127.0.0.1:8123/`）。故 dev 下选 AtomGit 不报错、也不改写本地夹具；
  选择仍会持久化并在关于页回显。`scripts/serve-dev-update-feed.ts` 本身与源无关，无需改动。
- **i18n 新增键**（12 个语言包已补齐，`npm run i18n:check` / `i18n:guard` 通过）：
  `settings.about.updateSourceName`、`updateSourceAtomgit`、`updateSourceGithub`、
  `updateSourceSwitched`（`{{source}}` 插值）、`updateSourceSwitchFailed`、
  `updateDialog.availablePromptExternal`、`main.error.updateManualDownloadRequired`、
  `main.validator.updateSourceInvalid`。
- **消费方**：`AboutInfoSection`（设置→关于，新增 `SegmentedControl` 更新源选择 + 切换 toast；
  检查更新的 `IPC_PRECONDITION_FAILED` 兜底改为打开**当前源**的 releases 页）、
  `UpdateDialog`（「确定」按钮目标随源、`available` 带 `downloadUrl` 时「立即下载」改开外链）。
- **钉住测试**：
  - `src/main/app/atomgit-release.test.ts`（20 例：版本比较含 prerelease、脏 JSON 收敛、channel/安装包识别）；
  - `src/main/app/auto-update.test.ts`（51 例：默认 AtomGit、持久化与 provider 重配、AtomGit 四级出口、
    `source`/`network` 归类、dev 假源不改写 provider、手动分支 `downloadUpdate` 拒绝）；
  - `src/main/ipc/handlers/app-handler.test.ts`（两通道注册 / 透传 / 落库失败不谎报成功）；
  - `src/renderer/pages/settings/about-sections.test.tsx`（默认选中、切换 toast、失败回滚、兜底跳转随源）；
  - `src/renderer/components/common/UpdateDialog.test.tsx`（跳转随源、`downloadUrl` 走外链、无外链仍走应用内下载）；
  - `scripts/__tests__/serve-dev-update-feed.test.ts`（dev 夹具恒为 generic 本地环回、与源解耦）。
- **风险提示**：AtomGit 当前 0 Release ⇒ 默认源下「检查更新」会稳定提示「未获取到可用的更新信息」
  （`errorKind: 'source'`，不是网络故障）。在该仓库发布带 `latest.yml` + 安装包的 Release 即自动恢复
  应用内更新；若暂不接受该体验，把 `UPDATE_SOURCE_DEFAULT` 改回 `'github'` 即可（单点常量，无数据迁移）。
