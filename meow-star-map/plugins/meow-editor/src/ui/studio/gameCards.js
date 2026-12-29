import {buildCardData} from './infocard.ts'
import {ellipsis} from './shared.ts'

// Coordinates are in 1000-unit page widths. A grid's gutters sit inside
// the tiles so every individual square has a complete border after slicing.
const pages={
  lookBook:[1333,'#fff7e9','#543e33','#b88153',[[60,149,880,971]]],
  lookPair:[1250,'#f3ede8','#442c3f','#996882',[[42,193,451,880],[507,193,451,880]]],
  lookDetail:[1250,'#182c2c','#fffbeb','#d1c188',[[40,156,574,922],[632,156,328,452],[632,626,328,452]]],
  heroNight:[1600,'#121321','#fffefa','#f8dba6',[[0,0,1000,1600]]],
  heroSun:[1500,'#e5efeb','#183e38','#548277',[[56,240,888,1158]]],
  heroDuet:[1500,'#1d161b','#fffdf7','#eabea8',[[0,0,1000,730],[0,770,1000,730]]],
  editCover:[1333,'#251826','#fffaf1','#feddb6',[[0,0,1000,1333]]],
  editSpread:[1250,'#fffdf7','#231a1d','#b62927',[[40,216,562,975],[626,216,334,482]]],
  editColumn:[1333,'#f9eedf','#1a2133','#b9272f',[[36,278,302,833],[349,278,302,833],[662,278,302,833]]],
  gridClear:[1000,'#ffffff','#ffffff','#ffffff',0],
  gridFilm:[1000,'#211f1b','#ffdeb7','#ffbc66',13],
  gridPaper:[1000,'#fffaf1','#664638','#c09169',18]
}
export function gameGeometry(id,edge){
  const [height,background,ink,accent,boxes]=pages[id]
  const width=Math.round(1000*edge/height)
  const cells=Array.isArray(boxes)?boxes.map(([x,y,w,h])=>({
    x:x*width/1000,y:y*edge/height,w:w*width/1000,h:h*edge/height
  })):Array.from({length:9},(_,i)=>{
    const gap=Math.round(boxes*edge/1000),x=i%3,y=Math.floor(i/3)
    const at=n=>Math.round(n*edge/3)
    return {x:at(x)+gap,y:at(y)+gap,w:at(x+1)-at(x)-gap*2,h:at(y+1)-at(y)-gap*2}
  })
  return {cells,width,height:edge,background,ink,accent,radius:id==='lookBook'?width*.018:0}
}

export function captionData(file,details={},overrides={}){
  const meta=buildCardData(file,details.exif,details.photo,{date:true,location:true,camera:false,device:false})
  const clean=value=>typeof value==='string'?value.trim().slice(0,64):''
  return {title:clean(file.outfit),subtitle:'',date:clean(meta.date),place:clean(meta.location),...overrides}
}

