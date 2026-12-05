import { create } from 'zustand'
import { toFileUrl } from '../utils/file'
import i18n from '../i18n'
// 阶段 4：NikkiSync 数据源的视图模型映射（渲染层唯一转换点）
import {
  toAssetViewModel,
  assetDetailToSummary,
  type AssetMediaFile
} from '../utils/assetViewModel'
import type { AssetSummary } from '../../shared/sync/protocol'
import type { NikkiAsset } from '../../shared/sync/domain-types'
import type { AssetEditsInfo } from '../../shared/types/electron-api'
// 阶段 5：取数层的页大小上界自查（上游 zod 的 listSchema 上界同为 500）
import { ValidationError } from '../../shared/errors/app-error'
import { settleWithConcurrency } from '../../shared/utils/concurrency'
// C-S2：从 shared 导入场景分类，消除渲染进程跨边界导入主进程模块
import type { SceneCategory, SceneTime } from '../../shared/scene-category'
// P1-01：读取 showDuplicates 状态用于服务端过滤 is_duplicate=1
// C-S2 修复：uiStore 已改为从 shared 直接导入，不再反向导入 mediaStore，循环依赖消除
import { useUIStore } from './uiStore'

// 保持兼容性：从 utils/file 重新导出版本统一的 toFileUrl
export { toFileUrl }
export type { SceneCategory, SceneTime }
export {
  SCENE_CATEGORIES,
  SCENE_TIMES,
  OUTFIT_PRESETS,
  getSceneCategoryLabel,
  getSceneTimeLabel
} from '../../shared/scene-category'

export interface MediaFile {
  id: string
  file_path: string
  file_name: string
  file_type: 'image' | 'video'
  file_ext: string
  file_size: number
  width?: number
  height?: number
  duration?: number
  created_at: string
  modified_at: string
  thumbnail?: string
  tags: string[]
  category_id?: number
  rating: number
  is_favorite: boolean
  notes: string
  scene_category: SceneCategory
  // F-O1：基于图像亮度的场景时段
  scene_time?: SceneTime
  // F-O1：手动套装标注
  outfit?: string
  // P0-02：角色档案 UID
  account_uid?: string
  // P0-03：游戏相册类型
  album_type?: string
  // 媒体来源：'game'（游戏内拍摄）/ 'launcher'（启动器缓存）/ 'cloud'（用户云相册）/ 'local_screenshot'（本地截图）
  media_source?: 'game' | 'launcher' | 'cloud' | 'local_screenshot'
  // F-S6 回收站：软删除标记与删除时间
  is_deleted?: boolean
  deleted_at?: string | null
  // T02：文件完整性校验（外部移动/删除标记）
  is_missing?: boolean
  // P1-01：智能去重标记（is_duplicate=1 表示该文件是某重复组的非推荐保留项）
  is_duplicate?: boolean
  // P1-01：推荐保留的文件 id（NULL 表示独立文件或推荐保留项本身）
  original_id?: number | null
  // 损坏文件容错：is_corrupted=true 表示文件存在但内容无法读取/解码（图片损坏、视频无法解析等）
  // 用于图库默认视图过滤（hideCorrupted）与"仅看损坏"筛选器（corruptedOnly）
  is_corrupted?: boolean
  // 损坏文件容错：最后一次失败原因摘要（≤200 字符），用于诊断面板展示
  corrupted_reason?: string | null
}

// P0-02：角色档案接口
export interface CharacterProfile {
  uid: string
  nickname: string
  avatar: string | null
  created_at: string
  last_active_at: string | null
  /** 该 UID 是否在媒体表中存在真实文件，用于区分真实档案与扫描残留的虚拟档案 */
  hasMedia: boolean
}

export interface Category {
  id: number
  name: string
  icon: string
  color: string
  sort_order: number
  parent_id?: number
  is_system: boolean
  children?: Category[]
}

interface MediaState {
  // 媒体文件列表
  mediaFiles: MediaFile[]
  // 分类列表
  categories: Category[]
  // 加载状态
  loading: boolean
  // 无限滚动 keyset 游标：当前已加载的最后一页游标锚点（首页/复位为 null）
  // 性能重构：取代旧 currentPage 偏移分页，避免大 OFFSET 全表扫描
  mediaCursor: { sortValue: string | number | null; id: number } | null
  // 阶段 4：图库数据源。'local' = 本 App 的 media_files（默认，行为完全不变）；
  // 'nikkisync' = 内嵌 NikkiSync Runtime 的 assets 表
  source: 'local' | 'nikkisync'
  // 阶段 4：NikkiSync 分页游标（上游 base64url `{t,id}` 字符串）。
  // 与 mediaCursor 是**两套游标**，切源时必须一并复位，不可混用
  nikkiCursor: string | null
  // 阶段 4：已消费到的 libraryRevision（增量刷新判据，来自 get-assets / get-changes）
  nikkiRevision: number | null
  // 服务端是否还有下一页（由 media.list 的 hasMore 派生）
  hasMoreMedia: boolean
  // 追加加载中标志位，防止滚动到底时重复触发
  loadingMore: boolean
  // R-1 计数真相源：来自 media:list 首页的 total / typeCounts，与列表命中同一 WHERE。
  // null = 服务端未给出（续页响应、空库、或 nikkisync 数据源无等价能力），消费方据此回落数组长度。
  // 此前「图片 / 视频」数量取自 mediaFiles.length 的分页切片，首屏恒等于 MEDIA_PAGE_SIZE ⇒ 表现为「识别数量被限制为最多 500」。
  mediaTotalCount: number | null
  mediaImageCount: number | null
  mediaVideoCount: number | null
  // 拉齐重启信号：每完成一轮整刷（fetchMediaFromDatabase 出 finally）就 +1。
  // 存在理由：逐页拉齐链（fillRemainingMediaPages）的每次尝试都可能被 depthFetchActive 闸门
  // 挡下或顶掉而不产生任何 state 变化，此时 hasMoreMedia / mediaFiles.length 全都没变，
  // useFilteredMediaFiles 的 effect 不会重跑 ⇒ 列表永久停在第 500 张而计数仍显示真值。
  // 本字段只作为 effect 依赖做「闸门已放开」的信号，不参与运算。
  mediaRefreshEpoch: number
  // 扫描进度
  scanProgress: {
    scanning: boolean
    scanned: number
    found: number
    currentPath: string
    status: 'idle' | 'running' | 'completed' | 'failed'
    // D2 去重：本次扫描是否由 ScanButton 手动触发。
    // 手动失败由 ScanButton 提示详情（含手动路径引导），ScanProgress 据此跳过兜底 Toast 避免双弹
    manualScan?: boolean
  }
  // 当前编辑的媒体
  editingMedia: MediaFile | null
  // F-S6 回收站：已软删除的媒体列表
  recycleBinFiles: MediaFile[]
  recycleBinLoading: boolean
  // 回收站分页：与图库同构（total 来自服务端，用于"全部删除"这类需要真实总量的场景）
  recycleBinTotal: number
  // 回收站 keyset 游标：取代旧 recycleBinPage 偏移分页
  recycleBinCursor: { sortValue: string | number | null; id: number } | null
  recycleBinHasMore: boolean
  recycleBinLoadingMore: boolean
  // P0-02：角色档案管理
  currentProfileUid: string // 当前选中的角色档案 UID（'all' 表示全部档案）
  profiles: CharacterProfile[] // 所有角色档案列表

