import {groupIdentical,similarityIndex} from '../groups.js'
import {waitForRead} from './api.js'

const available=f=>f?.fileType==='image'&&!f.isMissing&&!f.isCorrupted&&!f.isDeleted&&!f.deleted
const byId=items=>new Map(items.map(item=>[item.id,item]))
const snapshot=({id,fileName,filePath,fileSize,modifiedAt})=>({id,fileName,filePath,fileSize,modifiedAt})
function matchingFeatures(before,now){
  return !now?.failed && !!before.hash && before.hash===now?.hash &&
    before.version===now.version &&
    typeof before.flat==='boolean' && before.flat===now.flat &&
    before.mean?.length===3 && now.mean?.length===3 &&
    before.mean.every((c,i)=>Number.isFinite(c)&&c===now.mean[i])
}
export function effectiveFiles(files,state){
  const names=state?.names||{}
  return files.map(f=>names[f.id]?{...f,outfit:names[f.id]}:f)
}
export function outfitCandidates(file,rules){
  const result=new Set()
  for(const rule of rules){
    const values=rule.field==='tag'?file.tags||[]:[file.fileName]
    const q=rule.match.trim().toLowerCase()
    if(q&&values.some(v=>String(v).toLowerCase().includes(q)))result.add(rule.name)
  }
  return [...result]
}
export function applyOutfits(state,entries){
  const names={...state.names}
  for(const [id,value] of entries){
    const name=value?.trim()
    if(name)names[id]=name
    else delete names[id]
  }
  return {...state,names}
}
export async function similarityGroups(rows,limit,signal,progress){
  const index=similarityIndex(limit)
  let last=Date.now()
  for(const [i,item] of rows.entries()){
    if(!i||Date.now()-last>12){
      progress?.('相似照片分组',i,rows.length)
      if(i)await new Promise(done=>setTimeout(done,0))
      last=Date.now()
    }
    signal?.throwIfAborted()
    index.add(item)
  }
  progress?.('相似照片分组',rows.length,rows.length)
  return index.results()
}
export async function scanReview(kind,files,api,limit=8){
  let images=files.filter(available)
  if(kind==='duplicate'){
    const sizes=new Map()
    for(const f of images)sizes.set(f.fileSize,(sizes.get(f.fileSize)||0)+1)
    images=images.filter(f=>sizes.get(f.fileSize)>1)
  }
  const label={duplicate:'校验重复照片',similar:'识别相似照片',faces:'离线检测人脸'}[kind]
  const sources=kind==='faces'?undefined:byId(images.map(snapshot))
  return api.foreground(async(signal,progress)=>{
    const task={signal,progress}
    const rows=images.length?await api.scanFiles(kind,images,label,task):[]
    signal.throwIfAborted()
    if(kind==='similar')return verifiedGroups({kind,rows,sources},limit,api,task)
    const groups=kind==='duplicate'?groupIdentical(rows):
      rows.filter(r=>!r.failed).map(r=>[r])
    return {kind,groups,rows,sources,failed:rows.filter(r=>r.failed).length}
  })
}

export function regroupSimilar(result,limit,api){
  return api.foreground((signal,progress)=>verifiedGroups(result,limit,api,{signal,progress}))
}

// Keep the first digest for every candidate, even when changing the threshold.
async function verifiedGroups(result,limit,api,task){
  const groups=await similarityGroups(result.rows,limit,task.signal,task.progress)
  task.signal.throwIfAborted()
  const known=byId(result.rows)
  const pending=groups.flat().filter(({id})=>!known.get(id).digest)
  const hashes=pending.length?byId(await api.scanFiles('duplicate',
    pending.map(({id})=>result.sources.get(id)),'校验相似组原文件',task)):new Map()
  task.signal.throwIfAborted()
  let unverified=0
  for(const {id} of pending){
    const row=known.get(id),check=hashes.get(id)
    if(!check?.digest||check.failed||check.version!==row.version)unverified++
    else known.set(id,{...row,digest:check.digest})
  }
  const rows=[...known.values()]
  const verified=groups.filter(group=>group.every(({id})=>known.get(id).digest))
  return {...result,rows,groups:verified,failed:rows.filter(r=>r.failed).length+unverified,
    skippedGroups:groups.length-verified.length}
}

