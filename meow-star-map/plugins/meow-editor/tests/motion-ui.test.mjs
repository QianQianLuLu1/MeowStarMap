import {test,before,after,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {transformSync} from 'esbuild'
import {JSDOM} from 'jsdom'
import {BASE_DURATIONS} from '../src/ui/motion/tokens.js'

registerHooks({
  load(url,context,nextLoad){
    if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true}
    if(url.endsWith('.jsx')){
      const source=transformSync(readFileSync(fileURLToPath(url),'utf8'),{loader:'jsx',jsx:'automatic',format:'esm',target:'es2022'}).code
      return {format:'module',source,shortCircuit:true}
    }
    return nextLoad(url,context)
  }
})

const dom=new JSDOM('<!doctype html><html><body></body></html>',{pretendToBeVisual:true,url:'http://localhost/'})
const {window}=dom
Object.defineProperty(globalThis,'window',{value:window,configurable:true})
Object.defineProperty(globalThis,'document',{value:window.document,configurable:true})
Object.defineProperty(globalThis,'navigator',{value:window.navigator,configurable:true})
for(const k of ['localStorage','getComputedStyle','requestAnimationFrame','cancelAnimationFrame',
  'MouseEvent','KeyboardEvent','Event','CustomEvent','HTMLElement','Element','Node','SVGElement',
  'MutationObserver','HTMLMediaElement'])if(window[k]){
  globalThis[k]=k==='getComputedStyle'||k==='requestAnimationFrame'||k==='cancelAnimationFrame'?window[k].bind(window):window[k]
}
if(!window.CSS)window.CSS={}
if(typeof window.CSS.escape!=='function')window.CSS.escape=s=>String(s).replace(/[^A-Za-z0-9_-]/g,c=>'\\'+c)
globalThis.CSS=window.CSS
globalThis.IS_REACT_ACT_ENVIRONMENT=true

const mediaInstances=[]
function createMedia(initial=false){
  const listeners=new Set()
  let matches=initial
  const mql={
    media:'(prefers-reduced-motion: reduce)',
    get matches(){return matches},
    onchange:null,
    addEventListener(_,fn){listeners.add(fn)},
    removeEventListener(_,fn){listeners.delete(fn)},
    addListener(fn){listeners.add(fn)},
    removeListener(fn){listeners.delete(fn)},
    dispatchEvent(){for(const fn of [...listeners])fn({matches,media:mql.media});return true},
    set(v){matches=v;this.dispatchEvent()},
    get listenerCount(){return listeners.size}
  }
  mediaInstances.push(mql)
  return mql
}
const matchMedia=()=>createMedia(false)
window.matchMedia=matchMedia
globalThis.matchMedia=matchMedia

class RO{
  static instances=[]
  constructor(cb){this.cb=cb;this.targets=new Set();this.disconnected=false;RO.instances.push(this)}
  observe(t){this.targets.add(t)}
  unobserve(t){this.targets.delete(t)}
  disconnect(){this.disconnected=true;this.targets.clear()}
  trigger(width=400){if(!this.disconnected)this.cb([{target:[...this.targets][0]||null,contentRect:{width,height:200}}])}
}
class IO{
  static instances=[]
  constructor(cb){this.cb=cb;this.targets=new Set();this.disconnected=false;IO.instances.push(this)}
  observe(t){this.targets.add(t)}
  unobserve(t){this.targets.delete(t)}
  disconnect(){this.disconnected=true;this.targets.clear()}
  trigger(isIntersecting){if(!this.disconnected)this.cb([{target:[...this.targets][0]||null,isIntersecting}])}
}
globalThis.ResizeObserver=window.ResizeObserver=RO
globalThis.IntersectionObserver=window.IntersectionObserver=IO
window.HTMLMediaElement.prototype.pause=function(){}
window.HTMLMediaElement.prototype.play=function(){return Promise.resolve()}

window.Element.prototype.animate=function(keyframes,options){
  const el=this
  const anim={
    el,frames:keyframes,keyframes,options:options||{},duration:options?.duration??0,
    cancelled:false,finished:false,playState:'running',onfinish:null,oncancel:null,
    cancel(){
      if(this.playState==='idle')return
      this.cancelled=true;this.playState='idle'
      this.oncancel?.()
    },
    finish(){
      if(this.playState!=='running')return
      this.finished=true;this.playState='finished'
      this.onfinish?.()
    },
    pause(){this.playState='paused'},
    play(){this.playState='running'}
  }
  ;(el._anims||(el._anims=[])).push(anim)
  return anim
}

