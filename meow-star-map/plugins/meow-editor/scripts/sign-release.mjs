// Stage only the manifest and the built payload. The host signer walks its
// entire input directory, so the working tree must never be the signing root.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {unzipSync} from 'fflate'
import {testHost} from './test-host.mjs'

const host=testHost()
const key=process.env.MEOW_EDITOR_SIGN_KEY
if(!key||!path.isAbsolute(key)||!fs.statSync(key).isFile())throw Error('请通过 MEOW_EDITOR_SIGN_KEY 指定作者私钥的绝对路径')
const root=fs.realpathSync('.')
if(fs.realpathSync(key).toLowerCase().startsWith(root.toLowerCase()+path.sep))throw Error('请使用项目目录之外的作者私钥')
const raw=fs.readFileSync('manifest.json')
const manifest=JSON.parse(raw)
const previous=path.join('release',manifest.name+'-1.3.0.zip')
const prior=unzipSync(fs.readFileSync(previous),{filter:f=>f.name==='manifest.json'})
const author=JSON.parse(Buffer.from(prior['manifest.json'])).signatures.author.split(':')[2]
const scratch=fs.mkdtempSync(path.join(tmpdir(),'meow-editor-sign-'))
try{
  const file=path.join(scratch,'manifest.json')
  fs.writeFileSync(file,raw)
  for(const entry of fs.readdirSync('dist',{recursive:true,withFileTypes:true})){
    assert.ok(!entry.isSymbolicLink())
    if(!entry.isFile())continue
    const source=path.resolve(entry.parentPath,entry.name)
    const dest=path.join(scratch,path.relative(root,source))
    assert.ok(dest.startsWith(path.join(scratch,'dist')+path.sep))
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.copyFileSync(source,dest)
  }
  execFileSync(process.execPath,[path.join(host,'scripts/sign-plugin.mjs'),scratch,'--key',key],{windowsHide:true,stdio:'pipe'})
  const signed=fs.readFileSync(file)
  const next=JSON.parse(signed)
  assert.equal(next.signatures.author.split(':')[2],author,'签名作者与 1.3.0 不一致，未写入清单')
  assert.deepEqual({...next,signatures:null},{...manifest,signatures:null})
  assert.ok(raw.equals(fs.readFileSync('manifest.json')),'签名期间清单已更改')
  fs.writeFileSync('manifest.json',signed)
  console.log(manifest.name,manifest.version,'已完成同作者签名')
}finally{
  if(path.dirname(scratch)===path.resolve(tmpdir())&&/^meow-editor-sign-[a-zA-Z0-9]{6}$/.test(path.basename(scratch)))
    fs.rmSync(scratch,{recursive:true,force:true})
}
