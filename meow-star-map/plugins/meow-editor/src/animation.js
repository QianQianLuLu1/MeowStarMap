// Shared between the timeline and the renderer. GIF stores centiseconds.
export const maxFrames=480
export function frameDelay(ms,speed,format){
  const value=Math.max(10,Math.min(655350,(Number.isFinite(ms)?ms:100)/(Number.isFinite(speed)&&speed>=.1&&speed<=8?speed:1)))
  return format==='gif'?Math.round(value/10)*10:Math.round(value)
}
export function validateAnimation({format,width,height},count){
  if(!['webp','gif'].includes(format))throw Error('动图格式无效')
  if(!Number.isSafeInteger(count)||count<2||count>maxFrames)throw Error('动图需要 2 至 '+maxFrames+' 帧')
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=2048))throw Error('动图宽高应在 1 到 2048 像素之间')
  if(width*height*count>(format==='gif'?80:480)*1e6)throw Error('动图像素总量过大，请缩小尺寸、减少帧数或尝试 WebP')
}
