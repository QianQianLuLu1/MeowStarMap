import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {extname} from 'node:path'

// Source-level tests use the same executable that build.mjs copies into the plugin.
export const ffmpeg = fileURLToPath(new URL(typeof __EDITOR_VERSION__==='undefined'
  ? '../../node_modules/ffmpeg-static-electron/bin/win/x64/ffmpeg.exe' : './vendor/ffmpeg.exe',import.meta.url))
export const formats={'.mp4':'mov','.mov':'mov','.mkv':'matroska','.webm':'matroska','.avi':'avi','.wmv':'asf'}

/** Restricted local demuxers only. Pipe fragmented MP4 into the host's private staging area. */
export async function transcode(file, options, signal, append, executable = ffmpeg) {
  const format=formats[extname(file.filePath).toLowerCase()]
  if(!format) throw Error('视频格式暂不支持')
  const height=[720,1080,2160].includes(options.height)?options.height:0
  const quality=Number.isFinite(options.crf)?Math.min(35,Math.max(18,Math.round(options.crf))):23
  const overlay=options.overlay
  let graph
  if(overlay){
    if(!Buffer.isBuffer(overlay)||overlay.length>16*1024**2||overlay.length<33||
      !overlay.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('视频图层需要有效的 PNG')
    const w=overlay.readUInt32BE(16),h=overlay.readUInt32BE(20)
    if(!w||!h||w%2||h%2||w*h>16777216||Math.max(w,h)>8192)throw Error('视频图层尺寸无效')
    graph='[0:v:0]scale='+w+':'+h+':flags=lanczos,setsar=1[base];[base][1:v:0]overlay=0:0:repeatlast=1[v]'
  }
  const args=['-nostdin','-xerror','-loglevel','error','-protocol_whitelist','file,pipe','-f',format,'-i',file.filePath,
    ...(overlay?['-protocol_whitelist','pipe','-f','image2pipe','-vcodec','png','-i','pipe:0','-filter_complex',graph,'-map','[v]']:
      ['-map','0:v:0','-vf',height?`scale=-2:trunc(min(ih\\,${height})/2)*2:flags=lanczos`:'scale=trunc(iw/2)*2:trunc(ih/2)*2']),
    '-vsync','0','-map_metadata','-1','-map_chapters','-1',
    '-c:v','libx264','-threads','4','-crf',String(quality),'-preset','medium','-pix_fmt','yuv420p',
    ...(options.audio===false?['-an']:['-map','0:a:0?','-c:a','aac','-b:a','160k']),
    '-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1']
  return streamMp4(args,signal,append,overlay,executable)
}

export async function streamMp4(args,signal,append,overlay,executable=ffmpeg){
  const p=spawn(executable,args,{stdio:[overlay?'pipe':'ignore','pipe','pipe'],windowsHide:true,shell:false})
  let reason='',bytes=0,stalled=false,inputError
  const feeding=new AbortController()
  let feed
  if(overlay){
    p.stdin.on('error',()=>{}) // FFmpeg reports a decode failure or early exit via stderr.
    if(typeof overlay==='function'){
      const childSignal=AbortSignal.any([signal,feeding.signal])
      feed=(async()=>{
        for await(const frame of overlay(childSignal)){
          childSignal.throwIfAborted()
          // Surface backpressure and keep the frame alive until the native write is complete.
          await new Promise((resolve,reject)=>p.stdin.write(frame,e=>e?reject(e):resolve()))
        }
        p.stdin.end()
      })().catch(error=>{inputError=error;p.kill()})
    }else p.stdin.end(overlay)
  }
  const abort=()=>p.kill()
  const watchdog=setTimeout(()=>{stalled=true;abort()},180000)
  watchdog.unref()
  signal.addEventListener('abort',abort,{once:true})
  p.stderr.on('data',buf=>{ reason=(reason+buf).slice(-500) })
  const finished=new Promise(resolve=>{
    p.once('error',()=>resolve(-1))
    p.once('close',code=>resolve(code))
  })
  try {
    signal.throwIfAborted()
    let chunks=[],size=0
    for await(const block of p.stdout) {
      watchdog.refresh()
      signal.throwIfAborted()
      bytes+=block.length
      if(bytes>2**31)throw Error('视频超过宿主暂存的 2 GiB 限额，请降低分辨率或提高压缩率')
      chunks.push(block);size+=block.length
      if(size>=1024**2){await append(Buffer.concat(chunks));chunks=[];size=0}
    }
    if(size)await append(Buffer.concat(chunks))
    const code=await finished
    signal.throwIfAborted()
    if(stalled)throw Error('视频转码 3 分钟无输出，已停止。请检查原文件或降低分辨率。')
    if(inputError&&!['EPIPE','ERR_STREAM_DESTROYED'].includes(inputError.code))throw inputError
    if(code!==0||bytes<128)throw Error(code===-1?'无法启动本地 FFmpeg':/unknown encoder/i.test(reason)?'本机编码器不支持所选格式':'无法转码该视频，请检查视频文件、编码格式和音轨',{cause:reason})
    return bytes
  } finally {
    clearTimeout(watchdog)
    signal.removeEventListener('abort',abort)
    feeding.abort()
    if(p.exitCode===null)p.kill()
    await finished
    await feed
  }
}
