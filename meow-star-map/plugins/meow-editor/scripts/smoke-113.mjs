import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {checkProfile} from './smoke-profile.mjs'
import {DatabaseSync} from 'node:sqlite'
import sharp from 'sharp'
import {holdReply} from './smoke-112.mjs'
import {displayed,assertChannel} from './smoke-preview.mjs'
import {pickOption, makeAction} from './smoke-select.mjs'

// Test originals, host metadata changes and failed writes live only in smoke.mjs's disposable client.
function fixtures(profile,staging){
  checkProfile(profile,staging)
  const database=path.join(profile,'database/meow_star_map.db')
  const execute=(sql,...args)=>{
    const db=new DatabaseSync(database)
    try{return db.prepare(sql).run(...args)}
    finally{db.close()}
  }
  let stamp=0
  const time=()=>new Date(Date.UTC(2026,10,6,14,0,++stamp)).toISOString()
  function write(name,data){
    assert.equal(path.basename(name),name)
    const file=path.join(staging,name)
    fs.writeFileSync(file,data)
    return file
  }
  return {
    add(name,data){
      const when=time()
      return execute("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,created_at,modified_at,source_path,indexed_at,album_key) VALUES(?,?,'image',?,?,?,?,?,?,'custom:补查')",
        write(name,data),name,path.extname(name),data.length,when,when,staging,when).lastInsertRowid
    },
    addMissingPage(){
      // These 500 newer records fill the first host page. All healthy originals come after it.
      const date='2026-12-12T12:00:00.000Z'
      const result=execute(`WITH RECURSIVE sequence(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM sequence WHERE n<500)
        INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,created_at,modified_at,source_path,indexed_at,album_key,is_missing)
        SELECT ?||n||'.jpg','缺失'||n||'.jpg','image','.jpg',100,?,?,?,?,'custom:分页',1 FROM sequence`,
        path.join(staging,'缺失'),date,date,staging,date)
      assert.equal(result.changes,500)
    },
    replace(name,data){
      const file=write(name,data)
      assert.equal(execute('UPDATE media_files SET file_size=?,modified_at=? WHERE file_path=?',data.length,time(),file).changes,1)
    },
    write,
    flags(id,missing=0,corrupted=0,favorite=0){
      assert.equal(execute('UPDATE media_files SET is_missing=?,is_corrupted=?,is_favorite=? WHERE id=? AND source_path=?',
        missing,corrupted,favorite,id,staging).changes,1)
    }
  }
}

async function animation(format,pages){
  const pixels=Buffer.alloc(64*40*3*pages)
  for(let i=0;i<64*40*pages;i++)pixels[3*i+Math.floor(i/(64*40))]=255
  return sharp(pixels,{raw:{width:64,height:40*pages,channels:3,pageHeight:40}})
    [format]({delay:Array(pages).fill(100),lossless:true}).toBuffer()
}

