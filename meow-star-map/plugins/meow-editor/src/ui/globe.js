// COBE uses a sphere of radius 0.8 with an orthographic camera. Match the
// square canvas in CSS pixels so picking is independent of device scale.
export const globeScale=0.98

// Pick the equivalent longitude closest to the angle currently on screen.
// The canvas can be dragged through several whole turns before a new focus.
export function nearestGlobeAngle(from, target) {
  const delta = target - from
  return from + Math.atan2(Math.sin(delta), Math.cos(delta))
}

export function pickOnGlobe(points,phi,theta,x,y,width){
  const rad=Math.PI/180, radius=width*0.4*globeScale
  let closest=Infinity, result=null
  for(const [lat,lon,count,,id] of points){
    const a=lat*rad,b=lon*rad+phi
    const z=-Math.cos(a)*Math.sin(b), h=Math.sin(a)
    if(z*Math.cos(theta)+h*Math.sin(theta)<0)continue
    const dx=x-radius*Math.cos(a)*Math.cos(b)
    const dy=y+radius*(h*Math.cos(theta)-z*Math.sin(theta))
    const distance=Math.hypot(dx,dy)
    const tolerance=Math.max(12,width*globeScale*(.025+.055*Math.sqrt(count/points[0][2]))/2)
    if(distance<=tolerance&&distance<closest){result=id;closest=distance}
  }
  return result
}
