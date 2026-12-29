import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {unzipSync} from 'fflate'

const json=path=>JSON.parse(readFileSync(path,'utf8'))
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const manifest=json('manifest.json')
const name=manifest.name+'-'+manifest.version+'.zip'
const zip=readFileSync('release/'+name)
const report=json('reports/editor-size.json')
assert.equal(hash(zip),report.sha256)
assert.equal(report.version,manifest.version)
const files=unzipSync(zip),paths=Object.keys(files)
assert.equal(paths.length,report.count)
assert.ok(paths.length<=1000)
assert.equal(zip.length,report.zipBytes)
const sizes=Object.values(files).map(body=>body.length)
assert.equal(sizes.reduce((n,x)=>n+x,0),report.unpackedBytes)
assert.equal(Math.max(...sizes),report.largestFile)
assert.ok(Math.max(zip.length,report.unpackedBytes,report.largestFile)<160_000_000)
assert.deepEqual(JSON.parse(Buffer.from(files['manifest.json'])),manifest)
assert.equal(manifest.type,'hybrid')
assert.equal(manifest.name,'meow.editor')
assert.deepEqual(manifest.permissions.slice().sort(),['files.read','files.write','handlers.call','library.import','library.read'])
assert.ok(!manifest.network && !manifest.listeners)
assert.ok(files[manifest.entry].length<=10*1024**2)
assert.ok(files[manifest.background.entry] && files['dist/background.mjs'] && files['dist/worker.mjs'])
assert.ok(files['dist/vendor/ffmpeg.exe']&&files['dist/vendor/opencv.cjs'])
assert.ok(paths.some(s=>s.endsWith('.node')))
const allowedAI=new Set(['ort.wasm.bundle.min.mjs','ort-wasm-simd-threaded.wasm','yunet.onnx','u2netp.onnx','migan_pipeline_v2.onnx'])
const registry=json('src/engine/vendor/ai.json')
assert.deepEqual(new Set(Object.keys(registry)),allowedAI)
const notice=Buffer.from(files['dist/NOTICE.txt']).toString()
assert.ok(notice.includes('OpenCV')&&notice.includes('YuNet')&&notice.includes('FFmpeg'))
assert.ok(notice.includes('saxes 6.0.0')&&notice.includes('xmlchars '))
assert.ok(files['dist/node_modules/node-webpmux/webp.js']&&files['dist/node_modules/node-webpmux/COPYING.LESSER'])
for(const n of ['node-webpmux','MI-GAN','MeowStarMap','GNU GENERAL PUBLIC LICENSE','@xzdarcy/react-timeline-editor','Copyright (c) 2021 zdarcy','react-resizable-panels','@dnd-kit/sortable','tinykeys','interactjs'])assert.ok(notice.includes(n),n)
for(const file of allowedAI)assert.equal(hash(files['dist/vendor/ai/'+file]),registry[file].sha256)
for(const entry of paths){
  assert.ok(!entry.includes('\\')&&!entry.split('/').some(k=>k==='..'||!k))
  const ai=entry.startsWith('dist/vendor/ai/')&&allowedAI.has(entry.slice('dist/vendor/ai/'.length))
  const deps=/^dist\/node_modules\/(?:node-webpmux|sharp|semver|detect-libc|@img\/(?:colour|sharp-win32-x64))\/.+/.test(entry)
  const standard=['manifest.json','dist/icon.svg','dist/NOTICE.txt','dist/index.js','dist/activate.mjs','dist/worker.mjs','dist/background.mjs','dist/vendor/opencv.cjs','dist/vendor/ffmpeg.exe'].includes(entry)
  assert.ok(ai||deps||standard,entry)
  if(!ai)assert.ok(!/\.(map|tsx?|jsx|onnx|wasm|safetensors|tflite|pt|gguf|zip|mp4|jpe?g|png)$/i.test(entry),entry)
  assert.equal(hash(files[entry]),hash(readFileSync(entry)),entry)
}
console.log(name,zip.length,report.unpackedBytes,paths.length,report.sha256)
const entries=[report.sha256+'  '+name]
for(const [version,expected] of [
  ['1.3.0','b2aa3b7f6101322e3a77a11812eb11de950adaa7e862a49ebd2ba511debc2ef3'],
  ['1.2.0','83fa4909beab7cf373e7524e823839af8689ea3812ec76d1064425ade830f69d'],
  ['1.1.5','0c1a7677ac36e88f7a68083e4b17888969b88ed264786c43cc8ae796a2a34ed5'],
  ['1.1.4','593a63b0d8c691047236c57e200310506e1b279a6c18eff30dec0364769d2773'],
  ['1.1.3','78e292f95bc393ef56dd6c16bb04b47994248374d3706cbcf0915dcc7d15f1b9'],
  ['1.1.2','753031be511c26fda45d281be739d0aaa01d8eb5bcc3bfc7013b20a57eb1f121'],
  ['1.1.1','e23756733444af31dfa3e1e94ed7525e1f27ebf25a4ae28052406ce34cda2eaf'],
  ['1.1.0','39d0d49dc84bd8cf5ea10112f39b7cbf1dba2d44544f9a86274b16c1e74c2999']
]){
  const previous=manifest.name+'-'+version+'.zip'
  if(!existsSync('release/'+previous))continue
  const digest=hash(readFileSync('release/'+previous))
  assert.equal(digest,expected,previous)
  entries.push(digest+'  '+previous)
}
writeFileSync('release/SHA256SUMS.txt',entries.join('\n')+'\n')
