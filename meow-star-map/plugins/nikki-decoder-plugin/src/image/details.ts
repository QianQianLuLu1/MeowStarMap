import { CODES, WARN, type Warning } from '../contract'
import { convertJson, getBridge, type ParamsBridge } from '../dll'
import { isObject, property, type Document } from '../document'
import { cameraLabels, label, sceneLabels } from '../labels'
import { buildPhoto, parsePhotoJson, type DecodedPhoto } from './photo-parse'
import { readCamera, type CameraData } from './camera'

export interface PhotoProjection {
  photo: DecodedPhoto
  details?: Document
  warnings: Warning[]
}

interface Source {
  document: Document
  camera: CameraData | null
  info: Document | null
  hasCamera: boolean
}

function prepare(
  input: Document,
  decode: (raw: string) => string | null,
  complete: boolean
): Source {
  const scene = property(input, 'SocialPhoto', 'socialPhoto', 'social_photo')
  const info = property(scene, 'PhotoInfo', 'photoInfo', 'photo_info')
  const fields = ['CameraParams', 'cameraParams', 'camera_params']
  const value = property(scene, ...fields) ?? property(input, ...fields)
  const text = typeof value === 'string' ? value : Array.isArray(value) ? JSON.stringify(value) : ''
  const camera = text ? readCamera(text, decode, complete) : null
  if (isObject(scene)) {
    // Only feed the normalized numerical row to the conversion library.
    scene.CameraParams = camera ? JSON.stringify(camera.row) : ''
  }
  return { document: input, camera, hasCamera: Boolean(value), info: isObject(info) ? info : null }
}

function enrich(out: Document, src: Source, basic: DecodedPhoto): void {
  const { camera, info } = src
  if (isObject(out.photography)) {
    const scene = out.photography
    const time = basic.taken
    scene.date = time ? { day: time.day } : null
    scene.time = time ? { hour: time.hour, min: time.minute, sec: time.second } : null
    scene.weather = basic.weather
    if (!basic.location) scene.location = null
    if (out.kind !== 'clock-in') {
      scene.photoMode = basic.photoMode
      scene.windIntensity = basic.windIntensity
      scene.windDirection = basic.windDirection
    }
    out.labels = {
      ...sceneLabels(scene),
      ...(out.kind === 'clock-in' ? { expedition: label('expedition', out.tag) } : {})
    }
  }
  if (isObject(out.nikki) && !info) out.nikki = null
  if (!camera && !isObject(out.camera)) return

  // PhotoInfo 中的镜头数据独立于相机码。只覆盖游戏实际给出的字段，跳过结构体默认值。
  const rich = isObject(out.camera) ? out.camera : {}
  const merged: Document = { ...camera?.params }
  const fromInfo = (key: string) =>
    property(
      info,
      key,
      key.replace(/[A-Z]/g, (s) => '_' + s.toLowerCase()),
      key[0].toUpperCase() + key.slice(1)
    )
  for (const [source, field] of [
    ['cameraFocalLength', 'focalLength'],
    ['apertureSection', 'apertureSection'],
    ['vignetteIntensity', 'vignetteIntensity'],
    ['poseId', 'pose'],
    ['filterId', 'filter'],
    ['lightId', 'light'],
    ['cameraActorRotRoll', 'rotation']
  ]) {
    if (fromInfo(source) != null && rich[field] !== undefined) merged[field] = rich[field]
  }
  if (fromInfo('apertureSection') != null) delete merged.apertureValue
  if (fromInfo('apertureValue') != null) merged.apertureValue = fromInfo('apertureValue')
  const portrait = property(
    src.document,
    'PortraitModeHandler',
    'portraitModeHandler',
    'portrait_mode_handler'
  )
  if (
    Number.isSafeInteger(property(portrait, 'PortraitMode', 'portraitMode', 'portrait_mode')) &&
    rich.portraitMode !== undefined
  )
    merged.portraitMode = rich.portraitMode
  if (
    basic.location &&
    fromInfo('cameraActorLocX') != null &&
    fromInfo('cameraActorLocY') != null &&
    rich.zoom !== undefined
  )
    merged.zoom = rich.zoom
  if (Object.keys(merged).length) {
    merged.labels = cameraLabels(merged)
    out.camera = merged
  } else out.camera = null
  out.cameraVersion = camera?.version ?? 'unknown'
}

export function projectPhoto(
  uid: string,
  text: string,
  decode: (raw: string) => string | null,
  complete: boolean,
  parser: ParamsBridge | null = complete ? getBridge() : null
): PhotoProjection {
  const parsed = parsePhotoJson(text)
  const doc = parsed.json
  const regions = Array.isArray(doc.RegionPictures) ? doc.RegionPictures : null
  const diy =
    Array.isArray(property(doc.Content, 'wearingClothes')) ||
    Array.isArray(property(property(doc.Content, 'Content'), 'wearingClothes'))
  const special = diy || regions !== null
  const source = prepare(doc, decode, complete)
  const camera = source.camera
  const { photo, warnings } = buildPhoto(uid, text, camera?.row ?? null, false, parsed)
  if (diy) photo.format = 'diy'
  if (regions) photo.format = 'collage'
  if (doc.ClockGamePlugin) photo.format = 'clock-in'
  if (!camera && !special) {
    warnings.push(
      source.hasCamera
        ? { code: WARN.partialFields, field: 'cameraParams' }
        : { code: CODES.paramsNotContained }
    )
  }
  if (!complete || !parsed.valid) return { photo, warnings }
  if (camera) warnings.push(...camera.warnings)
  const nested: (Source | null)[] = []
  if (regions) {
    if (regions.length > 128) {
      warnings.push({ code: WARN.partialFields, field: 'regionPictures' })
      return { photo, warnings }
    }
    for (const region of regions) {
      const child = property(region, 'oriCustomData')
      if (!isObject(child)) {
        nested.push(null)
        continue
      }
      const piece = prepare(child, decode, true)
      if (piece.camera) warnings.push(...piece.camera.warnings)
      else if (piece.hasCamera) {
        warnings.push({
          code: WARN.partialFields,
          field: 'regionPictures[' + nested.length + '].cameraParams'
        })
      }
      nested.push(piece)
    }
  }
  const actual = parser ? convertJson<Document>('photo', JSON.stringify(doc), parser) : null
  if (!actual) {
    warnings.push({ code: parser ? WARN.partialFields : CODES.bridgeUnavailable, field: 'details' })
  }
  const details = actual ?? {
    kind: special || doc.ClockGamePlugin ? photo.format : 'nikki-photo',
    labels: sceneLabels({ ...photo }),
    camera: null
  }
  if (Array.isArray(details.partialFields)) {
    for (const field of details.partialFields) {
      if (typeof field === 'string') warnings.push({ code: WARN.partialFields, field })
    }
  }
  enrich(details, source, photo)
  if (Array.isArray(details.regionPictures)) {
    details.labels = { template: label('template', details.templateId) }
    const indices = Array.isArray(details.regionIndices) ? details.regionIndices : null
    details.regionPictures.forEach((region, i) => {
      const child = nested[indices?.[i] ?? i]
      if (child && isObject(region) && isObject(region.oriCustomData)) {
        const basic = buildPhoto(uid, '', child.camera?.row ?? null, false, {
          json: child.document,
          valid: true
        })
        enrich(region.oriCustomData, child, basic.photo)
      }
    })
  }
  return { photo, details, warnings }
}
