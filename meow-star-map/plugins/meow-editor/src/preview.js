import {bloomStrength} from './looks.js'
import {hasHsl} from './tone.js'
// A neutral tone source contains the exact crop and display axes. Page zero
// and an omitted page are the same request, including for old drafts.
export function geometryParams({page=0,crop,rotate,flipX,flipY,maxEdge}={}){
  return {page,crop,rotate:rotate||0,flipX:!!flipX,flipY:!!flipY,maxEdge:maxEdge||0}
}

// A pending change to an adjustment or a mask does not change pointer coordinates.
// Framed and comparison views cannot be used as a source-coordinate drawing surface.
export function maskGeometry(request){
  const p=request?.params
  return p&&!p.output&&p.frame==='none'&&!p.breakout?JSON.stringify([request.id,geometryParams(p)]):null
}

export function previewRequest(id,recipe,tool){
  const {params,format,quality,referenceId}=recipe
  if(tool==='original')return {id,params:{page:params.page},format:'png'}
  if(tool==='crop')return {id,params:{page:params.page},format:'webp',quality:95}
  const mask=['subject','protect','faces','local','heal','portrait'].includes(tool)
  return {id,format,quality,referenceId,params:mask
    ? {...params,...(params.output?{output:null}:{}),frame:'none',outline:0,breakout:false,watermark:'',caption:'',subject:[],protect:[],cutout:false,matte:null}
    : params}
}

// Only global adjustments can be applied to an undecorated photo. Never apply
// a filter to previously graded pixels, lettering, a border or a protected area.
export function toneSource({params:p,format,quality}){
  if(p.effects?.length||p.portraits?.length||p.output||bloomStrength(p)||hasHsl(p.hsl)||p.local?.length||p.erasures?.length||p.match||p.protect?.length>=3||(p.frame&&p.frame!=='none')||p.watermark||
    (p.subject?.length>=3&&(p.cutout||p.breakout||p.outline)))return null
  return JSON.stringify([geometryParams(p),format,quality])
}
