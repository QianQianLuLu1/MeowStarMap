import {StudioEffects} from '../Effects.jsx'
import {useMemo,useState} from 'react'
import {FlipHorizontal2,FlipVertical2,RotateCcw} from 'lucide-react'
import {Section,Button,Choice,Level,SwitchRow,CheckRow} from '../controls.jsx'
import {blankAdjustment,limits} from '../../studio.js'
import {geometry,layoutId,layoutOptions,ratios} from './geometry.js'
import {TEMPLATES} from './templates.ts'
import {encodeCanvas,loadPhoto,loadMarks,stamp,photoPreview,photoCanvas,photoTiles,paper} from './render.js'
import {Dropdown,Strip,LayersPanel,ExportButtons,OutputSettings} from './Tools.jsx'
import {Surface,Empty,Loading,useAsset,Canvas} from './Surface.jsx'
import {gameTemplate,gameTemplates,tileBoxes,photoEdge} from '../../art.js'
import {captionData,gameGeometry} from './gameCards.js'
import {ShareSize,fitCanvas} from '../ShareSize.jsx'

export const dateTemplates=[['frame','留白信息卡'],['watermark','叠印信息卡'],['filmCard','相纸信息卡']]
const join=(a,b)=>String(a)+' × '+b
const tabs=[['layout','排版'],['card','模板'],['marks','水印'],['fx','特效'],['output','导出']]
const photoTabs=tabs.map(([key,title])=>[key,key==='marks'?<><span>水印</span><span>图层</span></>:title])
const types={photo:['选择照片开始拼图','支持单图装饰、照片对照、长图和多图排版，最多 36 张。'],
  video:['选择照片或视频','可混排最多 36 项素材，剪辑、添加转场与配乐后导出 MP4。'],
  animation:['选择动图或多张照片','可展开 GIF、动态 WebP 的原始帧，也可把多张照片串成动图。']}

