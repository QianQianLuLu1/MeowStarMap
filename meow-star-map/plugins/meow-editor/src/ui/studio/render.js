import {effectCanvas} from './effectCanvas.js'
import {Group} from 'konva/lib/Group'
import {Text} from 'konva/lib/shapes/Text'
import {Image as ImageNode} from 'konva/lib/shapes/Image'
import {drawCover,formatDate} from './shared.ts'
import {buildCardData,renderCard} from './infocard.ts'
import {TEMPLATES,renderTemplateCard} from './templates.ts'
import {geometry,outputSize} from './geometry.js'
import {gameTemplate,tileBoxes} from '../../art.js'
import {gameGeometry,finishGameCard,captionData} from './gameCards.js'
import {decoration} from './decoration.js'

export function paper(width,height,color){
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const ctx=canvas.getContext('2d')
  if(!ctx)throw Error('画布不可用，请缩小尺寸')
  ctx.imageSmoothingQuality='high'
  if(color){ctx.fillStyle=color;ctx.fillRect(0,0,width,height)}
  return ctx
}
// Template renderers use scaled page coordinates. Subsequent layers are already
// expressed in final output pixels, including when writing a JPEG background.
function inPixels(canvas,paint){
  const ctx=canvas.getContext('2d')
  ctx.save()
  try{
    ctx.resetTransform()
    ctx.globalCompositeOperation='source-over'
    ctx.globalAlpha=1
    ctx.shadowColor='transparent'
    ctx.filter='none'
    paint(ctx)
  }finally{ctx.restore()}
}
export function encodeCanvas(canvas,format='png',quality=95){
  return new Promise((resolve,reject)=>{
    if(format==='jpeg')inPixels(canvas,ctx=>{
      ctx.globalCompositeOperation='destination-over';ctx.fillStyle='white'
      ctx.fillRect(0,0,canvas.width,canvas.height)
    })
    canvas.toBlob(blob=>blob?.size&&blob.type==='image/'+format?resolve(blob):reject(Error('无法编码作品，请缩小尺寸')),'image/'+format,quality/100)
  })
}
export function checkMedia(file){
  if(!file||file.isCorrupted||file.isMissing||file.deleted||file.isDeleted)throw Error('素材不可用，请移除或换一张')
  return file
}
export async function sourceRecipe(api,file,edits,signal){
  checkMedia(file)
  signal.throwIfAborted()
  if(!edits)return {}
  const {value,changed}=await api.state.readDraft(file.id)
  signal.throwIfAborted()
  if(changed)throw Error('原件已变化，请先在编辑页核对草稿，或关闭「使用编辑草稿」')
  const recipe=value?.now||{}
  // The project canvas owns its final dimensions. Source crops, masks and
  // colour adjustments still come from the editor's non-destructive draft.
  return recipe.params?.output?{...recipe,params:{...recipe.params,output:null}}:recipe
}
export async function loadPhoto(api,files,p,signal,progress){
  const images=[],recipes=[]
  const edge=files.length>12?400:files.length>4?640:1100
  for(const [i,file] of files.entries()){
    progress?.(i,files.length)
    const recipe=await sourceRecipe(api,file,p.edits,signal)
    recipes.push(recipe)
    images.push(await api.picture(file.id,recipe,edge,signal))
  }
  const sizes=images.map(img=>({width:img.naturalWidth,height:img.naturalHeight}))
  const details=await api.details(files[0])
  signal.throwIfAborted()
  return {images,sizes,recipes,details}
}
function drawCell(ctx,cell,radius,image,a){
  const {x,y,w,h}=cell
  drawCover(ctx,image,x,y,w,h,Math.min(w/2,h/2,radius),a)
}
function photoLayer(p,sizes,edge){
  const game=gameTemplate(p.card)
  if(game){
    if(sizes.length!==game.slots)throw Error('「'+game.name+'」需要 '+game.slots+' 张照片')
    const grid=gameGeometry(game.id,edge)
    const ctx=paper(grid.width,grid.height,grid.background)
    return {
      grid,
      draw:(i,image)=>drawCell(ctx,grid.cells[i],grid.radius,image,p.adjustments[i]),
      finish(files,details){
        finishGameCard(ctx,game.id,grid,captionData(files[0],details,p.gameText))
        return {canvas:ctx.canvas,cells:grid.cells}
      }
    }
  }
  const template=TEMPLATES.find(t=>t.id===p.card)
  if(template?.slots&&template.slots!==sizes.length)throw Error('「'+template.name+'」需要 '+template.slots+' 张照片')
  const grid=geometry(sizes,p,edge)
  const ctx=paper(grid.width,grid.height,p.transparent?null:p.background)
  const parts=[]
  function draw(i,image){
    const a=p.adjustments[i]
    if(template?.slots){
      const {width,height}=outputSize(sizes[i].width/sizes[i].height,Math.min(edge,3072))
      const part=paper(width,height)
      drawCover(part,image,0,0,width,height,0,a)
      parts.push(part.canvas)
    }else drawCell(ctx,grid.cells[i],grid.radius,image,a)
  }
  function finish(files,details){
    if(template)return {canvas:renderTemplateCard(template.slots?parts:[ctx.canvas],files,template,edge),cells:[]}
    if(['frame','watermark','filmCard'].includes(p.card)){
      const data=buildCardData(files[0],details.exif,details.photo,Object.fromEntries(p.fields.map(f=>[f,true])))
      return {canvas:renderCard(ctx.canvas,files[0],data,p.card==='filmCard'?'polaroid':p.card,p.theme,edge),cells:[]}
    }
    return {canvas:ctx.canvas,cells:grid.cells}
  }
  return {grid,draw,finish,template}
}
export function photoPreview(p,files,source,edge){
  const layer=photoLayer(p,source.sizes,edge)
  source.images.forEach((image,i)=>layer.draw(i,image))
  const view=layer.finish(files,source.details)
  effectCanvas(view.canvas,p.effects)
  return view
}
export function videoLayer(style,file,width,height){
  const ctx=paper(width,height)
  const size=Math.min(width,height),bar=height*.09
  ctx.fillStyle='#08090b'
  if(style==='cinema'){
    ctx.fillRect(0,0,width,bar)
    ctx.fillRect(0,height-bar,width,bar)
  }
  if(style==='border'){
    ctx.strokeStyle='#fff8e8'
    ctx.lineWidth=.075*size
    ctx.strokeRect(0,0,width,height)
  }
  if(style==='finder'){
    const d=size*.06
    ctx.strokeStyle='#ffffff';ctx.lineWidth=size/320
    for(const x of [d,width-d])for(const y of [d,height-d]){
      ctx.beginPath();ctx.moveTo(x+Math.sign(width/2-x)*d,y)
      ctx.lineTo(x,y);ctx.lineTo(x,y+Math.sign(height/2-y)*d);ctx.stroke()
    }
    ctx.fillStyle='#eb5656';ctx.beginPath();ctx.arc(2*d,1.9*d,d*.25,0,Math.PI*2);ctx.fill()
    ctx.fillStyle='white';ctx.font='bold '+size*.032+'px Arial';ctx.fillText('REC',2.55*d,2.08*d)
  }
  if(style==='news'||style==='date'){
    const news=style==='news'
    if(news){
      ctx.fillStyle='#161f2ddb';ctx.fillRect(0,height-bar*1.9,width,bar*1.28)
      ctx.fillStyle='#ffa765';ctx.fillRect(0,height-bar*1.9,size*.024,bar*1.28)
    }
    ctx.fillStyle=news?'white':'#ffd386'
    ctx.shadowColor='#141414';ctx.shadowBlur=4
    ctx.font='600 '+size*.04+'px Consolas, monospace'
    ctx.fillText(formatDate(file.createdAt)||'PHOTO STUDIO',size*.055,height-bar*(news?1.1:.6))
  }
  return ctx.canvas
}
export async function loadMarks(api,p,signal,full=false){
  const images=new Map()
  for(const mark of p.marks){
    if(mark.hidden||mark.kind!=='image'||images.has(mark.imageId))continue
    if(!mark.imageId){
      if(full)throw Error('请为图片水印选择素材，或隐藏该图层')
      continue
    }
    images.set(mark.imageId,await api.picture(mark.imageId,{},full?2400:520,signal,full))
  }
  return images
}
export function markNode(m,images,width,height){
  if(m.hidden)return
  const size=Math.min(width,height)*m.size/100
  const props={x:m.x*width,y:m.y*height,rotation:m.rotation,opacity:m.opacity/100,shadowEnabled:m.shadow,
    globalCompositeOperation:m.blend||'source-over',
    shadowColor:'#000000',shadowOpacity:.48,shadowBlur:Math.max(1,size/12),shadowOffsetY:size/30}
  let node
  if(m.kind==='text'){
    if(!m.text.trim())return
    node=new Text({...props,text:m.text,fontFamily:m.font+', "Microsoft YaHei", sans-serif',
      fontStyle:m.bold?'bold':'normal',fill:m.color,fontSize:size,align:'center',lineHeight:1.18})
  }else if(m.kind==='sticker'||m.kind==='light'){
    node=new ImageNode({...props,image:decoration(m.asset,m.color,size),width:size,height:size})
  }else{
    const image=images.get(m.imageId)
    if(!image)return
    node=new ImageNode({...props,image,...outputSize(image.naturalWidth/image.naturalHeight,size)})
  }
  node.offset({x:node.width()/2,y:node.height()/2})
  return node
}
export function stamp(canvas,marks,images){
  if(!marks.length)return canvas
  const {width,height}=canvas
  const group=new Group()
  try{
    // A blend mode needs the real photo under the node. Render both together
    // in one pass just like the interactive layer, excluding editing guides.
    group.add(new ImageNode({image:canvas,width,height,listening:false}))
    for(const m of marks){
      const node=markNode(m,images,width,height)
      if(node)group.add(node)
    }
    return group.toCanvas({x:0,y:0,width,height,pixelRatio:1})
  }finally{group.destroy()}
}
export async function photoCanvas(api,p,files,source,signal,progress){
  const layer=photoLayer(p,source.sizes,p.edge)
  for(const [i,f] of files.entries()){
    signal.throwIfAborted()
    progress('合成原尺寸素材',i,files.length)
    const cell=layer.grid.cells[i],a=p.adjustments[i]
    const ratio=source.sizes[i].width/source.sizes[i].height
    const coverage=layer.template?.slots?p.edge:Math.max(cell.w,cell.h*ratio,cell.h,cell.w/ratio)
    const edge=Math.min(6144,Math.max(64,Math.ceil(coverage*a.zoom)))
    const recipe=await sourceRecipe(api,f,p.edits,signal)
    if(JSON.stringify(recipe)!==JSON.stringify(source.recipes[i]))throw Error('编辑草稿已变化，请刷新预览后导出')
    const image=await api.picture(f.id,recipe,edge,signal,true)
    layer.draw(i,image)
    image.removeAttribute('src')
  }
  const {canvas}=layer.finish(files,source.details)
  effectCanvas(canvas,p.effects)
  const images=await loadMarks(api,p,signal,true)
  signal.throwIfAborted()
  return stamp(canvas,p.marks,images)
}

export async function* photoTiles(api,p,files,source,signal,progress){
  const canvas=await photoCanvas(api,p,files,source,signal,progress)
  try{
    for(const {x,y,size} of tileBoxes(canvas.width,canvas.height)){
      signal.throwIfAborted()
      const tile=paper(size,size)
      try{
        tile.drawImage(canvas,x,y,size,size,0,0,size,size)
        const result=await encodeCanvas(tile.canvas,p.format,p.quality)
        signal.throwIfAborted()
        yield result
      }finally{tile.canvas.width=tile.canvas.height=0}
    }
  }finally{canvas.width=canvas.height=0}
}
