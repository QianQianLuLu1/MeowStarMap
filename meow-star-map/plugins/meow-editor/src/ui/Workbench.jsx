import {createContext,useContext,useState,useEffect,useLayoutEffect,useRef} from 'react'
import {DndContext,PointerSensor,KeyboardSensor,closestCenter,useSensor,useSensors} from '@dnd-kit/core'
import {SortableContext,useSortable,verticalListSortingStrategy,arrayMove,sortableKeyboardCoordinates} from '@dnd-kit/sortable'
import {CSS} from '@dnd-kit/utilities'
import {Group,Panel,Separator} from 'react-resizable-panels'
import {parseKeybinding,matchKeybindingPress} from 'tinykeys'
import {GripVertical,Pin,X} from 'lucide-react'
import {workKey,defaultPrefs,validPrefs,migratePrefs,commands,toolNames,allowedKey,orderedTools} from '../preferences.js'
import {DialogLayer} from './motion/index.js'
import './workspace.css'

export const Preferences=createContext({prefs:defaultPrefs,change:()=>{}})
export const useWorkbench=()=>useContext(Preferences)
export function usePreferences(api){
  const [prefs,set]=useState(defaultPrefs)
  const current=useRef(prefs),queue=useRef(Promise.resolve())
  const reload=async()=>{
    const v=migratePrefs(await api.storage.get(workKey))
    current.current=validPrefs(v)?v:defaultPrefs
    set(current.current)
  }
  useEffect(()=>{reload().catch(()=>api.toast('未能读取工作台设置','error'))},[api])
  function change(changes){
    const next={...current.current,...changes}
    if(!validPrefs(next))return
    current.current=next
    set(next)
    queue.current=queue.current.then(()=>api.storage.set(workKey,next)).catch(()=>api.toast('工作台设置未保存','error'))
  }
  return {prefs,change,reload}
}
export function shortcut(event,prefs){
  if(event.isComposing||event.defaultPrevented||event.target?.closest?.('input,textarea,select,video,[contenteditable=true],[data-me-portal-host]'))return
  if(event.ctrlKey&&event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='z')return 'redo'
  return Object.keys(prefs.keys).find(k=>matchKeybindingPress(event,parseKeybinding(prefs.keys[k])[0]))
}
export const keyLabel=(prefs,key)=>prefs.keys[key]?.replace('Control','Ctrl').replaceAll('+',' + ')
function ToolRow({id,prefs,patch}){
  const {attributes,listeners,setNodeRef,transform,transition,isDragging}=useSortable({id})
  const pinned=prefs.pinned.includes(id)
  return <div className="me-row me-drag-tool" ref={setNodeRef} style={{transform:CSS.Transform.toString(transform),transition,zIndex:isDragging?1:0}}>
    <button className="me-btn" {...attributes} {...listeners} aria-label={'移动'+toolNames[id]}><GripVertical size={16}/></button>
    <span>{toolNames[id]}</span>
    <button className="me-btn" aria-label={'固定'+toolNames[id]} aria-pressed={pinned}
      onClick={()=>patch({pinned:pinned?prefs.pinned.filter(k=>k!==id):[...prefs.pinned,id]})}><Pin size={14}/>{pinned?'已固定':'固定'}</button>
  </div>
}
export function Customize({close}){
  const {prefs,change}=useWorkbench()
  const [value,set]=useState(prefs),[tab,show]=useState('panel'),[capture,listen]=useState(null),[warning,warn]=useState('')
  const patch=part=>set(prev=>({...prev,...part}))
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:5}}),useSensor(KeyboardSensor,{coordinateGetter:sortableKeyboardCoordinates}))
  function record(e,k){
    if(capture!==k||e.key==='Tab')return
    e.preventDefault();e.stopPropagation()
    const code=e.code.replace(/^(Key|Digit)/,'')
    if(!/^[A-Z0-9]$/.test(code)){warn('请使用字母或数字，可搭配 Ctrl、Alt、Shift');return}
    const binding=(e.ctrlKey?'Control+':'')+(e.altKey?'Alt+':'')+(e.shiftKey?'Shift+':'')+code
    const other=Object.keys(value.keys).find(key=>key!==k&&value.keys[key]===binding)
    if(other||!allowedKey(binding)){warn(other?'与「'+commands[other]+'」冲突':'该组合已被保留');return}
    patch({keys:{...value.keys,[k]:binding}});listen(null);warn('')
  }
  const order=orderedTools(value)
  return <DialogLayer onDismiss={close} label="个性化工作台" panelClassName="me-personal">
    <h2 data-me-initial-focus tabIndex={-1}>个性化工作台</h2>
    <button className="me-close" onClick={close} aria-label="关闭工作台设置"><X size={17}/></button>
    <div className="me-row">{[['panel','工具与面板'],['keys','快捷键']].map(([id,title])=>
      <button className="me-btn" key={id} aria-pressed={tab===id} onClick={()=>{show(id);warn('')}}>{title}</button>)}</div>
    <div className="me-options">{tab==='panel'?<>
      <div className="me-setting-line">编辑面板<div className="me-row">{[['left','左侧'],['right','右侧']].map(([side,title])=>
        <button className="me-btn" key={side} aria-pressed={value.side===side} onClick={()=>patch({side})}>{title}</button>)}</div></div>
      <div className="me-setting-line"><label htmlFor="me-width">宽度 · {value.width?value.width+' px':'自动'}</label>
        <input id="me-width" type="range" min={240} max={460} value={value.width||300} onChange={e=>patch({width:+e.target.value})}/></div>
      <p>拖动手柄排序，固定的工具排在最前。窄窗口自动切换为上下布局。</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({active,over})=>{
        if(!over||over.id===active.id)return
        const pinned=new Set(value.pinned)
        if(pinned.has(over.id))pinned.add(active.id);else pinned.delete(active.id)
        patch({order:arrayMove(order,order.indexOf(active.id),order.indexOf(over.id)),pinned:[...pinned]})
      }}>
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          {order.map(id=><ToolRow key={id} id={id} prefs={value} patch={patch}/>)}
        </SortableContext>
      </DndContext>
    </>:<>
      <p>点击快捷键后按下新组合。编辑工具仅在图片编辑页生效。</p>
      {Object.entries(commands).map(([k,label])=><div key={k} className="me-setting-line">{label}
        <div className="me-row">
          <button className="me-btn" aria-label={'设置快捷键 '+label} aria-pressed={capture===k}
            onClick={()=>{listen(k);warn('')}} onBlur={()=>listen(null)} onKeyDown={e=>record(e,k)}>
            {capture===k?'请按键…':keyLabel(value,k)||'未设置'}</button>
          {value.keys[k]&&!defaultPrefs.keys[k]&&<button className="me-btn" aria-label={'清除快捷键 '+label} onClick={()=>{
            const keys={...value.keys};delete keys[k];patch({keys})
          }}><X size={14}/></button>}
        </div>
      </div>)}
    </>}</div>
    {warning&&<div role="alert">{warning}</div>}
    <div className="me-row"><button className="me-btn" onClick={()=>{set({...defaultPrefs,favorites:prefs.favorites});warn('')}}>恢复默认</button>
      <button className="me-btn me-primary" style={{marginLeft:'auto'}} onClick={()=>{change(value);close()}}>保存设置</button></div>
  </DialogLayer>
}

