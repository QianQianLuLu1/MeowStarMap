import {applyEffects} from '../../effects.js'

export function effectCanvas(canvas,effects,time=0){
  if(!effects?.length)return canvas
  const ctx=canvas.getContext('2d'),{width,height}=canvas
  const pixels=ctx.getImageData(0,0,width,height)
  applyEffects(pixels.data,width,height,effects,time)
  ctx.putImageData(pixels,0,0)
  return canvas
}
