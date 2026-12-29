// Verify the author signature and installed files using the actual host installer.
// No private key is needed. The test only writes to an isolated install root.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
import {unzipSync} from 'fflate'
import {testHost} from './test-host.mjs'
import {checkReleaseData} from './release-data.mjs'

const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const digest=b=>createHash('sha256').update(b).digest('hex')
const host=testHost()
assert.ok(fs.existsSync(path.join(host,'src/main/plugins/installer.ts')),'喵星图 3.0.1 测试宿主缺少安装器源码')
const {name,version}=json('manifest.json')
const upgradeFrom='1.3.0'
const zipPath=v=>path.resolve('release',name+'-'+v+'.zip')
const zip=fs.readFileSync(zipPath(version))
const files=unzipSync(zip)
const manifest=JSON.parse(Buffer.from(files['manifest.json']))
assert.equal(manifest.name,name)
assert.equal(manifest.version,version)
assert.match(manifest.signatures?.author||'',/^msm1:author:/,'缺少作者签名')
assert.equal(digest(zip),json('reports/editor-size.json').sha256)
assert.equal(digest(fs.readFileSync(zipPath(upgradeFrom))),'b2aa3b7f6101322e3a77a11812eb11de950adaa7e862a49ebd2ba511debc2ef3')
for(const [name,data] of Object.entries(files))checkReleaseData(name,data)
fs.mkdirSync('.lab',{recursive:true})
const dir=fs.mkdtempSync(path.resolve('.lab/verify-install-'))
try{
  const entry=path.join(dir,'installer.cjs')
  await build({bundle:true,platform:'node',format:'cjs',outfile:entry,stdin:{
    contents:"export {installFromZip,readPluginEntry} from './installer';export {ExternalPluginStore} from './external-store';export {PluginAuthorKeyStore} from './signature'",
    resolveDir:path.join(host,'src/main/plugins')
  }})
  const {installFromZip,readPluginEntry,ExternalPluginStore,PluginAuthorKeyStore}=createRequire(import.meta.url)(entry)
  const root=path.join(dir,'user-data','plugins')
  const store=new ExternalPluginStore(root)
  const opts={reservedNames:new Set(['nikki.decoder','meow-star-map.core-ui']),
    signature:{authorKeys:new PluginAuthorKeyStore(path.join(root,'author-keys.json')),marketplaceKeys:new Map()}}
  const previous=installFromZip(zipPath(upgradeFrom),store,opts)
  assert.equal(store.signatureOf(name)?.author,'valid')
  assert.equal(previous.signatures.author.split(':')[2],manifest.signatures.author.split(':')[2])
  const installed=installFromZip(zipPath(version),store,{...opts,allowReplace:true})
  assert.equal(installed.version,version)
  const signature=store.signatureOf(name)
  assert.equal(signature?.author,'valid')
  assert.equal(readPluginEntry(store,name),Buffer.from(files[manifest.entry]).toString('utf8'))
  const target=store.pluginDir(name)
  const entries=Object.keys(files).filter(k=>k!=='manifest.json')
  const paths=fs.readdirSync(target,{recursive:true,withFileTypes:true}).filter(f=>f.isFile())
    .map(f=>path.relative(target,path.join(f.parentPath,f.name)).split(path.sep).join('/'))
  assert.deepEqual(paths.sort(),entries.sort())
  for(const k of entries)assert.equal(digest(fs.readFileSync(path.join(target,k))),digest(files[k]),k)
  assert.throws(()=>installFromZip(zipPath(version),store,{...opts,allowReplace:true}),/已安装/)
  const result={package:path.basename(zipPath(version)),sha256:digest(zip),host:json(path.join(host,'package.json')).version,
    upgradeFrom,version,signature,sameAuthor:true,entryVerified:true,noPrivateKey:true,files:Object.keys(files).length,
    installedPayloadMatches:true,verifiedPayloadFiles:entries.length,sameVersionRejected:true}
  fs.writeFileSync('reports/pack-install-'+version.replaceAll('.','')+'.json',JSON.stringify(result,null,2)+'\n')
  console.log(result)
}finally{
  if(path.dirname(dir)===path.resolve('.lab')&&path.basename(dir).startsWith('verify-install-'))
    fs.rmSync(dir,{recursive:true,force:true})
}
