import {useState} from 'react'
import {shareSizes,validOutput,targetSize} from '../output.js'
import {Choice,Row} from './controls.jsx'
import {Select} from './motion/index.js'

export function fitCanvas(source,output,background,maxEdge){
  if(!output)return source
  const [width,height]=targetSize(output,maxEdge)
  const scale=(output.fit==='contain'?Math.min:Math.max)(width/source.width,height/source.height)
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const ctx=canvas.getContext('2d')
  if(background){ctx.fillStyle=background;ctx.fillRect(0,0,width,height)}
  const w=source.width*scale,h=source.height*scale
  ctx.imageSmoothingQuality='high'
  ctx.drawImage(source,(width-w)/2,(height-h)/2,w,h)
  return canvas
}
function Dimension({field,value,video,change}){
  const [draft,set]=useState(null)
  const label=field==='width'?'分享宽度':'分享高度'
  const commit=e=>{
    const n=Math.max(64,Math.min(video?3840:6144,Math.round(Number(e.target.value)/(video?2:1))*(video?2:1)))
    const next={...value,[field]:n}
    if(!validOutput(next,video)){
      const other=field==='width'?'height':'width'
      next[other]=2*Math.floor(3840*2160/n/2)
    }
    set(null)
    if(e.target.value&&n!==value[field])change(next)
  }
  return <input type="number" aria-label={label} value={draft??value[field]} min={64} max={video?3840:6144} step={video?2:1}
    style={{minWidth:0,width:'42%',textAlign:'center'}} onChange={e=>set(e.target.value)} onBlur={commit}
    onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
}
export function ShareSize({value,change,video=false}){
  const select=id=>{
    if(!id)return change(null)
    const [,,width,height]=shareSizes.find(([k])=>k===id)||[0,0,value?.width||1080,value?.height||1080]
    change({id,width,height,fit:value?.fit||'contain'})
  }
  return <>
    <Row title="分享尺寸"><Select aria-label="分享尺寸" value={value?.id||''} onChange={e=>select(e.target.value)}>
      <option value="">跟随原设置</option>
      {shareSizes.map(([id,title])=><option key={id} value={id}>{title}</option>)}
      <option value="custom">自定义尺寸</option>
    </Select></Row>
    {value&&<>
      {value.id==='custom'?<div className="me-row" style={{justifyContent:'space-between'}}>
        <Dimension {...{value,video,change}} field="width"/>×<Dimension {...{value,video,change}} field="height"/>
      </div>:<Row title="成品尺寸"><strong>{value.width} × {value.height} px</strong></Row>}
      <Choice label="画面适配" value={value.fit} options={[[ 'contain','完整留边'],['cover','铺满裁切']]} change={fit=>change({...value,fit})}/>
      <p className="mep-hint">分享尺寸优先于原尺寸设置。{video?'视频宽高取偶数，最多 4K 像素。':''}{value.fit==='cover'?'画面边缘的文字和装饰可能被裁掉。':''}</p>
    </>}
  </>
}