let React,h,act,createRoot,flushSync,M,useIsPresent
before(async()=>{
  React=await import('react')
  h=React.createElement
  act=React.act
  ;({flushSync}=await import('react-dom'))
  ;({createRoot}=await import('react-dom/client'))
  M=await import('../src/ui/motion/index.js')
  ;({useIsPresent}=await import('motion/react'))
})
after(()=>{window.close()})

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const ALL_ON={controls:true,navigation:true,overlays:true,feedback:true,gallery:true}
const flush=async()=>{await act(async()=>{})}
async function sampleUntil(view,read,predicate,maxMs=180){
  const start=Date.now()
  let v=read()
  while(!predicate(v)&&Date.now()-start<maxMs){await view.wait(10);v=read()}
  return v
}

function makeHost(initial={mode:'full',effective:'full',reason:'',groups:{...ALL_ON}}){
  let state={...initial,groups:{...ALL_ON,...(initial.groups||{})}}
  const listeners=new Set()
  let subs=0
  return {
    state:()=>state,
    subs:()=>subs,
    set(patch){
      state={...state,...patch,groups:{...state.groups,...(patch.groups||{})}}
      for(const fn of [...listeners])fn()
    },
    api:{
      durations:{...BASE_DURATIONS},
      get(){
        const s=state
        return {mode:s.mode,effective:s.effective,reason:s.reason,groups:{...s.groups},level:g=>(s.groups[g]===false?'off':s.effective)}
      },
      subscribe(fn){listeners.add(fn);subs++;return()=>{if(listeners.delete(fn))subs--}}
    }
  }
}

async function mount(node,host=makeHost()){
  const container=document.createElement('div')
  document.body.appendChild(container)
  const root=createRoot(container)
  const ctx=host?{ui:{motion:host.api}}:null
  const wrap=child=>h(M.MotionProvider,{ctx},child)
  await act(async()=>{root.render(wrap(node))})
  return {
    container,root,host,ctx,
    async render(next){await act(async()=>{root.render(wrap(next))})},
    async wait(ms){await act(async()=>{await sleep(ms)})},
    async unmount(){await act(async()=>{root.unmount()});container.remove()}
  }
}

async function click(el){
  await act(async()=>{el.dispatchEvent(new window.MouseEvent('click',{bubbles:true,cancelable:true}))})
}
async function key(target,keyName,opts={}){
  const event=new window.KeyboardEvent('keydown',{key:keyName,bubbles:true,cancelable:true,...opts})
  await act(async()=>{target.dispatchEvent(event)})
  return event
}

beforeEach(()=>{
  for(const el of Array.from(document.querySelectorAll('.me-portal-root')))el.remove()
  RO.instances.length=0
  IO.instances.length=0
})

// ---------- Preference passthrough ----------

test('内容切换先读屏幕位置再接续，降档、隐藏或卸载均不补播',async()=>{
  function Panel({name,visible=true}){
    const ref=React.useRef(null)
    M.useContentTransition(ref,name,{axis:'x',visible})
    return h('section',{ref},name)
  }
  const view=await mount(h(Panel,{name:'A'}))
  const el=view.container.firstChild
  try{
    assert.equal(el._anims,undefined)
    await view.render(h(Panel,{name:'B'}))
    assert.equal(el._anims[0].frames[0].translate,'6px 0px')
    el.style.translate='2px 0px'
    el.style.opacity='0.85'
    await view.render(h(Panel,{name:'C'}))
    assert.ok(el._anims[0].cancelled)
    assert.equal(el._anims[1].frames[0].translate,'2px 0px')
    assert.equal(el._anims[1].frames[0].opacity,.85)
    await act(async()=>view.host.set({groups:{navigation:false}}))
    assert.ok(el._anims[1].cancelled)
    await view.render(h(Panel,{name:'D'}))
    await act(async()=>view.host.set({groups:{navigation:true}}))
    await view.render(h(Panel,{name:'E',visible:false}))
    await view.render(h(Panel,{name:'E'}))
    assert.equal(el._anims.length,2)
    await view.render(h(Panel,{name:'F'}))
  }finally{await view.unmount()}
  assert.ok(el._anims.at(-1).cancelled)
  assert.equal(M.activity.count,0)
})

test('可选动画无排队，取消、异常和结束只释放一次',()=>{
  const el=document.createElement('div')
  let finished=0
  const play=pressure=>M.playOwned(el,[{opacity:0},{opacity:1}],{duration:180},
    {decorative:true,pressure,onFinish:()=>finished++})
  assert.equal(play(2),null)
  const handles=Array.from({length:8},()=>play(1))
  assert.equal(play(1),null)
  assert.equal(M.budgetGate.active,8)
  handles[0].animation.finish()
  for(const handle of handles){handle.cancel();handle.cancel()}
  assert.equal(finished,1)
  el.animate=()=>{throw Error('WAAPI unavailable')}
  assert.equal(play(0),null)
  assert.equal(M.budgetGate.active,0)
  assert.equal(M.activity.count,0)
})

