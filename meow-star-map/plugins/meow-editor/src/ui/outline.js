// Measure in displayed pixels so portrait images and zoom use the same hit radius.
export function insertAt(points,pos,width,height){
  if(points.length<3)return points.length
  let best=8*8,index=points.length
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length]
    const dx=(b.x-a.x)*width,dy=(b.y-a.y)*height
    const x=(pos.x-a.x)*width,y=(pos.y-a.y)*height
    const t=Math.max(0,Math.min(1,(x*dx+y*dy)/(dx*dx+dy*dy||1)))
    const distance=(x-t*dx)**2+(y-t*dy)**2
    if(distance<best){best=distance;index=i+1}
  }
  return index
}
export function updatePoint(points,index,pos,insert){
  const next=points.slice()
  next.splice(index,insert?0:1,pos)
  return next
}
export function removePoint(key,points,index){
  const next=points.filter((_,i)=>i!==index)
  if(key==='subject'&&next.length<3)return {subject:next,matte:null,cutout:false,outline:0,breakout:false}
  return {[key]:next}
}