export function Pane({props,stage,side,save,position,items}){
  const {api,project:p,files,pick,index,setIndex,updateSources,replace}=props
  const [title,hint]=types[p.kind]
  return <div className="mes-work">
    <div className="mes-center">
      <div className="mes-view">{!files.length?<Empty text={title} hint={hint} choose={pick}/>:stage}</div>
      {files.length>0&&position}
      {files.length>0&&(items||<Strip {...{api,files,chosen:index,choose:setIndex,focusSource:props.focusSource,update:updateSources,replace,pick,limit:limits[p.kind]}}/>)}
    </div>
    <aside className="mes-side">
      <div className="mes-settings">{side}</div>
      {save}
    </aside>
  </div>
}
function Layout({project:p,write,adjust,index}){
  const a=p.adjustments[index],n=p.ids.length
  const multi=gameTemplate(p.card)?.slots||TEMPLATES.find(t=>t.id===p.card)?.slots
  return <>
    <Section title="画布">
      <SwitchRow title="使用编辑草稿" value={p.edits} change={edits=>write({edits})}/>
      {multi?<p className="mep-hint">当前模板使用独立画格，按素材顺序排版。</p>:<>
        {n>1&&<Dropdown title="拼图布局" value={layoutId(p)} items={layoutOptions(n)} change={layoutId=>write({layoutId})}/>}
        <Dropdown title="画布比例" value={p.ratio} items={ratios.map(r=>[r,r==='auto'?'跟随布局':r])} change={ratio=>write({ratio})}/>
        {n>1&&<Level label="格间距" value={p.gap} max={60} reset={10} change={gap=>write({gap},'gap')}/>}
        <Level label="外边距" value={p.padding} max={90} reset={12} change={padding=>write({padding},'padding')}/>
        <Level label="画格圆角" value={p.radius} max={160} reset={8} change={radius=>write({radius},'radius')}/>
      </>}
    </Section>
    {a&&<Section title={'第 '+(index+1)+' 张 · 取景'} action={<Button icon={RotateCcw} title="重置取景" onClick={()=>adjust(index,blankAdjustment())}/>}>
      <Level label="放大" min={100} max={600} unit="%" value={Math.round(a.zoom*100)} reset={100} change={v=>adjust(index,{zoom:v/100},'zoom')}/>
      <Level label="旋转画面" min={-180} max={180} unit="°" value={a.rotation} change={rotation=>adjust(index,{rotation},'rotate')}/>
      <div className="mep-pair"><Button icon={FlipHorizontal2} active={a.flipX} onClick={()=>adjust(index,{flipX:!a.flipX})}>水平翻转</Button>
        <Button icon={FlipVertical2} active={a.flipY} onClick={()=>adjust(index,{flipY:!a.flipY})}>垂直翻转</Button></div>
      <Level label="水平偏移" min={-200} max={200} unit="%" value={Math.round(a.dx*100)} change={v=>adjust(index,{dx:v/100},'dx')}/>
      <Level label="垂直偏移" min={-200} max={200} unit="%" value={Math.round(a.dy*100)} change={v=>adjust(index,{dy:v/100},'dy')}/>
      <p className="mep-hint">放大后可拖动画面调整取景。模板模式可用滑杆定位。</p>
    </Section>}
  </>
}
function GameTemplates({project:p,write,files,source,retry}){
  const current=gameTemplate(p.card)
  const defaults=files.length?captionData(files[0],source?.details,p.gameText):{}
  const group=current?.group
  const thumbs=useMemo(()=>{
    if(!source)return {}
    return Object.fromEntries(gameTemplates.map(t=>{
      const images=Array.from({length:t.slots},(_,i)=>source.images[i%source.images.length])
      const sample={...p,card:t.id,adjustments:images.map(blankAdjustment),gameText:{}}
      return [t.id,photoPreview(sample,files,{...source,images,sizes:images},148).canvas.toDataURL('image/jpeg',.88)]
    }))
  },[source])
  return <Section title="游戏摄影" action={<Button className="mep-minor" active={p.card==='none'} onClick={()=>write({card:'none'})}>不套模板</Button>}>
    {source?.details.message&&<div className="me-row"><p role="status" className="mep-hint">{source.details.message}</p><Button onClick={retry}>重新读取</Button></div>}
    {current&&group!=='九宫格'&&!!files.length&&<div className="mes-caption">
      <div className="me-row"><strong>{current.name}</strong><Button onClick={()=>write({gameText:{}})}>恢复自动填写</Button></div>
      {[['title',group==='套装展示卡'?'套装名称':'标题'],['subtitle','副标题'],['date','拍摄时间'],['place','游戏地点']].map(([key,name])=>
        <label key={key}>{name}<input value={defaults[key]||''} maxLength={64} placeholder={key==='subtitle'?'选填':'无数据，可手填'}
          onChange={e=>write({gameText:{...p.gameText,[key]:e.target.value}},'caption-'+key)}/></label>)}
      <p className="mep-hint">自动读取第一张的套装标注和拍摄信息。手填内容会随项目和模板保存。</p>
    </div>}
    <p className="mep-hint">已选 {files.length} 张。请按标注的张数选择照片，拖动底部缩略图可换序。</p>
    {['套装展示卡','角色海报','时尚杂志','九宫格'].map(group=><div key={group} className="mes-games">
      <strong>{group}</strong>
      <div>{gameTemplates.filter(t=>t.group===group).map(t=><Button key={t.id} active={t.id===p.card}
        title={t.name+' · 需要 '+t.slots+' 张'} disabled={files.length!==t.slots} onClick={()=>write({card:t.id})}>
        {thumbs[t.id]&&<img alt="" src={thumbs[t.id]}/>}<span>{t.name}</span><small>{t.slots} 张</small>
      </Button>)}</div>
    </div>)}
    <p className="mep-hint">九宫格可在「导出」中保存合图，或逐格输出 9 张方图。</p>
  </Section>
}
function Templates(props){
  const {project:p,write}=props
  const current=TEMPLATES.find(t=>t.id===p.card)
  return <>
    <GameTemplates {...props}/>
    <Section title="照片模板">
      <div className="mep-pair">{TEMPLATES.map(t=><Button key={t.id} active={p.card===t.id} disabled={!!t.slots&&p.ids.length!==t.slots}
        title={t.name+(t.slots?' · 需要 '+t.slots+' 张':'')} onClick={()=>write({card:t.id})}>
        <i className="mes-paper" style={{background:t.frame.background,borderColor:t.frame.color}}/>
        {t.name}{t.slots&&' · '+t.slots}</Button>)}</div>
      <p className="mep-hint">{current?.tagline||'多格模板需对应张数。其他模板可直接套在整张拼图上。'}</p>
    </Section>
    <Section title="拍摄信息卡">
      {dateTemplates.map(([card,title])=><Button key={card} className="mep-wide" active={p.card===card} onClick={()=>write({card})}>{title}</Button>)}
      {dateTemplates.some(([key])=>p.card===key)&&<>
        <Choice label="卡片配色" value={p.theme} options={[[ 'light','浅色'],['dark','深色']]} change={theme=>write({theme})}/>
        <div className="mep-pair">{[['date','拍摄时间'],['camera','相机参数'],['device','设备'],['location','游戏地点']].map(([key,title])=>
          <CheckRow key={key} title={title} value={p.fields.includes(key)} change={on=>write({fields:on?[...p.fields,key]:p.fields.filter(k=>k!==key)})}/>)}</div>
        <p className="mep-hint">使用第一张照片的信息，缺少的字段会自动省略。</p>
      </>}
    </Section>
  </>
}

