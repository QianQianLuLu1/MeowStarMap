import {useEffect,useState,useLayoutEffect,useMemo,useRef} from 'react'
import Konva from 'konva/lib/Core'
import {Rect} from 'konva/lib/shapes/Rect'
import {Transformer} from 'konva/lib/shapes/Transformer'
import {Image as ImageNode} from 'konva/lib/shapes/Image'
import {LoaderCircle,ImagePlus} from 'lucide-react'
import {Button} from '../controls.jsx'
import {loadMarks,markNode} from './render.js'
import {snapPoint} from '../../art.js'

export function useAsset(active,keys,load){
  const [retry,again]=useState(0),[result,set]=useState({})
  const key=useMemo(()=>({}),[active,...keys,retry])
  useEffect(()=>{
    if(!active){set({});return}
    const ac=new AbortController()
    const report=(done,total)=>{if(!ac.signal.aborted)set({key,message:'读取素材 '+(done+1)+' / '+total})}
    Promise.resolve().then(()=>load(ac.signal,report)).then(value=>{
      if(!ac.signal.aborted)set({key,value})
    },e=>{if(!ac.signal.aborted)set({key,error:e.message||'无法生成画面'})})
    return ()=>ac.abort()
  },[key])
  const state=result.key===key?result:{}
  return {...state,pending:active&&!state.value&&!state.error,retry:()=>again(n=>n+1)}
}
export function Empty({choose,text='选择照片开始创作',hint,action='选择素材'}){
  return <div className="mes-empty"><ImagePlus aria-hidden size={36} strokeWidth={1.35}/><h3>{text}</h3>
    {hint&&<p>{hint}</p>}<Button className="mep-primary" onClick={choose}>{action}</Button></div>
}
export function Loading({source}){
  return <div className="mes-empty">{source?.error?<><p role="alert">{source.error}</p>
    {source.retry&&<Button className="mep-wide" onClick={source.retry}>重新载入</Button>}</>:
    <><LoaderCircle className="me-spin" size={24}/><span role="status">{source?.message||'生成预览'}</span></>}</div>
}

