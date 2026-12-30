import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregate } from '../src/engine/insights.mjs'

const photo = (id, extra = {}) => ({
  id, fileType: 'image', createdAt: '2026-03-06', filePath: 'private-image-path', ...extra
})

test('洞察优先读拍摄日期，按本地自然日统计，忽略失效记录', async () => {
  const report = await aggregate([
    { file: photo(1, { isFavorite: true, tags: ['春天', '春天'] }),
      metadata: { exif: { takenAt: '2024:02:29 13:01:23', focalLength: '52.0 mm', aperture: 'F/2.8' } } },
    { file: photo(2, { tags: ['春天'] }), metadata: { exif: { takenAt: '2025:02:29' } } },
    { file: photo(3, { fileType: 'video' }) },
    { file: photo(4, { isDeleted: true }) }, { file: photo(5, { isCorrupted: true }) }
  ])
  assert.deepEqual(report.days, [['2024-02-29', 1, [1]], ['2026-03-06', 2, [2]]])
  assert.deepEqual(report.months, [['2024-02', 1], ['2026-03', 2]])
  assert.deepEqual(report.focal, [['52 mm', 1]])
  assert.deepEqual(report.apertures, [['f/2.8', 1]])
  assert.deepEqual(report.tags, [['春天', 2]])
  assert.deepEqual([report.favorites, report.images, report.videos, report.missing], [1, 2, 1, 1])
})

test('同名游戏地点按世界隔离，保留零坐标、零天气和同一地点的所有照片', async () => {
  const report = await aggregate(Array.from({ length: 79 }, (_, id) => ({
    file: photo(id + 1), decoded: { worldId: id ? 1 : 2, place: '湖畔',
      location: { x: 0, y: 0 }, weather: 0, camera: { focalLength: 21.5 } }
  })))
  assert.equal(report.worlds.length, 2)
  assert.equal(report.places.length, 2)
  assert.equal(report.places[0].ids.length, 78)
  assert.equal(report.worlds[0].bins[0][2], 78)
  assert.deepEqual(report.weather, [['天气 0', 79]])
  assert.deepEqual(report.focal, [['22 mm', 79]])
  assert.deepEqual(report.earth, [])
})

test('实拍位置按 0.1 度归集，不输出精确位置、路径及无效坐标', async () => {
  const report = await aggregate([
    { file: photo(1), gps: { latitude: 31.23456, longitude: 120.01478 } },
    { file: photo(2), gps: { latitude: 31.235, longitude: 120.012 } },
    { file: photo(3), gps: { latitude: -91, longitude: 2 } },
    { file: photo(4), gps: { latitude: -32, longitude: NaN } }
  ])
  assert.equal(report.gpsShots, 2)
  assert.equal(report.earth.length, 1)
  assert.deepEqual(report.earth[0].slice(0, 3), [31.2, 120, 2])
  assert.doesNotMatch(JSON.stringify(report), /private-image-path|31\.23456|120\.01478/)
  assert.deepEqual(report.worlds, [])
})

test('未解出游戏内容时使用普通照片信息，缺失、损坏及读取失败分别计数', async()=>{
  const stats=await aggregate([
    {file:photo(1,{isMissing:true,isCorrupted:true})},
    {file:photo(2,{isCorrupted:true})},
    {file:photo(3),decoded:{camera:null,location:null,taken:null,worldId:null},gps:{latitude:0,longitude:0}},
    {file:photo(4),decoded:{worldId:0,weather:0,location:{x:0,y:0}}}
  ],{readFailed:1})
  assert.deepEqual([stats.images,stats.gameShots,stats.gpsShots,stats.missing],[2,1,1,3])
  assert.deepEqual([stats.skipped.missing,stats.skipped.corrupted,stats.skipped.readFailed],[1,1,1])
  assert.equal(stats.worlds[0].key,'0')
})

test('游戏信息卡保留午夜、零天气与镜头信息，稀疏时间字段不会填入空值',async()=>{
  const {photoCaption}=await import('../src/game.js')
  const camera={exif:{model:'外部相机'}}
  const caption=photoCaption({...camera,photo:{taken:{hour:0,minute:2},place:'湖畔',weather:0,camera:{focalLength:35,aperture:'f/2.8'}}})
  assert.match(caption,/湖畔.*00:02.*35 mm.*f\/2.8.*天气 0/)
  assert.doesNotMatch(caption,/外部/)
  assert.equal(photoCaption({...camera,photo:{taken:{hour:null,minute:null},worldId:null}}),'外部相机')
  assert.equal(photoCaption({photo:{place:'山顶',taken:{hour:4}}}),'山顶')
  assert.equal(photoCaption({photo:{weather:0}}),'天气 0')
})
