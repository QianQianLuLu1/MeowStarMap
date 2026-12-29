// Build a smoke-only ZIP signed with a throwaway key. The real manifest and
// release artifacts are never modified. Used when the author private key is
// not available on this machine (e.g. motion verification runs).
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {zipSync} from 'fflate'
import {testHost} from './test-host.mjs'

const host=testHost(process.env.MEOW_HOST_REPO)
fs.mkdirSync('.lab',{recursive:true})
const dir=fs.mkdtempSync(path.resolve('.lab/smoke-plugin-'))
fs.copyFileSync('manifest.json',path.join(dir,'manifest.json'))
// Node 22 on Windows can abort inside recursive cp on a non-ASCII path.
for(const entry of fs.readdirSync('dist',{recursive:true,withFileTypes:true})){
  if(!entry.isFile())continue
  const source=path.join(entry.parentPath,entry.name)
  const target=path.join(dir,source)
  fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.copyFileSync(source,target)
}
const key=path.resolve('.lab/smoke-key.pem')
if(!fs.existsSync(key))execFileSync(process.execPath,[path.join(host,'scripts/sign-plugin.mjs'),'--gen-key',key],{stdio:'inherit'})
execFileSync(process.execPath,[path.join(host,'scripts/sign-plugin.mjs'),dir,'--key',key],{stdio:'inherit'})
const entries={}
const walk=(rel='')=>{
  for(const entry of fs.readdirSync(path.join(dir,rel),{withFileTypes:true})){
    const sub=rel?rel+'/'+entry.name:entry.name
    if(entry.isDirectory())walk(sub)
    else entries[sub]=fs.readFileSync(path.join(dir,sub))
  }
}
walk()
const zip=zipSync(entries,{level:6,mtime:new Date(2026,0,1)})
const out=path.resolve('.lab/meow.editor-smoke.zip')
fs.writeFileSync(out,zip)
console.log('smoke zip',out,zip.length)
