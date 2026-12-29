// Effect geometry is expressed in fractions of the image and in seconds.
// Do not depend on a clock or global random state when rendering a frame.
export const effectTypes={
  soft:['柔光','光影','#ffe7cf'],halo:['光晕','光影','#ffdeb0'],rays:['丁达尔光','光影','#fff2c8'],flare:['镜头光斑','光影','#ffcd98'],
  snow:['飘雪','氛围','#f3fbff'],petals:['花瓣','氛围','#ffb5c8'],stars:['星光','氛围','#fff3c1'],dust:['漂浮微粒','氛围','#ffe099'],
  background:['背景虚化','景深'],radial:['径向虚化','景深'],tilt:['渐变虚化','景深']
}
export const maxEffects=8
export function newEffect(type){
  const light=['halo','rays','flare'].includes(type)
  return {type,seed:Math.floor(Math.random()*2147483647),strength:55,range:light?65:45,density:40,
    color:effectTypes[type][2]||'#ffffff',x:light?.25:.5,y:light?.12:.5,angle:light?65:type==='tilt'?0:75,
    speed:100,start:0,end:null,hidden:false}
}
const fields=['type','seed','strength','range','density','color','x','y','angle','speed','start','end','hidden']
const between=(n,a,b)=>Number.isFinite(n)&&n>=a&&n<=b
export function validEffects(layers){
  return Array.isArray(layers)&&layers.length<=maxEffects&&layers.every(f=>f&&Object.hasOwn(effectTypes,f.type)&&
    Object.keys(f).every(k=>fields.includes(k))&&typeof f.hidden==='boolean'&&Number.isSafeInteger(f.seed)&&
    between(f.seed,0,2147483647)&&between(f.strength,0,100)&&between(f.range,1,100)&&between(f.density,1,100)&&
    between(f.x,0,1)&&between(f.y,0,1)&&typeof f.color==='string'&&/^#[0-9a-f]{6}$/i.test(f.color)&&
    between(f.angle,-180,180)&&between(f.speed,0,400)&&Number.isSafeInteger(f.start)&&between(f.start,0,86400000)&&
    (f.end===null||Number.isSafeInteger(f.end)&&between(f.end,f.start+1,86400000)))
}
export const effectActive=(f,time)=>!f.hidden&&f.strength>0&&time>=f.start&&(f.end==null||time<f.end)
const clamp=n=>Math.max(0,Math.min(1,n))
const wrap=n=>n-Math.floor(n)
const smooth=n=>{const t=clamp(n);return t*t*(3-2*t)}
const colour=f=>[1,3,5].map(i=>parseInt(f.color.slice(i,i+2),16))
function random(seed){
  let x=seed|0
  return ()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296}
}
// Composite into either an opaque preview overlay or the original colour planes.
// Pixel alpha never changes on the actual photo or animation.
function dab(data,i,c,a,overlay){
  if(a<=0)return
  a=Math.min(1,a)
  if(overlay){
    const alpha=a+(1-a)*data[i+3]/255
    data[i+3]=Math.round(255*alpha)
    a/=alpha
  }else if(!data[i+3])return
  for(let k=0;k<3;k++)data[i+k]=Math.round(data[i+k]*(1-a)+c[k]*a)
}
function particles(data,w,h,f,t,overlay){
  const rand=random(f.seed),short=Math.min(w,h),c=colour(f),angle=f.angle*Math.PI/180
  const snow=f.type==='snow',star=f.type==='stars',petal=f.type==='petals'
  const count=Math.round(f.density*(snow?3:petal?.68:star?.75:1.7))
  for(let n=0;n<count;n++){
    const depth=rand(),phase=rand()*6.283,sway=Math.sin(phase+t*.93)
    const r=Math.max(1.05,short*(.003+f.range*.00028)*(.45+.8*depth)*(snow?.36:star?1.24:petal?1:.55))
    const distance=t*(.04+depth*.08)*(star?0:snow?1.25:petal?1:.36)
    const x=wrap(rand()+f.x-.5+distance*Math.cos(angle)+(star?0:sway*.017))*w
    const y=wrap(rand()+f.y-.5+distance*Math.sin(angle))*h
    const rotation=angle+phase+t*(.6+depth)
    const u=Math.cos(rotation),v=Math.sin(rotation)
    const opacity=f.strength*.01*(.4+depth*.6)*(star?.18+.82*(.5+.5*Math.cos(phase+t*3)):1)
    const shade=c.map(z=>Math.round(Math.min(255,z*(.88+depth*.2))))
    const x0=Math.max(0,Math.floor(x-r)),x1=Math.min(w,Math.ceil(x+r))
    const y0=Math.max(0,Math.floor(y-r)),y1=Math.min(h,Math.ceil(y+r))
    for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
      const a=(i+.5-x)/r,b=(j+.5-y)/r,d=a*a+b*b
      if(d>1)continue
      let alpha
      if(star){
        const cross=Math.min(Math.abs(a),Math.abs(b)),arm=Math.max(Math.abs(a),Math.abs(b))
        alpha=clamp(Math.exp(-d*24)+Math.exp(-cross*19)*(1-arm)**1.35+Math.exp(-d*5)*.3)
      }else if(petal){
        const l=a*u+b*v,k=(b*u-a*v)/(.24+.34*Math.abs(sway))
        const edge=1-l*l-k*k-.45*Math.max(0,l)*Math.exp(-k*k*18)
        alpha=smooth(edge*6)*(.7+.3*clamp(k+.7))
      }else alpha=snow?(1-smooth((d-.16)*1.2)):Math.exp(-d*4)
      dab(data,(j*w+i)*4,shade,alpha*opacity,overlay)
    }
  }
}
function lights(data,w,h,f,t,overlay){
  const c=colour(f),strength=f.strength*.01,short=Math.min(w,h)
  const r=Math.max(1,short*f.range/100),a=f.angle*Math.PI/180,dx=Math.cos(a),dy=Math.sin(a)
  const rays=f.type==='rays',flare=f.type==='flare'
  const cx=f.x*w,cy=f.y*h
  const phase=t*.45+f.seed%60
  const extent=r*(rays?2:flare?1.7:1.2),x1=Math.min(w,cx+extent),y1=Math.min(h,cy+extent)
  for(let y=Math.max(0,Math.floor(cy-extent));y<y1;y++)for(let x=Math.max(0,Math.floor(cx-extent));x<x1;x++){
    const u=(x+.5-cx)/r,v=(y+.5-cy)/r
    const along=u*dx+v*dy,cross=v*dx-u*dy
    let value
    if(rays){
      if(along<-.05||along>2)continue
      const angle=cross/(along+.18)
      if(Math.abs(angle)>1)continue
      const k=angle*(8+f.density)
      const ripple=Math.sin(k+phase)*.23+Math.cos(k*2.35-phase)*.14+Math.cos(k*.45+phase)*.18
      value=(.55+ripple)*smooth(1-Math.abs(angle))*smooth(1-along*.5)*smooth((along+.05)*6)
    }else if(flare){
      value=1/(1+90*(u*u+v*v))+.5*Math.exp(-65*Math.abs(cross))*clamp(1-Math.abs(along))
      for(let i=1;i<=3;i++){
        const z=along-(i*.38+.05*Math.sin(phase)),d=Math.sqrt(z*z+cross*cross)/(.04+i*.029)
        if(d<1.1)value+=.45*smooth(5*(1.1-d))*(.2+.8*d*d)
      }
    }else value=Math.max(0,1-Math.sqrt(u*u+v*v)*.85)**2*(.95+.05*Math.cos(phase))
    dab(data,(y*w+x)*4,c,value*strength,overlay)
  }
}

