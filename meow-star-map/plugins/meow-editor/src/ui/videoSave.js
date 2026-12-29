import {createFile} from './fileTools.js'
const chunk=384*1024
export async function saveVideo(directory,{token,name,bytes},call,signal,progress){
  let target,stream
  try{
    target=await createFile(directory,name,signal)
    stream=await target.handle.createWritable()
    for(let offset=0;offset<bytes;offset+=chunk){
      signal.throwIfAborted()
      const text=atob(await call('chunk',{token,offset}))
      if(text.length!==Math.min(bytes-offset,chunk))throw Error('视频分块不完整')
      const data=new Uint8Array(text.length)
      for(let i=0;i<text.length;i++)data[i]=text.charCodeAt(i)
      signal.throwIfAborted()
      await stream.write(data)
      progress?.(offset+data.length,bytes)
    }
    signal.throwIfAborted()
    await stream.close()
    return target.name
  }catch(error){
    if(stream)await stream.abort().catch(()=>{})
    if(target)await directory.removeEntry(target.name).catch(()=>{})
    throw error
  }finally{
    await call('release',{token}).catch(()=>{})
  }
}
