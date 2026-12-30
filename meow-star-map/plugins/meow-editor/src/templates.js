import {makeStyle,parseStyle,applyStyle} from './recipe.js'
import {asTemplate,readTemplate,applyTemplate} from './studio.js'
import {createTimeline,themes} from './timeline.js'
import {validStyle,subtitleDefaults} from './subtitles.js'
import {validEffects} from './effects.js'

export const templateKinds={tone:'调色',frame:'边框和水印',photo:'拼图和海报',video:'视频工坊',theme:'视频主题',subtitles:'字幕样式',effects:'特效',animation:'动图工坊'}
export const videoStyles=[['plain','无装饰'],['cinema','电影宽屏'],['finder','录制取景框'],['date','复古日期'],['news','片头字幕条'],['border','奶油画框']]
const fields=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k))
const clean=effects=>effects.map(f=>({...f,start:0,end:null}))
export function parseLibraryStyle(row){
  const fail=()=>{throw Error('模板格式无效，请检查类型和版本')}
  if(!fields(row,['name','kind','type','v','params','id','favorite'])||row.type!=='meow.style'||row.v!==1||
    typeof row.name!=='string'||!row.name.trim()||row.name.length>48||row.favorite!==undefined&&typeof row.favorite!=='boolean')fail()
  const {kind,params}=row
  if(kind==='tone'||kind==='frame')return parseStyle(row,kind)
  if(kind==='effects'){
    if(!fields(params,['effects'])||!validEffects(params.effects)||!params.effects.length)fail()
  }else if(kind==='theme'){
    if(!fields(params,['videoStyle','theme'])||!videoStyles.some(([v])=>v===params.videoStyle)||
      params.theme!==null&&!themes.some(([v])=>v===params.theme))fail()
  }else if(kind==='subtitles'){
    if(!fields(params,['subtitleStyle'])||!validStyle(params.subtitleStyle))fail()
  }else fail()
  return {type:'meow.style',v:1,kind,name:row.name.trim(),params:structuredClone(params)}
}
export function styleOf(kind,name,source){
  name=name.trim().slice(0,48)
  if(kind==='tone'||kind==='frame')return makeStyle(kind,name,source)
  if(source.kind===kind)return asTemplate(source,name)
  let params
  if(kind==='effects'){
    const effects=source.effects||source.params?.effects
    if(!effects?.length)throw Error('请先在特效面板添加效果')
    params={effects}
  }else if(kind==='theme')params={theme:source.timeline?.theme??null,videoStyle:source.videoStyle}
  else if(kind==='subtitles')params={subtitleStyle:source.timeline?.subtitleStyle??subtitleDefaults}
  return parseLibraryStyle({type:'meow.style',v:1,kind,name,params})
}
export function readItem(data){
  if(data?.template)return {...readTemplate(data),favorite:false}
  return {...parseLibraryStyle(data),id:crypto.randomUUID(),favorite:false}
}
export function portable(item){
  if(!item.template)return parseLibraryStyle(item)
  const {favorite,...p}=asTemplate(item,item.name,true)
  return p
}
export function applyToPhoto(recipe,item,caption){
  const row=parseLibraryStyle(item)
  if(row.kind==='effects')return {...recipe,params:{...recipe.params,effects:clean(row.params.effects)}}
  if(row.kind==='tone'||row.kind==='frame')return applyStyle(recipe,row,100,caption)
  throw Error('请在视频工坊应用这个模板')
}
export function applyToProject(project,item){
  if(item.template)return applyTemplate(project,item)
  const {kind,params}=parseLibraryStyle(item)
  if(kind==='effects')return {...project,effects:project.kind==='photo'?clean(params.effects):params.effects}
  if(project.kind==='video'&&(kind==='subtitles'||kind==='theme')){
    const t=project.timeline||createTimeline(project.ids)
    if(kind==='subtitles'){
      if(t.tracks?.subs?.locked)throw Error('字幕轨已锁定，请先解锁')
      return {...project,timeline:{...t,subtitleStyle:params.subtitleStyle}}
    }
    return {...project,videoStyle:params.videoStyle,timeline:{...t,theme:params.theme}}
  }
  throw Error('当前作品不适用这个模板')
}