// Separable alpha-weighted blur keeps hidden RGB out of translucent edges.
function smear(input,w,h,r){
  const scratch=new Uint8ClampedArray(input.length),result=new Uint8ClampedArray(input.length)
  function pass(from,to,n,lines,step,stride){
    for(let line=0;line<lines;line++){
      const start=line*stride
      let a=0,b=0,g=0,red=0
      for(let x=-r;x<n;x++){
        if(x+r<n){
          const i=start+(x+r)*step,m=from[i+3]
          a+=m;red+=from[i]*m;g+=from[i+1]*m;b+=from[i+2]*m
        }
        if(x>r){
          const i=start+(x-r-1)*step,m=from[i+3]
          a-=m;red-=from[i]*m;g-=from[i+1]*m;b-=from[i+2]*m
        }
        if(x<0||!a)continue
        const j=start+x*step
        to[j]=red/a;to[j+1]=g/a;to[j+2]=b/a
        to[j+3]=a/(Math.min(n,x+r+1)-Math.max(0,x-r))
      }
    }
  }
  pass(input,scratch,w,h,4,4*w)
  pass(scratch,result,h,w,4*w,4)
  return result
}
function defocus(data,w,h,f,subject){
  const short=Math.min(w,h),angle=f.angle*Math.PI/180
  const dx=Math.cos(angle),dy=Math.sin(angle),range=Math.max(.01,f.range/100)
  const strength=f.strength/100,soft=f.type==='soft',c=colour(f)
  const blurred=smear(data,w,h,Math.max(1,Math.round(short*(soft?range*.027:strength*.021))))
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const j=y*w+x,i=j*4
    if(!data[i+3])continue
    const u=(x+.5-f.x*w)/short,v=(y+.5-f.y*h)/short
    let mix=1
    if(f.type==='tilt')mix=smooth((Math.abs(v*dx-u*dy)-range*.25)/(.07+range*.48))
    else if(f.type==='radial')mix=smooth((Math.sqrt(u*u+v*v)-range*.4)/(.06+range*.45))
    else if(!soft)mix=subject?1-subject[j]/255:smooth((Math.sqrt(u*u*2+v*v*.7)-range*.53)/(.08+range*.32))
    for(let k=0;k<3;k++){
      const before=data[i+k],channel=blurred[i+k]
      const after=soft?Math.min(255,channel*.5+before*.5+(255-before)*channel*c[k]/115000):channel
      data[i+k]=Math.round(before+(after-before)*mix*strength)
    }
  }
}
export function applyEffects(data,w,h,layers,time=0,{subject,overlay=false}={}){
  if(!validEffects(layers)||data.length!==w*h*4)throw Error('特效参数或图像无效')
  for(const f of layers){
    if(!effectActive(f,time))continue
    const t=(time-f.start)*f.speed/100000
    if(effectTypes[f.type][1]==='氛围')particles(data,w,h,f,t,overlay)
    else if(['halo','flare','rays'].includes(f.type))lights(data,w,h,f,t,overlay)
    else if(!overlay)defocus(data,w,h,f,subject)
  }
  return data
}
