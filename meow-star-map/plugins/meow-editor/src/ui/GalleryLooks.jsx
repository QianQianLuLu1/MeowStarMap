import {useEffect,useMemo,useState} from 'react'
import {Check,Star} from 'lucide-react'
import {presets} from '../recipe.js'
import {families} from '../looks.js'
import {Button,Row} from './controls.jsx'
import {Select} from './motion/index.js'
import {useWorkbench} from './Workbench.jsx'

const categories=[['经典',presets.slice(0,9)],...families]
export function GalleryLooks({api,file,p,adjust,history}){
  const {prefs,change}=useWorkbench()
  const [category,select]=useState(()=>categories.find(([,items])=>items.some(([id])=>p.preset===id))?.[0]||'经典')
  const [images,set]=useState({})
  const thumb=useMemo(()=>api.thumb(file),[api,file])
  const favorites=prefs.favorites
  const rows=useMemo(()=>category==='收藏'?presets.filter(([id])=>favorites.includes(id)):
    categories.find(([name])=>name===category)[1],[category,favorites])
  const {preset:_preset,presetStrength:_strength,output:_output,...base}=p
  const hash=JSON.stringify([base,history.now.referenceId])
  useEffect(()=>{
    const ac=new AbortController()
    const timer=setTimeout(async()=>{
      // Keep only one preview in flight, letting foreground edits preempt the strip.
      for(const [preset] of rows){
        if(ac.signal.aborted)return
        try{
          const url=await api.proof(file.id,{params:{...base,preset,presetStrength:100},referenceId:history.now.referenceId},152,ac.signal)
          if(!ac.signal.aborted)set(s=>({...s,[preset]:url}))
        }catch{if(ac.signal.aborted)return}
      }
    },250)
    return ()=>{clearTimeout(timer);ac.abort()}
  },[hash,rows,api,file.id])
  return <>
    <Row title="滤镜系列"><Select aria-label="滤镜系列" value={category} onChange={e=>select(e.target.value)}>
      {[...categories.map(([title])=>title),'收藏'].map(title=><option key={title} value={title}>{title}</option>)}
    </Select></Row>
    <div className="mep-pair me-looks mep-filters">
      {rows.map(([id,title])=>{
        const saved=favorites.includes(id)
        return <div key={id}>
          <Button active={p.preset===id} onClick={()=>adjust({preset:id,presetStrength:100})}>
            <img alt="" src={images[id]||thumb}/><Check size={12} className="mep-tick" aria-hidden/>{title}
          </Button>
          <Button active={saved} title={(saved?'取消收藏':'收藏')+title} onClick={()=>change({favorites:saved?favorites.filter(k=>k!==id):[...favorites,id]})}>
            <Star size={14} fill={saved?'currentColor':'none'}/>
          </Button>
        </div>
      })}
    </div>
    {!rows.length&&<p className="mep-hint">点击缩略图上的星标收藏滤镜。</p>}
    {category!=='经典'&&p.preset!=='none'&&<Button onClick={()=>adjust({preset:'none',presetStrength:100})}>移除滤镜</Button>}
  </>
}
