import {subtitleDefaults} from '../../subtitles.js'

// Measure the same font at output resolution for the player and timed PNG overlays.
export function paintCaption(canvas,cue,s=subtitleDefaults){
  if(!cue?.text.trim())return canvas
  const {width:w,height:h}=canvas,ctx=canvas.getContext('2d')
  let size=Math.min(w,h)*s.size/100
  ctx.save()
  ctx.font='600 '+size+'px "'+s.font+'", "Microsoft YaHei",sans-serif'
  const lines=[]
  for(const source of cue.text.split('\n')){
    let line=''
    for(const char of source){
      if(line&&ctx.measureText(line+char).width>w*.88){lines.push(line);line=''}
      line+=char
    }
    lines.push(line)
  }
  if(size*lines.length*1.32>h*.85){
    size=h*.85/lines.length/1.32
    ctx.font='600 '+size+'px "'+s.font+'", "Microsoft YaHei",sans-serif'
  }
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round'
  const block=lines.length*size*1.32,top=Math.min(h-block-size*.1,Math.max(size*.1,h*s.y/100-block/2))
  for(const [i,line] of lines.entries()){
    const y=top+(i+.5)*size*1.32
    if(s.alpha){
      const width=Math.min(w*.96,ctx.measureText(line).width+size*.9)
      ctx.fillStyle=s.background;ctx.globalAlpha=s.alpha/100
      ctx.fillRect((w-width)/2,y-size*.65,width,size*1.3);ctx.globalAlpha=1
    }
    if(s.outline){
      ctx.strokeStyle=s.stroke;ctx.lineWidth=size*s.outline/50
      ctx.strokeText(line,w/2,y,w*.9)
    }
    ctx.fillStyle=s.color;ctx.fillText(line,w/2,y,w*.9)
  }
  ctx.restore()
  return canvas
}