test('缩略图入队直到解码完成，离屏和错误立即腾出视频名额',async()=>{
  const {Thumbnail}=await import('../src/ui/Thumbnail.jsx')
  const api={photo:file=>'media://video/'+file.id}
  const row=Array.from({length:7},(_,id)=>h(Thumbnail,{key:id,api,file:{id,fileType:'video',fileName:String(id)}}))
  const view=await mount(h('div',null,...row))
  const videos=()=>Array.from(view.container.querySelectorAll('video[src]'))
  try{
    await act(async()=>{for(const observer of IO.instances)observer.trigger(true)})
    assert.equal(videos().length,4)
    assert.equal(videos().at(-1).getAttribute('src'),'media://video/3')
    await act(async()=>IO.instances[2].trigger(false))
    assert.equal(videos().length,4)
    assert.equal(videos().at(-1).getAttribute('src'),'media://video/4')
    await act(async()=>videos()[0].dispatchEvent(new Event('error')))
    assert.equal(videos().length,4)
    assert.equal(videos().at(-1).getAttribute('src'),'media://video/5')
    await act(async()=>videos()[0].dispatchEvent(new Event('seeked')))
    assert.equal(videos().length,5,'已解码的静帧保留，下一项获得解码名额')
    assert.equal(videos().at(-1).getAttribute('src'),'media://video/6')
  }finally{await view.unmount()}
  assert.ok(IO.instances.every(observer=>observer.disconnected))
})

test('主页面与媒体浮层独立注册，提示和遮挡只作用于正确的实例',async()=>{
  function Scope(){
    const attach=M.useMotionRoot()
    const button=React.useRef(null)
    const covered=M.useModalOcclusion(button)
    return h(React.Fragment,null,h(M.TooltipRoot),
      h('div',{ref:attach,...M.motionAttributes(M.useMotion())},
        h('button',{ref:button,'data-tip':'说明','data-covered':String(covered)},'测试')))
  }
  const first=await mount(h(Scope))
  const last=await mount(h(Scope))
  const btn=last.container.querySelector('button')
  const top=M.getLayerController()
  let entry
  try{
    await act(async()=>{entry=top.push({kind:'modal',getNode:()=>last.container})})
    assert.equal(first.container.querySelector('button').dataset.covered,'true')
    assert.equal(btn.dataset.covered,'false')
    await act(async()=>{top.remove(entry.id)})
    await first.unmount()
    await act(async()=>{btn.focus()})
    assert.equal(document.querySelectorAll('[role=tooltip]').length,1)
    assert.equal(document.querySelector('[role=tooltip]').id,btn.getAttribute('aria-describedby'))
    await act(async()=>{btn.blur()})
    assert.equal(btn.hasAttribute('aria-describedby'),false)
  }finally{
    if(first.container.isConnected)await first.unmount()
    await last.unmount()
    if(entry)top.remove(entry.id)
  }
})

test('宿主四级模式与 5 分组开关实时生效无需刷新，手动 full 不被系统 PRM 二次覆盖',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  function Probe(){
    const s=M.useMotion()
    return h('div',{id:'probe','data-effective':s.effective,'data-levels':JSON.stringify(s.levels)})
  }
  const view=await mount(h(Probe),host)
  const read=()=>JSON.parse(view.container.querySelector('#probe').dataset.levels)
  assert.equal(view.container.querySelector('#probe').dataset.effective,'full')
  assert.equal(host.subs(),1,'共享桥订阅一次')

  const mediaInstance=mediaInstances.at(-1)
  await act(async()=>{mediaInstance.set(true)})
  assert.equal(read().controls,'full','手动 full 忽略系统减少动态，插件不二次应用 PRM')

  await act(async()=>{host.set({mode:'auto',effective:'reduced',reason:'系统已开启减少动态效果'})})
  assert.equal(view.container.querySelector('#probe').dataset.effective,'reduced')
  for(const g of M.GROUPS)assert.equal(read()[g],'reduced')

  await act(async()=>{host.set({effective:'full',reason:''})})
  assert.equal(read().gallery,'full')

  await act(async()=>{host.set({groups:{gallery:false}})})
  assert.equal(read().gallery,'off')
  assert.equal(read().controls,'full')

  await act(async()=>{host.set({mode:'off',effective:'off'})})
  assert.equal(view.container.querySelector('#probe').dataset.effective,'off')
  for(const g of M.GROUPS)assert.equal(read()[g],'off')

  await view.unmount()
  assert.equal(host.subs(),0,'卸载后取消宿主订阅')
})

