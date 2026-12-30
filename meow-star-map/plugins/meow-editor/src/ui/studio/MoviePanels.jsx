import {useRef} from 'react'
import {ArrowLeft,ArrowRight,Copy,Scissors,Trash2,Music} from 'lucide-react'
import {Section,Button,Level,SwitchRow,Choice,Row} from '../controls.jsx'
import {ShareSize} from '../ShareSize.jsx'
import {onError} from '../fileTools.js'
import {Dropdown,NumberBox,move} from './Tools.jsx'
import {VideoPoints,TransformPanel,Locked} from './TrackPanels.jsx'
import {maxAudio,maxClips,clipCount,audioExtensions,splitClip,transitions,themes} from '../../timeline.js'

import {videoStyles as styles} from '../../templates.js'
export function ClipPanel({api,row,t,edit,time,seek,choose,p,write,files,layout,reset}){
  if(!row)return <Section title="剪辑"><p className="mep-hint">选择照片和视频后，点击时间线中的片段开始编辑。</p></Section>
  const {clip:c,i,video,length}=row
  const update=(change,key)=>edit({clips:t.clips.map((r,n)=>n===i?{...r,...change}:r)},key&&key+i)
  const replace=(parts,next=i)=>{
    const clips=[...t.clips]
    clips.splice(i,1,...parts)
    if(edit({clips}))choose(Math.min(next,clips.length-1),clips)
  }
  const split=()=>{
    try{replace(splitClip(row,time-row.at),i+1)}catch(e){onError(api,e)}
  }
  const reorder=next=>{
    const clips=move(t.clips,i,next)
    if(edit({clips}))choose(next,clips)
  }
  return <>
    <Section title={'片段 '+(i+1)+' / '+t.clips.length} action={<Button title="重新读取素材" onClick={reset}>刷新</Button>}>
      <Dropdown title="选择片段" value={i} items={layout.rows.map(r=>[r.i,(r.i+1)+' · '+files[r.clip.source].fileName])} change={n=>choose(+n)}/>
      <div className="mep-pair">
        <Button icon={ArrowLeft} disabled={!i} onClick={()=>reorder(i-1)}>前移</Button>
        <Button icon={ArrowRight} disabled={i+1===t.clips.length} onClick={()=>reorder(i+1)}>后移</Button>
        <Button icon={Scissors} disabled={clipCount(t)>=maxClips} onClick={split}>分割</Button>
        <Button icon={Copy} disabled={clipCount(t)>=maxClips} onClick={()=>replace([c,{...c}],i+1)}>复制片段</Button>
      </div>
      <Button className="mep-wide" icon={Trash2} disabled={t.clips.length===1} onClick={()=>replace([])}>删除片段</Button>
      {video?<VideoPoints {...{row,time,update}}/>:<>
        <NumberBox title="照片停留" unit="ms" min={100} max={3600000} value={length} change={duration=>update({duration})}/>
        <Button onClick={()=>edit({clips:t.clips.map(r=>({...r,duration:c.duration}))})}>应用时长到全部照片</Button>
        <SwitchRow title="使用编辑草稿" value={p.edits} change={edits=>write({edits})}/>
      </>}
    </Section>
    <TransformPanel {...{api,row,update,time,seek}}/>
    {t.clips.length>1&&<Section title="片段转场">
      <Dropdown title="转场方式" items={transitions} value={c.transition} change={transition=>update({transition})}/>
      {c.transition!=='cut'&&<NumberBox title="转场时长" min={100} max={5000} unit="ms" value={c.overlap} change={overlap=>update({overlap})}/>}
      <Button onClick={()=>edit({clips:t.clips.map(r=>({...r,transition:c.transition,overlap:c.overlap}))})}>应用到全部转场</Button>
      <p className="mep-hint">作用于当前片段和下一段之间。短片段自动缩短转场，末段不生效。</p>
    </Section>}
  </>
}
export function ThemePanel({p,t,edit,write}){
  return <>
    <Section title="视频模板">
      <div className="mep-pair">{styles.map(([videoStyle,title])=><Button key={videoStyle} active={p.videoStyle===videoStyle} onClick={()=>write({videoStyle})}>{title}</Button>)}</div>
    </Section>
    <Section title="回忆主题" action={t.theme&&<Button onClick={()=>edit({theme:null})}>关闭主题</Button>}>
      <div className="mep-pair">{themes.map(([theme,title])=><Button key={theme} active={t.theme===theme}
        onClick={()=>edit({theme})}>{title}</Button>)}</div>
      {t.theme&&<>{[['title','片头标题','自动使用主题名称'],['date','回忆日期','自动读取拍摄日期'],['credit','片尾署名','留空隐藏片尾']].map(([key,label,placeholder])=>
        <label key={key} className="met-field">{label}<input className="mes-field" aria-label={label} value={t[key]} maxLength={100}
          placeholder={placeholder} onChange={e=>edit({[key]:e.target.value},key)}/></label>)}
        <p className="mep-hint">片头和片尾各显示最多 3 秒，短片会自动缩短。</p></>}
    </Section>
  </>
}
export function MusicPanel({api,p,t,edit,write,music}){
  const ref=useRef(null)
  async function choose(e){
    const file=e.target.files?.[0]
    e.target.value=''
    if(!file)return
    try{
      if(!file.size||file.size>maxAudio||!audioExtensions.includes(file.name.toLowerCase().split('.').at(-1)))throw Error('请选择不超过 128 MiB 的 MP3、WAV、M4A 或 FLAC 文件')
      const track=await api.saveMusic(file)
      edit({track})
    }catch(error){onError(api,error)}
  }
  async function clean(){
    try{
    if(!await api.confirm({title:'清理未用配乐？',text:'保留当前配乐以及正式项目和工坊暂存引用的配乐。仅在撤销历史或尚未暂存的窗口中使用的配乐可能被清理。',primary:'清理',danger:true}))return
      await api.state.recovery.flush()
      const {count}=await api.clearMusic(t.track)
      api.toast('已清理 '+count+' 份本机配乐','success')
    }catch(error){onError(api,error)}
  }
  return <>
    <Section title="视频原声">
      <SwitchRow title="保留音轨" value={p.video.audio} change={audio=>write({video:{...p.video,audio}})}/>
      <Level label="原声音量" value={t.originalVolume} change={originalVolume=>edit({originalVolume},'originalVolume')} unit="%" reset={100} disabled={!p.video.audio}/>
    </Section>
    <Locked t={t} lane="music"><Section title="本机配乐">
      <input ref={ref} type="file" hidden accept=".mp3,.wav,.m4a,.flac" onChange={choose}/>
      <Button className="mep-wide" icon={Music} onClick={()=>ref.current.click()}>{t.track?'替换配乐':'导入配乐'}</Button>
      {t.track&&<>
        <p className="mep-hint met-name">{t.track.name}</p>
        {!!music.error&&<p className="mep-hint" role="alert">{music.error}</p>}
        <Level label="配乐音量" value={t.musicVolume} change={musicVolume=>edit({musicVolume},'musicVolume')} unit="%" reset={35}/>
        <NumberBox title="配乐淡入" unit="ms" min={0} max={60000} value={t.musicFadeIn} change={musicFadeIn=>edit({musicFadeIn})}/>
        <NumberBox title="配乐淡出" unit="ms" min={0} max={60000} value={t.musicFadeOut} change={musicFadeOut=>edit({musicFadeOut})}/>
        <SwitchRow title="自动循环配乐" value={t.loop} change={loop=>edit({loop})}/>
        <Button onClick={()=>edit({track:null})}>从短片移除配乐</Button>
      </>}
      <p className="mep-hint">支持 MP3、WAV、M4A 和 FLAC，单个文件上限 128 MiB。配乐保存在本机，重复导入复用同一份。模板与备份不包含音频文件。</p>
      <Button className="mep-wide" icon={Trash2} onClick={clean}>清理未用配乐</Button>
    </Section></Locked>
  </>
}
export function VideoOutput({p,write,size}){
  const video=p.video
  const settings=changes=>write({video:{...video,...changes}},changes.crf?'video-crf':null)
  return <Section title="视频输出">
    {!p.output&&<>
      <Dropdown title="分辨率" items={[[0,'跟随首段'],[720,'720p'],[1080,'1080p'],[2160,'2160p · 4K']]} value={video.height} change={v=>settings({height:+v})}/>
      <Choice label="画面适配" value={p.fit} options={[[ 'contain','完整留边'],['cover','裁切铺满']]} change={fit=>write({fit})}/>
    </>}
    <ShareSize value={p.output} change={output=>write({output})} video/>
    <Level label="压缩强度" min={18} max={35} reset={23} value={video.crf} change={crf=>settings({crf})}/>
    <SwitchRow title="保留音轨" value={video.audio} change={audio=>settings({audio})}/>
    <Row title="成片尺寸">{size.width} × {size.height}</Row>
    <p className="mep-hint">输出为 MP4，单个成片上限 2 GiB。单段视频按原始尺寸限制放大，分享规格可指定最终尺寸。</p>
  </Section>
}
export function TimedMark({m,mark,changeMark,duration,time}){
  if(!m||!duration)return null
  const start=Math.min(m.start??0,duration-1),end=Math.min(m.end??duration,duration)
  const change=patch=>changeMark(mark,patch)
  return <Section title="水印显示时段" action={<Button onClick={()=>change({start:0,end:null})}>全片</Button>}>
    <NumberBox title="显示起点" unit="ms" value={start} min={0} max={end-1} change={start=>change({start})}/>
    <NumberBox title="显示终点" unit="ms" value={end} min={start+1} max={duration} change={end=>change({end,start})}/>
    <div className="mep-pair">
      <Button disabled={time>=end} onClick={()=>change({start:time})}>从此处显示</Button>
      <Button disabled={time<=start} onClick={()=>change({end:time,start})}>在此处结束</Button>
    </div>
    {(m.start||0)>=duration&&<p role="alert" className="mep-hint">水印已超出成片时长，请重设显示时段。</p>}
  </Section>
}
