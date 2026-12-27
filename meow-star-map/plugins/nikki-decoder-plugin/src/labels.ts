import language from './labels/infinity-nikki.json'
import extra from './labels/other.json'
import { isObject, type Document } from './document'

const main = language.infinity_nikki
const other = extra.infinity_nikki
const dictionaries = {
  weather: main.weather,
  photoMode: main.photo_mode,
  windIntensity: main.wind_intensity,
  windDirection: main.wind_direction,
  server: main.share_code_server,
  puzzle: other.puzzle,
  risk: other.risk,
  interactive: other.interactive,
  expedition: other.expedition,
  template: other.template_id,
  photoWall: other.photo_wall,
  filter: other.filter,
  light: other.light,
  pose: other.pose,
  momoPose: other.momo_pose
}

export function label(group: keyof typeof dictionaries, id: unknown): string | null {
  if (typeof id !== 'string' && typeof id !== 'number') return null
  const dictionary: Record<string, string> = dictionaries[group]
  return Object.hasOwn(dictionary, id) ? dictionary[id] : '未知'
}

// 档位从 1 开始，按上游 ApertureSection 枚举顺序映射，不用 JSON 键顺序推断。
const apertureKeys = [
  'f_1_2',
  'f_1_4',
  'f_2',
  'f_2_2',
  'f_2_5',
  'f_2_8',
  'f_3_2',
  'f_3_5',
  'f_4',
  'f_4_5',
  'f_5',
  'f_5_6',
  'f_8',
  'f_11',
  'f_16'
] as const

export function apertureLabel(section: unknown, literal?: unknown): string | null {
  if (typeof literal === 'string' && /^f\/\d+(?:\.\d+)?$/i.test(literal.trim()))
    return literal.trim()
  if (typeof literal === 'number' && literal > 0 && Number.isFinite(literal)) return 'f/' + literal
  if (typeof section !== 'number' || !Number.isInteger(section)) return null
  const key = apertureKeys[section - 1]
  return key ? main.media_params.aperture_section[key] : null
}

export function cameraLabels(camera: Document) {
  const selection = (option: unknown) =>
    isObject(option) && isObject(option.value)
      ? option.value.id
      : isObject(option) && option.kind === 'none'
        ? 'None'
        : null
  return {
    aperture: apertureLabel(camera.apertureSection, camera.aperture ?? camera.apertureValue),
    filter: label('filter', camera.filterId ?? selection(camera.filter)),
    light: label('light', camera.lightId ?? selection(camera.light)),
    pose: label('pose', isObject(camera.nikkiPoseInfo) ? camera.nikkiPoseInfo.poseId : camera.pose),
    momoPose: label(
      'momoPose',
      isObject(camera.momo) && isObject(camera.momo.value) ? camera.momo.value.momoPose : null
    )
  }
}

export function sceneLabels(scene: Document) {
  const tasks = []
  if (Array.isArray(scene.task)) {
    for (const task of scene.task) {
      if (!isObject(task)) continue
      const { kind, value } = task
      if (kind === 'puzzle') {
        tasks.push({ kind, id: value, label: label(kind, value) })
      } else if ((kind === 'interactive' || kind === 'risk') && isObject(value)) {
        for (const key of Object.keys(value)) {
          const id = Number.isSafeInteger(Number(key)) ? Number(key) : key
          tasks.push({ kind, id, label: label(kind, id) })
        }
      }
    }
  }
  return {
    ...(tasks.length ? { tasks } : {}),
    ...(Array.isArray(scene.photoWall) && scene.photoWall.length
      ? { photoWall: scene.photoWall.map((id) => label('photoWall', id)) }
      : {}),
    weather: label('weather', scene.weather),
    photoMode: label('photoMode', scene.photoMode),
    windIntensity: label('windIntensity', scene.windIntensity),
    windDirection: label('windDirection', scene.windDirection)
  }
}
