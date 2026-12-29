import {lighting} from '../auto.js'
import { createRequire } from 'node:module'
import sharp from 'sharp'
import {imageInput} from './inspect.mjs'
import { formatHex } from 'culori'
import {toneTable} from '../tone.js'

const load = createRequire(import.meta.url)
let ready

// The OpenCV.js build is itself a thenable. Resolve a wrapper to avoid
// recursively assimilating the same module as a promise.
function openCV() {
  return ready ??= new Promise((resolve, reject) => {
    const cv = load('./vendor/opencv.cjs')
    if (typeof cv.then === 'function') cv.then(api => resolve({ cv: api }), reject)
    else if (cv.Mat) resolve({ cv })
    else cv.onRuntimeInitialized = () => resolve({ cv })
  })
}

// Emscripten Mat/MatVector objects own WASM allocations, even for .get(i).
function scoped(cv, fn) {
  const objects = []
  const keep = obj => { objects.push(obj); return obj }
  const mat = (...args) => keep(new cv.Mat(...args))
  const pixels = (bytes, w, h) => {
    const rgba = mat(h, w, cv.CV_8UC4)
    rgba.data.set(bytes)
    return rgba
  }
  try {
    return fn({ keep, mat, pixels })
  } catch (err) {
    if (typeof err === 'number') throw new Error('OpenCV 处理失败，错误码 ' + err)
    throw err
  } finally {
    for (let i = objects.length - 1; i >= 0; i--) objects[i].delete()
  }
}

async function sample(input, edge) {
  return input.autoOrient().resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
}

function alphaMask(cv, scope, rgba) {
  const channels = scope.keep(new cv.MatVector())
  cv.split(rgba, channels)
  const mask = scope.keep(channels.get(3))
  cv.threshold(mask, mask, 12, 255, cv.THRESH_BINARY)
  return mask
}

export async function analyzeImage({ path, page }) {
  const { cv } = await openCV()
  const { data, info } = await sample(await imageInput(path,page), 1024)
  const metrics = scoped(cv, scope => {
    const { keep, mat, pixels } = scope
    const src = pixels(data, info.width, info.height)
    const gray = mat(), lap = mat(), mean = mat(), stddev = mat(), hist = mat()
    const mask = alphaMask(cv, scope, src)
    const n = cv.countNonZero(mask)
    if (!n) throw new Error('图片没有可分析的可见像素')
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    const brightness = cv.mean(gray, mask)[0]
    cv.Laplacian(gray, lap, cv.CV_32F)
    cv.meanStdDev(lap, mean, stddev, mask)
    const sharpness = stddev.data64F[0] ** 2
    const planes = keep(new cv.MatVector())
    planes.push_back(gray)
    cv.calcHist(planes, [0], mask, hist, [256], [0, 256])
    const histogram = Array.from(hist.data32F)
    const sum = (a, b) => histogram.slice(a, b).reduce((s, v) => s + v, 0)
    const darkRatio = sum(0, 24) / n
    const brightRatio = sum(240, 256) / n
    const flags = []
    if (sharpness < 60) flags.push('模糊')
    if (brightness < 48 || darkRatio > 0.55) flags.push('暗光')
    if (brightness > 225 || brightRatio > 0.4) flags.push('过曝')
    return { brightness, sharpness, histogram, darkRatio, brightRatio, flags }
  })
  const small = await sample(sharp(data, { raw: info }), 140)
  return { ...metrics, auto:lighting(metrics,small.data),colors: clusterColors(cv, small, 5) }
}

export async function palette({ path, count = 5, page }) {
  const { cv } = await openCV()
  return clusterColors(cv, await sample(await imageInput(path,page), 140), count)
}

// Cluster in perceptual Lab, not in gamma-encoded RGB. Ignore transparent
// pixels and order the distinct colours by area rather than cluster number.
function clusterColors(cv, { data }, count) {
  return scoped(cv, ({ mat }) => {
    const rgb = Buffer.allocUnsafe(data.length / 4 * 3)
    let n = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 13) continue
      rgb[n++] = data[i]; rgb[n++] = data[i + 1]; rgb[n++] = data[i + 2]
    }
    if (!n) return []
    const size = n / 3
    const k = Math.min(size, 10, Math.max(1, Math.round(Number(count)) || 1))
    if (size === 1) return ['#' + rgb.subarray(0, 3).toString('hex')]
    const input = mat(size, 1, cv.CV_8UC3)
    input.data.set(rgb.subarray(0, n))
    const lab = mat(), floating = mat(), samples = mat(size, 3, cv.CV_32F)
    input.convertTo(floating, cv.CV_32F, 1 / 255)
    cv.cvtColor(floating, lab, cv.COLOR_RGB2Lab)
    samples.data32F.set(lab.data32F)
    const labels = mat(), centers = mat()
    cv.setRNGSeed(42)
    cv.kmeans(samples, k, labels,
      new cv.TermCriteria(cv.TermCriteria_EPS | cv.TermCriteria_MAX_ITER, 28, 0.15),
      3, cv.KMEANS_PP_CENTERS, centers)
    const labs = mat(k, 1, cv.CV_32FC3), colors = mat()
    labs.data32F.set(centers.data32F)
    cv.cvtColor(labs, colors, cv.COLOR_Lab2RGB)
    const weights = Array(k).fill(0)
    for (const label of labels.data32S) weights[label]++
    const distinct = new Map()
    for (let i = 0; i < k; i++) {
      const [r, g, b] = colors.data32F.subarray(i * 3, i * 3 + 3)
      const hex = formatHex({ mode: 'rgb', r, g, b })
      distinct.set(hex, (distinct.get(hex) ?? 0) + weights[i])
    }
    return [...distinct].sort((a, b) => b[1] - a[1]).map(([hex]) => hex)
  })
}

