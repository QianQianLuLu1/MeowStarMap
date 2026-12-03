/**
 * 游戏相册类型的稳定键。
 *
 * 旧版把 i18n 展示文案直接存进 media_files.album_type，切换语言后历史数据
 * 不会迁移。新客户端以本模块的稳定键写入 media_files.album_key，展示层再翻译；
 * 旧列 album_type 原样保留给旧版应用读取（加法式升级）。
 */
const ALBUM_LABELS_ZH = {
  screenshot: '游戏截图',
  nikkiphotos_highquality: '高质量照片',
  nikkiphotos_lowquality: '低质量照片',
  videos: '游戏视频',
  magazinephotos: '杂志照',
  clockinphoto: '打卡照',
  cloudphotos: '云照片',
  cloudphotos_lowquality: '低质量云照片',
  collage: '拼图',
  highquality: '高质量拼图',
  lowquality: '低质量拼图',
  collagephoto: '拼图照片',
  customavatar: '自定义头像',
  customcard: '自定义名片',
  customhomeboardphoto: '主页照片',
  hometemplate: '主页模板',
  plantdyeing: '植物染色',
  diy: 'DIY',
  xsdkqrcode: '二维码',
  mallpic: '商城图',
  video: '外部视频',
  movies: '游戏视频资源',
  profilephoto: '个人照',
  posephoto: '姿势照',
  groupphoto: '合影',
  storyphoto: '故事照',
  landscapephoto: '风景照',
  selfiephoto: '自拍',
  autophoto: '自动拍照',
  photostudio: '摄影棚',
  photoframe: '相框照',
  adventurephoto: '冒险照',
  diaryphoto: '日记照',
  activityphoto: '活动照',
  eventphoto: '事件照',
  festivalphoto: '节日照',
  missionphoto: '任务照',
  videoclip: '视频剪辑',
  custom: '自定义',
  unknown: '其他'
} as const

export type AlbumKey = keyof typeof ALBUM_LABELS_ZH

export const ALBUM_KEYS = Object.keys(ALBUM_LABELS_ZH) as AlbumKey[]

/** 自定义相册键前缀：GamePlayPhotos 下未被映射收录的目录按原名保留 */
export const CUSTOM_ALBUM_PREFIX = 'custom:'

const LEGACY_LABEL_TO_KEY = new Map<string, AlbumKey>(
  (Object.entries(ALBUM_LABELS_ZH) as [AlbumKey, string][]).map(([key, label]) => [label, key])
)

/** 旧库 album_type（中文展示文案）→ 稳定键；未收录的目录名归入 custom:<原名> */
export function albumKeyFromLegacyLabel(label: string): string {
  const known = LEGACY_LABEL_TO_KEY.get(label)
  if (known) return known
  return `${CUSTOM_ALBUM_PREFIX}${label}`
}

/** 稳定键 → 中文展示文案；custom:<原名> 展示原名 */
export function albumLabel(key: string): string {
  if (key.startsWith(CUSTOM_ALBUM_PREFIX)) return key.slice(CUSTOM_ALBUM_PREFIX.length)
  return (ALBUM_LABELS_ZH as Record<string, string>)[key] ?? ALBUM_LABELS_ZH.unknown
}

/** 目录名（大小写不敏感）→ 稳定键；未收录目录返回 custom:<原名> */
export function albumKeyFromDirName(dirName: string): string {
  const trimmed = dirName.trim()
  const lower = trimmed.toLowerCase()
  if (Object.hasOwn(ALBUM_LABELS_ZH, lower)) return lower
  return trimmed === '' ? 'unknown' : `${CUSTOM_ALBUM_PREFIX}${trimmed}`
}
