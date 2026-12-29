// Use the visible midtones for neutral balance. Very saturated pixels have little
// influence, so a coloured background need not neutralise the whole picture.
const limit=(n,max)=>Math.min(max,Math.max(-max,n))
export function lighting({histogram,brightness},rgba){
  const count=histogram.reduce((n,v)=>n+v,0)
  function point(fraction){
    let left=fraction*count
    return histogram.findIndex(n=>(left-=n)<=0)
  }
  const high=point(.975),low=point(.025),mid=point(.5)*.45+brightness*.55
  const headroom=Math.log2(253/Math.max(high,1))*2.2
  const correction=Math.log2(124/Math.max(1,mid))*1.45
  const exposure=limit(Math.min(correction,.27+headroom),1.65)
  let warmth=0,weight=0,colour=0,total=0
  for(let i=0;i<rgba.length;i+=4){
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2],alpha=rgba[i+3]/255
    if(alpha<.05)continue
    const top=Math.max(r,g,b),chroma=(top-Math.min(r,g,b))/Math.max(1,top)
    colour+=chroma*alpha;total+=alpha
    if(top<20||top>249)continue
    const w=alpha*(1-chroma)**4
    warmth+=Math.log2((b+14)/(r+14))*w;weight+=w
  }
  const temperature=weight?limit(104*warmth/Math.max(weight,total*.14),48):0
  return {exposure:Math.round(exposure*20)/20,contrast:high-low<12?0:Math.round(limit((204-high+low)*.23,26)),
    temperature:Math.round(temperature),saturation:Math.round(limit((.35-colour/Math.max(total,1)) * 24,9))}
}
export function enhanced(auto,base,mode='all',power=100){
  if(!auto)throw Error('本次分析缺少调色数据，请重新分析')
  const changes={}
  for(const k of ['exposure','contrast','saturation','temperature']){
    if(mode!=='all'&&mode!==k)continue
    const start=base[k]??0,unit=k==='exposure'?20:1
    changes[k]=power===0?start:Math.round((start+(auto[k]-start)*power/100)*unit)/unit
  }
  return changes
}