function rgbLab(cv, scope, rgba) {
  const rgb = scope.mat(), floating = scope.mat(), lab = scope.mat()
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB)
  rgb.convertTo(floating, cv.CV_32F, 1 / 255)
  cv.cvtColor(floating, lab, cv.COLOR_RGB2Lab)
  return lab
}

function statistics(cv, { data, info }) {
  return scoped(cv, scope => {
    const rgba = scope.pixels(data, info.width, info.height)
    const lab = rgbLab(cv, scope, rgba)
    const mask = alphaMask(cv, scope, rgba)
    if (!cv.countNonZero(mask)) throw new Error('仿色需要可见的色彩样本')
    const mean = scope.mat(), dev = scope.mat()
    cv.meanStdDev(lab, mean, dev, mask)
    return { mean: Array.from(mean.data64F), dev: Array.from(dev.data64F) }
  })
}

export async function toneAdjust(data, raw, options, preview = false) {
  const table = options.curve ? toneTable(options) : null
  const out = Buffer.allocUnsafe(data.length)
  // At preview size the same per-channel LUT fits a single pass. Avoid
  // booting OpenCV or copying the full frame to WASM just to index a table.
  if (preview && table && !options.denoise) {
    for (let i = 0; i < data.length; i += 4) {
      out[i] = table[data[i] * 4]
      out[i + 1] = table[data[i + 1] * 4 + 1]
      out[i + 2] = table[data[i + 2] * 4 + 2]
      out[i + 3] = data[i + 3]
    }
    return out
  }
  const { cv } = await openCV()
  const { width, height } = raw
  const stride = width * 4
  const rows = Math.max(1, Math.floor(900000 / width))
  const radius = options.denoise ? Math.ceil(options.denoise / 25) : 0
  for (let top = 0; top < height; top += rows) {
    const start = Math.max(0, top - radius), end = Math.min(height, top + rows + radius)
    scoped(cv, ({ mat, pixels }) => {
      const src = pixels(data.subarray(start * stride, end * stride), width, end - start)
      if (radius) {
        const rgb = mat(), filtered = mat()
        cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB)
        cv.bilateralFilter(rgb, filtered, radius * 2 + 1, 5 + options.denoise * 0.68, radius)
        const colors = filtered.data, output = src.data
        for (let i = 0, j = 0; i < output.length; i += 4, j += 3) {
          output[i] = colors[j]; output[i + 1] = colors[j + 1]; output[i + 2] = colors[j + 2]
        }
      }
      if (table) {
        const lut = mat(1, 256, cv.CV_8UC4)
        lut.data.set(table)
        cv.LUT(src, lut, src)
      }
      const offset = (top - start) * stride
      out.set(src.data.subarray(offset, offset + Math.min(rows, height - top) * stride), top * stride)
    })
  }
  return out
}