// Keep React children keyed across changes of side and compact mode so the editor never loses its history.
export function PanelLayout({root,children,...props}){
  const {prefs,change}=useWorkbench()
  const [compact,set]=useState(false)
  const ref=useRef(null)
  useLayoutEffect(()=>{
    const wrapper=root.current.parentElement
    const observer=new ResizeObserver(([entry])=>{
      if(entry.contentRect.width)set(entry.contentRect.width<=622)
    })
    observer.observe(wrapper)
    return ()=>observer.disconnect()
  },[root])
  useLayoutEffect(()=>{
    const size=prefs.width||Math.max(255,Math.min(330,root.current.clientWidth*.23))
    if(!compact&&root.current.clientWidth>622)ref.current?.resize(size+'px')
  },[prefs.width,prefs.side,compact])
  const side=!compact&&prefs.side==='left'
  const central=<Panel key="main" id="main" minSize={compact?'35%':'260px'}>{children[0]}</Panel>
  const panel=<Panel key="options" panelRef={ref} id="options" minSize={compact?'28%':'240px'} maxSize={compact?'65%':'460px'}
    defaultSize={compact?'45%':(prefs.width||300)+'px'} groupResizeBehavior={compact?'preserve-relative-size':'preserve-pixel-size'}>{children[1]}</Panel>
  return <Group {...props} elementRef={root} orientation={compact?'vertical':'horizontal'} data-side={side?'left':'right'}
    onLayoutChanged={(_,meta)=>{if(!compact&&meta.isUserInteraction){
      const width=Math.round(root.current?.querySelector('.mep-panel')?.getBoundingClientRect().width)
      if(width)change({width})
    }}}>
    {side?panel:central}
    <Separator className="me-divider" aria-label="调整编辑面板宽度"/>
    {side?central:panel}
  </Group>
}
