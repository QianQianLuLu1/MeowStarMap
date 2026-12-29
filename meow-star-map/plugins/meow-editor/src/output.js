export const shareSizes = [
  ['note','小红书竖图',1080,1440],['square','朋友圈方图',1080,1080],
  ['wide','微博横图',1920,1080],['phone','手机壁纸 / 竖屏',1080,1920],
  ['desktop','电脑壁纸',2560,1440],['uhd','4K 壁纸',3840,2160]
]
export function validOutput(o,video=false){
  if(o==null)return true
  return typeof o==='object' && Object.keys(o).every(k=>['id','width','height','fit'].includes(k))
    && [o.width,o.height].every(n=>Number.isInteger(n)&&n>=64&&n<=(video?3840:6144)&&(!video||n%2===0))
    && (!video||o.width*o.height<=3840*2160)
    && ['contain','cover'].includes(o.fit)
    && (o.id==='custom'||shareSizes.some(([id,,w,h])=>id===o.id&&o.width===w&&o.height===h))
}
export function targetSize(output,maxEdge=Infinity){
  if(!validOutput(output)||!output)throw Error('分享尺寸无效')
  const scale=Math.min(1,maxEdge/Math.max(output.width,output.height))
  return [output.width,output.height].map(n=>Math.max(1,Math.round(n*scale)))
}
