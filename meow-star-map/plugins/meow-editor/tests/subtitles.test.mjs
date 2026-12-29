import test from 'node:test'
import assert from 'node:assert/strict'
import {parseSrt,writeSrt,cueAt,subtitleDefaults,validStyle} from '../src/subtitles.js'

test('SRT 支持中文、换行和 BOM，保留毫秒及空白时段，拒绝倒置或重叠字幕',()=>{
  const list=parseSrt('\ufeff1\r\n00:00:00,500 --> 00:00:02,050\r\n相册\r\n2026\r\n\r\n2\r\n00:00:03,020 --> 00:00:04,100\r\n旅行')
  assert.deepEqual(list[0],{start:500,end:2050,text:'相册\n2026'})
  assert.deepEqual(parseSrt(writeSrt(list)),list)
  assert.equal(cueAt(list,499),null)
  assert.equal(cueAt(list,500),list[0])
  assert.equal(cueAt(list,2050),null)
  assert.throws(()=>parseSrt('1\n00:00:02,000 --> 00:00:01,000\n倒置'),/字幕/)
  assert.throws(()=>parseSrt(writeSrt(list).replace('03,020','01,500')),/重叠/)
  assert.ok(validStyle(subtitleDefaults))
  assert.equal(validStyle({...subtitleDefaults,font:'非法路径',size:-5}),false)
})
