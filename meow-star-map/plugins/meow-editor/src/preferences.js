import {presets} from './recipe.js'
export const workKey='editor.workbench.v1'
export const toolNames={tune:'调整',geometry:'裁切',filters:'滤镜',color:'色彩',advanced:'曲线',mask:'选区',local:'局部',heal:'消除',portrait:'人像',effects:'特效',frame:'边框',save:'导出'}
export const commands={undo:'撤销',redo:'重做',original:'查看原图',project:'保存项目',...toolNames}
export const defaultPrefs={
  order:Object.keys(toolNames),pinned:[],favorites:[],side:'right',width:0,
  keys:{undo:'Control+Z',redo:'Control+Y',original:'B',project:'Control+S'}
}
export function allowedKey(value){
  return typeof value==='string'&&/^(Control\+)?(Alt\+)?(Shift\+)?[A-Z0-9]$/.test(value)
    && !['Control+Shift+Z','Control+R','Control+W','Control+Q','Control+N','Control+T','Control+L','Control+P','Control+F','Control+O','Control+Shift+I','Alt+F'].includes(value)
}
export function validPrefs(v){
  if(!v||Object.keys(v).some(k=>!Object.hasOwn(defaultPrefs,k)))return false
  const unique=(a,check)=>Array.isArray(a)&&new Set(a).size===a.length&&a.every(check)
  const tool=k=>Object.hasOwn(toolNames,k)
  return ['left','right'].includes(v.side)&&(v.width===0||Number.isInteger(v.width)&&v.width>=240&&v.width<=460)
    &&unique(v.order,tool)&&v.order.length===defaultPrefs.order.length&&unique(v.pinned,tool)
    &&unique(v.favorites,k=>presets.some(([id])=>k===id))
    &&v.keys&&typeof v.keys==='object'&&!Array.isArray(v.keys)
    &&Object.keys(defaultPrefs.keys).every(k=>v.keys[k])&&Object.keys(v.keys).every(k=>Object.hasOwn(commands,k))
    &&unique(Object.values(v.keys),allowedKey)
}
export function migratePrefs(value){
  if(!Array.isArray(value?.order))return value
  const additions=['portrait','effects']
  const previous=Object.keys(toolNames).filter(k=>!additions.includes(k))
  if(value.order.length!==previous.length||!previous.every(k=>value.order.includes(k)))return value
  const order=[...value.order]
  order.splice(order.indexOf('save'),0,...additions)
  return {...value,order}
}
export function orderedTools(prefs){
  return [...prefs.order].sort((a,b)=>Number(prefs.pinned.includes(b))-Number(prefs.pinned.includes(a)))
}
