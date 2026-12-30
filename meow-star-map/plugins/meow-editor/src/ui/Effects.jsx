import {useState} from 'react'
import {ArrowDown,ArrowUp,Dices,Eye,EyeOff,Trash2} from 'lucide-react'
import {effectTypes,newEffect,maxEffects} from '../effects.js'
import {Button,Section,Level,ColorRow} from './controls.jsx'
import {Select} from './motion/index.js'

export function EffectsPanel({effects=[],change,duration,subject}){
  const [selected,select]=useState(0)
  const index=Math.max(0,Math.min(selected,effects.length-1)),fx=effects[index]
  const patch=(changes,key)=>change(effects.map((v,i)=>i===index?{...v,...changes}:v),key&&'fx-'+index+'-'+key)
  const move=to=>{
    const next=[...effects]
    next.splice(to,0,...next.splice(index,1));change(next);select(to)
  }
  const add=type=>{change([...effects,newEffect(type)]);select(effects.length)}
  const light=fx&&effectTypes[fx.type][1]==='光影',particle=fx&&effectTypes[fx.type][1]==='氛围'
  const timed=duration!=null
  const timing=(name,key,value)=>{
    const max=Math.max(1,Math.min(86400000,duration))
    return <label className="mep-row">{name}<span className="mes-number"><input type="number" aria-label={name} min={0} max={max}
      key={index+'-'+value} defaultValue={value} onBlur={e=>{
        let n=Math.round(+e.target.value)
        if(!Number.isFinite(n))n=value
        n=key==='start'?Math.max(0,Math.min(n,(fx.end??max)-1,max-1)):Math.max(fx.start+1,Math.min(n,max))
        e.target.value=String(n);if(n!==value)patch({[key]:n})
      }} onKeyDown={e=>{if(e.key==='Enter')e.target.blur()}}/>ms</span></label>
  }
  return <>
    {fx&&<Section title="效果图层" action={<>
      <Button icon={ArrowUp} title="前移效果" disabled={!index} onClick={()=>move(index-1)}/>
      <Button icon={ArrowDown} title="后移效果" disabled={index===effects.length-1} onClick={()=>move(index+1)}/>
      <Button icon={fx.hidden?EyeOff:Eye} title={fx.hidden?'显示特效':'隐藏特效'} onClick={()=>patch({hidden:!fx.hidden})}/>
      <Button icon={Trash2} title="删除特效" onClick={()=>change(effects.filter((_,i)=>i!==index))}/>
    </>}>
      <Select aria-label="编辑特效" value={index} onChange={e=>select(+e.target.value)}>
        {effects.map((item,i)=><option key={i} value={i}>{i+1} · {effectTypes[item.type][0]}{item.hidden?'（隐藏）':''}</option>)}
      </Select>
      <Level label="效果强度" unit="%" value={fx.strength} reset={55} change={strength=>patch({strength},'strength')}/>
      <Level label={particle?'颗粒大小':'作用范围'} min={1} unit="%" value={fx.range} reset={45} change={range=>patch({range},'range')}/>
      {(light||particle)&&<ColorRow title="效果颜色" value={fx.color} change={color=>patch({color},'color')}/>}
      {fx.type!=='soft'&&<>
        <Level label="中心 X" unit="%" value={Math.round(fx.x*100)} reset={50} change={v=>patch({x:v/100},'x')}/>
        <Level label="中心 Y" unit="%" value={Math.round(fx.y*100)} reset={50} change={v=>patch({y:v/100},'y')}/>
      </>}
      {(particle||['tilt','flare','rays'].includes(fx.type))&&<Level label="方向" unit="°" value={fx.angle} min={-180} max={180} change={angle=>patch({angle},'angle')}/>}
      {(particle||fx.type==='rays')&&<>
        <Level label="密度" value={fx.density} reset={40} min={1} change={density=>patch({density},'density')}/>
        <Button icon={Dices} onClick={()=>patch({seed:newEffect(fx.type).seed})}>更换分布</Button>
      </>}
      {fx.type==='background'&&<p className="mep-hint">{subject?'使用当前主体轮廓保护前景。':'移动中心并调整范围，椭圆焦区以外逐渐虚化。'}</p>}
      {timed&&<>
        {(particle||light&&fx.type!=='soft')&&<Level label="运动速度" value={fx.speed} unit="%" max={400} reset={100} change={speed=>patch({speed},'speed')}/>}
        {timing('特效开始','start',fx.start)}
        {timing('特效结束','end',fx.end??duration)}
        <Button onClick={()=>patch({start:0,end:null})}>持续全片</Button>
        {fx.start>=duration&&<p role="alert" className="mep-hint">特效开始时间超出作品时长</p>}
      </>}
    </Section>}
    <Section title="添加特效" action={<span className="mep-hint">{effects.length} / {maxEffects}</span>}>
      {['光影','氛围','景深'].map(group=><div key={group} className="me-effects">
        <h5>{group}</h5><div className="mep-pair">{Object.entries(effectTypes).filter(([,v])=>v[1]===group).map(([key,[name]])=>
          <Button key={key} disabled={effects.length>=maxEffects} onClick={()=>add(key)}>{name}</Button>)}</div>
      </div>)}
      <p className="mep-hint">按列表从上到下依次叠加。{timed?'按播放时间预览动态效果。':'更换分布后会保留当前画面。'}</p>
    </Section>
  </>
}
export function StudioEffects({project,write,duration}){
  return <EffectsPanel effects={project.effects} duration={duration} change={(effects,key)=>write({effects},key)}/>
}