export function finishGameCard(ctx,id,grid,caption){
  const {ink,accent,width}=grid
  const [H]=pages[id]
  const {title,date,place,subtitle}=caption
  const line=[date,place].filter(Boolean).join('   /   ')
  ctx.save()
  ctx.scale(width/1000,grid.height/H)
  function label(text,x,y,size,max=900,align='left',color=ink,font='sans',weight=500){
    if(!text?.trim())return
    ctx.fillStyle=color
    ctx.textBaseline='middle'
    ctx.textAlign=align
    ctx.font=weight+' '+size+'px '+(font==='serif'?'Georgia, SimSun, serif':font==='mono'?'Consolas, monospace':'"Microsoft YaHei", sans-serif')
    ctx.fillText(ellipsis(ctx,text.trim(),max),x,y)
  }
  function rule(x,y,w,color=accent,h=1.5){
    ctx.fillStyle=color;ctx.fillRect(x,y,w,h)
  }
  function fade(from,to){
    const gradient=ctx.createLinearGradient(0,from,0,to)
    gradient.addColorStop(0,'#0c071100');gradient.addColorStop(1,'#0c0711e8')
    ctx.fillStyle=gradient;ctx.fillRect(0,from,1000,to-from)
  }
  function barcode(x,y,w,h){
    let offset=0
    for(let i=0;offset<w-6;i++){
      const bar=1+(i*7+i*i*5)%6
      rule(x+offset,y,bar,ink,h)
      offset+=bar+1+i%3
    }
  }
  switch(id){
  case 'lookBook':
    label('LOOKBOOK',60,84,56,580,'left',ink,'serif')
    label('WARDROBE   /   01',938,86,23,350,'right',accent,'mono')
    rule(60,127,880)
    label(title,60,1183,48,880,'left',ink,'serif',700)
    label(subtitle,60,1235,26,880,'left',accent)
    label(line,60,1285,22,880)
    break
  case 'lookPair':
    label('TWO LOOKS',500,61,36,880,'center',accent,'serif')
    label(title,500,130,54,900,'center',ink,'serif',700)
    label('01',42,1124,29,80,'left',accent,'mono')
    label('02',958,1124,29,80,'right',accent,'mono')
    label(subtitle,500,1124,32,740,'center')
    rule(42,1160,916);label(line,500,1200,22,916,'center')
    break
  case 'lookDetail':
    label('DETAILS',40,84,72,600,'left',ink,'serif')
    label('STYLE   NOTES',960,89,27,360,'right',accent,'mono')
    label(title,40,1139,47,590,'left',ink,'serif',700)
    label(subtitle,960,1139,27,316,'right',accent)
    label(line,40,1204,24)
    break
  case 'heroNight':
    fade(880,1600)
    ctx.strokeStyle=accent;ctx.lineWidth=1.8;ctx.strokeRect(39,39,922,1522)
    rule(426,1198,148)
    label(title,500,1306,91,863,'center',ink,'serif',700)
    label(subtitle,500,1414,37,868,'center',accent)
    label(line,500,1510,24,870,'center')
    break
  case 'heroSun':
    label('01    /    PORTRAIT',57,57,26,550,'left',accent,'mono')
    label(title,56,149,72,886,'left',ink,'serif',700)
    rule(56,218,888)
    label(subtitle,56,1448,30,390)
    label(line,944,1448,21,480,'right',accent)
    break
  case 'heroDuet':
    fade(455,730);fade(1080,770)
    label(title,54,620,76,890,'left',ink,'serif',700)
    rule(56,750,886)
    label(subtitle,946,839,41,888,'right',ink,'serif')
    label(line,946,907,24,888,'right',accent)
    break
  case 'editCover':
    fade(391,0);fade(839,1333)
    label('MUSE',500,139,255,917,'center',ink,'serif')
    rule(45,271,910,ink);label(line,49,305,22,898)
    label(title,49,1071,86,900,'left',ink,'serif',700)
    label(subtitle,49,1165,38,890,'left',accent)
    barcode(820,1220,130,63)
    label('SPECIAL   EDITION',49,1263,25,680,'left',ink,'mono')
    break
  case 'editSpread':
    label('THE  INTERVIEW',39,125,86,905,'left',ink,'serif',700)
    rule(40,190,920,accent,6)
    label('02',623,818,176,325,'left',accent,'serif')
    label(title,627,951,43,335,'left',ink,'serif',700)
    label(subtitle,627,1029,29,330)
    rule(627,1093,330,ink);label(place,627,1126,22,330)
    label(date,627,1172,22,330)
    break
  case 'editColumn':
    label('RUNWAY',500,141,184,920,'center',accent,'serif',700)
    rule(36,253,928,ink,3)
    label(title,36,1171,50,590,'left',ink,'serif',700)
    label(subtitle,964,1171,28,300,'right')
    rule(36,1226,928,ink)
    label(line,36,1272,24,920)
    break
  case 'gridFilm':
    for(let i=0;i<9;i++){
      const x=(i%3)*1000/3,y=Math.floor(i/3)*1000/3
      label('FRAME   0'+(i+1),x+13,y+6.3,7,120,'left',accent,'mono')
      for(let n=0;n<18;n++)rule(x+17+n*17,y+324,8,'#e4dbca',4.4)
    }
    break
  case 'gridPaper':
    ctx.strokeStyle=accent;ctx.lineWidth=.85
    for(let i=0;i<9;i++){
      const x=(i%3)*1000/3,y=Math.floor(i/3)*1000/3
      ctx.strokeRect(x+11,y+11,311.33,311.33)
    }
    break
  }
  ctx.restore()
}
