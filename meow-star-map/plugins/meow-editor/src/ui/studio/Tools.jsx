import {useMemo,useRef,useState} from 'react'
import {ImagePlus,Copy,Trash2,Eye,EyeOff,ArrowUp,ArrowDown,Type,ChevronLeft,ChevronRight,Download,Images,Plus,X,GripVertical,Lock,LockOpen} from 'lucide-react'
import {DndContext,closestCenter,PointerSensor,KeyboardSensor,useSensors,useSensor} from '@dnd-kit/core'
import {SortableContext,verticalListSortingStrategy,useSortable,sortableKeyboardCoordinates} from '@dnd-kit/sortable'
import {CSS} from '@dnd-kit/utilities'
import {Choice,Row,Section,Button,SwitchRow,ColorRow,Level,CheckRow} from '../controls.jsx'
import {Thumbnail} from '../Thumbnail.jsx'
import {Select,DialogLayer} from '../motion/index.js'
import {onError} from '../fileTools.js'
import {addMark,families} from '../../studio.js'
import {blends,decorations} from '../../art.js'
import {decoration} from './decoration.js'

export function Dropdown({title,value,items,change}){
  return <Row title={title}><Select aria-label={title} value={value} onChange={e=>change(e.target.value)}>
    {items.map(([key,name])=><option key={key} value={key}>{name}</option>)}
  </Select></Row>
}
export function NumberBox({title,value,min,max,change,unit}){
  const [focused,focus]=useState(null)
  function apply(){
    if(focused!==null&&focused!=='')change(Math.min(max,Math.max(min,Math.round(+focused))))
    focus(null)
  }
  return <label className="mep-row">{title}<span className="mes-number">
    <input type="number" min={min} max={max} aria-label={title} value={focused??value}
      onChange={e=>focus(e.target.value)} onBlur={apply} onKeyDown={e=>{if(e.key==='Enter')e.target.blur()}}/>{unit}</span></label>
}

export function Gallery({api,initial=[],limit,files,choose,cancel,label='选择素材'}){
  const [search,filter]=useState(''),[selected,set]=useState(initial)
  const [page,turn]=useState(0),[favorites,only]=useState(false)
  const rows=files.filter(f=>(!favorites||f.favorite||f.isFavorite)&&[f.fileName,...(Array.isArray(f.tags)?f.tags:[]),f.outfit].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const pages=Math.max(1,Math.ceil(rows.length/36)),i=Math.min(page,pages-1)
  const toggle=id=>{
    if(selected.includes(id))set(selected.filter(v=>v!==id))
    else set(limit===1?[id]:[...selected,id])
  }
  return <DialogLayer onDismiss={cancel} label={label} panelClassName="mes-gallery">
    <h2 tabIndex={-1} data-me-initial-focus>{label}</h2>
    <div className="me-row">
      <input type="search" aria-label="搜索素材" placeholder="文件名、标签或套装" value={search} onChange={e=>{filter(e.target.value);turn(0)}}/>
      <button className="me-btn" aria-pressed={favorites} onClick={()=>{only(!favorites);turn(0)}}>仅收藏</button>
      <button className="me-btn" onClick={()=>set([])} disabled={!selected.length}>清空选择</button>
    </div>
    <div className="mes-library" key={i}>
      {rows.slice(i*36,i*36+36).map(f=>{
        const n=selected.indexOf(f.id)
        return <button key={f.id} type="button" aria-label={f.fileName} title={f.fileName} aria-pressed={n>=0} disabled={limit>1&&selected.length>=limit&&n<0} onClick={()=>toggle(f.id)}>
          <Thumbnail api={api} file={f}/>{n>=0&&<b>{n+1}</b>}<span>{f.fileName}</span></button>
      })}
      {!rows.length&&<p>没有符合条件的素材</p>}
    </div>
    <div className="me-row">
      <button className="me-btn" aria-label="上一页素材" disabled={i===0} onClick={()=>turn(i-1)}><ChevronLeft size={16}/></button>
      <span>{i+1} / {pages}</span>
      <button className="me-btn" aria-label="下一页素材" disabled={i===pages-1} onClick={()=>turn(i+1)}><ChevronRight size={16}/></button>
      <span className="mes-flex">已选 {selected.length} / {limit}</span>
      <button className="me-btn" onClick={cancel}>取消</button>
      <button className="me-btn me-primary" disabled={!selected.length} onClick={()=>choose(selected)}>使用所选</button>
    </div>
    <button className="me-close" aria-label="关闭素材选择" onClick={cancel}><X size={16}/></button>
  </DialogLayer>
}
export function move(list,from,to){
  const copy=[...list]
  copy.splice(to,0,...copy.splice(from,1))
  return copy
}
export function Strip({files,api,chosen,choose,focusSource,update,replace,pick,limit}){
  const drag=useRef(-1)
  const shift=(from,to)=>{
    if(from<0||from===to||to<0||to>=files.length)return
    update(move(files.map(f=>f?.id),from,to));choose(to)
  }
  return <div className="mes-strip">
    <Button title="添加或更换素材" icon={ImagePlus} onClick={pick}/>
    <div className="mes-items">
      {files.map((f,i)=><button key={f?.id??('missing-'+i)} type="button" aria-pressed={chosen===i}
        aria-label={'素材 '+(i+1)+' '+(f?.fileName||'已缺失')} data-tip={f?.fileName} draggable={limit>1}
        onDragStart={e=>{drag.current=i;e.dataTransfer.setData('text/plain',String(i))}}
        onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();shift(drag.current,i);drag.current=-1}}
        onDragEnd={()=>{drag.current=-1}} onClick={()=>focusSource?focusSource(i):choose(i)}>
        {f&&!f.isMissing?<Thumbnail api={api} file={f}/>:<span>缺失</span>}<b>{i+1}</b>
      </button>)}
    </div>
    {files.length>1&&<>
      <Button title="素材前移" icon={ChevronLeft} disabled={chosen<=0} onClick={()=>shift(chosen,chosen-1)}/>
      <Button title="素材后移" icon={ChevronRight} disabled={chosen>=files.length-1} onClick={()=>shift(chosen,chosen+1)}/>
    </>}
    <Button title="替换素材" onClick={replace}>替换</Button>
    <Button title="移除当前素材" icon={Trash2} onClick={()=>{update(files.filter((_,i)=>i!==chosen).map(f=>f?.id));choose(Math.max(0,chosen-1))}}/>
  </div>
}

