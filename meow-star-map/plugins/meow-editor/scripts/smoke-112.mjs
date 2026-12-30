import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {checkProfile} from './smoke-profile.mjs'
import {execFileSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import sharp from 'sharp'
import {pickOption, makeAction} from './smoke-select.mjs'

// Pause exactly one reply in this disposable Electron process. The original
// contract, decoder, checks, database operation and result remain unchanged.
export async function holdReply(app,target){
  await app.evaluate(({ipcMain},target)=>{
    const handlers=ipcMain._invokeHandlers
    const key='contract:call',original=handlers.get(key)
    if(!original||globalThis.editorReply)throw Error('隔离客户端无法延迟响应')
    const {promise,resolve}=Promise.withResolvers()
    const state=globalThis.editorReply={waiting:false,restore:()=>{
      handlers.set(key,original)
      resolve()
      delete globalThis.editorReply
    }}
    handlers.set(key,async(event,channel,args)=>{
      const value=await original(event,channel,args)
      let match=channel==='media:'+target&&(target!=='list'||args.pageSize===500)
      if(channel==='plugins:handler-call'){
        if(target==='decode')match=args.plugin==='nikki.decoder'&&args.caller==='meow.editor'&&args.name==='decode-many'
        if(target==='inspect')match=args.plugin==='meow.editor'&&args.name==='start'&&args.payload?.payload?.kind==='inspect'
        if(target==='chunk')match=args.plugin==='meow.editor'&&args.name==='chunk'
      }
      if(match&&!state.waiting){
        state.waiting=true
        await promise
      }
      return value
    })
  },target)
}

async function seed(profile,staging,ffmpeg){
  checkProfile(profile,staging)
  const png=await sharp(Buffer.from('<svg width="640" height="260"><rect width="640" height="260" fill="#e1edf8"/><circle cx="415" cy="95" r="52" fill="#ffbc63"/><path d="M0 200 Q150 75 335 185 T640 135V260H0Z" fill="#558db5"/><path d="M0 172 Q230 310 415 203 T640 205V260H0Z" fill="#24436e"/></svg>')).png().toBuffer()
  const toBmp=input=>execFileSync(ffmpeg,['-nostdin','-loglevel','error','-f','image2pipe','-vcodec','png',
    '-i','pipe:0','-frames:v','1','-pix_fmt','bgr24','-vcodec','bmp','-f','image2pipe','pipe:1'],{input,windowsHide:true})
  const wide=toBmp(png),normal=toBmp(await sharp(png).resize(250,250).png().toBuffer())
  const db=new DatabaseSync(path.join(profile,'database/meow_star_map.db'))
  try{
    const add=db.prepare("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,width,height,created_at,modified_at,source_path,indexed_at,album_key,media_source,is_favorite) VALUES(?,?,'image','.bmp',?,NULL,NULL,?,?,?,?, 'custom:BMP','game',?)")
    const date='2026-12-01T14:21:43.000Z'
    for(const [i,data] of [wide,wide,wide,normal].entries()){
      const file='位图测试 '+(i+1)+' 100%.bmp',location=path.join(staging,file)
      fs.writeFileSync(location,data)
      add.run(location,file,data.length,date,date,staging,date,i===0?1:0)
    }
  }finally{db.close()}
}

export async function check112({app,page,profile,staging,chosen,ffmpeg,info,all,nav,eventually}){
  const root=page.locator('.me-root')
  const action=makeAction(page,root)
  const images=root.locator('.me-tile-photo img')
  const shown=async count=>eventually(()=>images.evaluateAll((list,n)=>
    list.length===n&&list.every(img=>img.complete&&img.naturalWidth>0),count))
  const stop=root.locator('.me-progress button')
  const waiting=()=>eventually(()=>app.evaluate(()=>globalThis.editorReply.waiting))
  const release=()=>app.evaluate(()=>globalThis.editorReply?.restore())
  await seed(profile,staging,ffmpeg)
  await root.locator('[aria-label="刷新图库"]').click()
  await root.locator('.me-find input').fill('位图测试')
  await shown(4)
  const original=(await all()).files
  const bmp=original.filter(f=>f.fileName.includes('位图测试'))
  assert.equal(bmp.length,4)
  assert.ok(bmp.every(f=>!f.width&&!f.height))
  await pickOption(root.locator('[aria-label="媒体类型"]'),'wide')
  await shown(3)
  assert.ok(await images.evaluateAll(list=>list.every(img=>img.naturalWidth===640&&img.naturalHeight===260)))
  info.checks.push('4 BMP thumbnails with unknown host dimensions, only the 3 wide inputs selected')
  await images.first().click()
  const preview=root.locator('.mep-stage img[alt="编辑预览"]')
  await eventually(()=>preview.evaluate(img=>img.naturalWidth===640&&img.naturalHeight===260))
  await root.locator('.mep-name small').filter({hasText:'640 × 260'}).waitFor()
  await root.locator('[aria-label="查看原图 (B)"]').click()
  await root.locator('.mep-stage img[alt="原图"]').waitFor()
  await root.locator('[aria-label="查看原图 (B)"]').click()
  await root.locator('.mep-tools').getByText('导出',{exact:true}).click()
  await action('PNG')
  await root.getByText(/草稿已保存/).waitFor()
  await action('试算完整成图大小')
  await root.getByText('完整成图',{exact:true}).waitFor()
  await action('导出副本')
  await action('选择文件夹')
  await eventually(async()=>fs.readdirSync(chosen).length===1)
  const out=await sharp(path.join(chosen,fs.readdirSync(chosen)[0])).metadata()
  assert.deepEqual([out.format,out.width,out.height],['png',640,260])
  await nav('整理')
  await images.first().click()
  await root.getByText(/草稿已恢复/).waitFor()
  await root.locator('.mep-tools').getByText('导出',{exact:true}).click()
  assert.equal(await root.getByRole('button',{name:'PNG',exact:true}).getAttribute('aria-pressed'),'true')
  info.checks.push('BMP compare, preview, source size, PNG estimate, file export and restored draft')

  await nav('整理')
  await action('智能整理')
  const cards=root.locator('.mr-card')
  await action('开始扫描')
  await cards.nth(1).locator('input').check()
  await action('回收已选 1 张')
  await holdReply(app,'get')
  try{
    await action('确认回收')
    await waiting()
    await stop.click()
    await root.getByText('已回收 0 张',{exact:true}).waitFor({timeout:1500})
    await root.getByText(/已停止.*失败 0 张.*未处理 1 张/).waitFor()
    assert.equal(await root.getByText('撤销本次回收',{exact:true}).count(),0)
  }finally{await release()}
  await action('完成复核')
  assert.equal((await all()).files.length,original.length)
  info.checks.push('stop a duplicate review before the library status reply without submitting a recycle request')
  await action('相似照片')
  await action('开始扫描')
  await cards.nth(1).locator('input').check()
  await root.locator('[aria-label="下一对"]').click()
  await cards.nth(1).locator('input').check()
  await action('回收已选 2 张')
  await holdReply(app,'trash')
  try{
    await action('确认回收')
    await waiting()
    await stop.click()
    await stop.filter({hasText:'正在停止'}).waitFor()
  }finally{await release()}
  await root.getByText('已回收 1 张',{exact:true}).waitFor()
  await root.getByText(/已停止.*失败 0 张.*未处理 1 张/).waitFor()
  assert.equal((await all()).files.length,original.length-1)
  await action('撤销本次回收')
  const ids=files=>files.map(f=>f.id).sort((a,b)=>a-b)
  await eventually(async()=> (await all()).files.length===original.length)
  assert.deepEqual(ids((await all()).files),ids(original))
  info.checks.push('stop during real media:trash reply, skip the next BMP and restore only the committed one')

  await nav('洞察')
  await action('生成洞察')
  const summary=root.locator('.mi-summary b')
  await eventually(async()=>await summary.first().textContent()==='10')
  await holdReply(app,'decode')
  try{
    await action('更新洞察')
    await waiting()
    await stop.click()
    await root.getByText(/已停止本次统计/).waitFor({timeout:1500})
    assert.equal(await summary.first().textContent(),'10')
    await action('更新洞察')
    await root.getByText('更新洞察',{exact:true}).waitFor()
    assert.equal(await summary.first().textContent(),'10')
  }finally{await release()}
  await action('提取色调')
  await eventually(async()=>await root.locator('.mi-tone-grid button').count()===10)
  assert.equal(await root.locator('.mi-error').count(),0)
  info.checks.push('hold official decode-many response, stop and finish a retry before releasing the original reply',
    'tone sampling includes all four BMP inputs')
  await nav('回顾')
  await root.locator('.mi-story-foot strong').filter({hasText:'位图测试 1'}).waitFor()
  await eventually(()=>root.locator('.mi-slide img').first().evaluate(img=>img.naturalWidth===640))
  info.checks.push('favorite BMP displays in memory playback')
}
