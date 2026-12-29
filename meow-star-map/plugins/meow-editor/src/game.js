import {FILTER_NAMES,LIGHT_NAMES} from './cameraNames.js'

// Decoder can report success for a screenshot with no useful payload.
export function gamePhoto(p) {
  if (!p || typeof p !== 'object') return null
  const present = value => (typeof value === 'string' && value.trim()) || Number.isFinite(value)
  if ([p.worldId,p.place,p.city,p.weather,p.windIntensity,p.windDirection,p.photoMode].some(present)) return p
  return [p.location,p.taken,p.camera].some(group =>
    group && typeof group === 'object' && Object.values(group).some(present)) ? p : null
}

export function photoCaption({photo,exif}){
  const game=gamePhoto(photo)
  const when=game?.taken
  const time=Number.isInteger(when?.hour)&&Number.isInteger(when?.minute)?
    [when.hour,when.minute].map(v=>String(v).padStart(2,'0')).join(':'):''
  const focal=Number.parseFloat(game?.camera?.focalLength)
  const parts=[game?.place||game?.city,time,focal>0?Number(focal.toFixed(1))+' mm':'',game?.camera?.aperture,
    game?.weather!=null?'天气 '+game.weather:''].filter(Boolean)
  const camera=[exif?.model||exif?.make,exif?.lens,exif?.focalLength,exif?.aperture,
    exif?.exposureTime,exif?.iso&&'ISO '+exif.iso,exif?.takenAt]
  return (parts.length?parts:camera).filter(Boolean).join('  ·  ').slice(0,160)
}

const pick=(object,keys)=>{
  if(!object)return null
  const result={}
  for(const k of keys){
    const value=object[k]
    if(Number.isFinite(value))result[k]=value
    else if(typeof value==='string'&&value.trim())result[k]=value.trim().slice(0,180)
  }
  return Object.keys(result).length?result:null
}
// Keep unrelated decoder data out of the statistics RPC, including identity fields.
export function summaryPhoto(input){
  const photo=gamePhoto(input)
  if(!photo)return null
  const result={
    ...pick(photo,['worldId','place','city','weather','windIntensity','windDirection','photoMode']),
    location:pick(photo.location,['x','y','z']),
    taken:pick(photo.taken,['day','hour','minute','second']),
    camera:pick(photo.camera,['focalLength','aperture','zoom','vignette','filterId','lightId','filterStrength','lightStrength','rotation'])
  }
  if(result.taken){
    const {hour,minute}=result.taken
    if(!Number.isInteger(hour)||hour<0||hour>23||!Number.isInteger(minute)||minute<0||minute>59){
      delete result.taken.hour
      delete result.taken.minute
    }
  }
  return gamePhoto(result)
}
export function decodedDetails(response,isGame){
  if(!isGame)return {photo:null,message:''}
  const valid=response&&response.ok!==false&&(!response.status||['ok','partial'].includes(response.status))
  const photo=valid?summaryPhoto(response.photo):null
  if(photo)return {photo,message:response.status==='partial'?'已读取部分游戏信息，缺失项可手填':'已读取游戏原片信息'}
  const reasons={
    UID_NOT_FOUND:'未找到游戏账号目录，请保留高质量原片的目录结构',
    'decoder-unavailable':'本地解码器不可用，请检查喵星图客户端',
    'version-unknown':'暂不支持此游戏照片版本',
    'corrupted-format':'游戏数据不完整，请使用未转存的高质量原片',
    'not-found':'未找到原片，请刷新图库',
    'unsupported-type':'暂不支持此照片格式',
    cancelled:'读取已取消，可重新读取'
  }
  const message=!response?'未能连接本地解码器，可重新读取':
    Object.hasOwn(reasons,response.code)?reasons[response.code]:Object.hasOwn(reasons,response.status)?reasons[response.status]:'未读取到有效游戏信息，可换用高质量原片或手动填写'
  return {photo:null,message}
}
function cameraLabel(label,table,id,strength){
  if(id==null||id==='')return ''
  return label+' '+(Object.hasOwn(table,id)?table[id]:id)+(Number.isFinite(strength)?' '+Math.round(strength*100)+'%':'')
}
export const cameraExif=exif=>pick(exif,['model','make','lens','focalLength','aperture','exposureTime','iso','takenAt'])


export const defaultCaptionFields=['date','place','camera','device','weather']
export function fieldCaption({photo,exif},fields=defaultCaptionFields){
  const game=gamePhoto(photo),time=game?.taken
  const clock=Number.isInteger(time?.hour)&&Number.isInteger(time?.minute)?
    [time.hour,time.minute].map(v=>String(v).padStart(2,'0')).join(':'):''
  const focal=Number.parseFloat(game?.camera?.focalLength)
  const values={
    place:game?.place||game?.city,
    date:clock||exif?.takenAt,
    camera:[focal>0?Number(focal.toFixed(1))+' mm':exif?.focalLength,game?.camera?.aperture||exif?.aperture,exif?.exposureTime,exif?.iso&&'ISO '+exif.iso].filter(Boolean).join('  '),
    filter:cameraLabel('滤镜',FILTER_NAMES,game?.camera?.filterId,game?.camera?.filterStrength),
    light:cameraLabel('灯光',LIGHT_NAMES,game?.camera?.lightId,game?.camera?.lightStrength),
    device:[exif?.model||exif?.make,exif?.lens].filter(Boolean).join('  '),weather:game?.weather!=null?'天气 '+game.weather:''
  }
  return fields.map(k=>values[k]).filter(Boolean).join('  ·  ').slice(0,160)
}

