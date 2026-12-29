import {unzlibSync} from 'fflate'
const full={x:0,y:0,w:1,h:1}
const clamp=(x,min=0,max=1)=>Math.min(max,Math.max(min,x))

// Local masks live in auto-oriented source coordinates, before any display transform.
export function toView({crop=full,rotate=0,flipX,flipY},x,y){
  x=(x-crop.x)/crop.w;y=(y-crop.y)/crop.h
  if(rotate===90)[x,y]=[1-y,x]
  if(rotate===180)[x,y]=[1-x,1-y]
  if(rotate===270)[x,y]=[y,1-x]
  return [flipX?1-x:x,flipY?1-y:y]
}
export function toSource({crop=full,rotate=0,flipX,flipY},x,y){
  if(flipX)x=1-x
  if(flipY)y=1-y
  if(rotate===90)[x,y]=[y,1-x]
  if(rotate===180)[x,y]=[1-x,1-y]
  if(rotate===270)[x,y]=[1-y,x]
  return [crop.x+x*crop.w,crop.y+y*crop.h]
}
export function referenceSize(p,w,h){
  const {crop=full,rotate}=p,swap=rotate===90||rotate===270
  return Math.min((swap?h:w)/crop.w,(swap?w:h)/crop.h)
}
const valid=(arr)=>Array.isArray(arr)&&arr.length<=80000&&arr.length%2===0&&arr.every(n=>Number.isFinite(n)&&n>=0&&n<=1)
function segment(alpha,w,h,x0,y0,x1,y1,r,erase){
  const dx=x1-x0,dy=y1-y0,d=dx*dx+dy*dy
  const top=Math.max(0,Math.floor(Math.min(y0,y1)-r-1)),bottom=Math.min(h,Math.ceil(Math.max(y0,y1)+r+1))
  const left=Math.max(0,Math.floor(Math.min(x0,x1)-r-1)),right=Math.min(w,Math.ceil(Math.max(x0,x1)+r+1))
  const radius2=(r+.5)**2
  for(let j=top;j<bottom;j++){
    const y=j+.5-y0
    for(let i=left;i<right;i++){
      const x=i+.5-x0,t=d?clamp((x*dx+y*dy)/d):0
      const dd=(x-t*dx)**2+(y-t*dy)**2
      if(dd>radius2)continue
      const k=j*w+i,c=Math.round(255*clamp(r+.5-Math.sqrt(dd)))
      alpha[k]=erase?Math.min(255-c,alpha[k]):Math.max(c,alpha[k])
    }
  }
}
function shapePoints(shape,project){
  const out=[]
  if(!valid(shape))throw Error('选区坐标无效')
  for(let i=0;i<shape.length;i+=2)out.push(project(shape[i],shape[i+1]))
  return out
}
function polygon(mask,points,w,h){
  for(let y=0;y<h;y++){
    const hits=[],v=y+.5
    for(let i=0;i<points.length;i++){
      const [x0,y0]=points[i],[x1,y1]=points[(i+1)%points.length]
      if((y0>v)!==(y1>v))hits.push(x0+(v-y0)*(x1-x0)/(y1-y0))
    }
    hits.sort((a,b)=>a-b)
    for(let i=0;i+1<hits.length;i+=2){
      mask.fill(255,y*w+clamp(Math.round(hits[i]),0,w),y*w+clamp(Math.round(hits[i+1]),0,w))
    }
  }
}
function matteMask(mask,layer,p,w,h){
  if(typeof layer.matte?.data!=='string'||layer.matte.data.length>180000)throw Error('无效的主体蒙版')
  const data=unzlibSync(Uint8Array.from(atob(layer.matte.data),x=>x.charCodeAt(0)),{out:new Uint8Array(320*320)})
  if(data.length!==320*320)throw Error('主体蒙版不完整')
  const view=layer.basis||{}
  const at=(x,y)=>toView(view,...toSource(p,x,y))
  const [x0,y0]=at(0,0),[x1,y1]=at(1,0),[x2,y2]=at(0,1)
  const dx=(x1-x0)*320/w,dy=(y1-y0)*320/w
  for(let j=0;j<h;j++){
    let u=(x0+(x2-x0)*(j+.5)/h)*320+dx/2,v=(y0+(y2-y0)*(j+.5)/h)*320+dy/2
    for(let i=0;i<w;i++,u+=dx,v+=dy){
      if(u<0||v<0||u>=320||v>=320)continue
      const a=clamp(u-.5,0,319),b=clamp(v-.5,0,319)
      const k=(b|0)*320+(a|0),right=a>=319?0:1,down=b>=319?0:320,fx=a%1,fy=b%1
      mask[j*w+i]=Math.round((data[k]*(1-fx)+data[k+right]*fx)*(1-fy)+(data[k+down]*(1-fx)+data[k+down+right]*fx)*fy)
    }
  }
}
export function rasterMask(layer,p,w,h){
  const mask=new Uint8Array(w*h)
  const project=(a,b)=>{const [x,y]=toView(p,a,b);return [x*w,y*h]}
  if(layer.type==='polygon'&&layer.points?.length>=6)polygon(mask,shapePoints(layer.points,project),w,h)
  else if(layer.type==='subject')matteMask(mask,layer,p,w,h)
  else if(['linear','radial'].includes(layer.type)&&layer.line?.length===4){
    const [[x,y],[u,v]]=shapePoints(layer.line,project),dx=u-x,dy=v-y,d=dx*dx+dy*dy
    if(d>0)for(let j=0;j<h;j++){
      const b=j+.5-y
      for(let i=0;i<w;i++){
        const a=i+.5-x
        const t=layer.type==='linear'?(a*dx+b*dy)/d:1-Math.sqrt((a*a+b*b)/d)
        mask[j*w+i]=Math.round(255*clamp(t))
      }
    }
  }
  if(layer.invert&&layer.type!=='brush')for(let i=0;i<mask.length;i++)mask[i]=255-mask[i]
  const factor=referenceSize(p,w,h)/200
  if(layer.strokes?.length>4096)throw Error('画笔笔画过多')
  for(const stroke of layer.strokes||[]){
    const points=shapePoints(stroke.points,project)
    const r=clamp(stroke.size,.1,100)*factor
    for(let i=0;i<points.length;i++){
      segment(mask,w,h,...points[Math.max(0,i-1)],...points[i],r,!!stroke.erase)
    }
  }
  if(layer.invert&&layer.type==='brush')for(let i=0;i<mask.length;i++)mask[i]=255-mask[i]
  return mask
}
