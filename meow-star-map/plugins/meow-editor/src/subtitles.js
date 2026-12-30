export const subtitleFonts=['微软雅黑','宋体','黑体','楷体','Arial','Georgia']
export const subtitleDefaults={font:'微软雅黑',size:5,color:'#ffffff',outline:4,stroke:'#181821',background:'#101018',alpha:30,y:88}
const numeric=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max
const rgb=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)
export function validStyle(s){
  return !!s&&Object.keys(s).every(k=>Object.hasOwn(subtitleDefaults,k))&&subtitleFonts.includes(s.font)&&
    numeric(s.size,2,14)&&[s.color,s.stroke,s.background].every(rgb)&&numeric(s.alpha,0,100)&&numeric(s.outline,0,15)&&numeric(s.y,5,95)
}
export const maxCues=500
export function checkCues(list){
  if(!Array.isArray(list)||list.length>maxCues)throw Error('单条字幕轨最多 500 条字幕')
  let until=0
  for(const [i,c] of list.entries()){
    if(!c||!Object.keys(c).every(k=>['start','end','text'].includes(k))||!Number.isSafeInteger(c.start)||!Number.isSafeInteger(c.end)||
      c.start<0||c.end<=c.start||c.end>86400000||typeof c.text!=='string'||c.text.length>300||
      c.text.includes('\0')||c.text.includes('\r')||/\n[ \t]*\n/.test(c.text))
      throw Error('字幕 '+(i+1)+' 的时间或文字无效，每条最多 300 字且不能包含空行')
    if(c.start<until)throw Error('字幕 '+(i+1)+' 与上一条重叠或时间顺序错误')
    until=c.end
  }
  return list
}
const stamp=n=>new Date(n).toISOString().slice(11,23).replace('.',',')
function readClock(s){
  const m=/^(\d{1,2}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(s)
  if(!m)throw Error('字幕时间格式应为 00:00:00,000')
  return ((Number(m[1])*60+Number(m[2]))*60+Number(m[3]))*1000+Number(m[4])
}
export function parseSrt(text){
  if(typeof text!=='string'||text.length>1048576||!text.trim()||text.includes('\uFFFD'))throw Error('请使用 UTF-8 编码的 SRT 字幕')
  const blocks=text.trim().replace(/\r\n?/g,'\n').split(/\n[ \t]*\n+/)
  return checkCues(blocks.map((block,i)=>{
    const lines=block.trim().split('\n')
    if(/^\d+$/.test(lines[0].trim()))lines.shift()
    const [a,b,extra]=lines.shift()?.split(/\s*-->\s*/)||[]
    const content=lines.join('\n').trim()
    if(!a||!b||extra!==undefined||!content)throw Error('无法读取第 '+(i+1)+' 条字幕')
    return {start:readClock(a),end:readClock(b),text:content}
  }))
}
export function writeSrt(cues){
  return checkCues(cues).map(({start,end,text},i)=>{
    if(!text.trim())throw Error('字幕 '+(i+1)+' 还没有填写文字')
    const stop=end===86400000?'24:00:00,000':stamp(end)
    return [i+1,stamp(start)+' --> '+stop,text.trim()].join('\r\n')+'\r\n'
  }).join('\r\n')
}
export function cueAt(cues,time){
  return cues?.find(c=>time>=c.start&&time<c.end)||null
}
