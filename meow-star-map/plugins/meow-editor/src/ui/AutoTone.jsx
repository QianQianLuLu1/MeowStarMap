import {useState} from 'react'
import {RotateCcw} from 'lucide-react'
import {enhanced} from '../auto.js'
import {writeBatch} from './batch.js'
import {UndoDraftBatch} from './BatchPanel.jsx'
import {Section,Level,Button} from './controls.jsx'
import {onError} from './fileTools.js'

const modes=[['all','一键增强'],['exposure','自动曝光'],['temperature','自动白平衡'],['contrast','自动对比度']]
export function AutoTone({id,auto,api,p,adjust,history,busy,setBusy,files}){
  const [session,remember]=useState(null)
  const [power,intensity]=useState(80)
  const active=session&&Object.keys(session.result).every(k=>p[k]===session.result[k])?session:null
  function apply(mode,value){
    const base=active?.mode===mode?active.base:p
    const result=enhanced(auto,base,mode,value)
    remember({base,mode,result})
    adjust(result,'automatic-'+mode)
  }
  async function batch(){
    const mode=active?.mode||'all'
    const name=modes.find(([k])=>k===mode)[1]
    if(!await api.confirm({title:'逐张处理 '+files.length+' 张照片？',text:'将按各张原片的光线和色彩分别计算「'+name+'」，强度 '+power+'%。仅更新相关调色参数并写入草稿，可撤销最近一批。',primary:'逐张调色'}))return
    setBusy(true)
    try{
      const result=await writeBatch(api,files,history.now,[],{mode,power,preview:active&&{id,...active}})
      const title='已更新 '+result.saved.length+' 份草稿'
      if(result.failures.length)await api.confirm({title,text:result.failures.slice(0,20).join('\n'),info:true,alert:true})
      else api.toast(title,'success')
    }catch(e){onError(api,e)}finally{setBusy(false)}
  }
  return <Section title="自动调色" action={active&&<Button title="还原自动调色" icon={RotateCcw} onClick={()=>{
    adjust(enhanced(auto,active.base,active.mode,0));remember(null)
  }}>还原</Button>}>
    <div className="mep-pair">{modes.map(([key,name])=><Button key={key} disabled={!auto||busy}
      active={active?.mode===key} onClick={()=>apply(key,power)}>{name}</Button>)}</div>
    <Level label="自动强度" unit="%" value={power} reset={80} disabled={!auto||busy}
      change={n=>{intensity(n);if(active)apply(active.mode,n)}}/>
    {files.length>1&&<>
      <Button className="mep-wide" disabled={busy||!power} onClick={batch}>同组逐张调色 · {files.length}</Button>
      <UndoDraftBatch {...{api,busy,setBusy}}/>
    </>}
  </Section>
}
