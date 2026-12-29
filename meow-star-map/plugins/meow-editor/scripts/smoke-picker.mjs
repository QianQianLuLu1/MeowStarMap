import assert from 'node:assert/strict'
import {execFile,execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {promisify} from 'node:util'

// Exercise the actual Windows dialog in a separate, disposable client profile.
export async function checkPicker({app,page,profile,ffmpeg,info,all}){
  // Chromium protects the client's own user-data directory from writes.
  const output=fs.mkdtempSync(path.join(path.dirname(profile),'picker-'))
  const total=(await all()).files.length
  const clientId=await app.evaluate(()=>process.pid)
  await page.locator('.me-tile-photo[title="测试录屏.mp4"]').click()
  const start=page.getByText('压缩并另存',{exact:true})
  const choose=page.getByText('选择文件夹',{exact:true})
  const buttons=async cancel=>{
    await start.click()
    await choose.waitFor()
    const args=['-NoProfile','-NonInteractive','-STA','-File',path.resolve('scripts/picker-ui.ps1'),
      '-ProcessId',String(clientId),'-Target',output]
    if(cancel)args.push('-Cancel')
    const driver=promisify(execFile)('powershell.exe',args,{windowsHide:true,timeout:25000})
    const [result]=await Promise.all([driver,choose.click({timeout:25000})])
    console.log(result.stdout.trim())
    await start.waitFor({timeout:18000})
  }
  assert.equal(await page.evaluate(()=>typeof window.showDirectoryPicker),'function')
  // Do not allow a misplaced selection to write outside the unique test folder.
  await page.evaluate(expected=>{
    const monitor=new MutationObserver(records=>{
      for(const record of records)for(const el of record.addedNodes){
        if(el.matches?.('.me-progress'))window.pickerStartedJob=true
      }
    })
    monitor.observe(document.querySelector('.me-root'),{childList:true,subtree:true})
    const get=FileSystemDirectoryHandle.prototype.getFileHandle
    FileSystemDirectoryHandle.prototype.getFileHandle=function(...args){
      if(this.name!==expected)throw Error('目录选择未命中测试目录')
      return get.apply(this,args)
    }
  },path.basename(output))
  await buttons(true)
  await page.waitForTimeout(500)
  assert.equal(await page.evaluate(()=>!!window.pickerStartedJob),false)
  assert.equal(await page.locator('.me-progress').count(),0)
  assert.deepEqual(fs.readdirSync(output),[])
  info.checks.push('native Windows picker cancellation starts no export and leaves no files')
  for(let i=1;i<=2;i++){
    await buttons(false)
    await page.locator('.me-progress').waitFor({state:'hidden',timeout:18000})
    assert.equal(fs.readdirSync(output).length,i)
  }
  const names=fs.readdirSync(output)
  assert.equal(await page.evaluate(()=>!!window.pickerStartedJob),true)
  assert.deepEqual(names.sort(),['测试录屏-压缩 (1).mp4','测试录屏-压缩.mp4'])
  for(const file of names)execFileSync(ffmpeg,['-nostdin','-v','error','-xerror','-i',path.join(output,file),
    '-f','null','-'],{windowsHide:true})
  assert.equal((await all()).files.length,total)
  info.checks.push('native Windows folder selection, duplicate naming and two decodable MP4 files without library writes')
  if(!process.env.KEEP_EDITOR_SMOKE_PROFILE && fs.realpathSync(output)===output){
    for(const file of names)fs.unlinkSync(path.join(output,file))
    fs.rmdirSync(output)
  }
}