test('无宿主桥回退：auto 跟随 matchMedia PRM 实时变化，卸载清理媒体监听',async()=>{
  function Probe(){const s=M.useMotion();return h('span',{id:'fb'},s.mode+':'+s.effective)}
  const beforeCount=mediaInstances.length
  const view=await mount(h(Probe),null)
  const media=mediaInstances.at(-1)
  assert.ok(mediaInstances.length>beforeCount)
  assert.equal(view.container.querySelector('#fb').textContent,'auto:full')
  await act(async()=>{media.set(true)})
  assert.equal(view.container.querySelector('#fb').textContent,'auto:reduced')
  await act(async()=>{media.set(false)})
  assert.equal(view.container.querySelector('#fb').textContent,'auto:full')
  assert.ok(media.listenerCount>=1)
  await view.unmount()
  assert.equal(media.listenerCount,0,'回退桥卸载后清理媒体监听')
})

test('只读 MotionSettings 不含本地开关，实时显示宿主档位与分组状态',async()=>{
  const host=makeHost({mode:'auto',effective:'reduced',reason:'系统已开启减少动态效果',groups:{...ALL_ON,overlays:false}})
  const view=await mount(h(M.MotionSettings),host)
  const panel=view.container.querySelector('.me-motion-settings')
  assert.ok(panel)
  assert.equal(panel.querySelectorAll('[role="switch"],[role="radio"]').length,0,'插件不提供自己的开关改写偏好')
  assert.equal(panel.querySelector('[data-group="overlays"]').dataset.level,'off')
  assert.match(panel.querySelector('.me-motion-status').textContent,/系统已开启减少动态效果/)
  await act(async()=>{host.set({mode:'full',effective:'full',reason:'',groups:{...ALL_ON}})})
  assert.match(panel.querySelector('.me-motion-status').textContent,/当前：完整/)
  assert.equal(panel.querySelector('[data-group="overlays"]').dataset.level,'full')

  await act(async()=>{host.set({mode:'full',effective:'full',groups:{controls:false,gallery:false,feedback:false,navigation:false,overlays:false}})})
  assert.equal(panel.querySelector('.me-motion-status').textContent,'所有分组已关闭')
  assert.equal(localStorage.getItem('meow.editor.motion.v1'),null)
  await view.unmount()
})

// ---------- Presence / Surface / continuity ----------

test('MotionSurface 完整进退场、ref 合并、中断从当前视觉接续且结束后零残留',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  const externalRef=React.createRef()
  const exits=[]
  const controls={}
  const Demo=()=>{
    const [open,setOpen]=React.useState(false)
    controls.setOpen=setOpen
    return h(M.MotionPresence,null,
      open&&h(M.MotionSurface,{key:'panel',preset:'panel',group:'overlays',ref:externalRef,onExitComplete:()=>exits.push('exit')},
        h('button',{type:'button'},'内部按钮')))
  }
  const view=await mount(h(Demo),host)
  await act(async()=>{controls.setOpen(true)})
  const el=externalRef.current
  assert.ok(el&&el.isConnected,'外部 ref 成功指向 MotionSurface DOM')
  assert.equal(el.style.opacity,'0','首帧从 progress 0 起始')
  assert.equal(el.style.scale,'0.96','面板起始 96% 缩放')
  assert.equal(el.style.translate,'0px 8px','面板起始下方 8px 位移')
  const midEnter=await sampleUntil(view,()=>parseFloat(el.style.opacity),v=>v>0)
  assert.ok(midEnter>0,'进入动画真实推进中')
  assert.ok(el.style.willChange.length>0,'仅在动画期间临时设置合成提示')

  await view.wait(600)
  assert.equal(el.style.opacity,'1')
  assert.equal(el.style.willChange,'','动画结束后 will-change 已清空')
  assert.equal(M.activity.active,false,'活动计数在完成后归零')

  await act(async()=>{controls.setOpen(false)})
  assert.equal(externalRef.current,el,'官方 AnimatePresence 保留同一个 DOM 节点而不重挂')
  assert.equal(el.hasAttribute('inert'),true,'退场第一刻即 inert')
  assert.equal(el.getAttribute('aria-hidden'),'true')
  assert.equal(el.style.pointerEvents,'none')
  const midExit=await sampleUntil(view,()=>parseFloat(el.style.opacity),v=>v<0.999)
  assert.ok(midExit<1&&midExit>=0,'退场从当前视觉位置下降而非跳回后卡死')

  let beforeReopen=0
  await act(async()=>{
    beforeReopen=parseFloat(el.style.opacity)
    flushSync(()=>{controls.setOpen(true)})
  })
  assert.equal(externalRef.current,el,'退场中重开复用原节点')
  assert.equal(el.hasAttribute('inert'),false)
  const reopenOpacity=parseFloat(el.style.opacity)
  assert.ok(reopenOpacity<0.98&&reopenOpacity>=Math.max(0.12,beforeReopen-0.22),'重开从退场当前位置接续而非跳 1 或 0: '+reopenOpacity+' vs '+beforeReopen)
  await view.wait(60)
  const risingOpacity=parseFloat(el.style.opacity)
  assert.ok(risingOpacity>reopenOpacity,'重开后立即向上回升，未被未停掉的旧退场动画继续下拉: '+risingOpacity+' vs '+reopenOpacity)
  assert.equal(exits.length,0,'被取消的退场不触发 onExitComplete')
  await view.wait(600)
  assert.equal(el.style.opacity,'1')
  assert.equal(el.style.willChange,'')

  await act(async()=>{controls.setOpen(false)})
  await view.wait(350)
  await flush()
  assert.equal(externalRef.current,null)
  assert.equal(document.body.contains(el),false,'退场结束后节点已释放')
  assert.equal(exits.length,1,'自然完成退场恰好触发一次 onExitComplete')
  for(const node of document.querySelectorAll('*'))assert.equal(node.style.willChange,'','全文档无残留 will-change')
  await view.unmount()
})

