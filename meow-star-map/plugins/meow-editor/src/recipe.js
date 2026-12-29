import {looks} from './looks.js'
import {defaultCaptionFields} from './game.js'

export const presets = [
  ['none', '原色', '#85918a', '#b9c3c3'], ['film', '胶片', '#3b7164', '#d8aa78'],
  ['fade', '褪色', '#868ca1', '#e6dacb'], ['noir', '银盐', '#34383f', '#dedede'],
  ['sunset', '落日', '#b45d49', '#ffdc91'], ['teal', '青橙', '#168c95', '#e8a066'],
  ['sakura', '樱花', '#c57c90', '#f5e2db'], ['vivid', '鲜明', '#176789', '#f5934a'],
  ['mist', '薄雾', '#9ab2ab', '#e2e3ed'],
  ...looks.map(([id,name,a,b])=>[id,name,'rgb('+a+')','rgb('+b+')'])
]
const defaults = {
  params: {
    exposure: 0, contrast: 0, saturation: 0, temperature: 0, sharpen: 0, denoise: 0,
    rotate: 0, flipX: false, flipY: false, maxEdge: 0, preset: 'none',
    match: 0, targetColors: [], protect: [], subject: [], cutout:false, matte:null, page:0,
    outline: 0, outlineColor: '#ffffff', breakout: false, frame: 'none', frameWidth: 6,
    frameColor: '#ffffff', watermark: '', caption: '', watermarkPosition: 'br',
    watermarkColor: '#ffffff', watermarkSize: 4, watermarkOpacity: 85
  },
  referenceId: null, format: 'jpeg', quality: 92,
  video: { height: 0, crf: 23, audio: true }
}
const png = { ...defaults, format: 'png' }
const webp = { ...defaults, format: 'webp' }
export function startingRecipe(file) {
  const ext = (file.fileExt || file.fileName.split('.').pop() || '').replace(/^\./, '').toLowerCase()
  return ext === 'png' ? png : ext === 'webp' ? webp : defaults
}

export const bands=['red','orange','yellow','green','cyan','blue','purple','magenta']
export const channels=['rgb','r','g','b']
export const groups=[
  ['tone','基础调色',['exposure','contrast','temperature','saturation']],
  ['detail','画质调整',['denoise','sharpen']],
  ['filter','滤镜',['preset','presetStrength']],
  ['hsl','HSL',['hsl']], ['curves','曲线',['curves']],
  ['match','参考仿色',['match','targetColors','matchLight','matchSkin']],
  ['geometry','裁切与方向',['crop','rotate','flipX','flipY']],
  ['frame','边框与信息卡',['frame','frameWidth','frameColor','frameOptions','captionFields','outline','outlineColor','breakout']],
  ['watermark','水印',['watermark','watermarkColor','watermarkPosition','watermarkOpacity','watermarkSize','markX','markY','markFont']],
  ['output','输出规格',['maxEdge','output']]
]
export const toneGroups=['tone','filter','detail','hsl','curves']
const styles={tone:toneGroups,frame:['frame','watermark']}
export function syncRecipe(from,to,keys,caption){
  const params={...to.params}
  const result={...to,params}
  for(const [id,,fields] of groups){
    if(!keys.includes(id))continue
    for(const field of fields){
      if(from.params[field]===undefined)delete params[field]
      else params[field]=structuredClone(from.params[field])
    }
    if(id==='output'){result.format=from.format;result.quality=from.quality}
    if(id==='match')result.referenceId=from.referenceId??null
    if(id==='frame'){
      if(params.frame!=='none'||params.breakout)params.cutout=false
      if(!params.subject?.length)params.breakout=false
      if(caption!==undefined&&!to.params.caption)params.caption=caption
    }
  }
  return result
}
export function makeStyle(kind,name,recipe){
  const params={}
  for(const [id,,fields] of groups)if(styles[kind].includes(id))for(const k of fields){
    if(recipe.params[k]!==undefined)params[k]=recipe.params[k]
  }
  if(kind==='frame'&&params.frame==='card'&&!params.captionFields)params.captionFields=defaultCaptionFields
  return parseStyle({type:'meow.style',kind,v:1,params,name},kind)
}
const between=(n,lo,hi)=>Number.isFinite(n)&&n>=lo&&n<=hi
const record=o=>o&&typeof o==='object'&&!Array.isArray(o)
export const hexColor=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)
export function validHsl(h){
  return record(h)&&Object.entries(h).every(([k,a])=>bands.includes(k)&&Array.isArray(a)&&a.length===3&&a.every((n,i)=>i?between(n,-100,100):between(n,-180,180)))
}
export function validCurves(c){
  return record(c)&&Object.entries(c).every(([k,points])=>channels.includes(k)&&Array.isArray(points)&&points.length>=2&&points.length<=32&&
    points.every((p,i)=>Array.isArray(p)&&p.length===2&&p.every(n=>between(n,0,255))&&(i?p[0]>points[i-1][0]:p[0]===0))&&points.at(-1)[0]===255)
}
export function validFrame(o){
  return record(o)&&Object.entries(o).every(([k,v])=>{
    if(['top','bottom','left','right'].includes(k))return between(v,0,40)
    if(['shadow','radius'].includes(k))return between(v,0,30)
    if(k==='gradient')return typeof v==='boolean'
    if(k==='endColor')return hexColor(v)
    if(k==='align')return ['left','center','right'].includes(v)
    if(k==='fontSize')return between(v,1,8)
    return false
  })
}
const ranges={exposure:[-3,3],sharpen:[0,100],denoise:[0,100],presetStrength:[0,100],frameWidth:[0,30],outline:[0,30],
  watermarkSize:[1,12],watermarkOpacity:[0,100],markX:[0,1],markY:[0,1]}
