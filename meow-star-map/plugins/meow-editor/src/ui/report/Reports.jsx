import {useMemo,useState} from 'react'
import {ImagePlus,Copy,ArrowUpRight} from 'lucide-react'
import {periodStats} from '../../report.js'
import {Canvas,Loading,useAsset} from '../studio/Surface.jsx'
import {Dropdown,Gallery,ExportButtons} from '../studio/Tools.jsx'
import {Choice,Button,Section,CheckRow,Row} from '../controls.jsx'
import {encodeCanvas} from '../studio/render.js'
import {renderPoster,themes,modules,comparison} from './poster.js'
import './report.css'

const annual='全年'
export function Reports({api,data,library,active}){
  if(!data.periods)return <div className="mi-card mi-note">这份洞察来自旧版本。点击「更新洞察」即可查看年度和月度报告。</div>
  const years=Object.keys(data.periods).filter(k=>k.length===4).sort().reverse()
  if(!years.length)return <div className="mi-card mi-note">没有可用的拍摄日期。请检查图库内容后更新洞察。</div>
  return <ReportEditor {...{api,data,library,active,years}}/>
}
function ReportEditor({api,data,library,active,years}){
  const [y,changeYear]=useState(years[0]),[month,changeMonth]=useState('00')
  const [theme,choose]=useState('magazine'),[title,rename]=useState(''),[credit,sign]=useState('')
  const [covers,select]=useState({}),[gallery,show]=useState(false),[large,zoom]=useState(false)
  const [fields,toggle]=useState(['persona','previous','hours','chart','colors'])
  const [format,setFormat]=useState('png'),[width,setWidth]=useState(2160),[caption,setCaption]=useState(0)
  const year=years.includes(y)?y:years[0]
  const key=year+(month==='00'?'':'-'+month)
  const stats=useMemo(()=>periodStats(data,key),[data,key])
  const rows=useMemo(()=>stats.ids.map(i=>library.index.get(i)).filter(Boolean),[stats,library])
  const ids=useMemo(()=>(covers[key]||rows.slice(0,theme==='diary'?3:1).map(f=>f.id)).filter(id=>library.index.has(id)),[key,rows,covers,theme,library])
  const props={theme,title,credit,fields}
  async function load(edge,signal,progress,full){
    const images=[]
    for(const [i,id] of ids.entries()){
      progress?.(i,ids.length)
      images.push(await api.picture(id,{},edge,signal,full))
    }
    return images
  }
  const source=useAsset(active&&!!stats.count,[api,ids],(signal,progress)=>load(1000,signal,progress,false))
  const poster=useMemo(()=>source.value&&renderPoster(stats,source.value,{theme,title,credit,fields},900),[stats,source.value,theme,title,credit,fields])
  const submit=toLibrary=>api.exportWork({id:ids[0]||stats.sourceId,label:'报告',format,toLibrary,produce:async(signal,progress)=>{
    const imgs=await load(width,signal,(i,total)=>progress('读取封面照片',i,total),true)
    const canvas=renderPoster(stats,imgs,props,width)
    signal.throwIfAborted()
    return encodeCanvas(canvas,format,95)
  }})
  const copy=async()=>{
    try{await navigator.clipboard.writeText(stats.captions[caption][1]);api.toast('已复制报告文案','success')}
    catch{api.toast('请选中下方文案手动复制')}
  }
  return <div className="me-editor mer">
    <div className="mer-preview">
      <header><strong>{stats.name} · {month==='00'?'年度报告':'月度报告'}</strong>
        <Button icon={ArrowUpRight} active={large} disabled={!poster} onClick={()=>zoom(!large)}>{large?'适应窗口':'放大查看'}</Button></header>
      <div className="mer-sheet" data-full={large}>
        {!stats.count?<p>{stats.name}没有拍摄记录，请选择其他月份或全年。</p>:poster?<Canvas canvas={poster}/>:<Loading source={source}/>}
      </div>
      {stats.count>0&&<div className="mer-caption">
        <div className="me-row">
          {stats.captions.map(([name],i)=><Button key={name} active={caption===i} onClick={()=>setCaption(i)}>{name}</Button>)}
          <Button icon={Copy} title="复制文案" onClick={copy}>复制文案</Button>
        </div>
        <p>{stats.captions[caption][1]}</p>
      </div>}
    </div>
    <div className="mes-side">
      <div className="mes-settings">
        <Section title="报告期间">
          <Dropdown title="年份" value={year} items={years.map(s=>[s,s+' 年'])} change={changeYear}/>
          <Dropdown title="月份" value={month} change={changeMonth} items={Array.from({length:13},(_,i)=>{
            const m=String(i).padStart(2,'0')
            return [m,i?i+' 月 · '+(data.periods[year+'-'+m]?.count||0)+' 项':annual]
          })}/>
          <p className="mep-hint">{stats.photos} 张照片 · {stats.videos} 段视频 · {stats.activeDays} 个拍摄日<br/>{comparison(stats)}</p>
        </Section>
        <Section title="海报模板">
          <div className="mep-pair">{themes.map(([id,name,bg,ink,accent])=><Button key={id} active={theme===id} onClick={()=>choose(id)}>
            <i className="mer-swatch" style={{background:bg,borderColor:ink,color:accent}}/> {name}</Button>)}</div>
          <input aria-label="报告标题" placeholder={stats.month?'我的月度影像':'我的年度影像'} value={title} onChange={e=>rename(e.target.value)} maxLength={32}/>
          <input aria-label="报告署名" placeholder="署名（可选）" value={credit} onChange={e=>sign(e.target.value)} maxLength={32}/>
          <div className="mep-pair"><Button disabled={!rows.length} icon={ImagePlus} onClick={()=>show(true)}>选择封面</Button>
            <Button disabled={!ids.length} onClick={()=>select({...covers,[key]:[]})}>移除封面</Button></div>
          <div className="mer-photos">{ids.map(id=><img alt="报告封面" key={id} src={api.thumb(library.index.get(id))}/>)}</div>
          <p className="mep-hint">可从本期挑选 1 至 4 张照片，按选择顺序排版。海报不含实拍坐标及账号信息。</p>
        </Section>
        <Section title="显示内容">
          <div className="mep-pair">
            {modules.map(([id,title])=><CheckRow key={id} title={title} value={fields.includes(id)} change={yes=>toggle(yes?[...fields,id]:fields.filter(k=>k!==id))}/>)}
          </div>
          <p className="mep-hint">没有数据的栏目会自动省略。优先使用拍摄日期，缺少时按文件日期统计。早晨为 6 至 10 时，深夜为 22 时至次日 6 时。</p>
        </Section>
        <Section title="导出海报">
          <Choice label="海报格式" value={format} change={setFormat} options={[[ 'png','PNG'],['jpeg','JPEG']]}/>
          <Choice label="海报宽度" value={width} change={setWidth} options={[[1080,'1080 px'],[2160,'2160 px']]}/>
          {poster&&<Row title="成图大小">{width} × {Math.round(poster.height*width/poster.width)}</Row>}
        </Section>
      </div>
      <ExportButtons submit={submit} api={api} ready={!!poster}/>
    </div>
    {gallery&&<Gallery label="选择本期封面照片" files={rows} api={api} initial={ids} limit={4} choose={value=>{select({...covers,[key]:value});show(false)}} cancel={()=>show(false)}/>}
  </div>
}
