// Adapted from MeowStarMap nikki-report-plugin (MIT), a1c5a90b.
// Copyright (c) 2026 QianLu. See licenses/MeowStarMap.txt.
import {computePersona} from './ui/report/text.ts'

const pad=n=>String(n).padStart(2,'0')
export function periodStats(data,key){
  if(!data.periods)return null
  if(!/^[1-9]\d{3}(?:-(0[1-9]|1[0-2]))?$/.test(key))throw Error('报告日期无效')
  const year=Number(key.slice(0,4)),month=Number(key.slice(5))
  const prev=month?(month===1?(year-1)+'-12':year+'-'+pad(month-1)):String(year-1)
  const rows=data.days.filter(([day])=>day.startsWith(key))
  const ids=[],months=Array(12).fill(0)
  const periodDays=month?new Date(year,month,0).getDate():new Date(year,1,29).getMonth()===1?366:365
  const daily=Array(periodDays).fill(0)
  const first=Date.UTC(year,Math.max(0,month-1),1)
  let streak=0,run=0,last=-2,topDay=null
  for(const [day,count,photos] of rows){
    const index=(Date.parse(day+'T00:00:00Z')-first)/86400000
    daily[index]=count
    for(const id of photos)ids.push(id)
    months[Number(day.slice(5,7))-1]+=count
    if(!topDay||count>topDay.count)topDay={key:day,count}
    run=index===last+1?run+1:1
    last=index;streak=Math.max(streak,run)
  }
  const stats={photos:0,videos:0,count:0,favorites:0,hours:Array(24).fill(0),outfitKinds:0,regions:[],outfits:[],tags:[],colors:[],albums:[],...data.periods[key]}
  const {count,hours,favorites}=stats
  const bestMonthCount=Math.max(...months)
  const name=year+' 年'+(month?' '+month+' 月':'')
  const nightCount=hours.slice(22).concat(hours.slice(0,6)).reduce((a,b)=>a+b,0)
  const morningCount=hours.slice(6,10).reduce((a,b)=>a+b,0)
  const activeDays=rows.length
  const peak=Math.max(...hours)
  const result={...stats,year,month,key,name,topDay,streak,months,daily,ids,activeDays,periodDays,nightCount,morningCount,
    prevCount:data.periods[prev]?.count||0,prev,peakHour:peak?hours.indexOf(peak):null,
    bestMonthCount,bestMonth:bestMonthCount?months.indexOf(bestMonthCount)+1:0,
    avg:count/periodDays,favRate:count?favorites/count:0,attendance:Math.round(100*activeDays/periodDays)}
  result.persona=count?computePersona(result):null
  result.captions=[
    ['简洁',name+'，'+activeDays+' 个拍摄日，'+stats.photos+' 张照片，'+stats.videos+' 段视频。'],
    ['日记','在 '+name+' 的相册里，我收藏了 '+favorites+' 个瞬间。'+(streak>1?'最长一次连续记录了 '+streak+' 天。':'')],
    ['回望',name+' 的关键词是「'+(result.persona?.keyword||'留白')+'」。'+(result.persona?.tagline||'')]
  ]
  return result
}
