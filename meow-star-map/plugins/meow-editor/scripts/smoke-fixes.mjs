import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {checkProfile} from './smoke-profile.mjs'
import {DatabaseSync} from 'node:sqlite'
import sharp from 'sharp'
import {pickOption, makeAction} from './smoke-select.mjs'

// All changes are confined to the disposable profile created by smoke.mjs.
export async function checkFixes({page,profile,staging,info,all,nav,eventually}){
  checkProfile(profile,staging)
  const database=path.join(profile,'database/meow_star_map.db')
  const root=page.locator('.me-root')
  const action=makeAction(page,root)
  const refresh=()=>root.locator('[aria-label="刷新图库"]').click()
  const stamp='2026-11-01T14:21:43.000Z'
  const samples=['复核测试A.png','复核测试B.png']
  const make=(file,revision)=>{
    const valid=file===samples[0]
    const prefix=valid?'Photo':'GPano'
    const uri=valid?'http://ns.google.com/photos/1.0/panorama/':'urn:unrelated'
    const xmp='<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
      '<rdf:Description xmlns:'+prefix+'="'+uri+'" '+prefix+':ProjectionType="equirectangular"/>'+
      '<!-- revision '+revision+' --></rdf:RDF></x:xmpmeta>'
    return sharp({create:{width:128,height:64,channels:3,background:'#400000'}}).withXmp(xmp).png({compressionLevel:0}).toBuffer()
  }
  const write=(file,buffer)=>{
    assert.ok(samples.includes(file))
    const p=path.join(staging,file)
    fs.writeFileSync(p,buffer)
    fs.utimesSync(p,new Date(stamp),new Date(stamp))
    return p
  }
  const db=new DatabaseSync(database)
  try{
    const insert=db.prepare("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,width,height,created_at,modified_at,source_path,indexed_at,album_key) VALUES(?,?,'image','.png',?,128,64,?,?,?,?,'custom:复核测试')")
    for(const file of samples){
      const buffer=await make(file,1)
      insert.run(write(file,buffer),file,buffer.length,stamp,stamp,staging,stamp)
    }
  }finally{db.close()}
  await refresh()
  await root.locator('.me-find input').fill('复核测试')
  const tiles=root.locator('.me-tile-photo')
  const type=root.locator('[aria-label="媒体类型"]')
  const pair=()=>eventually(async()=>await tiles.count()===2)
  await pair()
  for(const [kind,file] of [['panorama',samples[0]],['wide',samples[1]]]){
    await pickOption(type,kind)
    await eventually(async()=>await tiles.count()===1&&await tiles.first().getAttribute('title')===file)
  }
  await pickOption(type,'')
  await pair()
  info.checks.push('GPano URI with a custom prefix confirmed, wrong-namespace GPano only listed under wide photos')

  await action('智能整理')
  await action('相似照片')
  const cards=root.locator('.mr-card')
  const review=async()=>{
    await action('开始扫描')
    await cards.nth(1).waitFor()
    assert.equal(await cards.locator('input:checked').count(),0)
    await cards.nth(1).locator('input').check()
    assert.ok(await cards.first().locator('input').isDisabled())
    await action('回收已选 1 张')
    await page.locator('[role="dialog"]:not([inert])').getByText('确认回收',{exact:true}).first().waitFor()
  }
  await review()
  const retained=await cards.first().locator('strong').innerText()
  assert.ok(samples.includes(retained))
  const file=path.join(staging,retained)
  const before=fs.statSync(file,{bigint:true})
  const original=fs.readFileSync(file),replacement=await make(retained,2)
  assert.notDeepEqual(original,replacement)
  assert.deepEqual(await sharp(original).raw().toBuffer(),await sharp(replacement).raw().toBuffer())
  write(retained,replacement)
  const after=fs.statSync(file,{bigint:true})
  for(const k of ['ino','size','mtimeNs'])assert.equal(before[k],after[k])
  await action('确认回收')
  await root.locator('.mr-errors').getByText(/跳过整组/).waitFor()
  assert.equal((await all()).files.length,9)
  assert.equal(await root.getByText('撤销本次回收',{exact:true}).count(),0)
  info.checks.push('same pixels, size, inode and mtime with changed XMP on the retained photo blocks the entire group')
  await action('完成复核')
  await review()
  await action('确认回收')
  await root.getByText('撤销本次回收',{exact:true}).waitFor()
  assert.equal((await all()).files.length,8)
  await action('撤销本次回收')
  await eventually(async()=> (await all()).files.length===9)
  await action('返回图库')
  info.checks.push('rescan accepts the current files and undo restores the single trashed member')

  await nav('洞察')
  const summary=root.locator('.mi-summary b')
  const cut=replacement.subarray(0,Math.floor(replacement.length/2))
  assert.equal((await sharp(cut).metadata()).width,128)
  write(retained,cut)
  await action('生成洞察')
  await root.getByText(/已跳过 1 项（缺失 0，损坏 1，读取失败 0）/).waitFor()
  assert.deepEqual((await summary.allTextContents()).slice(0,2),['7','1'])
  assert.match(await root.locator('.mi-tones .mi-note').innerText(),/选取 7 张照片/)
  write(retained,replacement)
  await nav('回顾')
  await root.locator('.mi-story-head').filter({hasText:/随机回放\s+1 \/ 7$/}).waitFor()
  await nav('洞察')
  await action('更新洞察')
  await eventually(async()=>await summary.first().textContent()==='8')
  assert.equal(await root.getByText(/已跳过/).count(),0)
  assert.match(await root.locator('.mi-tones .mi-note').innerText(),/选取 8 张照片/)
  info.checks.push('first-frame decode excludes a truncated PNG with readable metadata and accepts it after repair')
  info.checks.push('tones and cached random playback exclude the skipped original')

  const flags=new DatabaseSync(database)
  try{
    const changed=flags.prepare("UPDATE media_files SET is_missing=(file_type='video'),is_corrupted=(file_type='image') WHERE source_path=?").run(staging)
    assert.equal(changed.changes,9)
  }finally{flags.close()}
  await refresh()
  await root.getByText(/当前媒体均标记为缺失或损坏/).waitFor()
  await action('生成洞察')
  await root.getByText(/已跳过 9 项（缺失 1，损坏 8，读取失败 0）/).waitFor()
  assert.deepEqual(await summary.allTextContents(),['0','0','0','0'])
  assert.equal(await root.locator('.mi-tones').count(),0)
  info.checks.push('all-unavailable library can generate classified counts with zero photos, favorites and shooting days')
}
