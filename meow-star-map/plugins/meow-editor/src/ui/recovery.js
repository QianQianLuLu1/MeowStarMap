// Session IDs keep two windows editing the same named project independent.
export function projectRecovery({write,remove,notify}){
  const slots=new Map()
  const status=(entry,message,error)=>notify('recoveryStatus',{project:entry.project.id,message,error})
  function adopt(item){
    const {project}=item
    slots.set(project.id,{...item,dirty:false})
    status(item,'已恢复暂存')
  }
  function schedule(project){
    const slot=slots.get(project.id)||{id:crypto.randomUUID()}
    slots.set(project.id,slot)
    clearTimeout(slot.timer)
    slot.project=project
    slot.dirty=true
    status(slot,'等待暂存')
    slot.timer=setTimeout(()=>flush(project.id).catch(()=>{}),1000)
  }
  async function flush(id){
    if(id==null)return Promise.all([...slots.keys()].map(flush))
    const slot=slots.get(id)
    if(!slot)return
    clearTimeout(slot.timer)
    if(slot.running){await slot.running;return flush(id)}
    if(!slot.dirty)return
    slot.dirty=false
    const {project}=slot,time=Date.now(),stamp=crypto.randomUUID()
    status(slot,'正在暂存…')
    slot.running=write([{id:slot.id,name:project.name,project,time,stamp,expected:slot.stamp}]).then(()=>{
      Object.assign(slot,{stamp,time})
      if(!slot.dirty)status(slot,'已暂存 · '+new Date(time).toLocaleTimeString('zh-CN',{hour12:false}))
    },error=>{
      slot.dirty=true
      status(slot,'暂存失败，点击重试',error.message)
      throw error
    }).finally(()=>{slot.running=null})
    await slot.running
  }
  async function discard(item){
    const id=item.project.id,slot=slots.get(id)
    if(slot?.id===item.id){
      if(slot.running||slot.dirty||item.stamp!==slot.stamp)throw Error('暂存已有改动，请重新打开暂存管理')
      slots.delete(id)
    }
    await remove(item)
    if(slot?.id===item.id)status(item,'已丢弃暂存')
  }
  async function saved(id){
    const slot=slots.get(id)
    if(!slot)return
    clearTimeout(slot.timer)
    slots.delete(id)
    await slot.running?.catch(()=>{})
    if(slot.stamp)await remove(slot)
    status(slot,'项目已保存')
  }
  return {schedule,flush,discard,saved,adopt}
}
