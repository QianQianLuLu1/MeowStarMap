import {useRef} from 'react'
import {Plus,Trash2,Upload,Download} from 'lucide-react'
import {checkCues,parseSrt,writeSrt,maxCues,subtitleFonts,subtitleDefaults} from '../../subtitles.js'
import {fileStem,onError,writeBlob} from '../fileTools.js'
import {Button,ColorRow,Level,Section} from '../controls.jsx'
import {Dropdown,NumberBox} from './Tools.jsx'

export function SubtitlePanel({api,t,edit,index,choose,time,duration,name}){
  const input=useRef(null)
  const {cues=[],subtitleStyle:s=subtitleDefaults}=t
  const i=Math.min(index,Math.max(0,cues.length-1)),cue=cues[i]
  const style=(patch,key)=>edit({subtitleStyle:{...s,...patch}},key&&'subtitle-'+key)
  function commit(list,next,focus=true,key){
    try{
      checkCues(list)
      edit({cues:list},key)
      if(focus&&list[next])choose(next,list[next].start)
    }catch(e){onError(api,e)}
  }
  function update(patch,key){
    commit(cues.map((item,n)=>i===n?{...cue,...patch}:item),i,false,key&&'cue-'+i+'-'+key)
  }
  function add(){
    let start=time
    for(const item of cues){
      if(item.end<=start)continue
      if(item.start>=start+100)break
      start=item.end
    }
    const next=cues.filter(item=>item.end<=start).length
    const end=Math.min(start+2000,duration,cues[next]?.start??duration)
    if(end<=start)return api.toast('播放头之后没有空白时间，请调整位置或缩短上一条字幕')
    const all=cues.toSpliced(next,0,{start,end,text:'新字幕'})
    commit(all,next)
  }
  async function load(e){
    const file=e.target.files[0]
    e.target.value=''
    if(!file)return
    try{
      if(file.size>1024**2)throw Error('SRT 字幕请控制在 1 MiB 以内')
      const rows=parseSrt(await file.text())
      if(cues.length&&!await api.confirm({title:'替换当前字幕？',text:'将导入 '+rows.length+' 条字幕，可通过撤销恢复原内容。',primary:'替换字幕'}))return
      commit(rows,0)
      api.toast('已导入 '+rows.length+' 条字幕','success')
    }catch(error){onError(api,error)}
  }
  async function send(){
    try{
      const filename=await writeBlob(fileStem(name||'影片字幕')+'.srt',new Blob(['\uFEFF',writeSrt(cues)],{type:'application/x-subrip'}))
      api.toast('已导出 '+filename,'success')
    }catch(error){onError(api,error)}
  }
  return <>
    <Section title={'字幕轨 · '+cues.length} action={<Button icon={Plus} title="新增字幕" onClick={add} disabled={!duration||cues.length>=maxCues}>添加</Button>}>
      <input hidden ref={input} type="file" accept=".srt" aria-label="选择 SRT 字幕" onChange={load}/>
      <div className="mep-pair">
        <Button icon={Upload} onClick={()=>input.current.click()}>导入 SRT</Button>
        <Button icon={Download} disabled={!cues.length} onClick={send}>导出 SRT</Button>
      </div>
      {cue&&<>
        <Dropdown title="选择字幕" items={cues.map((c,i)=>[i,(i+1)+' · '+c.text.slice(0,18)])} value={i} change={v=>choose(+v,cues[+v].start)}/>
        <textarea className="mes-field" aria-label="字幕内容" rows={3} maxLength={300} value={cue.text} onChange={e=>update({text:e.target.value},'text')}/>
        <NumberBox key={'start'+i} title="字幕开始" min={cues[i-1]?.end||0} max={cue.end-1} unit="ms" value={cue.start} change={start=>update({start})}/>
        <NumberBox key={'end'+i} title="字幕结束" min={cue.start+1} max={cues[i+1]?.start||Math.max(cue.end,duration)} unit="ms" value={cue.end} change={end=>update({end})}/>
        <div className="mep-pair">
          <Button disabled={time>=cue.end||time<(cues[i-1]?.end||0)} onClick={()=>update({start:time})}>从此处显示</Button>
          <Button disabled={time<=cue.start||time>(cues[i+1]?.start??duration)} onClick={()=>update({end:time})}>到此处结束</Button>
        </div>
        <Button icon={Trash2} onClick={()=>commit(cues.toSpliced(i,1),Math.max(0,i-1))}>删除本条字幕</Button>
      </>}
      {cues.at(-1)?.end>duration&&<p className="mep-hint" role="alert">部分字幕超出主轨，成片只显示主轨时段内的内容。导出 SRT 会保留完整时间。</p>}
      <p className="mep-hint">在播放头位置添加，拖动字幕块可调整时间。MP4 中直接显示字幕，UTF-8 SRT 只保留文字和时间。</p>
    </Section>
    <Section title="字幕样式" action={<Button onClick={()=>edit({subtitleStyle:{...subtitleDefaults}})}>复位</Button>}>
      <Dropdown title="字幕字体" value={s.font} items={subtitleFonts.map(k=>[k,k])} change={font=>style({font})}/>
      <Level label="字幕字号" min={2} max={14} step={.5} value={s.size} unit="%" reset={5} change={size=>style({size},'size')}/>
      <ColorRow title="字幕颜色" value={s.color} change={color=>style({color},'color')}/>
      <Level label="字幕描边" max={15} value={s.outline} unit="%" reset={4} change={outline=>style({outline},'outline')}/>
      <ColorRow title="描边颜色" value={s.stroke} change={stroke=>style({stroke},'stroke')}/>
      <ColorRow title="字幕背景" value={s.background} change={background=>style({background},'background')}/>
      <Level label="背景不透明度" value={s.alpha} reset={30} unit="%" change={alpha=>style({alpha},'alpha')}/>
      <Level label="字幕纵向位置" min={5} max={95} value={s.y} reset={88} unit="%" change={y=>style({y},'y')}/>
    </Section>
  </>
}
