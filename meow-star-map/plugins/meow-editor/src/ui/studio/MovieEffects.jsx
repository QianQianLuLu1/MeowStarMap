import {useLayoutEffect,useRef,useState} from 'react'
import {applyEffects,effectActive,effectTypes} from '../../effects.js'

// The desktop host can expose a video as a playback-only URL. In that case
// keep the media in the compositor and render lights onto a transparent layer.
function blurred(f){
  const r=f.range,position=f.x*100+'% '+f.y*100+'%'
  const maskImage=f.type==='tilt'?'linear-gradient('+(180+f.angle)+'deg,black,transparent '+(50-r*.25)+'%,transparent '+(50+r*.25)+'%,black)':
    f.type==='soft'?undefined:'radial-gradient('+(f.type==='radial'?'circle':'ellipse')+' at '+position+',transparent '+r*.4+'%,black '+(r*.85+6)+'%)'
  return {maskImage,opacity:f.strength/100,backdropFilter:'blur('+Math.max(.5,(f.type==='soft'?r:f.strength)*.075)+'px)'+(f.type==='soft'?' brightness(1.08)':'')}
}
function draw(ctx,el,w,h,l,fit){
  const {pose:{x,y,rotation,scale},opacity,clipRight}=l
  const sw=el.videoWidth||el.naturalWidth,sh=el.videoHeight||el.naturalHeight
  if(!sw||!sh||!opacity||l.video&&el.readyState<2)return
  const k=(l.lane==='main'&&fit==='cover'?Math.max:Math.min)(w/sw,h/sh)
  ctx.save()
  ctx.translate(x*w,y*h);ctx.rotate(rotation*Math.PI/180);ctx.scale(scale,scale)
  ctx.beginPath();ctx.rect(-w/2,-h/2,w*(1-clipRight),h);ctx.clip()
  ctx.globalAlpha=opacity
  ctx.drawImage(el,-sw*k/2,-sh*k/2,sw*k,sh*k)
  ctx.restore()
}
export function MovieEffects({layers,size,effects,time,white}){
  const ref=useRef(null),[fallback,restrict]=useState(false)
  const factor=Math.min(1,720/Math.max(size.width,size.height))
  const w=Math.max(2,Math.round(size.width*factor)),h=Math.max(2,Math.round(size.height*factor))
  useLayoutEffect(()=>{
    const canvas=ref.current
    const media=[...canvas.parentElement.querySelectorAll('video.met-frame,img.met-frame')]
    if(!fallback&&media.length!==layers.length)return
    function repaint(){
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      let buffer
      if(fallback)buffer=ctx.createImageData(w,h)
      else{
        ctx.fillStyle=white?'#fff':'#000';ctx.fillRect(0,0,w,h)
        try{
          media.forEach((el,i)=>draw(ctx,el,w,h,layers[i],size.fit))
          buffer=ctx.getImageData(0,0,w,h)
        }catch{
          canvas.width=w
          restrict(true)
          return
        }
      }
      applyEffects(buffer.data,w,h,effects,time,{overlay:fallback})
      ctx.putImageData(buffer,0,0)
    }
    repaint()
    if(fallback)return
    const events=['load','loadeddata','seeked']
    media.forEach(el=>events.forEach(name=>el.addEventListener(name,repaint)))
    return ()=>media.forEach(el=>events.forEach(name=>el.removeEventListener(name,repaint)))
  },[layers,effects,w,h,white,size.fit,time,fallback])
  return <>
    {fallback&&effects.map((f,i)=>effectActive(f,time)&&(effectTypes[f.type][1]==='景深'||f.type==='soft')?
      <div key={i} className="met-frame" style={blurred(f)}/>:null)}
    <canvas className="met-frame" data-fx-preview={fallback?'overlay':'composite'} ref={ref} width={w} height={h}/>
  </>
}
