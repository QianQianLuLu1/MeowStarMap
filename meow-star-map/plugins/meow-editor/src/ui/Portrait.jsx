import {useState} from 'react'
import {Eye,EyeOff,ScanFace,Trash2} from 'lucide-react'
import {portraitParts,portraitControls,portraitSource,portraitView} from '../portrait.js'
import {Button,Section,Level,ColorRow} from './controls.jsx'
import {Select} from './motion/index.js'

export function usePortrait(p,adjust,setTool,api){
  const [mode,set]=useState({})
  const all=p.portraits||[],page=p.page||0,rows=all.filter(l=>l.page===page)
  const layer=rows.find(l=>l.id===mode.id)||rows.at(-1)
  function focus(id,add){set({id,add});setTool('portrait')}
  function update(patch,key){
    const portraits=all.map(r=>r===layer?{...r,...patch}:r)
    adjust({portraits},key&&layer.id+key)
  }
  function draw(box,part=mode.add){
    const coords=portraitSource(p,box)
    if(!part&&layer){update(coords);return}
    if(all.length>=32){api.toast('每张照片最多添加 32 个人像区域');return}
    const id=crypto.randomUUID()
    adjust({portraits:[...all,{...coords,page,id,part:part||'skin'}]})
    focus(id)
  }
  function remove(){
    adjust({portraits:all.filter(r=>r!==layer)})
    set({});setTool(null)
  }
  return {mode,focus,layer,rows,box:layer&&!mode.add?portraitView(p,layer):null,update,draw,remove}
}

export function PortraitPanel({portrait,tool,perform,busy,faces,setTool}){
  const {mode,focus,layer,rows,update,draw,remove}=portrait
  return <>
    <Section title="定位修饰区域" action={<Button icon={ScanFace} disabled={busy} onClick={()=>perform('faces')}>检测人脸</Button>}>
      <p className="mep-hint">选一个部位，在画面上框选。每只眼睛可单独调整。也可检测人脸后选择要修饰的脸部。</p>
      <div className="mep-pair">{Object.entries(portraitParts).map(([key,name])=><Button key={key}
        active={tool==='portrait'&&mode.add===key} onClick={()=>focus(null,key)}>框选{key==='skin'?'脸部':name}</Button>)}
        {tool==='portrait'&&<Button onClick={()=>setTool(null)}>隐藏选框</Button>}
      </div>
      {tool==='faces'&&faces&&<>{!faces.length&&<p className="mep-hint">未检测到人脸，可手动框选。</p>}
        <div className="mep-pair">{faces.map((box,i)=><Button key={i} onClick={()=>draw(box,'skin')}>脸部 {i+1} · {Math.round(box.score*100)}%</Button>)}</div></>}
    </Section>
    {layer&&<Section title="修饰区域" action={<>
      <Button title={layer.hidden?'显示效果':'隐藏效果'} icon={layer.hidden?EyeOff:Eye} onClick={()=>update({hidden:!layer.hidden})}/>
      <Button title="删除区域" icon={Trash2} onClick={remove}/>
    </>}>
      <Select aria-label="人像区域" value={layer.id} onChange={e=>focus(e.target.value)}>
        {rows.map((l,i)=><option key={l.id} value={l.id}>{i+1} · {portraitParts[l.part]}{l.hidden?'（隐藏）':''}</option>)}
      </Select>
      <Button onClick={()=>focus(layer.id)}>移动或缩放选框</Button>
      {layer.part==='lip'&&<ColorRow title="唇色" value={layer.color||'#b04455'} change={color=>update({color},'color')}/>}
      {portraitControls[layer.part].map(([key,label,min=0])=>{
        const reset=key==='detail'?50:0
        return <Level key={key} label={label} value={layer[key]??reset} min={min} reset={reset} unit="%"
          change={v=>update({[key]:v},key)} disabled={layer.hidden}/>
      })}
      <Button onClick={()=>update(Object.fromEntries(portraitControls[layer.part].map(([k])=>[k,k==='detail'?50:0])))}>重置本区域</Button>
      <p className="mep-hint">边缘自动羽化。调整仅用于当前帧，批量同步会保留每张照片各自的区域。</p>
    </Section>}
  </>
}
