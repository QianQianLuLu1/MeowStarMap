import {enhanced} from '../auto.js'
import {recordEdit} from './state.js'
import {startingRecipe,syncRecipe} from '../recipe.js'
import {fieldCaption} from '../game.js'

export async function prepareSync(api,file,from,keys,signal,auto){
  signal?.throwIfAborted()
  const {signature,value,changed,version}=await api.state.readDraft(file.id)
  if(changed)throw Error('原件已变化，请先打开照片核对草稿')
  const before=value||{past:[],future:[],now:startingRecipe(file)}
  const caption=keys.includes('frame')&&from.params.frame==='card'&&!before.now.params.caption
    ?fieldCaption(await api.details(file),from.params.captionFields):undefined
  signal?.throwIfAborted()
  const recipe=syncRecipe(from,before.now,keys,caption)
  if(auto){
    const sample=await api.analyze(file.id,signal,recipe.params.page)
    signal?.throwIfAborted()
    const selected=auto.preview
    const own=selected?.id===file.id&&Object.entries(selected.result).every(([key,v])=>before.now.params[key]===v)
    Object.assign(recipe.params,enhanced(sample.auto,own?selected.base:before.now.params,auto.mode,auto.power))
  }
  return {signature,before,recipe,version}
}

export async function writeBatch(api,targets,from,keys,auto){
  if(!targets.length||!keys.length&&!auto)throw Error('请选择要同步的设置')
  const failures=[],saved=[]
  await api.state.flushAll()
  const batch=await api.state.beginDraftBatch?.()
  try{
    await api.foreground(async(signal,progress)=>{
      for(const [index,file] of targets.entries()){
        progress(auto?'逐张分析光线与色彩':'同步到各张草稿',index,targets.length)
        try{
          const {before,signature,recipe,version}=await prepareSync(api,file,from,keys,signal,auto)
          if(JSON.stringify(before.now)!==JSON.stringify(recipe)){
            const next=recordEdit(before,null,recipe)
            await api.state.saveDraft(file.id,signature,next,signal,batch,version)
            saved.push(file.id)
          }
        }catch(e){
          if(e.name==='AbortError')throw e
          failures.push(file.fileName+' · '+e.message)
        }
      }
    })
  }catch(e){if(e.name==='AbortError')failures.push('已停止，已保存的草稿仍可撤销');else throw e}
  return {saved,failures}
}

export async function undoBatch(api,{key,ids}){
  await api.state.flushAll()
  const restored=[],skipped=[],errors=[]
  let stopped=false
  await api.foreground(async(signal,progress)=>{
    for(const [i,id] of ids.entries()){
      if(signal.aborted){stopped=true;break}
      progress('撤销批量编辑',i,ids.length)
      try{
        const {conflict,name}=await api.state.undoDraftItem(key,id)
        if(conflict)skipped.push(name+' · '+conflict)
        else restored.push(id)
      }catch(e){errors.push('#'+id+' · '+e.message)}
    }
  })
  return {restored,skipped,errors,stopped}
}
