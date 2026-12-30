import {useEffect,useState} from 'react'
import {onError} from './fileTools.js'

export function useCollection(api,kind){
  const [list,set]=useState(null)
  useEffect(()=>{
    let stale=false
    const off=api.state.subscribe(kind,items=>{stale=true;set(items)})
    api.state.collection(kind).then(items=>{if(!stale)set(items)}).catch(e=>onError(api,e))
    return ()=>{stale=true;off()}
  },[api,kind])
  return [list,items=>api.state.saveCollection(kind,items)]
}
