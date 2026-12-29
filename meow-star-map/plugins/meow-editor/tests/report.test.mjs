import test from 'node:test'
import assert from 'node:assert/strict'
import {aggregate} from '../src/engine/insights.mjs'
import {periodStats} from '../src/report.js'

const photo=(id,createdAt,props)=>({file:{id,fileType:'image',createdAt,...props}})
test('年月报告按本地拍摄日期统计，跨年对照、闰月、连续拍摄、视频、收藏及重复标签',async()=>{
  const data=await aggregate([
    photo(1,'2023-12-31 11:20:10'),
    photo(2,'2024-01-01 07:00:00',{favorite:true,fileType:'video'}),
    photo(3,'2024-02-27 23:11:07',{tags:['山','山'],outfit:'白羽'}),
    {...photo(4,'2025-04-01 23:59:00',{isFavorite:true}),decoded:{worldId:0,city:'花城'},metadata:{exif:{takenAt:'2024:02:28 14:07:11'}}},
    photo(5,'2024-02-29 00:16:00',{tags:['山'],outfit:'蓝衣'}),
    {...photo(6,'2024-02-29'),tone:'#123456'},photo(7,'2024-03-01',{isMissing:true})])
  const stats=periodStats(data,'2024-02')
  assert.deepEqual([stats.count,stats.prevCount,stats.photos,stats.videos,stats.favorites,stats.activeDays],[4,1,4,0,1,3])
  assert.equal(stats.daily.length,29)
  assert.deepEqual(stats.daily.slice(-3),[1,1,2])
  assert.equal(stats.nightCount,2)
  assert.equal(stats.hours[14],1)
  assert.equal(stats.streak,3)
  assert.equal(stats.topDay.key,'2024-02-29')
  assert.equal(stats.topDay.count,2)
  assert.deepEqual(stats.tags,[['山',2]])
  assert.deepEqual(stats.regions,[['花城',1]])
  assert.deepEqual(stats.colors,[['#123456',1]])
  assert.equal(stats.outfitKinds,2)
  assert.equal(stats.favRate,.25)
  assert.equal(periodStats(data,'2024-01').prevCount,1)
  const y=periodStats(data,'2024')
  assert.deepEqual([y.count,y.bestMonth,y.videos,y.prevCount,y.streak],[5,2,1,1,3])
  assert.deepEqual(y.ids,[3,4,5,6])
  assert.deepEqual(y.months.slice(0,3),[1,4,0])
})
test('报告排除姓名标识、原始文件路径和 GPS，空报告与旧缓存不虚构数据',async()=>{
  const data=await aggregate([{...photo(1,'2025-12-10',{filePath:'private-file',accountUid:'private-uid',albumKey:'account:private-uid'}),gps:{latitude:39.12345,longitude:119.54321}}])
  assert.doesNotMatch(JSON.stringify(data.periods),/private|39\.12|119\.54|gps:/)
  assert.equal(periodStats(data,'2025-09').count,0)
  assert.equal(periodStats(data,'2025').prevCount,0)
  assert.equal(periodStats(data,'2025').hours.reduce((n,c)=>n+c,0),0)
  assert.equal(periodStats({days:[]},'2025'),null)
  assert.throws(()=>periodStats(data,'2024-13'))
})