  // Actions
  setMediaFiles: (files: MediaFile[]) => void
  // 阶段 4：切换图库数据源（同时复位两套游标，避免 local/nikkisync 的 id 命名空间混屏）
  setSource: (source: MediaState['source']) => void
  addMediaFiles: (files: MediaFile[]) => void
  updateMediaFile: (id: string, updates: Partial<MediaFile>) => void
  deleteMediaFiles: (ids: string[]) => void
  setCategories: (categories: Category[]) => void
  setLoading: (loading: boolean) => void
  setScanProgress: (progress: Partial<MediaState['scanProgress']>) => void
  setEditingMedia: (media: MediaFile | null) => void
  setRecycleBinFiles: (files: MediaFile[]) => void
  setRecycleBinLoading: (loading: boolean) => void
  // P0-02：角色档案 actions
  setCurrentProfileUid: (uid: string) => void
  setProfiles: (profiles: CharacterProfile[]) => void
}

export const useMediaStore = create<MediaState>((set, _get) => ({
  mediaFiles: [],
  categories: [],
  loading: false,
  mediaCursor: null,
  source: 'local',
  nikkiCursor: null,
  nikkiRevision: null,
  hasMoreMedia: false,
  loadingMore: false,
  mediaTotalCount: null,
  mediaImageCount: null,
  mediaVideoCount: null,
  mediaRefreshEpoch: 0,
  scanProgress: {
    scanning: false,
    scanned: 0,
    found: 0,
    currentPath: '',
    status: 'idle',
    manualScan: false
  },
  editingMedia: null,
  recycleBinFiles: [],
  recycleBinLoading: false,
  recycleBinTotal: 0,
  recycleBinCursor: null,
  recycleBinHasMore: false,
  recycleBinLoadingMore: false,
  // P0-02：默认显示全部档案
  currentProfileUid: 'all',
  profiles: [],

  setMediaFiles: (files) => set({ mediaFiles: files }),

  setSource: (source) => {
    // 切源即复位游标 ⇒ 游标落地代次 +1：在途触底的旧命名空间页必须弃权（DEBT-057）
    mediaCursorWriteSeq += 1
    recycleLoadSeq += 1
    set({
      // 切源即复位：两套游标与列表都来自不同 id 命名空间，混用会让翻页与选择集错乱
      source,
      mediaFiles: [],
      mediaCursor: null,
      nikkiCursor: null,
      nikkiRevision: null,
      hasMoreMedia: false,
      loadingMore: false,
      // 计数字段随列表一并作废：留着会把上一个数据源/上一次 WHERE 的真值挂在新列表上
      mediaTotalCount: null,
      mediaImageCount: null,
      mediaVideoCount: null,
      recycleBinFiles: [],
      recycleBinTotal: 0,
      recycleBinCursor: null,
      recycleBinHasMore: false,
      recycleBinLoading: false,
      recycleBinLoadingMore: false
    })
  },

  addMediaFiles: (files) =>
    set((state) => ({
      mediaFiles: [...state.mediaFiles, ...files]
    })),

  // 纯 reducer：仅更新本地状态，不执行任何副作用
  updateMediaFile: (id, updates) =>
    set((state) => ({
      mediaFiles: state.mediaFiles.map((file) => (file.id === id ? { ...file, ...updates } : file))
    })),

  deleteMediaFiles: (ids) =>
    set((state) => ({
      mediaFiles: state.mediaFiles.filter((file) => !ids.includes(file.id))
    })),

  setCategories: (categories) => set({ categories }),

  setLoading: (loading) => set({ loading }),

  setScanProgress: (progress) =>
    set((state) => ({
      scanProgress: { ...state.scanProgress, ...progress }
    })),

  setEditingMedia: (media) => set({ editingMedia: media }),

  setRecycleBinFiles: (files) => set({ recycleBinFiles: files }),

  setRecycleBinLoading: (loading) => set({ recycleBinLoading: loading }),

  // P0-02：角色档案 actions
  setCurrentProfileUid: (uid) => set({ currentProfileUid: uid }),
  setProfiles: (profiles) => set({ profiles })
}))

