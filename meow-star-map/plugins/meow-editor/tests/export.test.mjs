import assert from 'node:assert/strict'
import test from 'node:test'
import {saveVideo} from '../src/ui/videoSave.js'

function fixture(){
  const files=new Map([['片段.mp4','existing']])
  const info={token:'private',name:'片段.mp4',bytes:384*1024+4}
  let release=0
  const directory={
    async getFileHandle(name,{create=false}={}){
      if(!files.has(name)&&!create)throw new DOMException('missing','NotFoundError')
      files.set(name,files.get(name)||'')
      return {createWritable:async()=>({
        async write(bytes){files.set(name,files.get(name)+Buffer.from(bytes).toString())},
        async close(){},async abort(){}
      })}
    },
    async removeEntry(name){files.delete(name)}
  }
  const call=async(name,{token,offset})=>{
    assert.equal(token,info.token)
    if(name==='release'){release++;return true}
    assert.equal(name,'chunk')
    return Buffer.from(offset?'tail':'a'.repeat(384*1024)).toString('base64')
  }
  return {files,directory,call,info,released:()=>release}
}
test('视频另存避开重名，逐块写入用户选择的文件夹',async()=>{
  const f=fixture()
  const name=await saveVideo(f.directory,f.info,f.call,new AbortController().signal)
  assert.notEqual(name,f.info.name)
  assert.equal(f.files.get(name).length,f.info.bytes)
  assert.equal(f.files.get(f.info.name),'existing')
  assert.equal(f.released(),1)
})
test('另存中断或损坏时只清理新建文件，释放临时结果',async()=>{
  for(const reason of ['stop','broken','denied']){
    const f=fixture()
    const ac=new AbortController()
    const call=async(name,args)=>{
      if(name==='chunk'&&reason==='stop')ac.abort()
      if(name==='chunk'&&reason==='broken')return ''
      return f.call(name,args)
    }
    if(reason==='denied')f.directory.getFileHandle=async()=>{throw new DOMException('denied','NotAllowedError')}
    await assert.rejects(saveVideo(f.directory,f.info,call,ac.signal))
    assert.deepEqual([...f.files],[['片段.mp4','existing']])
    assert.equal(f.released(),1)
  }
})