function DecorationPicker({add,disabled}){
  const [kind,show]=useState('sticker')
  const items=useMemo(()=>decorations.filter(d=>d.kind===kind).map(d=>({
    ...d,thumb:decoration(d.id,d.color,90).toDataURL()
  })),[kind])
  return <>
    <Choice label="装饰素材" value={kind} options={[['sticker','贴纸'],['light','光效']]} change={show}/>
    <div className={'mes-decor mes-'+kind}>{items.map(d=><Button key={d.id} title={'添加'+d.name} disabled={disabled} onClick={()=>add(d)}>
      <img alt="" src={d.thumb}/><span>{d.name}</span>
    </Button>)}</div>
  </>
}
function LayerRow({row,index,mark,selectMark,changeMark}){
  const {attributes,listeners,setNodeRef,setActivatorNodeRef,transform,transition,isDragging}=useSortable({id:index+1,disabled:!!row.locked})
  const name=row.kind==='image'?(row.imageId?'图片水印':'待选择图片'):row.asset?decorations.find(d=>d.id===row.asset)?.name:row.text||'空文字'
  return <div className="me-row mes-sort" data-dragging={isDragging} ref={setNodeRef} style={{transform:CSS.Transform.toString(transform),transition}}>
    <button ref={setActivatorNodeRef} type="button" className="mep-btn mes-grip" {...attributes} {...listeners}
      disabled={!!row.locked} aria-label={'排序图层 '+(index+1)} data-tip="拖动排序，也可用空格和方向键"><GripVertical size={15}/></button>
    <Button className="mes-layer-name" active={index===mark} onClick={()=>selectMark(index)}>{index+1} · {name}</Button>
    <Button title={row.locked?'解锁图层':'锁定图层'} icon={row.locked?Lock:LockOpen} onClick={()=>changeMark(index,{locked:!row.locked})}/>
    <Button title={row.hidden?'显示图层':'隐藏图层'} icon={row.hidden?EyeOff:Eye} onClick={()=>changeMark(index,{hidden:!row.hidden})}/>
  </div>
}
function SortLayers({marks,swap,...props}){
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:4}}),
    useSensor(KeyboardSensor,{coordinateGetter:sortableKeyboardCoordinates}))
  return <DndContext sensors={sensors} collisionDetection={closestCenter} accessibility={{
    screenReaderInstructions:{draggable:'按空格开始移动图层，上下方向键调整顺序，再按空格确认，按 Esc 取消。'},
    announcements:{
      onDragStart:({active})=>'开始移动第 '+active.id+' 层',
      onDragOver:({over})=>over?'移至第 '+over.id+' 层':undefined,
      onDragEnd:({over})=>over?'调整至第 '+over.id+' 层':'保持原顺序',
      onDragCancel:()=>'已取消移动'
    }
  }} onDragEnd={({active,over})=>{if(over&&active.id!==over.id)swap(over.id-1,active.id-1)}}>
    <SortableContext items={marks.map((_,i)=>i+1)} strategy={verticalListSortingStrategy}>
      {marks.map((row,i)=><LayerRow key={i} row={row} index={i} {...props}/>)}
    </SortableContext>
  </DndContext>
}