test('reduced 与 off 分支：reduced 无位移缩放、off 首帧即终态且微任务释放',async()=>{
  const host=makeHost({mode:'reduced',effective:'reduced'})
  const elRef=React.createRef()
  const Demo=({open})=>h(M.MotionPresence,null,open&&h(M.MotionSurface,{key:'s',ref:elRef,preset:'panel',group:'overlays'},'内容文本'))
  const view=await mount(h(Demo,{open:false}),host)

  await view.render(h(Demo,{open:true}))
  assert.equal(elRef.current.style.translate,'')
  assert.equal(elRef.current.style.scale,'')
  await view.wait(30)
  assert.ok(parseFloat(elRef.current.style.opacity)>0)
  assert.equal(elRef.current.style.translate,'')
  assert.equal(elRef.current.style.scale,'')
  await view.wait(220)
  assert.equal(elRef.current.style.opacity,'1')
  await view.render(h(Demo,{open:false}))
  assert.equal(elRef.current.hasAttribute('inert'),true)
  await view.wait(220)
  assert.equal(elRef.current,null,'reduced 退场正常释放')

  await act(async()=>{host.set({mode:'off',effective:'off'})})
  await view.render(h(Demo,{open:true}))
  assert.equal(elRef.current.style.opacity,'1','off 首帧就是 opacity 1 终态')
  assert.equal(elRef.current.style.willChange,'')
  assert.equal(elRef.current.hasAttribute('inert'),false)
  assert.equal(elRef.current.textContent,'内容文本')
  await view.render(h(Demo,{open:false}))
  await flush()
  assert.equal(elRef.current,null,'off 退场在微任务中释放节点')
  assert.equal(document.body.querySelectorAll('[inert]').length,0)
  await view.unmount()
})

test('40ms 间隔连续开关多轮后末态与最后操作一致且无幽灵层',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  const Demo=({open})=>h(M.MotionPresence,null,open&&h(M.MotionSurface,{key:'x',preset:'panel',group:'overlays',className:'rapid'},h('span',null,'内容')))
  const view=await mount(h(Demo,{open:false}),host)
  for(let i=0;i<10;i++){
    await view.render(h(Demo,{open:i%2===1}))
    await view.wait(25)
  }
  await view.wait(550)
  const surfaces=view.container.querySelectorAll('.rapid')
  assert.equal(surfaces.length,1,'最终保留唯一打开层')
  assert.equal(surfaces[0].hasAttribute('inert'),false)
  assert.equal(surfaces[0].style.opacity,'1')

  for(let i=0;i<6;i++){
    await view.render(h(Demo,{open:i%2===0}))
    await view.wait(25)
  }
  await view.wait(350)
  assert.equal(view.container.querySelectorAll('.rapid').length,0,'快速交替关闭后无残留层')
  assert.equal(document.body.querySelectorAll('[inert]').length,0,'无 inert 幽灵节点残留')
  await view.unmount()
})

// ---------- Standalone feedback / toast / progress / switch / crossfade ----------