// Reinhard colour transfer. Compute global Lab moments from the sample, then
// apply the same affine transfer in strips so 8K images fit OpenCV.js memory.
export async function transferColor(data, raw, referencePath, targetColors, amount, options={}) {
  const { cv } = await openCV()
  let target
  if (referencePath) target = await sample(await imageInput(referencePath), 360)
  else {
    const valid = Array.isArray(targetColors)
      ? targetColors.slice(0, 10).filter(c => /^#[\da-f]{6}$/i.test(c)) : []
    if (!valid.length) return data
    target = {
      data: Buffer.from(valid.map(c => c.slice(1) + 'ff').join(''), 'hex'),
      info: { width: valid.length, height: 1 }
    }
  }
  const dst = statistics(cv, target)
  const src = statistics(cv, await sample(sharp(data, { raw }), 360))
  const output = Buffer.from(data)
  const rows = Math.max(1, Math.floor(450000 / raw.width))
  const step = raw.width * 4
  for (let top = 0; top < raw.height; top += rows) {
    scoped(cv, scope => {
      const { keep, mat, pixels } = scope
      const h = Math.min(raw.height - top, rows)
      const rgba = pixels(data.subarray(top * step, (top + h) * step), raw.width, h)
      const lab = rgbLab(cv, scope, rgba)
      const planes = keep(new cv.MatVector()), corrected = keep(new cv.MatVector())
      cv.split(lab, planes)
      for (let i = 0; i < 3; i++) {
        const channel = keep(planes.get(i)), result = mat()
        const spread = dst.dev[i] < 0.5 ? 1 : dst.dev[i] / Math.max(1, src.dev[i])
        const strength = amount * (i === 0 ? (options.matchLight?0:0.65) : 1)
        const gain = 1 + (Math.min(2.5, Math.max(0.4, spread)) - 1) * strength
        const bias = (dst.mean[i] - src.mean[i]) * strength + (1 - gain) * src.mean[i]
        channel.convertTo(result, cv.CV_32F, gain, bias)
        corrected.push_back(result)
      }
      cv.merge(corrected, lab)
      const rgb = mat()
      cv.cvtColor(lab, rgb, cv.COLOR_Lab2RGB)
      rgb.convertTo(rgba, cv.CV_8U, 255)
      const bytes = rgba.data
      for (let j = 0, k = top * step; j < bytes.length; j += 3, k += 4) {
        let keep=0
        if(options.matchSkin){
          const r=data[k],g=data[k+1],b=data[k+2]
          // Taper protection at the boundaries of the skin-colour locus in YCbCr.
          const cb=-.169*r-.331*g+.5*b+128,cr=.5*r-.419*g-.081*b+128
          const d=Math.hypot((cb-104)/33,(cr-154)/27)
          keep=.86*Math.min(1,Math.max(0,(1.2-d)*2.6))*Math.min(1,Math.max(0,(r-b)/24))
        }
        for(let c=0;c<3;c++)output[k+c]=Math.round(bytes[j+c]*(1-keep)+data[k+c]*keep)
      }
    })
  }
  return output
}

// The user polygon defines both seeds. Watershed can adjust only the narrow
// band between the definitely-inside and definitely-outside regions.
export async function refineSubject(data, raw, points) {
  const { cv } = await openCV()
  const sampled = await sample(sharp(data, { raw }), 2000)
  const { width: w, height: h } = sampled.info
  if (Math.min(w, h) < 24) return points
  return scoped(cv, ({ keep, mat, pixels }) => {
    const src = pixels(sampled.data, w, h), bgr = mat()
    cv.cvtColor(src, bgr, cv.COLOR_RGBA2BGR)
    const poly = keep(new cv.MatVector()), shape = mat(points.length, 1, cv.CV_32SC2)
    shape.data32S.set(points.flatMap(p => [Math.round(p.x * (w - 1)), Math.round(p.y * (h - 1))]))
    poly.push_back(shape)
    const base = keep(cv.Mat.zeros(h, w, cv.CV_8U))
    cv.fillPoly(base, poly, new cv.Scalar(255))
    const radius = Math.max(2, Math.round(Math.min(w, h) * 0.02))
    const kernel = keep(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(radius * 2 + 1, radius * 2 + 1)))
    const inner = mat(), outer = mat()
    cv.erode(base, inner, kernel)
    cv.dilate(base, outer, kernel)
    if (!cv.countNonZero(inner) || cv.countNonZero(outer) === w * h) return points
    const markers = mat(h, w, cv.CV_32S)
    const labels = markers.data32S, ins = inner.data, outs = outer.data
    for (let i = 0; i < labels.length; i++) labels[i] = ins[i] ? 2 : outs[i] ? 0 : 1
    cv.watershed(bgr, markers)
    const pixels8 = mat()
    markers.convertTo(pixels8, cv.CV_8U)
    cv.threshold(pixels8, pixels8, 1, 255, cv.THRESH_BINARY)
    const contours = keep(new cv.MatVector()), hierarchy = mat()
    cv.findContours(pixels8, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    let best, area = 0
    for (let i = 0; i < contours.size(); i++) {
      const contour = keep(contours.get(i))
      const a = cv.contourArea(contour)
      if (a > area) { area = a; best = contour }
    }
    if (!best || area < cv.countNonZero(base) * 0.45) return points
    const pts = simplify(cv,mat(),best,w,h)
    return pts.length >= 3 ? pts : points
  })
}

export async function maskOutline(bytes,w,h){
  const {cv}=await openCV()
  return scoped(cv,({keep,mat})=>{
    const gray=mat(h,w,cv.CV_8U),mask=mat(),hierarchy=mat(),contours=keep(new cv.MatVector())
    gray.data.set(bytes)
    cv.threshold(gray,mask,127,255,cv.THRESH_BINARY)
    cv.findContours(mask,contours,hierarchy,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)
    let best,area=4
    for(let i=0;i<contours.size();i++){
      const shape=keep(contours.get(i)),size=cv.contourArea(shape)
      if(size>area){best=shape;area=size}
    }
    return best?simplify(cv,mat(),best,w,h):[]
  })
}
function simplify(cv,approx,shape,w,h){
  for(let tolerance=.9;tolerance<=64;tolerance*=1.4){
    cv.approxPolyDP(shape,approx,tolerance,true)
    if(approx.rows<=150)break
  }
  return Array.from({length:approx.rows},(_,i)=>({x:approx.data32S[2*i]/w,y:approx.data32S[2*i+1]/h}))
}
