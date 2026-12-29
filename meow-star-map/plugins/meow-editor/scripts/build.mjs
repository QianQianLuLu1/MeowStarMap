import {build} from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {zipSync} from 'fflate'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const hash=buf=>createHash('sha256').update(buf).digest('hex')
const write=(file,data)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data)}
const packages=new Set()
function sizeGate(bytes,file){
  if(bytes>=160_000_000)throw Error('暂停打包，需要用户确认容量：'+file+'  '+bytes+' bytes')
}
function collect(dir,visit,rel=''){
  for(const entry of fs.readdirSync(path.join(dir,rel),{withFileTypes:true})){
    const sub=rel?rel+'/'+entry.name:entry.name
    if(entry.isDirectory())collect(dir,visit,sub)
    else visit(sub)
  }
}
function licenses(inputs){
  const records=[]
  for(const k of Object.keys(inputs)){
    const m=k.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)
    if(m)packages.add(m[1])
  }
  // The timeline editor ships a prebundled ESM build. Its embedded modules
  // are invisible to esbuild's input list. Include their upstream notices.
  if(packages.has('@xzdarcy/react-timeline-editor')){
    for(const name of ['framework-utils','react-virtualized','interactjs','@xzdarcy/timeline-engine'])packages.add(name)
    records.push(fs.readFileSync('licenses/ReactTimelineEditor.txt','utf8'))
  }
  for(const n of [...packages].sort()){
    const root='node_modules/'+n+'/'
    const pkg=json(root+'package.json')
    records.push(n+' '+pkg.version+'  '+pkg.license)
    for(const file of fs.readdirSync(root).filter(f=>/^(license|licence|copying|notice)(?:[.-].*)?$/i.test(f))){
      if(fs.statSync(root+file).isFile())records.push(fs.readFileSync(root+file,'utf8'))
    }
    if(n==='@img/sharp-win32-x64')records.push(fs.readFileSync(root+'README.md','utf8'))
  }
  {
    records.push('OpenCV.js 4.12.0  https://docs.opencv.org/4.12.0/opencv.js',fs.readFileSync('licenses/OpenCV.txt','utf8'))
    records.push('FFmpeg 3.0.1, GPL v3-enabled independent Windows x64 executable. For personal use only. No redistribution. See https://github.com/pietrop/ffmpeg-static-electron')
  }
  for(const name of ['ONNXRuntime','YuNet','U2Net','rembg','MI-GAN','MeowStarMap','GPL-3.0']) records.push(name,fs.readFileSync('licenses/'+name+'.txt','utf8'))
  records.push('Photo Studio & report adaptations from MeowStarMap (MIT), a1c5a90b08d7dd0ead7fe54e0f77216f2acfbc6b. Only source code is reused.','node-webpmux 3.2.1 (LGPL-3.0-or-later) https://github.com/ApeironTsuka/node-webpmux — unmodified JS muxer in dist/node_modules, no optional wasm library.')
  records.push('ONNX Runtime Web 1.31.1 / YuNet 2023mar / U²-Netp via rembg',JSON.stringify(json('src/engine/vendor/ai.json'),null,2))
  write('dist/NOTICE.txt','喵星图影像编辑器 · 本机私用，保留所有权利。第三方组件依各自许可使用。\n\n'+records.join('\n\n'))
}
const aliases={react:'React','react-dom':'ReactDOM','react-dom/client':'ReactDOMClient','react/jsx-runtime':'jsxRuntime'}
const host={name:'host',setup(b){
  b.onResolve({filter:/^(react|react-dom)(\/client|\/jsx-runtime)?$/},({path})=>({path,namespace:'host'}))
  b.onLoad({filter:/.*/,namespace:'host'},({path})=>({contents:'module.exports=MSM_HOST.'+aliases[path]}))
}}
async function bundle(){
  const manifest=json('manifest.json')
  if(manifest.version!==json('package.json').version)throw Error('版本不一致')
  const dir='dist'
  if(fs.existsSync(dir)){
    if(fs.lstatSync(dir).isSymbolicLink()||fs.realpathSync(dir)!==path.resolve('dist'))throw Error('构建目录不能是链接')
    fs.rmSync(dir,{recursive:true})
  }
  fs.mkdirSync(dir,{recursive:true})
  const props={absWorkingDir:process.cwd(),bundle:true,metafile:true,legalComments:'inline',logLevel:'warning',charset:'utf8',minify:true}
  {
    const compiled=await build({...props,write:false,entryPoints:['src/ui/index.jsx'],format:'iife',globalName:'MSM_PLUGIN',target:'chrome144',jsx:'automatic',plugins:[host],outfile:dir+'/index.js',define:{'process.env.NODE_ENV':'"production"'}})
    const css=compiled.outputFiles.find(o=>o.path.endsWith('.css')).text
    const script=compiled.outputFiles.find(o=>o.path.endsWith('.js')).text.replace('__MEOW_STYLE__',()=>JSON.stringify(css))
    if(script.includes('__MEOW_STYLE__')||!script.includes('.me-root')||Buffer.byteLength(script)>10*1024**2)throw Error('入口样式或大小未通过校验')
    write(dir+'/index.js',script)
    var uiInputs=compiled.metafile.inputs
  }
  {
    for(const [name,meta] of Object.entries(json('src/engine/vendor/ai.json'))){
      const bytes=fs.readFileSync('src/engine/vendor/ai/'+name)
      if(hash(bytes)!==meta.sha256)throw Error('模型或运行库校验失败 '+name)
      write(dir+'/vendor/ai/'+name,bytes)
    }
    const cv=fs.readFileSync('src/engine/vendor/opencv.cjs')
    if(hash(cv)!=='c7d6967284acc7eb50897eeb4186690444396bbe834aeb7caf7a565285976829')throw Error('OpenCV 文件校验失败')
    write(dir+'/vendor/opencv.cjs',cv)
    write(dir+'/vendor/ffmpeg.exe',fs.readFileSync('node_modules/ffmpeg-static-electron/bin/win/x64/ffmpeg.exe'))
    const output=await build({...props,entryPoints:['src/engine/activate.mjs','src/engine/background.mjs','src/engine/worker.mjs'],outdir:dir,outExtension:{'.js':'.mjs'},target:'node22',format:'esm',platform:'node',define:{__EDITOR_VERSION__:JSON.stringify(manifest.version)},external:['sharp','node-webpmux','./vendor/opencv.cjs','./vendor/ai/*'],minifyIdentifiers:false,banner:{js:"import{createRequire as createNodeRequire}from'node:module';const require=createNodeRequire(import.meta.url);"}})
    for(const name of ['node-webpmux','sharp','@img/sharp-win32-x64','@img/colour','detect-libc','semver']){
      packages.add(name)
      const root='node_modules/'+name
      collect(root,file=>{
        if(name==='node-webpmux'&&!['webp.js','parser.js','io.js','package.json','COPYING.LESSER'].includes(file))return
        if(name==='sharp'&&file!=='package.json'&&!file.startsWith('dist/'))return
        if(/\.d\.[cm]?ts$|\.map$/.test(file))return
        write(dir+'/'+root+'/'+file,fs.readFileSync(root+'/'+file))
      })
    }
    packages.add('ffmpeg-static-electron')
    licenses({...uiInputs,...output.metafile.inputs})
  }
  write(dir+'/icon.svg',`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#AD466C"/><g fill="none" stroke="#fff" stroke-linejoin="round" stroke-linecap="round" stroke-width="3.6"><circle cx="32" cy="32" r="21"/>${Array.from({length:6},(_,i)=>'<path transform="rotate('+60*i+' 32 32)" d="M32 11l11 21"/>').join('')}</g></svg>`)
  const entries={'manifest.json':fs.readFileSync('manifest.json')}
  let raw=entries['manifest.json'].length,largest=0
  collect(dir,file=>{
    const contents=fs.readFileSync(dir+'/'+file)
    sizeGate(contents.length,file);raw+=contents.length;largest=Math.max(largest,contents.length)
    sizeGate(raw,manifest.name)
    entries['dist/'+file]=contents
  })
  const count=Object.keys(entries).length
  if(count>1000)throw Error('ZIP 条目过多')
  const stats={name:manifest.name,version:manifest.version,unpackedBytes:raw,largestFile:largest,count}
  console.log(stats)
  if(process.argv.includes('--pack')){
    // Keep the ZIP timestamp independent of wall time for reproducible private releases.
    const zip=zipSync(entries,{level:6,mtime:new Date(2026,0,1)})
    sizeGate(zip.length,manifest.name+'.zip')
    const file=manifest.name+'-'+manifest.version+'.zip'
    write('release/'+file,zip)
    Object.assign(stats,{zipBytes:zip.length,sha256:hash(zip)})
    write('reports/editor-size.json',JSON.stringify(stats,null,2))
    console.log(file,zip.length,stats.sha256)
  }
}
await bundle()
