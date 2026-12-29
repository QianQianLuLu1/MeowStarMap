import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {zipSync,unzipSync} from 'fflate'
import {checkReleaseData} from './release-data.mjs'

const entries={}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function add(name){
  assert.ok(!name.includes('..')&&!name.startsWith('/')&&!name.includes('\\'))
  assert.ok(fs.lstatSync(name).isFile(),name)
  if(name.includes('/'))assert.match(name,/\.(?:mjs|js|jsx|cjs|css|ts|json|ps1|txt|md|onnx|wasm)$/i)
  const data=fs.readFileSync(name)
  checkReleaseData(name,data)
  entries[name]=data
}
function walk(dir){
  assert.ok(fs.lstatSync(dir).isDirectory(),dir)
  for(const item of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name===b.name?0:1)){
    const name=dir+'/'+item.name
    if(name==='tests/fixtures/game'||item.name.startsWith('.'))continue
    assert.ok(!item.isSymbolicLink(),name)
    if(item.isDirectory())walk(name)
    else if(item.isFile())add(name)
  }
}
for(const file of ['.gitattributes','.gitignore','AGENTS.md','README.md','交互动效.md','更新日志.md',
  'eslint.config.mjs','manifest.json','package.json','package-lock.json','tsconfig.json','tsconfig.motion.json'])add(file)
for(const dir of ['licenses','scripts','src','tests'])walk(dir)
const {name,version}=JSON.parse(entries['manifest.json'])
const source=name+'-'+version+'-source.zip'
const file=path.join('release',source)
const zip=zipSync(entries,{level:6,mtime:new Date(2026,0,1)})
const check=unzipSync(zip)
assert.deepEqual(Object.keys(check).sort(),Object.keys(entries).sort())
for(const key of Object.keys(check))assert.equal(hash(check[key]),hash(entries[key]))
fs.mkdirSync('release',{recursive:true})
fs.writeFileSync(file,zip)
const digest=hash(fs.readFileSync(file))
assert.equal(digest,hash(zip))
fs.writeFileSync(file+'.sha256',digest+'  '+source+'\n')
console.log(source,zip.length,Object.keys(entries).length,digest)