// 异步 action：先持久化到数据库，再更新本地状态
export async function updateMediaFileAndPersist(
  id: string,
  updates: Partial<MediaFile>
): Promise<{ success: boolean; message?: string }> {
  if (typeof window === 'undefined' || !window.electronAPI) {
    useMediaStore.getState().updateMediaFile(id, updates)
    return { success: true }
  }

  try {
    const numericId = Number(id)
    const promises: Promise<unknown>[] = []

    if ('tags' in updates && Array.isArray(updates.tags)) {
      promises.push(window.electronAPI.mediaAction.updateTags(numericId, updates.tags))
    }
    if ('rating' in updates && typeof updates.rating === 'number') {
      promises.push(window.electronAPI.mediaAction.updateRating(numericId, updates.rating))
    }
    if ('is_favorite' in updates && typeof updates.is_favorite === 'boolean') {
      promises.push(window.electronAPI.mediaAction.updateFavorite(numericId, updates.is_favorite))
    }
    if ('notes' in updates && typeof updates.notes === 'string') {
      promises.push(window.electronAPI.mediaAction.updateNotes(numericId, updates.notes))
    }
    if (
      'category_id' in updates &&
      (typeof updates.category_id === 'number' || updates.category_id === undefined)
    ) {
      promises.push(
        window.electronAPI.mediaAction.updateCategory(numericId, updates.category_id ?? null)
      )
    }
    // F-O1：套装标注持久化
    if ('outfit' in updates && typeof updates.outfit === 'string') {
      promises.push(window.electronAPI.mediaAction.updateOutfit(numericId, updates.outfit))
    }

    await Promise.all(promises)
    useMediaStore.getState().updateMediaFile(id, updates)
    return { success: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(i18n.t('mediaStore.log.persistFailed'), message)
    return { success: false, message }
  }
}

// 从数据库加载媒体文件和分类
// 修复 A-G1/F-S3/C-S1：使用分页加载，避免万级文件一次性加载导致 OOM
// 首次加载第一页（500 条），后续可通过 loadMoreMedia 追加加载
// P0-02：按当前选中的角色档案 UID 过滤
export const MEDIA_PAGE_SIZE = 500

/**
 * 阶段 4：把一页 `AssetSummary` 变成图库可用的视图模型。
 *
 * 三条往返的分工（都以 500 为界，与 handler 的 zod 上界一致）：
 * 1. `get-assets` 拿摘要（协议 DTO，零转换）
 * 2. `get-resource-records` 拿资源元信息（尺寸/时长/扩展名）与绝对路径各一次
 *    ——上游从不产出派生缩略图，路径只能来自 `resources.source_path`
 * 3. `asset-edits:list` 拿本 App 专有的用户编辑（收藏/评分/标签…）
 *
 * 字段映射规则全部集中在 `utils/assetViewModel` 这一处，不在这里做第二次判断。
 */
async function mapAssetPageToFiles(
  items: AssetSummary[],
  assetIds: string[]
): Promise<AssetMediaFile[]> {
  const api = window.electronAPI?.nikkisync
  const editsApi = window.electronAPI?.assetEdits
  if (!api?.getResourceRecords || !editsApi?.list || assetIds.length === 0) return []
  const metaResponse = await api.getResourceRecords({ assetIds, mode: 'meta' })
  const pathResponse = await api.getResourceRecords({ assetIds, mode: 'path' })
  const editsResponse = await editsApi.list(assetIds)
  const metaByAsset = metaResponse?.byAsset ?? {}
  const pathByAsset = pathResponse?.byAsset ?? {}
  const editByAsset = new Map((editsResponse?.edits ?? []).map((edit) => [edit.assetId, edit]))
  return items.map((summary) =>
    toAssetViewModel({
      summary,
      resources: metaByAsset[summary.assetId] ?? [],
      pathsByResourceId: pathByAsset[summary.assetId] ?? {},
      edit: editByAsset.get(summary.assetId)
    })
  )
}

/** 上游 `listSchema.limit` 的硬上界（`nikkisync-handler.ts`），越界在发出请求前就拒。 */
export const ASSET_PAGE_LIMIT_MAX = 500

/** `fetchAssetPage` 的返回形态：一页视图模型 + 游标推进所需的状态。 */
export interface AssetPageResult {
  files: AssetMediaFile[]
  nextCursor: string | null
  libraryRevision: number
  hasMore: boolean
}

/**
 * 阶段 5：NikkiSync 取数层——**纯取数，不写任何 store**。
 *
 * 阶段 4 时这段逻辑长在 `fetchMediaFromRuntime` / `loadNextAssetPage` 内部，只服务图库一处。
 * 同步图库入口需要同一套取数链（`get-assets` + 两次 `get-resource-records` + `asset-edits`），
 * 但**不能**共用图库那份 `mediaFiles` 列表（两份列表分属不同 id 命名空间，且图库是 keep-alive
 * 常驻、导航即触发本地源取数，会互相覆盖）。因此把取数抽成一处、列表状态各留一份。
 *
 * 返回 `null` = 桥缺失或响应畸形（与 `fetchMediaFromDatabase` 同口径，调用方据此保留现有列表）；
 * 空页返回 `{ files: [], hasMore: false }` 而非 `null`，两者语义不同，不可合并。
 */
export async function fetchAssetPage(input: {
  limit: number
  cursor?: string | null
  profileUid?: string | null
}): Promise<AssetPageResult | null> {
  const { limit, cursor = null, profileUid = null } = input
  if (!Number.isInteger(limit) || limit < 1 || limit > ASSET_PAGE_LIMIT_MAX) {
    throw new ValidationError(`fetchAssetPage limit out of range: ${limit}`, {
      min: 1,
      max: ASSET_PAGE_LIMIT_MAX
    })
  }
  const api = window.electronAPI?.nikkisync
  if (!api?.getAssets) {
    console.error(i18n.t('mediaStore.log.noElectronApi') + 'nikkisync.getAssets=')
    return null
  }
  try {
    const page = await api.getAssets({ limit, ...(cursor ? { cursor } : {}) })
    if (!page || !Array.isArray(page.items)) {
      console.error(i18n.t('mediaStore.log.filesEmpty'), 'nikkisync page malformed')
      return null
    }
    const mapped = await mapAssetPageToFiles(
      page.items,
      page.items.map((item) => item.assetId)
    )
    // 上游 AssetPageQuery 不支持 uid 过滤（协议只有 limit/cursor/type/afterRevision/
    // includeDeleted 五键），故档案筛选只能在已取回的一页上做，翻页可能显稀疏 —— 见
    // docs/sync-integration/04-ui-bridge-plan.md §16.2，不伪造服务端过滤能力。
    // 隐藏/已删资产同口径在客户端滤除（叠加层 isHidden 与上游 state=deleted 都映射到
    // is_deleted）；游标/hasMore 照常推进，整页全隐藏时触底续页仍可继续。
    const visible = mapped.filter((file) => !file.is_deleted)
    const files =
      profileUid && profileUid !== 'all'
        ? visible.filter((file) => file.account_uid === profileUid)
        : visible
    return {
      files,
      nextCursor: page.nextCursor ?? null,
      libraryRevision: page.libraryRevision,
      hasMore: Boolean(page.nextCursor)
    }
  } catch (error) {
    console.error(
      i18n.t('mediaStore.log.fetchError'),
      error instanceof Error ? error.message : String(error),
      error
    )
    return null
  }
}

/**
 * 阶段 4：从内嵌 NikkiSync Runtime 取首屏一页资产。
 *
 * 与 `fetchMediaFromDatabase` 同签名同返回形态，因此调用方无感。
 */
export async function fetchMediaFromRuntime(options?: {
  limit?: number
}): Promise<{ files: MediaFile[]; categories: Category[]; hasMore?: boolean } | null> {
  if (!window.electronAPI?.category?.list) {
    console.error(i18n.t('mediaStore.log.noElectronApi') + 'category.list=')
    return null
  }
  const page = await fetchAssetPage({
    // N6 深度取数可能传入超过上游 zod 上界（500）的值（已加载条数 > 500），这里收敛到
    // 上界：不 clamp 会让 fetchAssetPage 的 ValidationError 逃出「吞异常返 null」契约，
    // media:updated / get-changes 的整表刷新在 nikkisync 源下静默失效
    limit: Math.min(options?.limit ?? MEDIA_PAGE_SIZE, ASSET_PAGE_LIMIT_MAX),
    profileUid: useMediaStore.getState().currentProfileUid
  })
  if (!page) return null
  const categoryResult = await window.electronAPI.category.list()
  if (!categoryResult?.categories) {
    console.error(i18n.t('mediaStore.log.categoriesEmpty'))
    return null
  }
  // mediaCursor 复位 ⇒ 游标落地代次 +1（在途的旧世界触底页据此弃权，DEBT-057）
  mediaCursorWriteSeq += 1
  useMediaStore.setState({
    nikkiCursor: page.nextCursor,
    nikkiRevision: page.libraryRevision,
    // 首屏即复位两套游标：与本地分支的 mediaCursor 复位语义保持对称
    mediaCursor: null,
    hasMoreMedia: page.hasMore,
    loadingMore: false,
    // 上游协议没有「分类型真计数」这一面，刻意置 null 让消费方回落数组长度，不伪造服务端值
    mediaTotalCount: null,
    mediaImageCount: null,
    mediaVideoCount: null
  })
  return {
    files: page.files,
    categories: categoryResult.categories as Category[],
    hasMore: page.hasMore
  }
}

/** 阶段 4：NikkiSync 源的续页（游标推进 + 去重追加 + 并发保护）。 */
async function loadNextAssetPage(): Promise<void> {
  const { loadingMore, hasMoreMedia, nikkiCursor } = useMediaStore.getState()
  if (loadingMore || !hasMoreMedia) return
  if (!window.electronAPI?.nikkisync?.getAssets) return
  useMediaStore.setState({ loadingMore: true })
  try {
    const page = await fetchAssetPage({ limit: MEDIA_PAGE_SIZE, cursor: nikkiCursor })
    if (!page) return
    const fresh = dedupeAgainst(useMediaStore.getState().mediaFiles, page.files)
    if (fresh.length > 0) useMediaStore.getState().addMediaFiles(fresh)
    useMediaStore.setState({
      nikkiCursor: page.nextCursor,
      nikkiRevision: page.libraryRevision,
      hasMoreMedia: page.hasMore
    })
  } finally {
    useMediaStore.setState({ loadingMore: false })
  }
}

/**
 * 深度取数的页数硬上限：200 × 500 = 10 万条。
 * 防的是畸形响应（hasMore=true 但 nextCursor 不推进）把 while 变成死循环——宁可截断并留日志。
 */
const MAX_DEPTH_PAGES = 200

/**
 * 整表刷新代次。media-update.ts 的 100ms trailing throttle 合并了突发广播，那是第一层；
 * 这是第二层：一次「按已加载深度」的全量重取还没跑完，下一次 media:updated 又起了新一轮，
 * 旧循环在每个 await 之后发现代次已变即弃权并**不写 store**，避免旧结果覆盖新结果。
 */
let depthRefreshSeq = 0

/**
 * 深度取数屏障：一次整刷的逐页循环在途时为 true。
 *
 * 存在理由：循环只在**结束后**才写 mediaCursor/hasMoreMedia，而触底续页的守卫只看 loadingMore，
 * 于是用户在整刷在途时触底会拿「刷新前的旧游标」并发取数——两条写者先后覆写 mediaCursor，
 * 交错后下一次触底从循环快照边界的下一页起取，中间那一页静默丢失。
 * 刻意用模块级标志而不是复用 store 的 `loadingMore`：后者是用户可见的（VirtualImageGrid 据此渲染
 * 「加载更多…」脚注），借它会在长时间整刷期间改变渲染表现。
 */
let depthFetchActive = false

/**
 * 游标落地代次（DEBT-057 收口）：mediaCursor 每被**真的写入**一次就 +1。
 *
 * 存在理由：触底续页的弃权判据不能再用「有没有人起了一轮整刷」（depthRefreshSeq）——一轮
 * 弃权式整刷（被顶掉返回 null 且不写 store）或失败整刷都只领代不写游标，按代次判据会把
 * 在途触底的合法下一页白弃掉。改按本计数器判「有没有人真的写过游标」：写入了新游标
 * （新世界成立）才必须弃权；四个写入点：setSource 切源复位、nikkisync 首屏、本地整刷收尾、
 * 触底续页推进。命名模块变量：可 grep、可做包内取证，与游标值解耦（末页 null 游标无判别力
 * 问题不存在），与整刷侧 :607/:620/:643 的弃权形状互不影响。
 */
let mediaCursorWriteSeq = 0

/**
 * 最近一次本地整刷返回 null 的语义（DEBT-053 收口）。
 *
 * 存在理由：`fetchMediaFromDatabase` 的「弃权」与「取数失败」同形返回 `null`——「别人起了一轮」与
 * 「自己也真的失败」在返回值上不可分，调用方（`useRefreshMedia`）因此只能把弃权也当失败重试 3 次
 * （白废三次全量深度取数）。现在把语义落在**契约层**：弃权记 `'superseded'`、取数失败记 `'failed'`、
 * 成功或与本次调用无关保持 `'none'`。hook 在每次取数 await 返回后立即读取（JS 单线程，await 恢复
 * 与下一次读取之间不会插入其他调用的写）。nikkisync 数据源不参与代次 ⇒ 恒不判弃权，其 null 语义
 * 保持入口复位的 `'none'`（按失败处理，与修复前行为一致）。
 */
let depthRefreshAbort: 'superseded' | 'failed' | 'none' = 'none'

/** 只读访问器：见 `depthRefreshAbort` 注释。必须在对应的 `fetchMediaFromDatabase` await 返回后立即读取。 */
export function getMediaRefreshAbortKind(): 'superseded' | 'failed' | 'none' {
  return depthRefreshAbort
}

/**
 * 服务端计数归一：只有有限数才算「服务端给了真值」。
 * 刻意不用 `?? ` / `||` 简写——合法的 0（空库、纯视频库的图片数）不能被当成缺失丢弃，
 * 否则空库会被消费方误判为「未就绪」而回落到数组长度。
 */
function toServerCount(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 从数据库查询媒体文件与分类列表。
 *
 * 列表本体不写 store：返回 { files, categories, total, typeCounts, hasMore } 或 null，调用方必须自行
 * 写回（setMediaFiles / setCategories），否则 UI 不会更新——把结果丢掉是这个函数最容易犯的错。
 * 但**分页与计数的真相源**（mediaCursor / hasMoreMedia / mediaTotalCount 等）由本函数在取数末尾直接
 * 落进 store：它们必须与本次 WHERE、本次取到的深度同批写入，留给调用方补写就会出现「游标是新轮的、
 * 数组是旧轮的」错位。
 * 推荐直接使用 useRefreshMedia hook，它已封装「取数 + 写 store + 失败重试」，可杜绝返回值被丢弃。
 *
 * @param options.limit 覆盖默认页大小（N6）：media:updated 整表刷新入口传入
 *   max(MEDIA_PAGE_SIZE, 当前已加载条数)，避免已滚到第 N 页的列表被首页 500 条
 *   整体替换而闪回开头；游标逻辑不受影响（仍以 cursor=null 取首页语义刷新）。
 */
export async function fetchMediaFromDatabase(options?: { limit?: number }): Promise<{
  files: MediaFile[]
  categories: Category[]
  total?: number
  typeCounts?: { image: number; video: number }
  hasMore?: boolean
} | null> {
  // null 语义复位：每次调用先清空上一次的记录，成功路径保持 'none'（DEBT-053）
  depthRefreshAbort = 'none'
  // 阶段 4：数据源分流刻意放在**本函数内部** —— useRefreshMedia / Sidebar / GalleryPage
  // 等所有既有调用点因此一行都不用改，切换只影响「数据从哪来」，不影响「谁在取数」。
  if (useMediaStore.getState().source === 'nikkisync') {
    return fetchMediaFromRuntime(options)
  }

  if (!window.electronAPI?.media?.list || !window.electronAPI?.category?.list) {
    console.error(
      i18n.t('mediaStore.log.noElectronApi') +
        !!window.electronAPI?.media?.list +
        ', category.list=' +
        !!window.electronAPI?.category?.list
    )
    depthRefreshAbort = 'failed'
    return null
  }

  // 代次与屏障都在 try 之前领：任何一条出口（含首个 await 之前的失败）都由同一个 finally 收尾
  const myRefresh = ++depthRefreshSeq
  depthFetchActive = true
  try {
    // P0-02：从 store 读取当前选中的角色档案 UID
    const currentProfileUid = useMediaStore.getState().currentProfileUid
    // P1-01：根据 uiStore.showDuplicates 决定是否服务端过滤 is_duplicate=1
    // showDuplicates=true 时不过滤（返回全部），false 时只返回 is_duplicate=0
    const showDuplicates = useUIStore.getState().showDuplicates
    // 损坏文件容错：根据 uiStore.showCorruptedOnly 决定服务端过滤策略
    // showCorruptedOnly=true 时仅返回 is_corrupted=1 的记录（"仅看损坏"筛选器）
    // showCorruptedOnly=false 时返回全部记录（含损坏），损坏文件在前端显示占位图 + 损坏角标
    // 与 showMissingOnly 策略对称：默认显示损坏文件（带角标），用户可手动开启"仅看损坏"筛选
    const showCorruptedOnly = useUIStore.getState().showCorruptedOnly
    // 根据当前视图决定媒体来源过滤：
    // 图库视图（gallery）：传 undefined 让后端走默认排除 launcher + galleryHighQualityOnly=true 过滤到 HQ
    // 缓存视图（launcher-cache）：传 'launcher'（后端已扩展为包含所有非 HQ 文件）
    // 其他视图（favorites/duplicates 等）：传 undefined 保持原行为
    const currentView = useUIStore.getState().currentView
    const isGalleryView = currentView === 'gallery'
    const isCacheView = currentView === 'launcher-cache'
    const isScreenshotsView = currentView === 'screenshots'
    const mediaSource: 'game' | 'launcher' | 'cloud' | 'local_screenshot' | undefined = isCacheView
      ? 'launcher'
      : isScreenshotsView
        ? 'local_screenshot'
        : undefined
    // 图库板块启用高质量照片目录过滤：仅显示 GamePlayPhotos/{uid}/NikkiPhotos_HighQuality 下的图片，
    // 以及无限暖暖标准安装树下的游戏内截图（X6Game/ScreenShot）与游戏内视频（X6Game/Video）。
    // 详见 media-repository 的 GALLERY_PATH_CONDITION（HQ ∪ ScreenShot ∪ Video）。
    // 非图库视图（favorites/duplicates/recycle-bin 等）传 false 保持原行为
    const galleryHighQualityOnly = isGalleryView
    // options.limit 的语义是**目标深度**（不是单页大小）：media:list 的 zod 把 pageSize 钉在
    // max(500)，越界会被判 VALIDATION_ERROR、被本函数的 catch 吞成 null，整次刷新静默失效。
    // 故每页恒 ≤ MEDIA_PAGE_SIZE，不足目标深度时按 keyset 游标续页（对照 fetchMediaFromRuntime
    // 的 clamp：nikkisync 分支补过这层防护，本地分支是它漏掉的项）。
    const targetDepth = Math.max(1, options?.limit ?? MEDIA_PAGE_SIZE)
    // 性能重构：首屏使用 keyset 游标（cursor=null 即首页），续页由 loadNextMediaPage 推进 mediaCursor
    const mediaResult = await window.electronAPI.media.list({
      cursor: null,
      pageSize: Math.min(targetDepth, MEDIA_PAGE_SIZE),
      accountUid: currentProfileUid,
      hideDuplicates: !showDuplicates,
      corruptedOnly: showCorruptedOnly,
      mediaSource,
      galleryHighQualityOnly
    })
    // preload 的 call() 已解包 IpcResponse 并在失败时抛出 IpcError，此处仅需防御性检查数据存在
    if (myRefresh !== depthRefreshSeq) {
      depthRefreshAbort = 'superseded' // DEBT-053：弃权是成功语义，见 getMediaRefreshAbortKind
      return null
    }
    if (!mediaResult) {
      console.error(i18n.t('mediaStore.log.mediaListNull'))
      depthRefreshAbort = 'failed'
      return null
    }
    if (!mediaResult.files) {
      console.error(
        i18n.t('mediaStore.log.filesEmpty'),
        JSON.stringify({ total: mediaResult.total, hasMore: mediaResult.hasMore })
      )
      depthRefreshAbort = 'failed'
      return null
    }
    const categoryResult = await window.electronAPI.category.list()
    if (myRefresh !== depthRefreshSeq) {
      depthRefreshAbort = 'superseded' // DEBT-053：弃权是成功语义，见 getMediaRefreshAbortKind
      return null
    }
    if (!categoryResult) {
      console.error(i18n.t('mediaStore.log.categoryListNull'))
      depthRefreshAbort = 'failed'
      return null
    }
    if (!categoryResult.categories) {
      console.error(i18n.t('mediaStore.log.categoriesEmpty'))
      depthRefreshAbort = 'failed'
      return null
    }

    // 深度续页：首页取回后仍未达到目标深度且服务端说还有下一页，按游标接着取。
    // 中途任一页失败即停在这一页——保住已取到的数据（比整刷丢弃有用），并把 hasMoreMedia
    // 留为 true 让下轮 media:updated / 触底续页能接着走；不谎报「已到齐」，否则
    // useGallerySummaryCounts 会改用数组长度，服务端真值计数失去兜底。
    let files = mediaResult.files as MediaFile[]
    let cursor = mediaResult.nextCursor ?? null
    let hasMore = mediaResult.hasMore ?? false
    let pages = 1
    while (hasMore && files.length < targetDepth && cursor && pages < MAX_DEPTH_PAGES) {
      const next = await loadMoreMedia(
        cursor,
        Math.min(targetDepth - files.length, MEDIA_PAGE_SIZE)
      )
      if (myRefresh !== depthRefreshSeq) {
        depthRefreshAbort = 'superseded' // DEBT-053：弃权是成功语义，见 getMediaRefreshAbortKind
        return null
      }
      if (!next) break
      files = [...files, ...dedupeAgainst(files, next.files)]
      cursor = next.nextCursor
      hasMore = next.hasMore
      pages += 1
    }
    if (hasMore && pages >= MAX_DEPTH_PAGES) {
      console.error(
        i18n.t('mediaStore.log.fetchError'),
        `深度取数达到 ${MAX_DEPTH_PAGES} 页上限，列表可能不完整（已取 ${files.length} 条）`
      )
    }

    // 首屏加载即重置 keyset 游标：所有"整表刷新"入口（扫描完成、切换视图、设置页操作等）
    // 都经过本函数，游标随列表一起复位，避免 loadNextMediaPage 从陈旧游标继续翻页
    // 注意写的是**循环结束后**的游标与 hasMore：整刷已把目标深度吃掉，续页要从这里接着走。
    // 游标落地 ⇒ 代次 +1（DEBT-057）：在途触底页的弃权判据据此判定「新世界已成立」。
    mediaCursorWriteSeq += 1
    useMediaStore.setState({
      mediaCursor: cursor,
      hasMoreMedia: hasMore,
      // DEBT-056：不在此复位 loadingMore——它只属于触底续页自己的 finally（无条件、连弃权路径
      // 也不漏）。整刷收尾若替在途触底清标记，等于在迟到的页落地前拆掉并发闸（loadingMore 是
      // 用户可见的「加载更多…」脚注，也是 loadNextMediaPage 的第一道守卫）。
      // R-1 计数字段：total 与 typeCounts 由主进程按与本次列表同一 WHERE 算出
      mediaTotalCount: toServerCount(mediaResult.total),
      mediaImageCount: toServerCount(mediaResult.typeCounts?.image),
      mediaVideoCount: toServerCount(mediaResult.typeCounts?.video)
    })

    return {
      files,
      categories: categoryResult.categories as Category[],
      total: mediaResult.total,
      typeCounts: mediaResult.typeCounts,
      // 返回循环结束后的 hasMore，而不是首页那个：调用方据此判断列表是否真的已到目标深度
      hasMore
    }
  } catch (error) {
    console.error(
      i18n.t('mediaStore.log.fetchError'),
      error instanceof Error ? error.message : String(error),
      error
    )
    depthRefreshAbort = 'failed'
    return null
  } finally {
    // 只有本轮仍是最新的一轮才放屏障：被后来者顶掉时屏障归新一轮持有（它在同一处领过），
    // 旧轮若在此清除，竞态就原地复活了。
    if (myRefresh === depthRefreshSeq) depthFetchActive = false
    // 一轮整刷结束（成功 / 失败 / 弃权皆然）：闸门已放开，递增代次让逐页拉齐链立刻重启一次。
    // 拉齐链的尝试可能就在本轮整刷期间被 depthFetchActive 挡下或顶掉，若不加这个信号，
    // 它的三个 effect 依赖全都不会变化 ⇒ 列表永久停在首屏一页（计数仍显示服务端真值）。
    useMediaStore.setState((state) => ({ mediaRefreshEpoch: state.mediaRefreshEpoch + 1 }))
  }
}

/**
 * 扫描/取消后统一刷新媒体列表：取数 + 写 store。
 * 所有扫描完成/取消路径共用此函数，消除 ScanButton 与 ScanProgress 各处重复调用 fetchMediaFromDatabase 导致的多次 DB 读取。
 */
export async function refreshMediaAfterScan(): Promise<void> {
  // fetchMediaFromDatabase 内部已吞掉异常并返回 null，此处无需再 try/catch
  // 与 GalleryPage 的 media:updated 同口径按「已加载深度」取数：扫描完成时用户可能已滚到第 N 页，
  // 只取首页会把列表整体缩回一页（游标随之复位）。本函数的 limit 语义是目标深度，不再越界。
  const res = await fetchMediaFromDatabase({
    limit: Math.max(MEDIA_PAGE_SIZE, useMediaStore.getState().mediaFiles.length)
  })
  if (res) {
    useMediaStore.getState().setMediaFiles(res.files)
  }
}

// 追加加载更多媒体文件（无限滚动）
// 性能重构：入参由页码 page 改为 keyset 游标 cursor（首页传 null）
// P0-02：按当前选中的角色档案 UID 过滤
// pageSize 供深度取数循环按剩余额度收口；缺省仍是整页 MEDIA_PAGE_SIZE。
// 除该循环外无人传它，其余调用方（触底续页）行为不变。
export async function loadMoreMedia(
  cursor: { sortValue: string | number | null; id: number } | null,
  pageSize: number = MEDIA_PAGE_SIZE
): Promise<{
  files: MediaFile[]
  hasMore: boolean
  nextCursor: { sortValue: string | number | null; id: number } | null
} | null> {
  if (!window.electronAPI?.media?.list) return null

  try {
    const currentProfileUid = useMediaStore.getState().currentProfileUid
    // P1-01：与 fetchMediaFromDatabase 保持一致的 hideDuplicates 策略
    const showDuplicates = useUIStore.getState().showDuplicates
    // 损坏文件容错：与 fetchMediaFromDatabase 保持一致的 corruptedOnly 策略
    const showCorruptedOnly = useUIStore.getState().showCorruptedOnly
    // 与 fetchMediaFromDatabase 保持一致的 mediaSource 策略
    const currentView = useUIStore.getState().currentView
    const isGalleryView = currentView === 'gallery'
    const isCacheView = currentView === 'launcher-cache'
    const isScreenshotsView = currentView === 'screenshots'
    const mediaSource: 'game' | 'launcher' | 'cloud' | 'local_screenshot' | undefined = isCacheView
      ? 'launcher'
      : isScreenshotsView
        ? 'local_screenshot'
        : undefined
    // 与 fetchMediaFromDatabase 保持一致：图库板块启用高质量照片目录过滤
    // （含 GamePlayPhotos HQ ∪ X6Game/ScreenShot ∪ X6Game/Video，详见 GALLERY_PATH_CONDITION）
    const galleryHighQualityOnly = isGalleryView
    // 性能重构：续页用 keyset 游标（loadNextMediaPage 传入当前 mediaCursor），避免大 OFFSET
    const mediaResult = await window.electronAPI.media.list({
      cursor,
      pageSize,
      accountUid: currentProfileUid,
      hideDuplicates: !showDuplicates,
      corruptedOnly: showCorruptedOnly,
      mediaSource,
      galleryHighQualityOnly
    })
    if (!mediaResult.files) return null
    return {
      files: mediaResult.files as MediaFile[],
      hasMore: mediaResult.hasMore ?? false,
      nextCursor: mediaResult.nextCursor ?? null
    }
  } catch (error) {
    console.error(i18n.t('mediaStore.log.loadMoreFailed'), error)
    return null
  }
}

// OFFSET 分页在两次请求之间可能因新增/删除记录而错位，按 id 去重避免重复 key
function dedupeAgainst(existing: MediaFile[], incoming: MediaFile[]): MediaFile[] {
  const existingIds = new Set(existing.map((f) => f.id))
  return incoming.filter((f) => !existingIds.has(f.id))
}

// 无限滚动入口：滚动到底时追加下一页并写入 store
// 与 loadMoreMedia 的分工：loadMoreMedia 只负责取数，本函数负责游标推进、去重追加与并发保护
export async function loadNextMediaPage(): Promise<void> {
  // 阶段 4：NikkiSync 源走自己的游标续页（base64url 字符串游标，与本地 keyset 游标不同构）
  if (useMediaStore.getState().source === 'nikkisync') return loadNextAssetPage()

  const { loadingMore, hasMoreMedia, mediaCursor } = useMediaStore.getState()
  // 并发保护：VirtuosoGrid 的 endReached 在一次触底中可能连续触发多次；
  // depthFetchActive 是第二道闸——整刷的逐页循环要到结束才写游标，此时钻进来会用刷新前的旧游标并发覆写它
  if (loadingMore || depthFetchActive || !hasMoreMedia) return

  useMediaStore.setState({ loadingMore: true })
  // 游标落地锚点（DEBT-057 收口）：弃权判据从「有没有人起了一轮整刷」（depthRefreshSeq）收紧为
  // 「有没有人真的写过 mediaCursor」（mediaCursorWriteSeq）。弃权式整刷（被顶掉返回 null 且
  // 不写 store）与失败整刷都只领代不写游标——那一页仍是旧游标世界的合法下一页，不该被白弃；
  // 只有真的写入了新游标（新世界成立）才必须既不追加也不推进。计数器是命名模块变量：可 grep、
  // 可做包内取证，与游标值解耦（末页 null 游标无判别力问题不存在）。
  const cursorWriteAtEntry = mediaCursorWriteSeq
  try {
    // 性能重构：传入当前 keyset 游标（首页为 null，续页为上一页 nextCursor）
    const result = await loadMoreMedia(mediaCursor)
    // 取数失败时保持游标与 hasMoreMedia 不变，用户再次触底即可重试（错误已由 loadMoreMedia 记录）
    if (!result) return
    // 已有新游标落地 ⇒ 既不追加也不推进游标：追加会把旧快照混进新轮写好的列表，
    // 只跳过游标而保留追加同样错（数组是一轮的、游标是另一轮的）。loadingMore 仍由
    // finally 无条件复位 —— 一次弃权不得留下任何跨轮状态，否则触底被永久打死。
    if (cursorWriteAtEntry !== mediaCursorWriteSeq) return

    const freshFiles = dedupeAgainst(useMediaStore.getState().mediaFiles, result.files)
    if (freshFiles.length > 0) {
      useMediaStore.getState().addMediaFiles(freshFiles)
    }
    // 游标推进：以服务端返回的 nextCursor 锚定下一页（无更多页时为 null）。
    // 游标落地 ⇒ 代次 +1（DEBT-057）：并发起跑的另一页据此弃权。
    mediaCursorWriteSeq += 1
    useMediaStore.setState({ mediaCursor: result.nextCursor, hasMoreMedia: result.hasMore })
  } finally {
    useMediaStore.setState({ loadingMore: false })
  }
}

/**
 * 连续无进展时的退避阶梯（ms）：跑完即放弃，等下一个信号（mediaRefreshEpoch / 触底 / 视图切换）重启。
 * 阶梯而不是死循环，是因为「不得无限重试」——每帧重试会把主进程 IPC 打满。
 */
const FILL_RETRY_DELAYS_MS = [150, 300, 600, 1200]

/**
 * 拉齐链单飞标志。四个 useFilteredMediaFiles 消费方（App / Sidebar / GalleryPage / DetailPage）
 * 都会在 effect 里调本函数，单飞把它们合并成一条链；否则同一份 store 会被多条链交错推进。
 */
let fillPumpActive = false

/**
 * 逐页拉齐全库：把 mediaFiles 从首屏一页推进到 `hasMoreMedia === false`。
 *
 * 存在理由（计划见 docs/plans/2026-11-19-图库仅显示500张-拉齐链断死修复-实施计划.md）：
 * useFilteredMediaFiles 原先只在 effect 里调一次 loadNextMediaPage，而被 `loadingMore` /
 * `depthFetchActive` 闸门挡下、取数失败、或被整刷顶掉（mediaCursorWriteSeq 变化）时，
 * loadNextMediaPage 会**静默返回且不改任何 state** ⇒ effect 的三个依赖（hasMoreMedia /
 * mediaFiles.length / currentView）全都没变 ⇒ effect 永不重跑 ⇒ 列表永久停在第 500 张，
 * 而左下角计数仍取服务端真值（1200）——即用户看到的两处数字打架。
 *
 * 本函数把「一次性触发」变成「带退避的循环」，并在连续无进展时**有界**放弃：
 * - 有进展（mediaFiles 变长）⇒ 立即续页，进度重置；
 * - 无进展 ⇒ 按阶梯退避后重试，阶梯耗尽则告警退出（hasMoreMedia 保持 true，
 *   下一次整刷结束 / 触底 / 切视图仍能接着走）。
 * 采用「数组长度是否变化」作唯一进展判据：闸门、失败、弃权三条路径都不写 state，
 * 而游标推进若真取到了新数据，长度必然变化。
 *
 * 副作用边界：只经 loadNextMediaPage 写 store，不抛异常（内部消化并记录日志）。
 */
export async function fillRemainingMediaPages(): Promise<void> {
  if (fillPumpActive) return
  fillPumpActive = true
  try {
    let idleAttempts = 0
    let pages = 0
    while (useMediaStore.getState().hasMoreMedia && pages < MAX_DEPTH_PAGES) {
      const before = useMediaStore.getState().mediaFiles.length
      // 复用既有并发保护 / 去重追加 / 游标推进，本函数不重复实现
      await loadNextMediaPage()
      pages += 1
      if (useMediaStore.getState().mediaFiles.length > before) {
        idleAttempts = 0
        continue
      }
      if (!useMediaStore.getState().hasMoreMedia) break
      if (idleAttempts >= FILL_RETRY_DELAYS_MS.length) {
        console.warn('[mediaStore] auto-fill stalled', {
          loaded: before,
          idleAttempts,
          pages
        })
        break
      }
      await new Promise<void>((resolve) => setTimeout(resolve, FILL_RETRY_DELAYS_MS[idleAttempts]))
      idleAttempts += 1
    }
    if (pages >= MAX_DEPTH_PAGES) {
      // 与深度取数同口径的硬顶：防「服务端持续吐新数据」把循环无限拉长
      console.warn('[mediaStore] auto-fill hit page cap', { pages })
    }
  } catch (error) {
    console.error(i18n.t('mediaStore.log.loadMoreFailed'), error)
  } finally {
    fillPumpActive = false
  }
}

// P0-02：加载角色档案列表
export async function loadProfiles(): Promise<CharacterProfile[] | null> {
  if (!window.electronAPI?.profile?.list) return null
  try {
    const result = await window.electronAPI.profile.list()
    const profiles = result.profiles as CharacterProfile[]
    useMediaStore.getState().setProfiles(profiles)
    return profiles
  } catch (error) {
    console.error(i18n.t('mediaStore.log.loadProfilesFailed'), error)
    return null
  }
}

// 回收站单页条数：回收站条目自带缩略图渲染，比图库列表更重，取比 MEDIA_PAGE_SIZE 更小的值
const RECYCLE_BIN_PAGE_SIZE = 200

// nikkisync 回收站：叠加层用 offset 分页（本地分支是 keyset 游标），模块级记录已消费行数。
// 按「已消费的隐藏行数」而非「映射成功的文件数」推进——孤儿行（上游已删、detail 失败）
// 跳过但不重取。
let nikkiRecycleOffset = 0
let recycleLoadSeq = 0

// 逐条 detail 回捞的并发上限（与批量删除同款）：上游没有按 ids 批量取摘要的查询面
const NIKKI_RECYCLE_DETAIL_CONCURRENCY = 5

interface NikkiRecyclePage {
  files: MediaFile[]
  total: number
  /** 本页消费的隐藏行数（含跳过的孤儿行），供 offset 推进 */
  consumed: number
}

/**
 * nikkisync 回收站取数：listHidden 拿隐藏集一页 → 并发逐条 get-asset-detail 回捞摘要
 * （失败跳过）→ 整页一次 path records → assetDetailToSummary + toAssetViewModel。
 * 整页 detail 全失败（孤儿行）仍返回本页消费结果（files 为空、consumed 为本页行数），
 * 供分页按已消费行数继续推进；null 仅表示真取数失败（API 缺失 / listHidden 无效 / 抛错）。
 * 导出供 RecycleBinPage 清空分支复用（同一条回捞链，不另起第二套取数）。
 */
export async function fetchNikkiRecyclePage(offset: number): Promise<NikkiRecyclePage | null> {
  const api = window.electronAPI?.nikkisync
  const editsApi = window.electronAPI?.assetEdits
  if (!api?.getAssetDetail || !api.getResourceRecords || !editsApi?.listHidden) return null
  const page = await editsApi.listHidden({ limit: RECYCLE_BIN_PAGE_SIZE, offset })
  if (!page || !Array.isArray(page.edits)) return null
  const total = page.total ?? 0
  if (page.edits.length === 0) return { files: [], total, consumed: 0 }
  const editByAsset = new Map(page.edits.map((item) => [item.assetId, item]))
  const settled = await settleWithConcurrency(
    page.edits.map((item) => item.assetId),
    NIKKI_RECYCLE_DETAIL_CONCURRENCY,
    async (assetId): Promise<NikkiAsset | null> => {
      try {
        const detail = await api.getAssetDetail(assetId)
        return detail?.asset ?? null
      } catch (error) {
        // 孤儿行（上游资产已删）：跳过并留痕，不中断其余回捞
        console.error(i18n.t('mediaStore.log.fetchError'), assetId, error)
        return null
      }
    }
  )
  const recovered: Array<{ asset: NikkiAsset; edit: AssetEditsInfo }> = []
  for (const result of settled) {
    if (result.status !== 'fulfilled' || !result.value) continue
    const edit = editByAsset.get(result.value.assetId)
    if (edit) recovered.push({ asset: result.value, edit })
  }
  // 整页孤儿行不是取数失败：按已消费行数返回空结果，让清空/续页能推进到后续页
  if (recovered.length === 0) return { files: [], total, consumed: page.edits.length }
  const pathResponse = await api.getResourceRecords({
    assetIds: recovered.map((item) => item.asset.assetId),
    mode: 'path'
  })
  const pathByAsset = pathResponse?.byAsset ?? {}
  const files = recovered.map(({ asset, edit }) =>
    toAssetViewModel({
      summary: assetDetailToSummary(asset),
      resources: asset.resources ?? [],
      pathsByResourceId: pathByAsset[asset.assetId] ?? {},
      edit
    })
  )
  return { files, total, consumed: page.edits.length }
}

/** nikkisync 回收站首页：复位 offset 后取第一页。 */
async function loadNikkiRecycleBin(): Promise<MediaFile[] | null> {
  const seq = ++recycleLoadSeq
  useMediaStore.setState({ recycleBinLoading: true })
  try {
    nikkiRecycleOffset = 0
    const page = await fetchNikkiRecyclePage(0)
    if (seq !== recycleLoadSeq) return null
    if (!page) return null
    nikkiRecycleOffset = page.consumed
    useMediaStore.setState({
      recycleBinFiles: page.files,
      recycleBinTotal: page.total,
      recycleBinCursor: null,
      recycleBinHasMore: page.consumed > 0 && nikkiRecycleOffset < page.total,
      recycleBinLoadingMore: false
    })
    return page.files
  } catch (error) {
    console.error(i18n.t('mediaStore.log.loadRecycleBinFailed'), error)
    return null
  } finally {
    if (seq === recycleLoadSeq) useMediaStore.setState({ recycleBinLoading: false })
  }
}

// F-S6 回收站：加载已软删除的媒体文件列表（首页）
// 待确认#3：改用 useMediaStore.setState 直接更新，避免 getState 快照持有过期引用
// 所有回收站操作（恢复/彻底删除/清空）完成后都会调用本函数，因此这里同时复位分页游标
export async function loadRecycleBin(): Promise<MediaFile[] | null> {
  // nikkisync 源：隐藏资产在叠加层而非本地 media_files，分流到专用取数链
  if (useMediaStore.getState().source === 'nikkisync') return loadNikkiRecycleBin()
  if (!window.electronAPI?.media?.list) return null
  const seq = ++recycleLoadSeq
  useMediaStore.setState({ recycleBinLoading: true })
  try {
    const result = await window.electronAPI.media.list({
      deletedOnly: true,
      cursor: null,
      pageSize: RECYCLE_BIN_PAGE_SIZE
    })
    if (seq !== recycleLoadSeq) return null
    const files = result.files as MediaFile[]
    useMediaStore.setState({
      recycleBinFiles: files,
      recycleBinTotal: result.total ?? files.length,
      // 性能重构：keyset 游标取代页码
      recycleBinCursor: result.nextCursor ?? null,
      recycleBinHasMore: result.hasMore ?? false,
      recycleBinLoadingMore: false,
      recycleBinLoading: false
    })
    return files
  } catch (error) {
    console.error(i18n.t('mediaStore.log.loadRecycleBinFailed'), error)
    return null
  } finally {
    // T16：无论成功/失败/异常，都重置 loading 标志，避免 UI 卡在加载中状态
    if (seq === recycleLoadSeq) useMediaStore.setState({ recycleBinLoading: false })
  }
}

// 回收站无限滚动：滚动到底时追加下一页
// 与 loadNextMediaPage 同构，但作用于独立的 recycleBin* 游标，两者互不干扰
export async function loadNextRecycleBinPage(): Promise<void> {
  // nikkisync 源：offset 续页（叠加层分页），与本地 keyset 游标互不干扰
  if (useMediaStore.getState().source === 'nikkisync') {
    const { recycleBinLoadingMore, recycleBinHasMore } = useMediaStore.getState()
    if (recycleBinLoadingMore || !recycleBinHasMore) return
    const seq = ++recycleLoadSeq
    useMediaStore.setState({ recycleBinLoadingMore: true })
    try {
      const page = await fetchNikkiRecyclePage(nikkiRecycleOffset)
      if (seq !== recycleLoadSeq) return
      if (!page) return
      nikkiRecycleOffset += page.consumed
      const state = useMediaStore.getState()
      useMediaStore.setState({
        recycleBinFiles: [
          ...state.recycleBinFiles,
          ...dedupeAgainst(state.recycleBinFiles, page.files)
        ],
        recycleBinTotal: page.total,
        // consumed=0 的空页必须终止分页，否则会反复重取同一页
        recycleBinHasMore: page.consumed > 0 && nikkiRecycleOffset < page.total
      })
    } catch (error) {
      // 取数失败时保持 offset 不变，用户再次触底即可重试
      console.error(i18n.t('mediaStore.log.loadRecycleBinMoreFailed'), error)
    } finally {
      if (seq === recycleLoadSeq) {
        useMediaStore.setState({ recycleBinLoadingMore: false })
      }
    }
    return
  }
  if (!window.electronAPI?.media?.list) return
  const { recycleBinLoadingMore, recycleBinHasMore, recycleBinCursor } = useMediaStore.getState()
  // 并发保护：Virtuoso 的 endReached 在一次触底中可能连续触发多次
  if (recycleBinLoadingMore || !recycleBinHasMore) return

  const seq = ++recycleLoadSeq
  useMediaStore.setState({ recycleBinLoadingMore: true })
  try {
    // 性能重构：续页用 keyset 游标（recycleBinCursor），避免大 OFFSET
    const result = await window.electronAPI.media.list({
      deletedOnly: true,
      cursor: recycleBinCursor,
      pageSize: RECYCLE_BIN_PAGE_SIZE
    })
    if (seq !== recycleLoadSeq) return
    if (!result?.files) return
    const incoming = result.files as MediaFile[]
    const state = useMediaStore.getState()
    useMediaStore.setState({
      recycleBinFiles: [
        ...state.recycleBinFiles,
        ...dedupeAgainst(state.recycleBinFiles, incoming)
      ],
      recycleBinTotal: result.total ?? state.recycleBinTotal,
      // 游标推进：以服务端返回的 nextCursor 锚定下一页
      recycleBinCursor: result.nextCursor ?? null,
      recycleBinHasMore: result.hasMore ?? false
    })
  } catch (error) {
    // 取数失败时保持游标不变，用户再次触底即可重试
    console.error(i18n.t('mediaStore.log.loadRecycleBinMoreFailed'), error)
  } finally {
    if (seq === recycleLoadSeq) useMediaStore.setState({ recycleBinLoadingMore: false })
  }
}