export function LayersPanel({project:p,write,mark,selectMark,chooseImage,changeMark}){
  const {marks}=p,m=marks[mark]
  const photo=p.kind==='photo'
  const modify=(changes,key)=>changeMark(mark,changes,key)
  const swap=(to,from=mark)=>{write({marks:move(marks,from,to)});selectMark(to)}
  const add=d=>{
    const added=addMark(p,d.kind).marks
    const light=d.kind==='light'
    added[marks.length]={...added[marks.length],x:.5,y:.5,shadow:false,color:d.color,
      size:light?66:22,opacity:light?85:100,blend:light?'screen':'source-over',asset:d.id}
    write({marks:added})
    selectMark(marks.length)
  }
  return <>
    <Section title={(photo?'自由图层':'水印图层')+' · '+marks.length+' / 12'}>
      <div className="mep-pair">
        <Button icon={Type} disabled={marks.length>=12} onClick={()=>{write(addMark(p,'text'));selectMark(marks.length)}}>文字水印</Button>
        <Button icon={Plus} disabled={marks.length>=12} onClick={()=>chooseImage(null)}>图片水印</Button>
      </div>
      {photo&&<DecorationPicker add={add} disabled={marks.length>=12}/>}
      {!!marks.length&&<div className="mes-layer-list">
        {photo?<SortLayers {...{marks,mark,swap,selectMark,changeMark}}/>:marks.map((row,i)=><div key={i} className="me-row">
          <Button active={i===mark} onClick={()=>selectMark(i)}>{i+1} · {row.kind==='image'?(row.imageId?'图片水印':'待选择图片'):row.text||'空文字'}</Button>
          <Button title={row.hidden?'显示图层':'隐藏图层'} icon={row.hidden?EyeOff:Eye} onClick={()=>changeMark(i,{hidden:!row.hidden})}/>
        </div>)}
      </div>}
      <p className="mep-hint">{photo?'拖动画面中的图层，使用手柄缩放和旋转。拖动列表左侧调整顺序，越靠下越靠前。':'在画面上拖动水印。靠下的图层会覆盖上方的图层。'}</p>
    </Section>
    {m&&<Section title={'图层 '+(mark+1)} action={<div className="me-row">
      <Button icon={Copy} title={m.asset?'复制图层':'复制水印'} disabled={marks.length>=12} onClick={()=>{
        const copy={...m,x:m.x+(m.x>.9?-.04:.04),y:m.y+(m.y>.9?-.04:.04)}
        if(photo)copy.locked=false
        write({marks:[...marks.slice(0,mark+1),copy,...marks.slice(mark+1)]})
        selectMark(mark+1)
      }}/>
      <Button icon={ArrowUp} title="图层上移" disabled={!mark||m.locked} onClick={()=>swap(mark-1)}/>
      <Button icon={ArrowDown} title="图层下移" disabled={mark>=marks.length-1||m.locked} onClick={()=>swap(mark+1)}/>
      <Button icon={Trash2} title={m.asset?'移除图层':'移除水印'} disabled={m.locked} onClick={()=>{write({marks:marks.filter((_,i)=>i!==mark)});selectMark(Math.max(0,mark-1))}}/>
    </div>}>
      {m.locked?<Button icon={LockOpen} onClick={()=>modify({locked:false})}>已锁定，解锁后编辑</Button>:<>
      {photo&&<Dropdown title="混合模式" items={blends} value={m.blend||'source-over'} change={blend=>modify({blend})}/>}
      {m.kind==='text'?<>
        <textarea className="mes-field" aria-label="水印文字" rows={2} maxLength={180} value={m.text} onChange={e=>modify({text:e.target.value},'text')}/>
        <Dropdown title="水印字体" value={m.font} items={families.map(f=>[f,f])} change={font=>modify({font})}/>
        <ColorRow title="文字颜色" value={m.color} change={color=>modify({color},'color')}/>
        <CheckRow title="加粗" value={m.bold} change={bold=>modify({bold})}/>
      </>:m.asset?<ColorRow title="装饰颜色" value={m.color} change={color=>modify({color},'color')}/>:
        <Button className="mep-wide" onClick={()=>chooseImage(mark)}>{m.imageId?'更换水印图片':'选择水印图片'}</Button>}
      <CheckRow title="阴影" value={m.shadow} change={shadow=>modify({shadow})}/>
      <Level label={photo?'图层大小':'水印大小'} min={1} max={m.kind==='text'?30:100} value={m.size} reset={m.kind==='text'?5:20} unit="%" change={size=>modify({size},'size')}/>
      <Level label="不透明度" value={m.opacity} unit="%" reset={90} change={opacity=>modify({opacity},'opacity')}/>
      <Level label={photo?'图层旋转':'旋转水印'} min={-180} max={180} value={m.rotation} unit="°" change={rotation=>modify({rotation},'rotate')}/>
      {['x','y'].map(axis=><Level key={axis} label={axis==='x'?'水平位置':'垂直位置'} value={Math.round(m[axis]*100)} reset={50} unit="%" change={v=>modify({[axis]:v/100},axis)}/>)}
      {photo&&<div className="mep-pair">
        <Button onClick={()=>modify({x:.5})}>水平居中</Button>
        <Button onClick={()=>modify({y:.5})}>垂直居中</Button>
      </div>}
      </>}
    </Section>}
  </>
}
export function ExportButtons({api,submit,disabled,ready=true}){
  const [busy,set]=useState(false)
  async function output(toLibrary){
    if(busy)return
    set(true)
    try{await submit(toLibrary)}catch(e){onError(api,e)}finally{set(false)}
  }
  return <div className="mes-save">
    <Button className="mep-wide" icon={Download} disabled={disabled||busy||!ready} onClick={()=>output(false)}>另存到文件夹</Button>
    <Button className="mep-primary" icon={Images} disabled={disabled||busy||!ready} onClick={()=>output(true)}>保存到图库</Button>
  </div>
}
export function OutputSettings({project:p,write,hideEdge=false}){
  const anim=p.kind==='animation'
  return <Section title="输出设置">
    <Choice label="作品格式" value={p.format} options={anim?[['webp','WebP'],['gif','GIF']]:[['png','PNG'],['jpeg','JPEG'],['webp','WebP']]} change={format=>write({format,...(format==='jpeg'?{transparent:false}:{})})}/>
    {!hideEdge&&<><NumberBox title="输出长边" value={p.edge} min={64} max={anim?2048:6144} unit="px" change={edge=>write({edge})}/>
    <div className="mes-sizes">{(anim?[480,800,1200,1920]:[1080,1800,2400,4096]).map(edge=>
      <Button key={edge} active={edge===p.edge} onClick={()=>write({edge})}>{edge}</Button>)}</div></>}
    {p.format!=='png'&&<Level label={p.format==='gif'?'调色板精度':'画质'} value={p.quality} min={1} change={quality=>write({quality},'quality')} reset={92}/>}
    {p.format!=='jpeg'&&<SwitchRow title="透明背景" value={p.transparent} change={transparent=>write({transparent})}/>}
    {!p.transparent&&<ColorRow title="背景颜色" value={p.background} change={background=>write({background},'background')}/>}
    {p.format==='gif'&&<p className="mep-hint">GIF 只支持全透明或完全不透明，时长精确到 10 毫秒。</p>}
  </Section>
}
