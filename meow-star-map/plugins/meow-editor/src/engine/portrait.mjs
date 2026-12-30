import sharp from 'sharp'
import {portraitView,validPortraits} from '../portrait.js'

const clamp=v=>Math.max(0,Math.min(255,Math.round(v)))
// Bilinear sampling within the source ellipse. Preserve the original alpha mask.
function sample(buf,w,h,x,y,c){
  const u=Math.max(0,Math.min(w-1,x)),v=Math.max(0,Math.min(h-1,y))
  const a=Math.floor(u),b=Math.floor(v),fx=u-a,fy=v-b
  const i=(b*w+a)*4+c,dx=a+1<w?4:0,dy=b+1<h?w*4:0
  return (buf[i]*(1-fx)+buf[i+dx]*fx)*(1-fy)+(buf[i+dy]*(1-fx)+buf[i+dy+dx]*fx)*fy
}
export async function retouch(input,raw,p){
  if(!validPortraits(p.portraits))throw Error('人像修饰区域或强度无效')
  const {width:w,height:h}=raw
  let out=input
  for(const layer of p.portraits){
    if(layer.hidden||layer.page!==(p.page||0))continue
    const box=portraitView(p,layer)
    const rx=box.w*w/2,ry=box.h*h/2,cx=box.x*w+rx,cy=box.y*h+ry
    const x0=Math.max(0,Math.floor(cx-rx)),x1=Math.min(w,Math.ceil(cx+rx))
    const y0=Math.max(0,Math.floor(cy-ry)),y1=Math.min(h,Math.ceil(cy+ry))
    if(x1<=x0||y1<=y0)continue
    const {soften=0,detail=50,even=0,warmth=0,blush=0,clarity=0,brighten=0,size=0,tint=0,saturation=0,color='#b04455'}=layer
    if(![soften,even,warmth,blush,clarity,brighten,size,tint,saturation].some(Boolean))continue
    const width=x1-x0,height=y1-y0
    const area=Buffer.allocUnsafe(width*height*4)
    for(let y=y0;y<y1;y++)out.copy(area,(y-y0)*width*4,(y*w+x0)*4,(y*w+x1)*4)
    const smooth=soften||even||clarity?await sharp(area,{raw:{width,height,channels:4}})
      .blur(Math.min(48,Math.max(.5,Math.min(rx,ry)*(clarity?.05:.035)))).raw().toBuffer():null
    if(out===input)out=Buffer.from(input)
    const target=[1,3,5].map(n=>parseInt(color.slice(n,n+2),16))
    const offset=[warmth*.22+blush*.22,-blush*.07,-warmth*.22+blush*.025]
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const dx=x+.5-cx,dy=y+.5-cy,r=(dx/rx)**2+(dy/ry)**2
      const i=(y*w+x)*4,j=((y-y0)*width+x-x0)*4
      if(r>=1||!out[i+3])continue
      const fade=Math.min(1,(1-r)*1.8),influence=fade*fade*(3-2*fade)
      const warp=size*.0016*(1-r)**2
      const luma=.299*area[j]+.587*area[j+1]+.114*area[j+2]
      let edge=0,base=0
      if(smooth){
        base=.299*smooth[j]+.587*smooth[j+1]+.114*smooth[j+2]
        edge=1/(1+((luma-base)/(42-detail*.3))**2)
      }
      for(let c=0;c<3;c++){
        const orig=area[j+c]
        let v=warp?sample(area,width,height,x-x0-dx*warp,y-y0-dy*warp,c):orig
        if(smooth){
          const diff=smooth[j+c]-orig
          v+=diff*(soften*.01*edge-clarity*.012)+(diff-(base-luma))*even*.01*edge
        }
        v+=(v-luma)*saturation*.01+offset[c]
        v+=(target[c]-v)*tint*.008
        v+=brighten*.004*(brighten>0?255-v:v)
        out[i+c]=clamp(orig+influence*(v-orig))
      }
    }
  }
  return out
}
