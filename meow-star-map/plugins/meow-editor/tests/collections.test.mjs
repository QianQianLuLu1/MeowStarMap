import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createStateStore} from '../src/ui/state.js'
import {registerState} from '../src/engine/state.mjs'
import {makeStyle,startingRecipe} from '../src/recipe.js'
import {randomUUID} from 'node:crypto'

test('保存预设、工坊项目和大蒙版后重开，清空编辑草稿不影响项目',async()=>{
  const tasks=new Map(),files=new Map(),buffers=new Map()
  const register=(name,fn)=>tasks.set(name,fn)
  registerState({register,files:{
    stat:async k=>files.has(k),readBase64:async k=>files.get(k),writeBase64:async(k,d)=>files.set(k,d),
    remove:async k=>{for(const n of files.keys())if(n===k||n.startsWith(k+'/'))files.delete(n)}
  },fileFor:()=>({filePath:import.meta.filename}),storeBuffer:b=>{const k=randomUUID();buffers.set(k,b);return k}})
  register('chunk',({token,offset})=>buffers.get(token).subarray(offset,offset+384*1024).toString('base64'))
  register('release',({token})=>buffers.delete(token))
  const call=async(k,args)=>tasks.get(k)(args)
  const one=createStateStore(call)
  const style=makeStyle('tone','测试',startingRecipe({fileName:'1.png'}))
  await one.saveCollection('styles',[{...style,id:'a',favorite:true}])
  const projects=[{id:'demo',name:'春天',kind:'photo',ids:[1,2]}]
  await one.saveCollection('studio',projects)
  const {signature}=await one.readDraft(1)
  const mask={type:'subject',matte:{data:'x'.repeat(100000)},edits:{exposure:1}}
  const doc={params:{local:[mask],erasures:[{strokes:[{points:[1,2]}]}]}}
  await one.saveDraft(1,signature,{now:doc,past:[doc],future:[]})
  const next=createStateStore(call)
  assert.deepEqual((await next.readDraft(1)).value.now,doc)
  await next.clearDrafts()
  assert.deepEqual(await next.collection('studio'),projects)
  assert.equal((await next.collection('styles'))[0].favorite,true)
  await assert.rejects(next.saveCollection('another',[]))
})
