import {drawCover} from '../studio/shared.ts'
import {paper} from '../studio/render.js'
import {ellipsize,FONT_FAMILY,setFittedFont} from './text.ts'

export const themes=[
  ['magazine','杂志封面','#f7f4ec','#282724','#9c402f'],
  ['graph','数据长图','#142435','#edf4fa','#9fe1cd'],
  ['diary','旅行手帐','#f5ebd9','#403b35','#863e51'],
  ['simple','极简明信片','#ffffff','#1d3034','#196d78']
]
export const modules=[['persona','拍摄关键词'],['chart','趋势图'],['previous','上期对比'],['hours','拍摄时段'],['places','游戏地点'],['tags','热门标签'],['outfits','常用套装'],['colors','影像配色']]
export function comparison(stats){
  const diff=stats.count-stats.prevCount
  return '上'+(stats.month?'月':'年')+' '+stats.prevCount+' 项 · '+(diff===0?'持平':(diff>0?'增加 ':'减少 ')+Math.abs(diff)+' 项')
}

export function renderPoster(stats,images,{theme,title,fields,credit},width){
  const [, ,bg,ink,accent]=themes.find(t=>t[0]===theme)||themes[0]
  const book=theme==='diary',graph=theme==='graph',mag=theme==='magazine'
  const has=k=>fields.includes(k)
  const parts=[]
  const facet=(key,label,rows)=>{
    if(has(key)&&rows.length)parts.push([label,rows.slice(0,3).map(([s,n])=>s+' × '+n).join('    ·    ')])
  }
  if(has('previous'))parts.push(['上期对比',comparison(stats)])
  if(has('hours')&&stats.peakHour!=null)parts.push(['常拍时段',stats.peakHour+' 时最多   ·   早晨 '+stats.morningCount+' 项   ·   深夜 '+stats.nightCount+' 项'])
  facet('places','游戏地点',stats.regions)
  facet('outfits','常用套装',stats.outfits)
  facet('tags','热门标签',stats.tags)
  const palette=has('colors')&&stats.colors.length
  const imageH=images.length?(mag?760:book?645:graph?430:540):0
  const header=mag?264:book?242:graph?250:218
  const statsH=graph?320:206
  const height=header+imageH+statsH+(has('persona')?158:0)+(has('chart')?272:0)+parts.length*77+(palette?88:0)+134
  const scale=width/1080
  const ctx=paper(width,Math.round(height*scale),bg)
  ctx.scale(scale,scale)
  const paint=(color,x,y,w,h)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
  const rule=(y,opacity=.3)=>{ctx.save();ctx.globalAlpha=opacity;paint(ink,64,y,952,2);ctx.restore()}
  const text=(value,x,y,size,color=ink,weight=500,align='left',limit=952,family=FONT_FAMILY)=>{
    ctx.font=weight+' '+size+'px '+family
    ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillStyle=color
    ctx.fillText(ellipsize(ctx,String(value),limit),x,y)
  }
  const mono='Consolas, monospace'
  const serif='Georgia, "SimSun", serif'
  if(book){
    ctx.save();ctx.globalAlpha=.11
    for(let x=16;x<1080;x+=28)for(let y=16;y<height;y+=28)paint(accent,x,y,2,2)
    ctx.restore()
  }
  text(stats.month?'MONTHLY  /  PHOTO JOURNAL':'ANNUAL  /  PHOTO JOURNAL',64,55,26,accent,600,'left',620,mono)
  text(stats.name,1016,55,27,ink,600,'right',350)
  if(mag||graph)rule(93,.65)
  const heading=title.trim()||(stats.month?'我的月度影像':'我的年度影像')
  const size=setFittedFont(ctx,heading,700,mag?106:76,946)
  text(heading,book?540:64,header*.66,size,ink,700,book?'center':'left',946,mag||book?serif:FONT_FAMILY)
  let y=header
  if(images.length){
    const x=mag?0:64,w=1080-x*2,h=imageH-22
    const photo=(i,left,top,cw,ch,rotate=0)=>{
      ctx.save()
      ctx.translate(left+cw/2,top+ch/2)
      if(book){
        ctx.rotate(rotate)
        ctx.shadowBlur=16*scale;ctx.shadowColor='#332a222a';ctx.shadowOffsetY=8*scale
        paint('white',-cw/2-12,-ch/2-12,cw+24,ch+41)
        ctx.shadowColor='transparent'
      }
      drawCover(ctx,images[i],-cw/2,-ch/2,cw,ch,graph?18:0)
      if(book){
        ctx.globalAlpha=.74;paint('#c3b999',-77,-ch/2-28,154,43)
      }
      ctx.restore()
    }
    if(images.length===1)photo(0,x,y,w,h,book?-.02:0)
    else{
      const tw=images.length===2?w*.5:w*.63
      const gap=book?26:9,n=images.length-1,th=(h-(n-1)*gap)/n
      photo(0,x,y,tw-gap,h,-.035)
      for(let i=0;i<n;i++)photo(i+1,x+tw,y+i*(th+gap),w-tw,th,i%2?-.03:.04)
    }
    if(mag){
      const shade=ctx.createLinearGradient(0,y+h*.65,0,y+h)
      shade.addColorStop(0,'#00000000');shade.addColorStop(1,'#0c1724b3')
      paint(shade,0,y+h*.65,1080,h*.35)
      text(stats.name,64,y+h-72,60,'white',600,'left',940,serif)
    }
    y+=imageH
  }
  const metrics=[['照片',stats.photos],['视频',stats.videos],['拍摄天数',stats.activeDays],['收藏',stats.favorites]]
  if(graph)metrics.push(['最长连续天数',stats.streak],['记录天数占比',stats.attendance+'%'])
  const cols=graph?3:4
  for(const [i,[label,value]] of metrics.entries()){
    const x=64+i%cols*952/cols,top=y+Math.floor(i/cols)*148
    text(value,x,top+(graph?55:80),String(value).length>5?48:68,accent,650,'left',952/cols-14,mag?serif:mono)
    text(label,x,top+(graph?115:147),29,ink)
  }
  y+=statsH
  if(has('persona')){
    rule(y)
    text(stats.persona.title,64,y+61,47,ink,700)
    text(stats.persona.tagline,64,y+117,27,ink)
    y+=158
  }
  if(has('chart')){
    rule(y)
    text(stats.month?'每日记录':'每月记录',64,y+52,30,ink,650)
    const values=stats.month?stats.daily:stats.months
    const peak=Math.max(1,...values),step=952/values.length
    const peakText=stats.month?Number(stats.topDay.key.slice(-2))+' 日':stats.bestMonth+' 月'
    text(peakText+'最多 · '+peak+' 项',1016,y+52,26,accent,550,'right')
    values.forEach((n,i)=>{
      const x=64+step*i,h=Math.max(3,Math.round(127*n/peak))
      ctx.globalAlpha=n===peak?1:n?.52:.15
      paint(accent,x+4,y+211-h,step-8,h)
      ctx.globalAlpha=1
      if(!stats.month||i===0||(i+1)%5===0)text(i+1,x+step/2,y+238,22,ink,500,'center',step,mono)
    })
    y+=272
  }
  for(const [category,summary] of parts){
    rule(y,.2);text(category,64,y+39,26,accent,600)
    text(summary,1016,y+39,27,ink,500,'right',759);y+=77
  }
  if(palette){
    rule(y,.2);text('影像配色',64,y+43,26,accent,600)
    stats.colors.forEach(([color],i)=>paint(color,1016-(palette-i)*91,y+20,86,46));y+=88
  }
  rule(y,.6)
  text(credit.trim()||'喵星图  ·  影像编辑器',64,y+63,26,ink,500,'left',650)
  text(String(stats.count).padStart(3,'0')+'  /  MOMENTS',1016,y+63,25,accent,600,'right',285,mono)
  return ctx.canvas
}