const checks={
  hsl:validHsl,curves:validCurves,frameOptions:validFrame,preset:s=>presets.some(p=>p[0]===s),
  frame:s=>['solid','glass','none','card'].includes(s),breakout:v=>typeof v==='boolean',
  watermark:s=>typeof s==='string'&&s.length<=100,markFont:s=>typeof s==='string'&&s.length<=80,
  captionFields:s=>Array.isArray(s)&&s.length<=7&&s.every(k=>['date','place','camera','device','weather','filter','light'].includes(k)),
  frameColor:hexColor,outlineColor:hexColor,watermarkColor:hexColor,watermarkPosition:s=>['tl','tr','bl','br','center'].includes(s)
}
const styleFields=Object.fromEntries(Object.entries(styles).map(([kind,keys])=>
  [kind,new Set(groups.filter(g=>keys.includes(g[0])).flatMap(g=>g[2]))]))
export function validStyleField(k,v){
  if(!styleFields.tone.has(k)&&!styleFields.frame.has(k))return false
  return checks[k]?checks[k](v):between(v,...(ranges[k]||[-100,100]))
}
export function parseStyle(data,kind){
  const fail=()=>{throw Error('预设或边框模板格式无效，请检查文件类型和版本')}
  if(!Object.hasOwn(styles,kind)||data?.type!=='meow.style'||data?.kind!==kind||data.v!==1||!record(data.params)||
    typeof data.name!=='string'||!data.name.trim()||data.name.length>48)fail()
  const fields=styleFields[kind]
  if(!Object.keys(data.params).length)fail()
  for(const [k,v] of Object.entries(data.params)){
    if(!fields.has(k)||!validStyleField(k,v))fail()
  }
  return {type:'meow.style',kind,v:1,name:data.name.trim(),params:structuredClone(data.params)}
}
export function applyStyle(to,item,strength=100,caption){
  const p={...defaults.params,...item.params}
  if(item.kind==='tone'){
    const n=Math.min(100,Math.max(0,strength))/100
    for(const key of ['exposure','contrast','saturation','temperature','denoise','sharpen'])p[key]=Math.round(p[key]*n*100)/100
    p.presetStrength=(p.presetStrength??100)*n
    if(p.hsl)p.hsl=Object.fromEntries(Object.entries(p.hsl).map(([k,a])=>[k,a.map(v=>Math.round(v*n))]))
    if(p.curves)p.curves=Object.fromEntries(Object.entries(p.curves).map(([k,a])=>[k,a.map(([x,y])=>[x,Math.round(x+(y-x)*n)])]))
  }
  return syncRecipe({params:p},to,styles[item.kind],caption)
}
