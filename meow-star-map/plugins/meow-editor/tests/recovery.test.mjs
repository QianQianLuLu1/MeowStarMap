import test from 'node:test'
import assert from 'node:assert/strict'
import {createStateStore} from '../src/ui/state.js'
import {registerState} from '../src/engine/state.mjs'
import {newProject} from '../src/studio.js'

function storage(){
  const tasks=new Map(),files=new Map(),buffers=new Map()
  const register=(name,fn)=>tasks.set(name,fn)
  let fail=false
  registerState({register,files:{
    list:async dir=>[...files.keys()].filter(s=>s.startsWith(dir+'/')).map(path=>({path})),stat:async k=>files.has(k),readBase64:async k=>files.get(k),writeBase64:async(k,d)=>{
      if(fail)throw Error('磁盘空间不足')
      files.set(k,d)
    }
  },storeBuffer:b=>{const k=crypto.randomUUID();buffers.set(k,b);return k}})
  register('chunk',({token,offset})=>buffers.get(token).subarray(offset,offset+384*1024).toString('base64'))
  register('release',({token})=>buffers.delete(token))
  return {open:()=>createStateStore(async(k,args)=>tasks.get(k)(args)),offline:v=>{fail=v}}
}
test('暂存按项目隔离，重开可恢复最后一次操作，丢弃不影响手动保存的版本',async()=>{
  const {open}=storage()
  const state=open(),p={...newProject('photo',[2]),name:'手动保存'}
  await state.saveCollection('studio',[p])
  const autosave=state.recovery
  autosave.schedule({...p,gap:13})
  autosave.schedule({...p,gap:18})
  autosave.schedule(newProject('animation',[2,3]))
  await state.flushAll()
  const other=open()
  const list=await other.collection('recovery')
  assert.equal(list.length,2)
  const item=list.find(r=>r.project.id===p.id)
  assert.equal(item.project.gap,18)
  assert.ok(item.time>0)
  await other.recovery.discard(item)
  assert.equal((await state.collection('recovery')).length,1)
  assert.deepEqual(await state.collection('studio'),[p])
})

test('写入失败可重试，另一个窗口的暂存不被覆盖，手动保存后移除该窗口的暂存',async()=>{
  const {open,offline}=storage(),a=open(),b=open()
  const p=newProject('video',[4])
  a.recovery.schedule(p)
  await a.flushAll()
  offline(true)
  a.recovery.schedule({...p,edge:124})
  await assert.rejects(a.flushAll(),/空间/)
  offline(false)
  assert.equal((await b.collection('recovery'))[0].project.edge,p.edge)
  b.recovery.schedule(p)
  await b.flushAll()
  await a.flushAll()
  const list=await b.collection('recovery')
  assert.equal(list.length,2)
  const entry=list.find(item=>item.project.edge===124)
  const c=open()
  c.recovery.adopt(entry)
  c.recovery.schedule({...entry.project,edge:252})
  await c.flushAll()
  await assert.rejects(a.recovery.discard(entry),/窗口/)
  await c.recovery.saved(p.id)
  assert.equal((await b.collection('recovery')).length,1)
})
test('新手引导仅面向没有项目、样式或暂存的新用户',async()=>{
  const a=storage().open()
  assert.equal(await a.hasWork(),false)
  await a.saveCollection('studio',[newProject('photo',[23])])
  assert.equal(await a.hasWork(),true)
  const b=storage().open()
  b.recovery.schedule(newProject('photo',[42]))
  await b.flushAll()
  assert.equal(await b.hasWork(),true)
})