test('独立 Feedback/Toast 不 inert、角色精确、按钮在 live region 外，ProgressBar 数值与比例正确',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  let closed=0
  const view=await mount(h('div',null,
    h(M.Feedback,{kind:'success'},'保存成功'),
    h(M.Feedback,{kind:'error'},'保存失败'),
    h(M.Feedback,{kind:'alert'},'告警'),
    h(M.Toast,{message:'普通提示',kind:'status'}),
    h(M.Toast,{message:'失败提示',kind:'error',onClose:()=>closed++}),
    h(M.ProgressBar,{value:3,max:10,label:'导出'}),
    h(M.ProgressBar,{value:25,max:10,label:'超额'}),
    h(M.ProgressBar,{value:null,max:10,label:'不定'}),
    h(M.ProgressBar,{value:5,max:0,label:'零上限'})
  ),host)
  const feedbacks=[...view.container.querySelectorAll('.me-feedback')]
  assert.equal(feedbacks.length,3)
  assert.deepEqual(feedbacks.map(f=>f.getAttribute('role')),['status','alert','alert'])
  for(const f of feedbacks){assert.equal(f.hasAttribute('inert'),false);assert.equal(f.getAttribute('aria-hidden'),null)}

  const msgs=[...view.container.querySelectorAll('.me-toast-msg')]
  assert.deepEqual(msgs.map(m=>m.getAttribute('role')),['status','alert'])
  const closeBtn=view.container.querySelector('.me-toast-close')
  assert.equal(closeBtn.closest('[role="alert"]'),null,'关闭按钮不放在 role=alert 内')
  await click(closeBtn)
  assert.equal(closed,1)

  const bars=[...view.container.querySelectorAll('[role="progressbar"]')]
  assert.equal(bars[0].getAttribute('aria-valuenow'),'3')
  assert.ok(Math.abs(parseFloat(bars[0].querySelector('.me-bar-fill').style.scale)-0.3)<1e-6)
  assert.equal(bars[1].getAttribute('aria-valuenow'),'10')
  assert.ok(Math.abs(parseFloat(bars[1].querySelector('.me-bar-fill').style.scale)-1)<1e-6)
  assert.equal(bars[2].getAttribute('aria-valuenow'),null)
  assert.equal(bars[2].getAttribute('data-indeterminate'),'true')
  assert.equal(bars[3].getAttribute('data-indeterminate'),'true')
  await view.unmount()
})

test('Switch 首帧不拉伸，连点不重播拉伸，reduced/off 分支正确',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  function Controlled(){
    const [checked,setChecked]=React.useState(true)
    return h(M.Switch,{checked,label:'自动同步',onChange:setChecked})
  }
  const view=await mount(h(Controlled),host)
  const btn=view.container.querySelector('[role="switch"]')
  assert.equal(btn.getAttribute('aria-checked'),'true')
  assert.equal(btn.getAttribute('data-jelly-dir'),null,'初始 checked=true 不触发拉伸')
  await click(btn)
  assert.equal(btn.getAttribute('aria-checked'),'false')
  assert.equal(btn.getAttribute('data-jelly-dir'),'off','真实点击触发一次拉伸')
  await click(btn)
  assert.equal(btn.getAttribute('aria-checked'),'true')
  assert.equal(btn.getAttribute('data-jelly-dir'),'off','连点不重播新拉伸方向，保持原拉伸关键帧继续')

  await act(async()=>{host.set({mode:'reduced',effective:'reduced'})})
  await click(btn)
  assert.equal(btn.getAttribute('aria-checked'),'false')
  assert.equal(btn.getAttribute('data-jelly-dir'),null,'reduced 下无拉伸动画')

  await act(async()=>{host.set({mode:'off',effective:'off'})})
  await click(btn)
  assert.equal(btn.getAttribute('aria-checked'),'true')
  assert.equal(btn.getAttribute('data-jelly-dir'),null)
  assert.ok(btn.querySelector('.me-switch-thumb'))
  await view.unmount()
})

test('crossfadeImage 最多两层、C 打断 A→B 不闪透明、非 full 立即替换并清理',()=>{
  const {crossfadeImage,cancelCrossfade}=M
  const holder=document.createElement('div')
  document.body.append(holder)
  const a=document.createElement('img');holder.append(a)
  const b=document.createElement('img')
  crossfadeImage(holder,b,{level:'full'})
  assert.equal(holder.children.length,2,'淡入期间保留旧底图与新图两层')
  assert.equal(holder.lastElementChild,b)

  const c=document.createElement('img')
  crossfadeImage(holder,c,{level:'full'})
  assert.ok(holder.children.length<=2,'打断后图层数不超过 2')
  assert.ok(Array.from(holder.children).includes(c))
  assert.ok(holder.contains(b)||holder.contains(a)===false,'底图被平滑提升为不透明基底')

  const d=document.createElement('img')
  crossfadeImage(holder,d,{level:'reduced'})
  assert.equal(holder.children.length,1)
  assert.equal(holder.firstElementChild,d)
  cancelCrossfade(holder)
  holder.remove()
})

// ---------- Modal layer stack, focus, Tab, Escape, Select ----------