// Validate the group again just before changing the library. Keep a receipt
// only for successful host transitions, so undo cannot restore unrelated files.
export async function trashReview({result,selected,files,api,patch}){
  if(!selected.size||result.kind==='faces')return null
  const groups=result.groups.filter(g=>g.some(x=>selected.has(x.id)))
  if(!groups.length)return null
  if(groups.some(g=>g.every(x=>selected.has(x.id))))throw Error('每组至少保留一张照片')
  const index=result.sources||byId(files)
  const targets=groups.flat().filter(x=>selected.has(x.id)).map(x=>index.get(x.id))
  const msg=targets.slice(0,8).map(f=>f.fileName).join('\n')+(targets.length>8?'\n…':'')
  if(!await api.confirm({title:'确认移入回收站？',text:'已手动选择 '+groups.length+' 组中的 '+targets.length+' 张。每组保留至少一张，可在本页撤销。\n'+msg,primary:'确认回收',danger:true}))return null
  return api.foreground(async(signal,progress)=>{
    const task={signal,progress},ids=[],errors=[]
    const original=byId(result.rows)
    let failed=0,stopped=false
    for(const group of groups){
      const chosen=group.filter(({id})=>selected.has(id))
      try{
        signal.throwIfAborted()
        const members=group.map(({id})=>index.get(id))
        const signatures=result.kind==='similar'?
          byId(await api.scanFiles('similar',members,'重新核对相似特征',task)):null
        const digests=byId(await api.scanFiles('duplicate',members,'重新核对原文件',task))
        for(const [i,{id}] of group.entries()){
          signal.throwIfAborted()
          progress('核对图库状态',i,group.length)
          const before=index.get(id),now=await waitForRead(()=>api.invoke('media:get',{id}),signal)
          signal.throwIfAborted()
          const prior=original.get(id),check=digests.get(id)
          if(!available(now)||now.id!==id||before.filePath!==now.filePath||before.modifiedAt!==now.modifiedAt||
            before.fileSize!==now.fileSize||check?.failed||!prior?.digest||check?.digest!==prior.digest||
            check.version!==prior.version||
            (signatures&&!matchingFeatures(prior,signatures.get(id))))
            throw Error(before.fileName+' 已变化或不可用')
        }
      }catch(e){
        if(signal.aborted||e.name==='AbortError'){stopped=true;break}
        failed+=chosen.length
        errors.push((e.message||'复核失败')+'，已跳过整组，请重新扫描')
        continue
      }
      for(const {id} of chosen){
        if(signal.aborted)break
        progress('移入回收站',ids.length+failed,targets.length)
        if(signal.aborted)break
        // A submitted change is atomic. Record its outcome even when Stop
        // was clicked while waiting for the host, then skip the next write.
        try{
          const changed=await api.invoke('media:trash',{ids:[id]})
          if(!changed?.affected)throw Error('宿主未回收此文件')
        }catch(e){
          failed++
          errors.push(index.get(id).fileName+' · '+e.message)
          continue
        }
        ids.push(id)
        patch({id,isDeleted:true})
      }
      if(signal.aborted){stopped=true;break}
    }
    const remaining=targets.length-ids.length-failed
    return {ids,errors,stopped,failed,remaining}
  })
}
export async function restoreReview(api,ids,patch){
  const pending=[],errors=[]
  for(const id of ids){
    let name='图库编号 '+id
    try{
      const now=await api.invoke('media:get',{id})
      if(!now)throw Error('文件已不在图库')
      name=now.fileName||name
      if(now.isDeleted&&!(await api.invoke('media:restore',{ids:[id]}))?.affected)
        throw Error('恢复失败，请检查宿主回收站')
      const restored=await api.invoke('media:get',{id})
      if(!restored||restored.isDeleted)throw Error('尚未确认恢复，请重试')
      patch(restored)
    }catch(e){pending.push(id);errors.push(name+' · '+(e.message||'恢复失败'))}
  }
  return {ids:pending,errors}
}

export function reviewPair(group,index){
  return group.length>1?[group[0],group[index+1]]:group
}
