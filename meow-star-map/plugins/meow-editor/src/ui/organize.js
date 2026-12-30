export function patchLibrary(files,file){
  if(!file)return files
  const index=files.findIndex(item=>item.id===file.id)
  if(index>=0)return files.with(index,{...files[index],...file})
  // A refresh between recycle and undo removes the old row. Restore the host
  // record in media:list order, never a partial favorite or recycle patch.
  if(!file.fileType||file.isDeleted||file.deleted)return files
  const before=files.findIndex(item=>(item.createdAt||'')<(file.createdAt||'')||
    (item.createdAt===file.createdAt&&item.id<file.id))
  return files.toSpliced(before<0?files.length:before,0,file)
}

export function dayOf(file){
  const d=new Date(file.createdAt)
  if(!Number.isFinite(d.getTime()))return ''
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}

// A previously unavailable file must be checked even if its size and mtime stayed the same.
export function formatPlan(files,catalog){
  const kept=new Map(),missing=[]
  const remember=(file,info)=>({path:file.filePath,size:file.fileSize,time:file.modifiedAt,info})
  const stamped=files.map(file=>{
    if(file.fileType!=='image'||file.isDeleted||file.isMissing||file.isCorrupted)return file
    const entry=catalog.get(file.id)
    if(entry&&entry.path===file.filePath&&entry.size===file.fileSize&&entry.time===file.modifiedAt){
      kept.set(file.id,entry)
      return {...file,...entry.info}
    }
    missing.push(file)
    return file
  })
  function merge(results){
    const next=new Map(kept)
    const byId=new Map(results.map(info=>[info.id,info]))
    for(const file of missing){
      const info=byId.get(file.id)
      if(!info?.failed&&info?.pages>0)next.set(file.id,remember(file,info))
    }
    return next
  }
  return {stamped,kept,missing,merge}
}

export function progressLabel(state){
  if(!state)return ''
  if(state.stale)return '待核对'
  if(state.modified)return '导出后有修改'
  if(state.exported)return state.edited?'已修图 · 已导出':'已导出'
  return state.edited?'已修图':state.draft?'有草稿':''
}
export function filterFiles(files,{album,kind,date,day,order,search='',favorite,quality,stage,progressById},analysis,now=new Date()){
  const today=dayOf({createdAt:now}),q=search.trim().toLowerCase()
  const result=files.filter(f=>{
    if(f.isDeleted||f.isMissing||f.isCorrupted)return false
    if(favorite&&!f.isFavorite)return false
    if(album&&f.albumKey!==album)return false
    if(stage){
      if(!progressById)return false
      const state=progressById.get(f.id)
      if(stage==='original'?state?.edited||state?.stale:!state?.[stage])return false
    }
    if(kind==='image'||kind==='video'){if(f.fileType!==kind)return false}
    else if(kind==='animated'&&(f.fileType!=='image'||!f.animated))return false
    else if((kind==='panorama'||kind==='wide')&&(f.fileType!=='image'||f.panorama!==(kind==='panorama'?'confirmed':'wide')))return false
    else if(kind==='screen'&&f.mediaSource!=='local_screenshot')return false
    if(date){
      const d=dayOf(f)
      if(date==='today'&&d!==today)return false
      if(date==='anniversary'&&(d>=today||d.slice(5)!==today.slice(5)))return false
      if(['day','random'].includes(date)&&d!==day)return false
    }
    if(q&&![f.fileName,f.outfit,f.sceneCategory,f.notes,...(f.tags||[])].join(' ').toLowerCase().includes(q))return false
    if(quality){
      const flags=analysis.get(f.id)?.flags||[]
      if(quality==='all'?!flags.length:!flags.includes(quality))return false
    }
    return true
  })
  if(order==='big')result.sort((a,b)=>b.fileSize-a.fileSize)
  if(order==='old')result.reverse()
  return result
}
export function deckFor(files,count,shuffle){
  const list=[...files]
  if(shuffle)for(let i=0;i<Math.min(count,list.length);i++){
    const j=i+Math.floor(Math.random()*(list.length-i))
    ;[list[i],list[j]]=[list[j],list[i]]
  }
  return list.slice(0,count)
}

/**
 * Direction with hysteresis (enter at 70px, release below 52px) so the active
 * direction label never flickers while a pointer hovers near the boundary.
 */
export function dragDirection(dx,dy,previous='',enter=70,leave=52){
  const ax=Math.abs(dx),ay=Math.abs(dy)
  if(Math.max(ax,ay)<(previous?leave:enter))return ''
  if(previous){
    const projected={left:-dx,right:dx,up:-dy,down:dy}[previous]??0
    if(projected>=leave*0.8)return previous
  }
  return ax>ay?(dx>0?'right':'left'):(dy>0?'down':'up')
}

/**
 * Verified CardRound undo. Never trusts that an IPC resolved without throwing:
 * after each restore/unfavorite/move-undo it re-reads media:get and checks the
 * final host state. Only verified entries are removed from `entries`; failures
 * stay in `remaining` (original order) with human-readable problems.
 */
export async function undoRoundReceipt(entries,{invoke,patch}){
  const failedEntries=[],problems=[],restoredIds=[]
  for(const entry of [...entries].reverse()){
    const {d,before,to}=entry,id=before.id
    try{
      let current=await invoke('media:get',{id})
      if(!current)throw Error('文件已不在图库')
      if(d==='left'){
        if(current.isDeleted)await invoke('media:restore',{ids:[id]})
      }else if(d==='right'){
        if(current.isFavorite)await invoke('media:set-favorite',{id,favorite:false})
      }else if(d==='down'&&current.filePath!==before.filePath){
        const list=await invoke('history:list',{limit:200})
        const h=(list?.items||[]).find(x=>x.kind==='move'&&!x.undone&&x.payload?.id===id&&
          x.payload.fromPath===before.filePath&&x.payload.toPath===(to||current.filePath))
        if(!h)throw Error('未找到对应的移动记录')
        const undone=await invoke('history:undo',{id:h.id})
        if(undone?.undone===false)throw Error('宿主未确认撤销移动')
      }
      const after=await invoke('media:get',{id})
      if(!after)throw Error('撤销后无法读取文件状态')
      if(d==='left'&&after.isDeleted)throw Error('文件仍在回收站，恢复未完成')
      if(d==='right'&&after.isFavorite)throw Error('收藏仍未取消，撤销未完成')
      if(d==='down'&&(after.filePath!==before.filePath||after.isDeleted))throw Error('文件尚未回到原路径')
      patch?.(after)
      restoredIds.push(id)
    }catch(e){
      failedEntries.push(entry)
      problems.push((before.fileName||('图库编号 '+id))+' · '+(e?.message||String(e)))
    }
  }
  failedEntries.reverse() // back to original chronological order
  return {remaining:failedEntries,problems,restoredIds}
}
