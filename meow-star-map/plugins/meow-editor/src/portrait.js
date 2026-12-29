import {toSource,toView} from './mask.js'

export const portraitParts={skin:'肤质',eye:'眼部',lip:'唇部'}
export const portraitControls={
  skin:[['soften','自然磨皮'],['detail','保留细节'],['even','均匀肤色'],['brighten','美白提亮'],['blush','红润'],['warmth','冷暖',-100]],
  eye:[['brighten','眼部提亮'],['clarity','眼神增强'],['size','微调大小',-100]],
  lip:[['tint','唇色强度'],['saturation','唇色饱和度',-100],['brighten','明亮度',-100],['size','微调大小',-100]]
}
function project(p,{x,y,w,h},map){
  const a=map(p,x,y),b=map(p,x+w,y+h)
  return {x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),w:Math.abs(a[0]-b[0]),h:Math.abs(a[1]-b[1])}
}
export const portraitView=(p,box)=>project(p,box,toView)
export const portraitSource=(p,box)=>project(p,box,toSource)
const fields=['id','page','part','x','y','w','h','hidden','color']
export function validPortraits(layers){
  const ids=new Set()
  return Array.isArray(layers)&&layers.length<=32&&layers.every(layer=>{
    if(!layer||!Object.hasOwn(portraitParts,layer.part)||typeof layer.id!=='string'||!layer.id||layer.id.length>80||ids.has(layer.id))return false
    ids.add(layer.id)
    const {x,y,w,h,page,hidden=false,color='#b04455'}=layer
    if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||x+w>1.000001||y+h>1.000001||
      !Number.isSafeInteger(page)||page<0||page>100000||typeof hidden!=='boolean'||typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))return false
    return Object.entries(layer).every(([k,v])=>fields.includes(k)||portraitControls[layer.part].some(
      ([key,,min=0])=>key===k&&Number.isFinite(v)&&v>=min&&v<=100))
  })
}
