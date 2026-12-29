import {useState,useEffect} from 'react'
import {X,BookOpen,ArrowRight} from 'lucide-react'
import {commands,workKey} from '../preferences.js'
import {DialogLayer} from './motion/index.js'
import {useWorkbench,keyLabel} from './Workbench.jsx'
import './guide.css'

const guideKey='editor.guide.seen'
const notes={
  organize:['找到要处理的照片','用日期、套装或收藏缩小范围。点开照片手动比较，也可以用滑卡逐张整理。','先试试选中两张照片，再送入工坊。'],
  edit:['调整单张照片','从「调整」开始，自动调色后仍能微调参数。人像工具支持手动画出区域，原图按钮可以随时对照。','草稿自动保存在本机，导出副本会保留原件。'],
  studio:['做拼图、视频和动图','选好素材，在模板中心预览版式或主题。制作视频时，拖动播放头即可分割片段、添加叠加画面和字幕。','工坊会单独暂存。想保留某个版本，点保存项目。'],
  insights:['了解拍摄习惯','按时间和地点浏览拍摄分布，查看常用相机和游戏拍照参数。点击图表中的项目可以继续查看相关照片。','缺少游戏数据时可查看读取状态，再尝试重新读取。'],
  memories:['重温一段时光','从时间线或随机回顾浏览照片。进入回忆视频后，可以手动修改顺序、主题、标题和配乐。','先看预览，确认后再导出 MP4。']
}
export const guideTip=id=>notes[id][0]
export function useGuide(api,initial){
  const [welcome,show]=useState(false),[opened,toggle]=useState(false)
  useEffect(()=>{
    if(initial?.length)return
    let live=true
    async function fresh(){
      if(await api.storage.get(guideKey))return
      const [prefs,round,hasWork]=await Promise.all([api.storage.get(workKey),api.storage.get('roundSize'),api.state.hasWork()])
      if(!live)return
      if(!prefs&&!round&&!hasWork)show(true)
      await api.storage.set(guideKey,true)
    }
    void fresh().catch(()=>{})
    return ()=>{live=false}
  },[api])
  return {welcome,opened,close:()=>toggle(false),open:()=>{show(false);toggle(true)},skip:()=>show(false)}
}
export function Welcome({guide}){
  return <div className="me-welcome" role="region" aria-label="首次使用">
    <BookOpen size={16}/><span>第一次使用？从整理照片开始，随时可以回到设置查看引导。</span>
    <button className="me-text-btn" onClick={guide.open}>新手引导</button>
    <button className="me-text-btn" aria-label="跳过新手引导" onClick={guide.skip}>跳过</button>
  </div>
}
export function Guide({tabs,close,go}){
  const [step,set]=useState(0)
  const {prefs}=useWorkbench()
  const [id,label,Icon]=tabs[step]
  const [title,body,tip]=notes[id]
  return <DialogLayer label="新手引导" onDismiss={close} panelClassName="me-guide">
    <h2 tabIndex={-1} data-me-initial-focus>新手引导</h2>
    <div className="me-row" role="group" aria-label="引导步骤">
      {tabs.map(([key,name],i)=><button className="me-btn" aria-pressed={step===i} key={key} onClick={()=>set(i)}>{name}</button>)}
    </div>
    <section aria-live="polite">
      <h3><Icon size={20}/>{title}</h3><p>{body}</p><p>{tip}</p>
      <button type="button" className="me-text-btn" onClick={()=>{close();go(id)}}>前往{label}<ArrowRight size={15}/></button>
    </section>
    <details>
      <summary>当前快捷键</summary>
      {Object.keys(prefs.keys).map(key=><div key={key} className="me-setting-line"><span>{commands[key]}</span><kbd>{keyLabel(prefs,key)}</kbd></div>)}
      <p>可在设置的「个性化工作台」中更改。</p>
    </details>
    <div className="me-row">
      <small>{step+1} / {tabs.length}</small>
      <button className="me-btn" disabled={!step} onClick={()=>set(step-1)}>上一步</button>
      <button className="me-btn me-primary" onClick={step===tabs.length-1?close:()=>set(step+1)}>{step===tabs.length-1?'完成':'下一步'}</button>
    </div>
    <button className="me-close" aria-label="关闭新手引导" onClick={close}><X size={16}/></button>
  </DialogLayer>
}
