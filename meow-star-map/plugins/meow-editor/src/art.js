// Only these built-in IDs are allowed in shared templates. Neither a local
// file path nor a URL is ever used to resolve decorative artwork.
export const artDefaults={gameText:{},tileMode:'whole'}
export const artMarkFields=['asset','locked','blend']
export const blends=[['source-over','正常'],['multiply','正片叠底'],['screen','滤色'],['overlay','叠加'],['soft-light','柔光']]
export const decorations=[
  ['stars','星光','sticker','#ffe69a'],['blossom','花瓣','sticker','#ffafca'],
  ['bow','蝴蝶结','sticker','#ed7190'],['film','胶片','sticker','#302931'],
  ['moon','弯月','sticker','#ffe1a3'],['heart','心形','sticker','#ff7190'],
  ['bokeh','光斑','light','#ffda9f'],['glow','柔光晕','light','#ffc9a7'],
  ['flare','十字星芒','light','#dce9ff'],['prism','虹彩','light','#a2d8ff'],
  ['rays','斜阳','light','#fff0b0'],['halo','光环','light','#ffd2ee']
].map(([id,name,kind,color])=>({id,name,kind,color}))
export const gameTemplates=[
  ['lookBook','衣橱画册','套装展示卡',1],['lookPair','双面穿搭','套装展示卡',2],['lookDetail','细节图鉴','套装展示卡',3],
  ['heroNight','星夜剪影','角色海报',1],['heroSun','日光来信','角色海报',1],['heroDuet','双生序曲','角色海报',2],
  ['editCover','时尚封面','时尚杂志',1],['editSpread','人物专访','时尚杂志',2],['editColumn','秀场特辑','时尚杂志',3],
  ['gridClear','无缝拼贴','九宫格',9],['gridFilm','胶片印样','九宫格',9],['gridPaper','相纸画廊','九宫格',9]
].map(([id,name,group,slots])=>({id,name,group,slots}))
export const gameTemplate=id=>gameTemplates.find(t=>t.id===id)
export function validArt(p){
  const game=gameTemplate(p.card)
  if(game&&p.kind!=='photo')return false
  if(p.tileMode!==undefined&&p.tileMode!=='whole'&&!(p.kind==='photo'&&p.tileMode==='tiles'))return false
  if(p.gameText!==undefined){
    const o=p.gameText
    if(!o||typeof o!=='object'||Array.isArray(o)||Object.entries(o).some(([k,v])=>
      p.kind!=='photo'||!['title','subtitle','date','place'].includes(k)||typeof v!=='string'||v.length>64))return false
  }
  return Array.isArray(p.marks)&&p.marks.every(m=>{
    if(!m||typeof m!=='object')return false
    if(p.kind!=='photo'&&artMarkFields.some(k=>m[k]!==undefined))return false
    if(m.locked!==undefined&&typeof m.locked!=='boolean')return false
    if(m.blend!==undefined&&!blends.some(([key])=>m.blend===key))return false
    if(['text','image'].includes(m.kind))return m.asset===undefined
    return p.kind==='photo'&&m.imageId===null&&decorations.some(d=>d.kind===m.kind&&d.id===m.asset)
  })
}

// Boundaries must be computed on the exact grid used for tile extraction.
export function photoEdge(p,limit=Infinity){
  const tiles=p.tileMode==='tiles'
  const requested=!tiles&&p.output?Math.max(p.output.width,p.output.height):p.edge
  const edge=Math.min(requested,limit)
  return tiles&&gameTemplate(p.card)?.slots===9?3*Math.floor(edge/3):edge
}
export function tileBoxes(width,height){
  const size=Math.floor(Math.min(width,height)/3)
  if(!Number.isSafeInteger(size)||size<1)throw Error('画面过窄，请先调整画布比例或长边')
  const x=Math.floor((width-3*size)/2),y=Math.floor((height-3*size)/2)
  return Array.from({length:9},(_,i)=>({x:x+(i%3)*size,y:y+Math.floor(i/3)*size,size}))
}
// Snap in screen-space so that precision stays constant over different zooms.
export function snapPoint(point,width,height,targets=[],threshold=5){
  const snap=(value,extent,axis)=>{
    const lines=[extent/2,...targets.map(t=>t[axis]*extent)]
    const near=lines.reduce((a,b)=>Math.abs(value-a)<=Math.abs(value-b)?a:b)
    const hit=Math.abs(near-value)<=threshold
    return {value:Math.max(0,Math.min(extent,hit?near:value)),line:hit?near:null}
  }
  const x=snap(point.x,width,'x'),y=snap(point.y,height,'y')
  return {x:x.value,y:y.value,vertical:x.line,horizontal:y.line}
}