test('DialogLayer 焦点圈定、退场 inert、嵌套模态 Esc 只关栈顶并逐级归还焦点',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  function AppDemo(){
    const [outer,setOuter]=React.useState(false)
    const [inner,setInner]=React.useState(false)
    const [val,setVal]=React.useState('a')
    return h('div',null,
      h('button',{id:'outer-trigger',onClick:()=>setOuter(true)},'打开外层'),
      h(M.MotionPresence,null,
        outer&&h(M.DialogLayer,{key:'outer',label:'外层对话框',onDismiss:()=>setOuter(false),panelClassName:'outer-panel'},
          h('h2',{tabIndex:-1,'data-me-initial-focus':''},'外层标题'),
          h('button',{id:'open-inner',type:'button',onClick:()=>setInner(true)},'打开内层'),
          h(M.Select,{'aria-label':'层内下拉',value:val,onChange:e=>setVal(e.target.value)},h('option',{value:'a'},'甲'),h('option',{value:'b'},'乙'),h('option',{value:'c'},'丙')),
          h('button',{id:'outer-last',type:'button'},'末尾按钮')
        )),
      h(M.MotionPresence,null,
        inner&&h(M.DialogLayer,{key:'inner',label:'内层对话框',onDismiss:()=>setInner(false),panelClassName:'inner-panel'},
          h('input',{'aria-label':'内层输入'}),
          h('button',{id:'inner-close',type:'button',onClick:()=>setInner(false)},'关闭内层')
        ))
    )
  }
  const view=await mount(h(AppDemo),host)
  const outerTrigger=view.container.querySelector('#outer-trigger')
  outerTrigger.focus()
  await click(outerTrigger)
  await view.wait(350)

  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,1,'打开外层模态')
  const outerPanel=document.querySelector('.outer-panel')
  assert.equal(outerPanel.getAttribute('aria-modal'),'true')
  assert.ok(outerPanel.contains(document.activeElement),'初始焦点进入外层对话框')
  assert.notEqual(document.activeElement,outerTrigger,'焦点不在背景按钮上')

  document.querySelector('#outer-last').focus()
  await key(window,'Tab')
  assert.ok(outerPanel.contains(document.activeElement),'Tab 不逃逸到背景页面')
  await key(window,'Tab',{shiftKey:true})
  assert.ok(outerPanel.contains(document.activeElement),'Shift+Tab 同样圈定在对话框内')

  const combo=document.querySelector('[role="combobox"][aria-label="层内下拉"]')
  assert.ok(combo,'渲染 Listbox combobox')
  await click(combo)
  assert.equal(combo.getAttribute('aria-expanded'),'true')
  const listbox=document.getElementById(combo.getAttribute('aria-controls'))
  assert.ok(listbox&&listbox.isConnected,'Listbox 通过 Portal 挂载')
  const firstDesc=combo.getAttribute('aria-activedescendant')
  await key(combo,'ArrowDown')
  assert.notEqual(combo.getAttribute('aria-activedescendant'),firstDesc,'方向键移动 Listbox 高亮')
  await key(combo,'Escape')
  await view.wait(250)
  assert.equal(combo.getAttribute('aria-expanded'),'false','Esc 关闭下拉')
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,1,'下拉的 Esc 没有连带关闭外层模态')
  assert.ok(outerPanel.contains(document.activeElement))

  const innerTrigger=document.querySelector('#open-inner')
  innerTrigger.focus()
  await click(innerTrigger)
  await view.wait(350)
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,2,'嵌套模态同时存在')
  const innerPanel=document.querySelector('.inner-panel')
  for(let i=0;i<4;i++){
    await key(window,'Tab')
    assert.ok(innerPanel.contains(document.activeElement),'嵌套时 Tab 只在内层循环')
  }

  await key(window,'Escape')
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,1,'第一次 Esc 只逻辑关闭内层')
  assert.equal(document.querySelector('.inner-panel')?.hasAttribute('inert'),true,'退场中的内层面板 inert')
  assert.ok(outerPanel.contains(document.activeElement),'内层关闭后焦点回到外层内部')

  await view.wait(300)
  assert.equal(document.querySelectorAll('[role="dialog"]').length,1,'内层退场完成后节点释放，仅剩外层')

  await key(window,'Escape')
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,0,'第二次 Esc 关闭外层')
  await view.wait(300)
  assert.equal(document.querySelectorAll('[role="dialog"]').length,0,'所有模态节点最终完全释放')
  assert.equal(document.querySelectorAll('[inert]').length,0,'无残留 inert 节点')
  await view.unmount()
})