export function Canvas({canvas}){
  const ref=useRef(null)
  useLayoutEffect(()=>{
    if(!canvas)return
    ref.current.replaceChildren(canvas)
    return ()=>canvas.remove()
  },[canvas])
  return <div className="mes-canvas" ref={ref}/>
}
const bound=v=>Math.min(1,Math.max(0,v))
export function Surface({canvas,cells,children,active,api,project:p,mark,selectMark,changeMark,adjust,chooseCell,selected,label}){
  const box=useRef(null),mount=useRef(null),events=useRef({})
  const backdrop=useRef(null)
  const photo=p.kind==='photo'
  const composite=photo&&p.marks.some(m=>!m.hidden&&m.blend&&m.blend!=='source-over')
  const [size,setSize]=useState(null)
  const width=canvas.width,height=canvas.height
  const refs=p.marks.filter(m=>m.imageId&&!m.hidden).map(m=>m.imageId).join()
  const source=useAsset(active&&!!refs,[refs],signal=>loadMarks(api,p,signal))
  events.current={adjust,selectMark,changeMark,chooseCell,cells,project:p}
  useLayoutEffect(()=>{
    if(!active)return
    const resize=()=>{
      const w=box.current.clientWidth,h=box.current.clientHeight
      if(!w||!h)return
      const scale=Math.min(w/width,h/height)
      setSize({width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))})
    }
    const obs=new ResizeObserver(resize);obs.observe(box.current);resize()
    return ()=>obs.disconnect()
  },[active,width,height])
  // Keep a drag alive while a crop repaints the background canvas.
  useLayoutEffect(()=>{backdrop.current?.image(canvas)},[canvas])
  useLayoutEffect(()=>{
    if(!size||!active)return
    const stage=new Konva.Stage({container:mount.current,...size})
    const layer=new Konva.Layer()
    stage.add(layer)
    layer.scale({x:size.width/width,y:size.height/height})
    if(composite){
      backdrop.current=new ImageNode({image:canvas,width,height,listening:false})
      layer.add(backdrop.current)
    }
    const scale=width/size.width
    const guide={visible:false,listening:false,fill:'#ff497d',shadowColor:'#fff',shadowBlur:scale*2}
    const vertical=new Rect({...guide,width:scale,height})
    const horizontal=new Rect({...guide,width,height:scale})
    const border=new Rect({stroke:'white',strokeWidth:scale*1.4,dash:[scale*5,scale*4],
      visible:false,listening:false,shadowColor:'black',shadowBlur:scale*3})
    const handles=photo?new Transformer({
      keepRatio:true,flipEnabled:false,centeredScaling:true,rotateAnchorOffset:22*scale,
      enabledAnchors:['top-left','top-right','bottom-left','bottom-right'],
      anchorSize:9*scale,anchorCornerRadius:2*scale,anchorStroke:'#db3366',anchorFill:'white',
      borderStroke:'#db3366',borderStrokeWidth:1.2*scale,rotationSnaps:[0,45,90,135,180,225,270,315]
    }):null
    const select=node=>{
      if(handles){handles.nodes(node&&node.draggable()?[node]:[]);return}
      if(node)border.setAttrs({...node.getClientRect({relativeTo:layer,skipShadow:true}),visible:true})
      else border.hide()
    }
    let selectedNode
    p.marks.forEach((m,i)=>{
      const node=markNode(m,source.value||new Map(),width,height)
      if(!node)return
      layer.add(node)
      if(m.locked){node.listening(false);return}
      node.draggable(true)
      const targets=p.marks.filter((t,k)=>i!==k&&!t.hidden)
      node.dragBoundFunc(pos=>{
        if(!photo)return {x:bound(pos.x/size.width)*size.width,y:bound(pos.y/size.height)*size.height}
        const point=snapPoint(pos,size.width,size.height,targets)
        vertical.setAttrs({visible:point.vertical!==null,x:point.vertical*width/size.width})
        horizontal.setAttrs({visible:point.horizontal!==null,y:point.horizontal*height/size.height})
        return {x:point.x,y:point.y}
      })
      node.on('mouseenter',()=>{stage.container().style.cursor='move'})
      node.on('mouseleave',()=>{stage.container().style.cursor=''})
      node.on('click tap',()=>{events.current.selectMark(i);select(node)})
      node.on('dragstart',()=>select(node))
      node.on('dragmove',()=>{if(!handles)select(node)})
      node.on('dragend',()=>{
        vertical.hide();horizontal.hide()
        events.current.selectMark(i)
        events.current.changeMark(i,{x:bound(node.x()/width),y:bound(node.y()/height)})
      })
      if(handles)node.on('transformend',()=>{
        const size=Number((m.size*node.scaleX()).toFixed(1))
        const rotation=Math.round(((node.rotation()%360+540)%360)-180)
        events.current.changeMark(i,{x:bound(node.x()/width),y:bound(node.y()/height),
          size:Math.min(m.kind==='text'?30:100,Math.max(1,size)),rotation})
      })
      if(i===mark)selectedNode=node
    })
    layer.add(vertical,horizontal,handles||border)
    select(selectedNode)
    let drag
    function position(){
      const pt=stage.getPointerPosition()
      return pt?{x:pt.x*width/size.width,y:pt.y*height/size.height}:null
    }
    stage.on('pointerdown',e=>{
      if(e.target!==stage)return
      const start=position()
      const i=start&&events.current.cells?.findIndex(r=>start.x>=r.x&&start.x<=r.x+r.w&&start.y>=r.y&&start.y<=r.y+r.h)
      if(i==null||i<0)return
      drag={start,i,cell:events.current.cells[i],a:events.current.project.adjustments[i]}
      events.current.chooseCell(i)
      select(null)
      e.evt.target.setPointerCapture?.(e.evt.pointerId)
      stage.container().style.cursor='grabbing'
    })
    stage.on('pointermove',()=>{
      const point=position()
      if(!drag||!point)return
      const {start,i,cell,a}=drag
      const clip=x=>Math.max(-5,Math.min(5,x))
      events.current.adjust(i,{dx:clip(a.dx+(point.x-start.x)/cell.w),dy:clip(a.dy+(point.y-start.y)/cell.h)},'move')
    })
    stage.on('pointerup pointercancel',()=>{drag=null;stage.container().style.cursor=''})
    stage.draw()
    return ()=>{backdrop.current=null;stage.destroy()}
  },[active,source.value,p.marks,size,width,height,mark,composite,photo])
  const cell=cells?.[selected]
  return <div className="mes-surface" ref={box}>
    <div className="mes-board" role="img" aria-label={label} style={size||{visibility:'hidden',width:1,height:1}}>
      {children}
      <div hidden={composite} className="mes-base"><Canvas canvas={canvas}/></div>
      <div ref={mount} className="mes-ink" data-pan={!!cell}/>
      {cell&&cells.length>1&&<div className="mes-cell" style={{left:cell.x*100/width+'%',top:cell.y*100/height+'%',width:cell.w*100/width+'%',height:cell.h*100/height+'%'}}/>}
    </div>
    {source.error&&<div className="mes-alert" role="alert">图片图层不可用 · {source.error}</div>}
  </div>
}