export async function check113({app,page,profile,staging,chosen,info,all,nav,eventually,reportDir='reports'}){
  const db=fixtures(profile,staging)
  const root=page.locator('.me-root')
  const capture=name=>root.screenshot({path:path.join(reportDir,name+'.png'),animations:'disabled'})
  const action=makeAction(page,root)
  const refresh=()=>root.locator('[aria-label="刷新图库"]').click()
  const search=value=>root.locator('.me-find input').fill(value)
  const type=root.locator('[aria-label="媒体类型"]')
  const tiles=root.locator('.me-tile-photo')
  const expectTiles=async(...names)=>eventually(async()=>{
    const titles=await tiles.evaluateAll(nodes=>nodes.map(node=>node.title))
    return titles.length===names.length&&names.every(name=>titles.includes(name))
  })
  const stop=root.locator('.me-progress button')
  const waiting=()=>eventually(()=>app.evaluate(()=>globalThis.editorReply.waiting))
  const release=()=>app.evaluate(()=>globalThis.editorReply?.restore())
  const summary=root.locator('.mi-summary b')
  const count=n=>eventually(async()=>await summary.first().textContent()===String(n))
  const original=(await all()).files
  const hero=n=>original.find(f=>f.fileName.includes('hero-0'+n))
  await nav('洞察')
  await action('生成洞察')
  await count(6)
  db.flags(hero(1).id,1)
  db.flags(hero(2).id,0,1)
  await action('更新洞察')
  await count(4)
  await root.getByText(/已跳过 2 项（缺失 1，损坏 1，读取失败 0）/).waitFor()
  assert.match(await root.locator('.mi-tones .mi-note').innerText(),/选取 4 张照片/)
  info.checks.push('direct insight update sees both new host flags without a manual gallery refresh')
  await holdReply(app,'list')
  try{
    await action('更新洞察')
    await waiting()
    await stop.click()
    await root.getByText(/已停止本次统计/).waitFor({timeout:1500})
    await count(4)
    db.flags(hero(1).id,0,0,1)
    db.flags(hero(2).id)
    await action('更新洞察')
    await count(6)
  }finally{await release()}
  await action('提取色调')
  await eventually(async()=>await root.locator('.mi-tone-grid button').count()===6)
  assert.deepEqual((await summary.allTextContents()).slice(0,3),['6','1','1'])
  assert.equal(await root.getByText(/已跳过/).count(),0)
  assert.equal(await root.locator('.mi-error').count(),0)
  await nav('回顾')
  await root.locator('.mi-story-foot strong').filter({hasText:'hero-01'}).waitFor()
  await action('地点集邮')
  await root.locator('.mi-postcard .mi-cover:enabled').first().waitFor()
  await nav('洞察')
  await count(6)
  info.checks.push('stop while media:list is held, retry before the stale reply and keep the complete updated report',
    'recovered photos in tone sampling, favorites, cached GPS postcards and reopened insights')
  db.flags(hero(2).id,1)
  await holdReply(app,'chunk')
  try{
    await action('更新洞察')
    await waiting()
    await stop.click()
    await root.getByText(/已停止本次统计/).waitFor({timeout:1500})
    await count(6)
    await nav('回顾')
    await nav('洞察')
    await count(6)
    await action('更新洞察')
    await count(5)
  }finally{await release()}
  db.flags(hero(2).id)
  await action('更新洞察')
  await count(6)
  info.checks.push('stop during the last report chunk, reopen the previous cache and complete a retry before releasing the chunk')

  await nav('整理')
  const gif='选帧旧稿.gif',webp='批量新图.webp',pano='补查全景.png',bad='补查重试.gif'
  const gif3=await animation('gif',3),gif2=await animation('gif',2),webp2=await animation('webp',2)
  db.add(gif,gif3)
  await refresh()
  await root.locator('.me-tile-photo[title="'+gif+'"]').waitFor()
  await holdReply(app,'inspect')
  try{
    await pickOption(type,'animated')
    await waiting()
    await stop.click()
    await root.getByText('格式检查已停止',{exact:true}).waitFor({timeout:1500})
    await action('重新检查')
    await expectTiles(gif)
  }finally{await release()}
  info.checks.push('cancel a held format scan and retry the same filter without waiting for the first reply')
  const webpId=db.add(webp,webp2)
  await refresh()
  await expectTiles(gif,webp)
  db.flags(webpId,1)
  await refresh()
  await expectTiles(gif)
  db.flags(webpId)
  await refresh()
  await expectTiles(gif,webp)
  info.checks.push('active animated filter picks up a new WebP, removes it when missing and rechecks it on recovery')

  const frame=root.locator('[aria-label="当前帧或页"]')
  // Draft checks can finish after the file picker closes, in a new portal.
  const restoreDraft=()=>page.locator('.me-portal-root [role="dialog"]:not([inert])')
    .getByRole('button',{name:'仍然恢复',exact:true}).click()
  const selectGif=()=>root.locator('.me-tile-photo[title="'+gif+'"]').click()
  const showFrame=async(value,max)=>{
    await eventually(async()=>await frame.inputValue()===String(value)&&await frame.getAttribute('max')===String(max))
    const preview=await displayed(root,value-1)
    assert.ok(await preview.evaluate(img=>img.naturalWidth===64&&img.naturalHeight===40))
    await assertChannel(preview,value-1)
  }
  const tool=label=>root.locator('.mep-tools').getByText(label,{exact:true}).click()
  await selectGif()
  await showFrame(1,3)
  await tool('导出')
  await action('PNG')
  await root.locator('[aria-label="下一帧"]').click()
  await root.locator('[aria-label="下一帧"]').click()
  await showFrame(3,3)
  await root.getByText(/草稿已保存/).waitFor()
  await nav('整理')
  db.replace(gif,gif2)
  db.flags(webpId,1)
  await refresh()
  await expectTiles(gif)
  assert.equal(await page.getByText('原文件已变化',{exact:true}).first().isVisible(),false,'hidden editor interrupted the gallery')
  await nav('编辑')
  await page.locator('[role="dialog"]:not([inert])').getByText('原文件已变化',{exact:true}).first().waitFor()
  info.checks.push('a changed draft waits for the editor to reopen instead of interrupting a gallery refresh')
  await action('取消')
  await root.getByText('旧草稿已保留',{exact:true}).waitFor()
  await action('重新读取')
  await restoreDraft()
  await root.getByText(/越界帧已改为首帧/).waitFor()
  await showFrame(1,2)
  await capture('draft-frames')
  await root.locator('[aria-label="撤销 (Ctrl + Z)"]').click()
  await showFrame(2,2)
  await root.locator('[aria-label="重做 (Ctrl + Y)"]').click()
  await showFrame(1,2)
  await root.getByText(/草稿已保存/).waitFor()
  await nav('整理')
  await selectGif()
  await root.getByText(/草稿已恢复/).waitFor()
  await showFrame(1,2)
  assert.match(await root.locator('.mep-panel-head span').innerText(),/PNG/)
  info.checks.push('cancel preserves a 3-frame GIF draft, then restore into 2 frames, undo to frame 2, redo and reopen with PNG intact')

  await root.locator('[aria-label="下一帧"]').click()
  await root.getByText(/草稿已保存/).waitFor()
  await nav('整理')
  db.flags(webpId)
  await refresh()
  await expectTiles(gif,webp)
  await action('全选当前结果')
  await action('批量编辑')
  await root.locator('.mep-name strong').filter({hasText:webp}).waitFor()
  db.write(gif,await animation('gif',1))
  await tool('导出')
  await action('同组图片 2 项')
  await action('各自设置')
  await action('批量导出 2 项')
  await action('选择文件夹')
  await restoreDraft()
  const exportResult=page.locator('.me-toast-success').filter({hasText:/已保存 2 个副本/})
  await exportResult.waitFor()
  assert.match(await exportResult.innerText(),/已保存 2 个副本.*1 份草稿的越界帧已改为首帧/)
  await exportResult.getByRole('button',{name:'关闭提示',exact:true}).click()
  await exportResult.waitFor({state:'detached'})
  const outputs=fs.readdirSync(chosen)
  assert.equal(outputs.length,2)
  assert.ok(outputs.some(name=>name.endsWith('.webp')))
  const saved=sharp(path.join(chosen,'选帧旧稿-编辑.png'))
  assert.equal((await saved.metadata()).format,'png')
  assert.deepEqual([...(await saved.removeAlpha().raw().toBuffer()).subarray(0,3)],[255,0,0])
  info.checks.push('per-item batch repairs the changed GIF to its true first frame and writes red PNG pixels alongside the untouched WebP recipe')

  await nav('整理')
  await action('清空选择')
  db.replace(gif,await animation('gif',1))
  await refresh()
  await expectTiles(webp)
  db.add(bad,Buffer.from('invalid'))
  await refresh()
  await root.getByText(/1 张照片无法读取格式/).waitFor()
  await expectTiles(webp)
  await root.locator('.me-notice').waitFor({state:'hidden'})
  await capture('filter-retry')
  db.write(bad,gif2)
  await action('重新检查')
  await expectTiles(webp,bad)
  info.checks.push('changed GIF leaves the filtered results, failed reads can be repaired and retried without changing filters')

  const wide=()=>sharp({create:{width:160,height:60,channels:3,background:'#3577AA'}})
  const plain=await wide().png().toBuffer()
  const xmp='<p:ProjectionType xmlns:p="http://ns.google.com/photos/1.0/panorama/">equirectangular</p:ProjectionType>'
  const confirmed=await wide().withXmp(xmp).png().toBuffer()
  await search(pano)
  await pickOption(type,'panorama')
  db.add(pano,confirmed)
  await refresh()
  await expectTiles(pano)
  db.replace(pano,plain)
  await refresh()
  await expectTiles()
  await pickOption(type,'wide')
  await expectTiles(pano)
  db.replace(pano,confirmed)
  await refresh()
  await expectTiles()
  await pickOption(type,'panorama')
  await expectTiles(pano)
  info.checks.push('GPano metadata changes update panorama and wide results in both directions under an active filter')

  await pickOption(type,'')
  const copies=['回收对照1.png','回收对照2.png','回收对照3.png','回收对照4.png']
  for(const name of copies)db.add(name,plain)
  await search('回收对照')
  await refresh()
  await expectTiles(...copies)
  const ids=async()=>(await all()).files.map(f=>f.id).sort((a,b)=>a-b)
  const before=await ids()
  await action('智能整理')
  await action('开始扫描')
  const cards=root.locator('.mr-card')
  const selected=[]
  for(let i=0;i<3;i++){
    if(i)await root.locator('[aria-label="下一对"]').click()
    selected.push(await cards.nth(1).locator('strong').innerText())
    await cards.nth(1).locator('input').check()
  }
  await action('回收已选 3 张')
  // One refusal each, before dispatch, so the receipt can be compared to real database changes.
  await app.evaluate(({ipcMain})=>{
    const handlers=ipcMain._invokeHandlers,key='contract:call',original=handlers.get(key)
    const calls={trash:[],restore:[]}
    globalThis.reviewProbe={calls,restore:()=>{handlers.set(key,original);delete globalThis.reviewProbe}}
    handlers.set(key,async(event,channel,args)=>{
      if(channel==='media:trash'||channel==='media:restore'){
        const ids=calls[channel.slice(6)]
        ids.push(...args.ids)
        if(ids.length===2)return {affected:0}
      }
      return original(event,channel,args)
    })
  })
  try{
    await action('确认回收')
    const receipt=root.locator('.me-summary')
    await receipt.getByText('已回收 2 张',{exact:true}).waitFor()
    assert.match(await receipt.innerText(),/失败 1 张.*未处理 0 张/)
    assert.ok((await receipt.innerText()).includes(selected[1]))
    assert.equal((await ids()).length,before.length-2)
    await refresh()
    await root.locator('[aria-label="刷新图库"]:enabled').waitFor()
    await action('撤销本次回收')
    await receipt.getByText(/已撤销 1 张.*待恢复 1 张/).waitFor()
    assert.match(await receipt.innerText(),/失败 1 张.*未处理 0 张/)
    assert.ok((await receipt.innerText()).includes(selected[2]))
    assert.equal((await ids()).length,before.length-1)
    await root.locator('.me-toast-msg[role="alert"]').filter({hasText:'仍有 1 张未确认恢复'}).waitFor()
    await capture('review-undo')
    await action('重试撤销')
    await root.locator('.me-toast-msg[role="status"]').filter({hasText:'已撤销本次回收'}).waitFor()
    assert.equal(await root.locator('.me-toast-msg[role="alert"]').count(),0)
    assert.deepEqual(await ids(),before)
    const calls=await app.evaluate(()=>globalThis.reviewProbe.calls)
    assert.deepEqual(calls.restore,[calls.trash[0],calls.trash[2],calls.trash[2]])
    info.checks.push('partial recycle displays 2 successes, 1 named failure and 0 unprocessed',
      'partial undo keeps original counts, identifies the pending file and retries only that file, restoring the exact library IDs')
  }finally{await app.evaluate(()=>globalThis.reviewProbe?.restore())}
  await action('返回图库')
  await expectTiles(...copies)
  info.checks.push('undo after a manual gallery refresh returns all restored images to the active search')

  await nav('洞察')
  db.addMissingPage()
  await action('生成洞察')
  await root.getByText(/已跳过 500 项（缺失 500，损坏 0，读取失败 0）/).waitFor()
  assert.deepEqual((await summary.allTextContents()).slice(0,3),['14','1','1'])
  await nav('回顾')
  await root.locator('[aria-label="回顾方式"]').getByText('随机回放',{exact:true}).click()
  await root.locator('.mi-story-head').filter({hasText:/随机回放\s+1 \/ 14$/}).waitFor()
  info.checks.push('real 515-record library reads past a full page of missing items and preserves the other 14 photos and 1 video')
}
