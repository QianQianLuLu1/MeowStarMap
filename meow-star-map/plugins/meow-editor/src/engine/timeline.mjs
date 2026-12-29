import {mkdtemp,writeFile,unlink,rmdir,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,extname} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {layoutTimeline,trackState} from '../timeline.js'
import {validEffects} from '../effects.js'
import {checkedInk,movieFrames} from './movieFrames.mjs'
import {ffmpeg,formats,streamMp4} from './video.mjs'

const runFile=promisify(execFile)
const sec=ms=>(ms/1000).toFixed(3)
const seconds=frames=>(frames/30).toFixed(6)
const input=(fmt,path,...extra)=>['-protocol_whitelist','file','-threads','1',...extra,'-f',fmt,'-i',path]
const audioFormat={mp3:'mp3',wav:'wav',flac:'flac',m4a:'mov'}
async function hasAudio(format,path,signal){
  try{
    await runFile(ffmpeg,['-nostdin','-loglevel','error',...input(format,path),'-map','0:a:0','-t','0.05','-f','null','-'],
      {windowsHide:true,signal,timeout:20000})
    return true
  }catch(error){
    signal.throwIfAborted()
    if(/matches no streams|does not contain any stream/i.test(error.stderr))return false
    throw Error('无法读取片段原声，请检查文件或关闭保留音轨',{cause:error.stderr})
  }
}
// FFmpeg 3 predates xfade. Split only the overlap, blend the two pieces
// frame-for-frame, then concatenate the untouched portions around it.
function visuals(rows,w,h,fit,graph){
  const scale=fit==='cover'?'increase,crop='+w+':'+h:'decrease,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2'
  const segments=[]
  for(const {i,frames,enter,cross,dip,inDip,clip} of rows){
    const inColor=rows[i-1]?.clip.transition==='dip'?'white':'black'
    const outColor=clip.transition==='dip'?'white':'black'
    const edgeIn=inDip?',fade=in:0:'+inDip+':color='+inColor:''
    const edgeOut=dip?',fade=out:'+(frames-dip)+':'+dip+':color='+outColor:''
    const sections=[]
    if(enter)sections.push([0,enter,'in'+i])
    sections.push([enter,frames-cross,'main'+i])
    if(cross)sections.push([frames-cross,frames,'out'+i])
    const split=sections.length>1?',split='+sections.length:''
    graph.push('['+i+':v:0]setpts=PTS-STARTPTS,fps=30,scale='+w+':'+h+':force_original_aspect_ratio='+scale+
      ',setsar=1,format=yuv420p'+edgeIn+edgeOut+split+sections.map(([,,key])=>'[p'+key+']').join(''))
    for(const [a,b,key] of sections)
      graph.push('[p'+key+']trim=start_frame='+a+':end_frame='+b+',setpts=N/30/TB['+key+']')
    if(enter){
      graph.push('[out'+(i-1)+'][in'+i+']blend=all_expr=A*(1-T*30/'+enter+')+B*T*30/'+enter+':shortest=1[mix'+i+']')
      segments.push('[mix'+i+']')
    }
    segments.push('[main'+i+']')
  }
  graph.push(segments.join('')+'concat=n='+segments.length+':v=1:a=0,settb=1/30,setpts=N,fifo[base]')
}
const stereo='aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo'
function sound(rows,frames,graph,channels,t,music){
  const original=channels.some(Boolean)&&t.originalVolume>0
  if(original){
    for(const {i,frames:n,enter,dip,inDip} of rows){
      const raw=channels[i]?'['+i+':a:0]'+stereo+',apad':'anullsrc=r=48000:cl=stereo'
      const fades=(inDip?',afade=in:ns='+(inDip*1600):'')+(dip?',afade=out:ss='+((n-dip)*1600)+':ns='+(dip*1600):'')
      const cut=raw+',atrim=end_sample='+(n*1600)+',asetpts=N/SR/TB'+fades
      graph.push(cut+'[a'+i+']')
      const joiner=enter?'acrossfade=ns='+(enter*1600):'concat=n=2:v=0:a=1'
      graph.push((i?'[sum'+(i-1)+'][a'+i+']'+joiner:'[a0]anull')+'[sum'+i+']')
    }
    graph.push('[sum'+(rows.length-1)+']volume='+t.originalVolume/100+'[original]')
  }
  if(music!=null)graph.push('['+music+':a:0]'+stereo+',apad,atrim=end_sample='+frames*1600+
    ',asetpts=N/SR/TB,volume='+t.musicVolume/100+'[music]')
  if(original&&music!=null){
    graph.push('[original][music]amix=inputs=2:duration=first:dropout_transition=0,volume=2[audio]')
    return 'audio'
  }
  return original?'original':music!=null?'music':null
}
function checkDimensions(width,height){
  if(![width,height].every(n=>Number.isInteger(n)&&n>=2&&n<=8192&&n%2===0)||width*height>16777216)
    throw Error('请选择有效的偶数视频尺寸')
}
// FFmpeg 3's stream_loop silently stops after one pass on short WAVs.
// Decode to a single standard local file, then repeat private, fixed names.
async function repeatMusic(format,file,path,frames,signal,save){
  try{
    await runFile(ffmpeg,['-nostdin','-loglevel','error',...input(format,file),'-map','0:a:0','-t',seconds(frames),
      '-fs','268435456','-c:a','pcm_s16le','-ar','48000','-ac','2','-map_metadata','-1','-f','wav',path],
    {signal,windowsHide:true,timeout:180000})
  }catch(e){signal.throwIfAborted();throw Error('无法读取配乐，请选择其他音频文件',{cause:e.stderr})}
  const bytes=(await stat(path)).size
  if(bytes>=268435456)return input(format,file)
  const copies=Math.ceil(frames*6400/(bytes-128))
  if(bytes<256||copies>100000)throw Error('配乐过短，请换一段较长的音频')
  const playlist=await save('repeat.txt',"file 'loop.wav'\n".repeat(copies))
  return input('concat',playlist.replaceAll('\\','/'),'-safe','1')
}
function tempo(rate){
  const chain=[]
  while(rate>2){chain.push('atempo=2');rate/=2}
  while(rate<.5){chain.push('atempo=0.5');rate*=2}
  if(rate!==1)chain.push('atempo='+rate)
  return chain.length?chain.join(',')+',':''
}
async function mixedSound({timeline:t,layout,video,save,dir,temps,readMusic},args,graph,signal){
  let next=1
  const known=new Map(),parts=[]
  const total=layout.frames*1600
  const append=(raw,start,samples,vol,incoming,outgoing)=>{
    const id=parts.length
    const fadeIn=incoming?',afade=in:ns='+incoming:''
    const fadeOut=outgoing?',afade=out:ss='+(samples-outgoing)+':ns='+outgoing:''
    const prefix=start?'[gap'+id+']':''
    if(start)graph.push('anullsrc=r=48000:cl=stereo,atrim=end_sample='+start+prefix)
    graph.push(raw+'apad,atrim=end_sample='+samples+',asetpts=N/SR/TB'+fadeIn+fadeOut+',volume='+vol+'[p'+id+']')
    const gap=start?'concat=n=2:v=0:a=1,':''
    graph.push(prefix+'[p'+id+']'+gap+'apad,atrim=end_sample='+total+'[mix'+id+']')
    parts.push('[mix'+id+']')
  }
  if(video.audio&&t.originalVolume)for(const r of [...layout.rows,...layout.overlays]){
    if(!r.video||r.track.muted||r.from>=layout.frames)continue
    const path=r.source.filePath,fmt=formats[extname(path).toLowerCase()]
    if(!fmt)throw Error('视频格式暂不支持')
    if(!known.has(path))known.set(path,await hasAudio(fmt,path,signal))
    if(!known.get(path))continue
    args.push(...input(fmt,path,'-ss',sec(r.clip.start),'-t',sec(r.end-r.clip.start)))
    const frames=Math.min(r.frames,layout.frames-r.from)
    append('['+(next++)+':a:0]'+stereo+','+tempo(r.rate),r.from*1600,frames*1600,t.originalVolume/100,
      (r.enter||r.inDip)*1600,(r.cross||r.dip)*1600)
  }
  if(t.track&&t.musicVolume&&!trackState(t,'music').muted){
    const file=await save('sound.'+t.track.extension,await readMusic(t.track,signal))
    const format=audioFormat[t.track.extension]
    if(t.loop){
      const path=join(dir,'loop.wav')
      temps.push(path)
      args.push(...await repeatMusic(format,file,path,layout.frames,signal,save))
    }else args.push(...input(format,file))
    append('['+next+':a:0]'+stereo+',',0,total,t.musicVolume/100,
      Math.min(total,(t.musicFadeIn||0)*48),Math.min(total,(t.musicFadeOut||0)*48))
  }
  if(!parts.length)return false
  let step=0
  // Small groups keep the filter within the bundled encoder's amix input limit.
  while(parts.length>1){
    const group=parts.splice(0,8),name='[sum'+(step++)+']'
    graph.push(group.join('')+'amix=inputs='+group.length+':duration=first:dropout_transition=0,volume='+group.length+name)
    parts.push(name)
  }
  graph.push(parts[0]+'anull[audio]')
  return true
}
async function animatedMovie(context,signal,append){
  const {width,height,layout,video,photo,save,progress}=context
  const args=['-nostdin','-xerror','-loglevel','error','-protocol_whitelist','pipe','-f','rawvideo','-pix_fmt','rgba',
    '-video_size',width+'x'+height,'-framerate','30','-i','pipe:0']
  const photos=new Map(),graph=[]
  for(const r of [...layout.rows,...layout.overlays]){
    signal.throwIfAborted()
    if(!r.video&&!photos.has(r.clip.source)&&!r.track.hidden){
      photos.set(r.clip.source,await save('photo'+r.clip.source+'.png',await photo(r.source)))
    }
  }
  const audio=await mixedSound(context,args,graph,signal)
  const quality=Number.isInteger(video.crf)?Math.max(18,Math.min(35,video.crf)):23
  if(audio)args.push('-filter_complex_script',await save('filters.txt',graph.join(';\n')))
  args.push('-map','0:v:0','-map_metadata','-1','-map_chapters','-1',
    '-c:v','libx264','-threads','4','-preset','veryfast','-crf',String(quality),'-r','30','-pix_fmt','yuv420p',
    ...(audio?['-map','[audio]','-c:a','aac','-b:a','160k']:['-an']),'-t',seconds(layout.frames),
    '-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1')
  if(args.join(' ').length>32000)throw Error('素材路径过长，请减少片段数量')
  progress?.({done:0,total:layout.frames})
  return streamMp4(args,signal,append,s=>movieFrames({...context,photos},s))
}
export async function composeMovie({sources,timeline,width,height,fit,video,layers=[],ink,effects=[]},signal,append,{photo,readMusic,progress}={}){
  signal.throwIfAborted()
  checkDimensions(width,height)
  if(!Array.isArray(sources)||!sources.length||sources.length>36||!Array.isArray(layers)||layers.length>1065||!validEffects(effects))throw Error('视频素材或图层超限')
  const layout=layoutTimeline(timeline,sources)
  const {rows,frames}=layout
  const blocks=checkedInk(layers,ink,width,height)
  const dynamic=effects.length||layout.overlays.length||timeline.musicFadeIn||timeline.musicFadeOut||
    trackState(timeline,'music').muted||blocks.length>65||rows.some(r=>r.rate!==1||r.track.hidden||r.track.muted||
      r.clip.pose||r.clip.keys?.length||['slide','zoom','wipe','push'].includes(r.clip.transition))
  const dir=await mkdtemp(join(tmpdir(),'meow-movie-'))
  const temps=[]
  const save=async(name,buffer)=>{
    signal.throwIfAborted()
    const path=join(dir,name)
    temps.push(path)
    await writeFile(path,buffer,{flag:'wx',mode:0o600,signal})
    return path
  }
  try{
    if(dynamic)return await animatedMovie({layout,video,width,height,fit,blocks,effects,save,photo,progress,readMusic,dir,temps,timeline},signal,append)
    const args=['-nostdin','-xerror','-loglevel','error'],graph=[],channels=[],photos=new Map(),checked=new Map()
    for(const {i,clip,source,video:isVideo,frames:n} of rows){
      signal.throwIfAborted()
      progress?.({done:i,total:rows.length})
      if(isVideo){
        const path=source.filePath,format=formats[extname(path).toLowerCase()]
        if(!format)throw Error('第 '+(i+1)+' 段视频格式暂不支持')
        if(video.audio&&timeline.originalVolume&&!checked.has(path))checked.set(path,await hasAudio(format,path,signal))
        channels.push(checked.get(path)||false)
        args.push(...input(format,path,'-ss',sec(clip.start),'-t',seconds(n+2)))
      }else{
        if(!photos.has(clip.source))photos.set(clip.source,await save('p'+i+'.png',await photo(source)))
        args.push(...input('image2',photos.get(clip.source),'-loop','1','-framerate','30','-t',seconds(n+1)))
        channels.push(false)
      }
    }
    progress?.({done:0,total:0})
    visuals(rows,width,height,fit,graph)
    let current='base',next=rows.length
    for(const {buffer:block,start,end} of blocks){
      args.push(...input('image2',await save('l'+next+'.png',block)))
      graph.push('['+current+']['+next+':v]overlay=0:0:repeatlast=1:enable=\'gte(t,'+sec(start)+')*lt(t,'+sec(end)+')\',fifo[o'+next+']')
      current='o'+next++
    }
    let music=null
    if(timeline.track&&timeline.musicVolume>0){
      const track=timeline.track
      const file=await save('sound.'+track.extension,await readMusic(track,signal))
      const format=audioFormat[track.extension]
      if(timeline.loop){
        const path=join(dir,'loop.wav')
        temps.push(path)
        args.push(...await repeatMusic(format,file,path,frames,signal,save))
      }else args.push(...input(format,file))
      music=next
    }
    const audio=sound(rows,frames,graph,channels,timeline,music)
    const quality=Number.isInteger(video.crf)?Math.max(18,Math.min(35,video.crf)):23
    args.push('-filter_complex_script',await save('filters.txt',graph.join(';\n')),'-map','['+current+']',
      '-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-threads','4','-preset','veryfast','-crf',String(quality),
      '-r','30','-pix_fmt','yuv420p',...(audio?['-map','['+audio+']','-c:a','aac','-b:a','160k']:['-an']),
      '-t',seconds(frames),'-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1')
    if(args.join(' ').length>32000)throw Error('素材路径过长，请减少片段数量')
    return await streamMp4(args,signal,append)
  }finally{
    await Promise.all(temps.map(path=>unlink(path).catch(()=>{})))
    await rmdir(dir).catch(()=>{})
  }
}