function PrintPreview({api,active,project:p,canvas}){
  const refs=p.marks.filter(m=>m.imageId&&!m.hidden).map(m=>m.imageId).join()
  const source=useAsset(active&&!!refs,[refs],signal=>loadMarks(api,p,signal))
  const tiles=p.tileMode==='tiles'
  const proof=useMemo(()=>{
    if(!active||refs&&!source.value)return null
    try{
      const base=stamp(canvas,p.marks,source.value||new Map())
      if(!tiles)return {canvas:fitCanvas(base,p.output,p.transparent?null:p.background,1280)}
      const [{x,y,size}]=tileBoxes(base.width,base.height)
      const edge=size*3,ctx=paper(edge,edge)
      ctx.drawImage(base,x,y,edge,edge,0,0,edge,edge)
      return {canvas:ctx.canvas}
    }catch(e){return {error:e.message}}
  },[active,canvas,source.value,refs,p.marks,p.output,tiles,p.background,p.transparent])
  if(!proof?.canvas)return <Loading source={proof||source}/>
  return <div className="mes-anime mes-print" role="img" aria-label={tiles?'切图预览':'分享预览'}
    style={{'--mes-ratio':proof.canvas.width/proof.canvas.height,aspectRatio:proof.canvas.width/proof.canvas.height}}>
    <Canvas canvas={proof.canvas}/>
    {tiles&&<div className="mes-grid-guide">{Array.from({length:9},(_,i)=><span key={i}>{i+1}</span>)}</div>}
  </div>
}

function PhotoOutputSettings(props){
  const {project:p,write}=props
  const tiles=p.tileMode==='tiles'
  return <>
    <Section title="保存方式">
      <Choice label="保存方式" value={p.tileMode||'whole'} options={[[ 'whole','整张合图'],['tiles','九宫格切图']]} change={tileMode=>write({tileMode})}/>
      {tiles?<p className="mep-hint">成品居中取正方形，按从左到右、从上到下的顺序保存 9 张。编号和分隔线仅供预览。切图期间暂停使用分享尺寸。</p>:
        <ShareSize value={p.output} change={output=>write({output})}/>}
    </Section>
    <OutputSettings {...props} hideEdge={!tiles&&!!p.output}/>
  </>
}
export function Photos(props){
  const {project:p,files,api,active,write,index,setIndex,mark,selectMark}=props
  const [tab,tabTo]=useState('layout')
  const tiles=p.tileMode==='tiles',share=!tiles&&p.output
  const edge=photoEdge(p)
  const source=useAsset(active&&!!files.length,[files,p.edits],(signal,progress)=>loadPhoto(api,files,p,signal,progress))
  function adjust(i,changes,key){
    write({adjustments:p.adjustments.map((row,k)=>i===k?{...row,...changes}:row)},key&&i+key)
  }
  const view=useMemo(()=>{
    if(!source.value)return null
    try{
      const preview=photoPreview(p,files,source.value,photoEdge(p,1280))
      const full=gameTemplate(p.card)?gameGeometry(p.card,edge):p.card==='none'?geometry(source.value.sizes,p,edge):null
      const description=tiles?'九宫格 · 9 张':share?'分享尺寸 '+join(share.width,share.height):full?join(full.width,full.height):'长边 '+edge+' px'
      return {...preview,description}
    }catch(e){return {error:e.message}}
  },[source.value,p.adjustments,p.layoutId,p.card,p.theme,p.fields,p.transparent,p.background,p.padding,p.gap,p.radius,p.ratio,edge,p.gameText,p.effects,tiles,share])
  const submit=toLibrary=>{
    const options={id:p.ids[0],format:p.format,toLibrary}
    if(tiles)return api.exportTiles({...options,produce:(signal,progress)=>photoTiles(api,{...p,edge},files,source.value,signal,progress)})
    return api.exportWork({...options,produce:async(signal,progress)=>{
      const canvas=await photoCanvas(api,{...p,edge},files,source.value,signal,progress)
      return encodeCanvas(fitCanvas(canvas,p.output,p.transparent?null:p.background),p.format,p.quality)
    }})
  }
  return <Pane props={props}
    stage={view?.canvas?tab==='output'&&(tiles||share)?<PrintPreview {...props} canvas={view.canvas}/>:
      <Surface {...props} canvas={view.canvas} cells={view.cells} label="拼图预览" adjust={adjust} mark={tab==='marks'?mark:-1}
      selectMark={i=>{selectMark(i);tabTo('marks')}} chooseCell={setIndex} selected={tab==='layout'?index:-1}/>:<Loading source={view||source}/>}
    position={<div className="mes-foot"><span>{files.length} 张 · {view?.description} · {p.format.toUpperCase()}</span>
      <Button onClick={source.retry} title="重新读取编辑草稿">刷新预览</Button></div>}
    side={<><Choice label="拼图工具" options={photoTabs} value={tab} change={tabTo}/>
      {tab==='layout'?<Layout {...props} adjust={adjust}/>:tab==='card'?<Templates {...props} source={source.value} retry={source.retry}/>:tab==='marks'?<LayersPanel {...props}/>:tab==='fx'?<StudioEffects {...props}/>:<PhotoOutputSettings {...props}/>}</>}
    save={<ExportButtons api={api} submit={submit} ready={!!view?.canvas}/>}/>
}