test('useIsPresent 在 MotionSurface 内部正确感知退场（Story 退场暂停根因已修复）',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  function ProbeChild(){const p=useIsPresent();return h('div',{className:'cp','data-present':String(p)},'x')}
  const Demo=({open})=>h(M.MotionPresence,null,open&&h(M.MotionSurface,{key:'s',preset:'fade',group:'overlays'},h(ProbeChild)))
  const view=await mount(h(Demo,{open:true}),host)
  assert.equal(view.container.querySelector('.cp').dataset.present,'true')
  // Closing before the first frame is a zero-distance exit, which can unmount
  // immediately. This case needs a visible surface to exercise a real exit.
  const readOpacity=()=>Number(view.container.firstChild.style.opacity)
  assert.ok(await sampleUntil(view,readOpacity,n=>n>0.5,500)>0.5)
  await view.render(h(Demo,{open:false}))
  assert.ok(view.container.querySelector('.cp'),'退场保留期间子组件仍在 DOM')
  assert.equal(view.container.querySelector('.cp').dataset.present,'false','退场阶段 useIsPresent 返回 false')
  await view.wait(350)
  assert.equal(view.container.querySelector('.cp'),null)
  await view.unmount()
})

// ---------- NavIndicator ----------

test('NavIndicator 首帧直接对齐、位置接续与拉伸不重播、关闭清理',async()=>{
  const host=makeHost({mode:'full',effective:'full'})
  let customPillRect=null
  const originalRect=window.HTMLElement.prototype.getBoundingClientRect
  window.HTMLElement.prototype.getBoundingClientRect=function(){
    if(this.classList?.contains('nav-box'))return {left:0,top:0,width:200,height:40,right:200,bottom:40}
    if(this.dataset?.navKey==='a')return {left:10,top:5,width:50,height:30,right:60,bottom:35}
    if(this.dataset?.navKey==='b')return {left:80,top:5,width:50,height:30,right:130,bottom:35}
    if(this.classList?.contains('me-nav-indicator')){
      if(customPillRect)return customPillRect
      const parts=String(this.style.translate||'0px 0px').split(/\s+/).map(parseFloat)
      const w=parseFloat(this.style.width)||50,h=parseFloat(this.style.height)||30
      return {left:parts[0]||0,top:parts[1]||0,width:w,height:h,right:(parts[0]||0)+w,bottom:(parts[1]||0)+h}
    }
    return originalRect.call(this)
  }
  function Demo(){
    const ref=React.useRef(null)
    return h('div',{ref,className:'nav-box',style:{position:'relative'}},
      h(M.NavIndicator,{containerRef:ref,activeKey:window.__activeNavKey||'a'}),
      h('button',{'data-nav-key':'a'},'甲'),
      h('button',{'data-nav-key':'b'},'乙'))
  }
  try{
    window.__activeNavKey='a'
    const view=await mount(h(Demo),host)
    const pill=view.container.querySelector('.me-nav-indicator')
    assert.ok(pill)
    assert.equal(pill.style.translate,'10px 5px','首帧直接对齐到目标按钮布局位置')
    assert.equal(pill.style.left,'','不写 style.left，使用独立 translate')
    assert.equal((pill._anims||[]).length,0,'初始定位不播放滑动')

    await view.render(h(Demo))
    window.__activeNavKey='b'
    await view.render(h(Demo))
    assert.equal(pill.style.translate,'80px 5px','切换后终态 inline translate 立即写到目标')
    const scaleAnims=(pill._anims||[]).filter(a=>a.keyframes.some(f=>f.scale))
    const transAnims=(pill._anims||[]).filter(a=>a.keyframes.some(f=>f.translate))
    assert.equal(scaleAnims.length,1,'首次切换产生 1 个拉伸动画')
    assert.equal(transAnims.length,1)
    assert.ok(transAnims[0].frames.every(f=>f.translate&&!f.transform))

    customPillRect={left:35,top:5,width:65,height:30,right:100,bottom:35}
    window.__activeNavKey='a'
    await view.render(h(Demo))
    const allTrans=(pill._anims||[]).filter(a=>a.keyframes.some(f=>f.translate))
    const allScale=(pill._anims||[]).filter(a=>a.keyframes.some(f=>f.scale))
    assert.equal(allScale.length,1,'拉伸进行中快速切回不重播拉伸关键帧序列')
    assert.ok(allTrans.length>=2,'位置动画即时重定向')
    assert.equal(allTrans.at(-1).frames[0].translate,'42.5px 5px','位移从当前视觉中心换算接续而非跳回旧起点')
    assert.ok(allTrans[0].cancelled,'旧位置动画被取消')

    for(const a of pill._anims)a.finish()
    customPillRect=null
    const countBefore=(pill._anims||[]).length
    for(const ro of RO.instances)ro.trigger(240)
    assert.equal((pill._anims||[]).length,countBefore,'ResizeObserver 对齐只落终态不重播动画')

    await act(async()=>{host.set({groups:{navigation:false}})})
    assert.equal(view.container.querySelector('.me-nav-indicator'),null,'navigation 关闭时滑块卸载')
    await view.unmount()
  }finally{
    window.HTMLElement.prototype.getBoundingClientRect=originalRect
    delete window.__activeNavKey
  }
})
