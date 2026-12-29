export function fileStem(name){
  return String(name||'未命名').replace(/[\p{Cc}\\/:*?"<>|]/gu,'_').trim().slice(0,145).replace(/[. ]+$/,'')||'未命名'
}
export async function selectDirectory(){
  if(!globalThis.showDirectoryPicker)throw Error('需要支持系统目录选择器的喵星图客户端')
  return globalThis.showDirectoryPicker({mode:'readwrite'})
}
export async function createFile(directory,suggestedName,signal){
  const dot=suggestedName.lastIndexOf('.')
  const base=fileStem(suggestedName.slice(0,dot)),extension=suggestedName.slice(dot)
  if(!/^\.[a-z0-9]{1,8}$/i.test(extension))throw Error('保存文件的扩展名无效')
  for(let i=0;i<10000;i++){
    signal?.throwIfAborted()
    const name=base+(i?' ('+i+')':'')+extension
    try{await directory.getFileHandle(name)}
    catch(e){
      if(e.name==='TypeMismatchError')continue
      if(e.name!=='NotFoundError')throw e
      return {name,handle:await directory.getFileHandle(name,{create:true})}
    }
  }
  throw Error('重名文件过多，请更换文件夹')
}
export async function writeBlob(name,blob){
  const folder=await selectDirectory()
  const file=await createFile(folder,name)
  let writer
  try{
    writer=await file.handle.createWritable()
    await writer.write(blob)
    await writer.close()
    return file.name
  }catch(e){
    await writer?.abort().catch(()=>{})
    await folder.removeEntry(file.name).catch(()=>{})
    throw e
  }
}
export function onError(api,error){
  if(error?.name!=='AbortError')api.toast(error?.message||'操作失败，请重试','error')
}
export async function readJSON(file){
  if(file.size>2*1024*1024)throw Error('模板文件超过 2 MiB')
  try{return JSON.parse(await file.text())}catch{throw Error('无法读取模板文件')}
}
export const writeJSON=(name,data)=>writeBlob(fileStem(name)+'.json',new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
