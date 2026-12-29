import {converter,interpolatorSplineMonotone} from 'culori'
import {looks} from './looks.js'
import {bands,validCurves,validHsl} from './recipe.js'

// RGB endpoints, contrast and saturation. A preset never mutates manual values.
const recipes = new Map([
  ...looks.map(([id,,...values])=>[id,values]),
  ['film',   [[12, 22, 25], [255, 239, 213], 1.14, 0.87]],
  ['fade',   [[34, 35, 44], [246, 244, 231], 0.96, 0.72]],
  ['noir',   [[10, 10, 10], [246, 246, 246], 1.28, 0]],
  ['sunset', [[21,  5, 15], [255, 224, 179], 1.10, 1.14]],
  ['teal',   [[ 0, 27, 37], [255, 238, 201], 1.21, 1.09]],
  ['sakura', [[37, 15, 30], [255, 237, 247], 1.03, 0.93]],
  ['vivid',  [[ 0,  0,  0], [255, 255, 255], 1.12, 1.28]],
  ['mist',   [[27, 38, 53], [241, 249, 255], 0.92, 0.78]]
])

export function num(value, min, max, fallback = 0) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
}

export function toneSettings(p){
  const power=num(p.presetStrength,0,100,100)/100
  const preset = power?recipes.get(p.preset):null
  let [shadows, highlights, contrast, saturation] = preset ?? [[0, 0, 0], [255, 255, 255], 1, 1]
  if(preset&&power<1){
    shadows=shadows.map(x=>x*power)
    highlights=highlights.map(x=>255+(x-255)*power)
    contrast=1+(contrast-1)*power
    saturation=1+(saturation-1)*power
  }
  const curves=p.curves&&Object.keys(p.curves).length?p.curves:null
  if(curves&&!validCurves(curves))throw Error('曲线控制点无效')
  const exposure = num(p.exposure, -3, 3)
  const temperature = num(p.temperature, -100, 100)
  const strength = num(p.contrast, -100, 100)
  const denoise = num(p.denoise, 0, 100)
  const curve = Boolean(preset || exposure || temperature || strength || curves)
  return {exposure,temperature,denoise,curve,curves,shadows,highlights,contrast:contrast*(1+strength/100),
    saturation:saturation*(1+num(p.saturation,-100,100)/100)}
}

// Both the immediate SVG preview and OpenCV use the same linear-light curve.
export function toneTable({ exposure, temperature, contrast, shadows, highlights, curves }) {
  const linear = converter('lrgb'), encoded = converter('rgb')
  const table = new Uint8Array(256 * 4)
  const master=curveValues(curves?.rgb)
  const lut=['r','g','b'].map(k=>curveValues(curves?.[k]))
  const warmth = 2 ** (temperature / 185)
  for (let i = 0; i < 256; i++) {
    const level = linear({ mode: 'rgb', r: i / 255, g: i / 255, b: i / 255 }).r * 2 ** exposure
    const { r, g, b } = encoded({ mode: 'lrgb', r: level * warmth, g: level, b: level / warmth })
    for (const [j, c] of [r, g, b].entries()) {
      const t = Math.min(1, Math.max(0, (c - 0.5) * contrast + 0.5))
      const pixel=Math.round(shadows[j] * (1 - t) + highlights[j] * t)
      table[i * 4 + j] = lut[j][master[pixel]]
    }
    table[i * 4 + 3] = i
  }
  return table
}

// Sample exactly the same spline for the editor graph, SVG preview and OpenCV LUT.
export function curveValues(points=[[0,0],[255,255]]){
  const smooth=interpolatorSplineMonotone(points.map(p=>p[1]))
  let left=0
  return Uint8Array.from({length:256},(_,i)=>{
    while(i>points[left+1][0])left++
    const a=points[left][0],b=points[left+1][0]
    return Math.round(num(smooth((left+(i-a)/(b-a))/(points.length-1)),0,255))
  })
}
export const hueStops=[0,30,60,120,180,240,275,310]
export function nearestBand(hex){
  const hue=converter('hsl')(hex)?.h
  if(!Number.isFinite(hue))return null
  const distances=hueStops.map(stop=>Math.min(Math.abs(hue-stop),360-Math.abs(hue-stop)))
  return bands[distances.indexOf(Math.min(...distances))]
}
export function hasHsl(hsl){
  if(!hsl)return false
  if(!validHsl(hsl))throw Error('HSL 参数无效')
  return Object.values(hsl).some(v=>v.some(Boolean))
}
// Interpolate circular hue ranges once. This keeps 8K processing allocation-free per pixel.
function hueTable(hsl){
  const lut=new Float32Array(360*3)
  const neutral=[0,0,0]
  for(let i=0;i<bands.length;i++){
    const from=hueStops[i],to=hueStops[i+1]??360
    const a=hsl[bands[i]]||neutral,b=hsl[bands[(i+1)%bands.length]]||neutral
    for(let h=from;h<to;h++){
      const t=(h-from)/(to-from),w=t*t*(3-2*t)
      for(let c=0;c<3;c++)lut[3*h+c]=(a[c]+(b[c]-a[c])*w)/(c?100:360)
    }
  }
  return lut
}
function channel(hue,amp,light){
  const k=hue%12
  return Math.round(255*(light-amp*Math.max(-1,Math.min(k-3,9-k,1))))
}
export function adjustHsl(input,out,settings){
  const lut=hueTable(settings)
  for(let i=0;i<input.length;i+=4){
    const r=input[i],g=input[i+1],b=input[i+2]
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b),delta=hi-lo
    if(!delta||!input[i+3])continue
    let h=(hi===r?(g-b)/delta:hi===g?2+(b-r)/delta:4+(r-g)/delta)/6
    if(h<0)h++
    const offset=(Math.round(h*360)%360)*3
    const hue=lut[offset],sat=lut[offset+1],light=lut[offset+2]
    if(!hue&&!sat&&!light)continue
    const sum=hi+lo
    const s=delta/Math.min(sum,510-sum)
    const l=sum/510
    const newL=l+light*(light<0?l:1-l)*Math.min(1,s*5)
    const newS=s+sat*(sat<0?s:1-s)*Math.min(1,s*5)
    const a=newS*Math.min(newL,1-newL)
    const k=((h+hue+1)%1)*12
    out[i]=channel(k,a,newL);out[i+1]=channel(k+8,a,newL);out[i+2]=channel(k+4,a,newL)
  }
  return out
}
