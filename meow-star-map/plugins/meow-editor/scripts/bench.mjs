// Windows x64, Node 22+, PowerShell 7. No host profile or media library access.
import { fork, spawn, execFile } from 'node:child_process'
import {createHash} from 'node:crypto'
import { mkdtemp, writeFile, unlink, rmdir, mkdir } from 'node:fs/promises'
import { tmpdir, cpus } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { transcode } from '../src/engine/video.mjs'

const ffmpeg = fileURLToPath(new URL('../node_modules/ffmpeg-static-electron/bin/win/x64/ffmpeg.exe', import.meta.url))
const cases = {
  idle: 'Idle task controller without the on-demand child, 2 s',
  preview4k: '3840×2160 JPEG to 1600px preview, film + exposure + sharpen',
  continuous: '12 sequential 4K previews, changing exposure',
  export8k: '7680×4320 JPEG to full-size JPEG, film + exposure + sharpen',
  bmpPreview: '12 sequential 3840×2160 24-bit BMP previews, changing exposure',
  bmpExport: '7680×4320 24-bit BMP to full-size JPEG, film + exposure + sharpen',
  analyze: '16 sequential 4K clarity, brightness, histogram and palette analyses',
  discovery: '24 full SHA-256 reads and 24 perceptual hashes from a synthetic 4K photo',
  similarityReview: '24 4K candidates, two rounds of similarity features and complete SHA-256 checks',
  insightFrames: '24 4K first-frame decodes to 32 px plus local EXIF GPS checks',
  faces: '8 sequential 4K photos through local YuNet, including model initialization',
  cutout: '4K photo to U2Netp soft mask, manual refinement and outlined transparent PNG',
  video: '10s 1080p30 H.264 + AAC to 720p H.264 CRF 23 + AAC'
}

export async function fixtures(dir,previewOnly=false) {
  const sharp = (await import('sharp')).default
  const lines = Array.from({ length: 400 }, (_, i) => '<circle cx="' + i * 1237 % 1920 +
    '" cy="' + i * 809 % 1080 + '" r="' + (8 + i % 38) + '" fill="hsl(' +
    i * 7 % 360 + ',60%,65%)" fill-opacity=".5"/>').join('')
  for (const scale of previewOnly?[2]:[2,4]) {
    const artwork = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + scale * 1920 +
      '" height="' + scale * 1080 + '" viewBox="0 0 1920 1080"><rect width="1920" height="1080" fill="#285962"/>' +
      lines + '</svg>')
    await sharp(artwork).jpeg({ quality: 96 }).toFile(join(dir, scale * 2 + 'k.jpg'))
    await promisify(execFile)(ffmpeg,['-nostdin','-loglevel','error','-i',join(dir,scale*2+'k.jpg'),
      '-frames:v','1','-pix_fmt','bgr24',join(dir,scale*2+'k.bmp')],{windowsHide:true})
  }
  if(previewOnly)return
  await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="3840" height="2160"><rect width="3840" height="2160" fill="#efddc3"/><circle cx="1920" cy="1080" r="890" fill="#b2544d"/><circle cx="1780" cy="810" r="330" fill="#e05645"/></svg>')).jpeg({quality:92}).toFile(join(dir,'subject.jpg'))
  await promisify(execFile)(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '10', '-threads', '4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', '-c:a', 'aac', join(dir, 'clip.mp4')
  ], { windowsHide: true })
}

async function scenario(name, dir, version) {
  const entry=version?join(dir,version,'dist','worker.mjs'):new URL('../dist/worker.mjs', import.meta.url)
  const digest=version?createHash('sha256'):null
  const worker = name === 'video'||name==='idle' ? null : fork(entry,[],{serialization:'advanced',windowsHide:true})
  if (worker) await once(worker, 'spawn')
  let id = 0
  async function run(type, data) {
    worker.send({ type, data, id: ++id })
    const [reply] = await once(worker, 'message')
    if (reply.error) throw new Error(reply.error)
    return reply.value
  }
  process.send({ready:true,pid:worker?.pid})
  await once(process, 'message')
  const started = performance.now()
  let outputBytes
  try {
    if (name === 'video') {
      outputBytes = await transcode({ filePath: join(dir, 'clip.mp4') }, { height: 720, crf: 23 },
        new AbortController().signal, async () => {}, ffmpeg)
    } else if (name === 'idle') {
      await sleep(2000)
    } else if (name === 'insightFrames') {
      const items=Array.from({length:24},(_,i)=>({file:{id:i+1,fileType:'image'},path:join(dir,'4k.jpg')}))
      const checked=await run('gps',items)
      if(checked.rows.length!==items.length)throw Error('Benchmark frame check failed')
    } else if (name === 'discovery'||name==='faces'||name==='similarityReview') {
      const items=Array.from({length:name==='faces'?8:24},(_,i)=>({id:i+1,path:join(dir,'4k.jpg')}))
      const kinds=name==='similarityReview'?['similar','duplicate','similar','duplicate']:name==='faces'?['faces']:['duplicate','similar']
      for(const kind of kinds){
        const rows=await run('scan',{items,kind})
        if(rows.some(r=>r.failed))throw Error('Benchmark scan failed')
      }
    } else if (name === 'cutout') {
      const path=join(dir,'subject.jpg')
      const auto=await run('segment',{path})
      const refined=await run('refine',{path,params:auto})
      const output=await run('render',{path,params:{...auto,...refined,cutout:true,outline:4},format:'png'})
      outputBytes=output.bytes
    } else if (name === 'analyze') {
      for (let i = 0; i < 16; i++) await run('analyze', { path: join(dir, '4k.jpg') })
    } else {
      const full = name === 'export8k'||name==='bmpExport'
      const path = join(dir, (full?'8k':'4k')+(name.startsWith('bmp')?'.bmp':'.jpg'))
      for (let i = 0; i < (name === 'continuous'||name==='bmpPreview' ? 12 : 1); i++) {
        const params = { preset: 'film', exposure: 0.4 - i * 0.08, sharpen: 20 }
        const image = await run(full ? 'render' : 'preview', { path, params, format: 'jpeg', quality: 92 })
        if(image.width!==(full?7680:1600)||image.height!==(full?4320:900))throw Error('Unexpected image size')
        outputBytes = image.buffer.byteLength
        digest?.update(image.buffer)
      }
    }
    process.send({ elapsedMs: Math.round(performance.now() - started), outputBytes,sha256:digest?.digest('hex') })
    await sleep(200)
  } finally {
    worker?.kill()
    process.disconnect()
  }
}

// Measure the isolated worker process from outside. Include just its own
// short-lived FFmpeg child (not unrelated videos running on the same machine).
const monitorScript = String.raw`
$ErrorActionPreference = 'Stop'
$node = [Diagnostics.Process]::GetProcessById([int]$env:MEOW_BENCH_TARGET)
$encoder = if ($env:MEOW_IMAGE_PID) { [Diagnostics.Process]::GetProcessById([int]$env:MEOW_IMAGE_PID) } else { $null }
$watch = [Diagnostics.Stopwatch]::StartNew()
$prevT = 0
$prevCPU = $node.TotalProcessorTime.TotalMilliseconds
if ($encoder) { $prevCPU += $encoder.TotalProcessorTime.TotalMilliseconds }
$encoderCPU = 0
$peakCPU = $peakRSS = $peakNode = $peakEncoder = $peakBmp = $samples = 0
$bmpCPU = @{}
Write-Output 'ready'
while (-not $node.HasExited) {
  try {
    $node.Refresh()
    $rss = $node.WorkingSet64
    $cpu = $node.TotalProcessorTime.TotalMilliseconds
    $peakNode = [Math]::Max([long]$peakNode,$node.PeakWorkingSet64)
    if ($env:MEOW_BENCH_VIDEO -eq '1' -or $env:MEOW_IMAGE_PID) {
      if ($null -eq $encoder) {
        $encoder = Get-Process -Name ffmpeg -ErrorAction SilentlyContinue |
          Where-Object { $_.Parent.Id -eq $node.Id } | Select-Object -First 1
      }
      if ($encoder -and -not $encoder.HasExited) {
        $encoder.Refresh()
        $encoderCPU = $encoder.TotalProcessorTime.TotalMilliseconds
        $peakEncoder = [Math]::Max([long]$peakEncoder,$encoder.PeakWorkingSet64)
        $rss += $encoder.WorkingSet64
        if ($env:MEOW_BENCH_BMP -eq '1') {
          foreach ($proc in (Get-Process -Name ffmpeg -ErrorAction SilentlyContinue)) {
            if ($proc.Parent.Id -ne $encoder.Id -or $proc.HasExited) { continue }
            try {
              $peakBmp = [Math]::Max([long]$peakBmp,$proc.PeakWorkingSet64)
              $rss += $proc.WorkingSet64
              $bmpCPU[$proc.Id] = $proc.TotalProcessorTime.TotalMilliseconds
            } catch [System.InvalidOperationException] { }
          }
          foreach ($amount in $bmpCPU.Values) { $cpu += $amount }
        }
      }
    }
    $peakRSS = [Math]::Max([long]$peakRSS,$rss)
    $now = $watch.Elapsed.TotalMilliseconds
    $cpu += $encoderCPU
    if ($now-$prevT -ge 80) {
      $peakCPU = [Math]::Max([double]$peakCPU,100*($cpu-$prevCPU)/($now-$prevT)/[Environment]::ProcessorCount)
      $prevCPU = $cpu
      $prevT = $now
      $samples++
    }
  } catch { if (-not $node.HasExited) { throw } }
  Start-Sleep -Milliseconds $(if ($env:MEOW_BENCH_BMP -eq '1') { 40 } else { 100 })
}
@{
  nodePeakMiB = [Math]::Round($peakNode/1MB,2)
  childPeakMiB = [Math]::Round($peakEncoder/1MB,2)
  bmpDecoderPeakMiB = [Math]::Round($peakBmp/1MB,2)
  peakMiB = [Math]::Round([Math]::Max([long]$peakRSS,[long]($peakEncoder+$peakNode+$peakBmp))/1MB,2)
  cpuPeakPercent = [Math]::Round($peakCPU,2)
  samples = $samples
} | ConvertTo-Json -Compress
`

export async function measure(name, dir, version='') {
  const child = fork(import.meta.filename, ['--scenario', name, dir,version], { windowsHide: true })
  const exit = once(child, 'exit')
  let monitor
  try {
    const [ready] = await Promise.race([once(child, 'message'), exit])
    if (!ready?.ready) throw new Error('Cannot start benchmark ' + name)
    monitor = spawn('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', monitorScript], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, MEOW_BENCH_TARGET: String(child.pid), MEOW_IMAGE_PID:String(ready.pid||''),
        MEOW_BENCH_VIDEO: name === 'video' ? '1' : '0', MEOW_BENCH_BMP: name.startsWith('bmp') ? '1' : '0' }
    })
    const closed = once(monitor, 'close')
    let output = ''
    monitor.stdout.on('data', chunk => { output += chunk })
    await Promise.race([once(monitor.stdout, 'data'), closed])
    if (!output.startsWith('ready')) throw new Error('PowerShell monitor failed to start')
    child.send('run')
    const [result] = await Promise.race([once(child, 'message'), exit])
    const [code] = await exit
    const [monitorCode] = await closed
    if (code || monitorCode || !result?.elapsedMs) throw new Error('Benchmark failed: ' + name)
    const metrics = JSON.parse(output.slice(5).trim())
    if (name !== 'idle' && !metrics.childPeakMiB) throw new Error('Compute process was not sampled')
    if (name.startsWith('bmp') && !metrics.bmpDecoderPeakMiB) throw new Error('BMP decoder was not sampled')
    return { scenario: cases[name], ...result, ...metrics }
  } finally {
    if (child.exitCode === null) child.kill()
    if (monitor && monitor.exitCode === null) monitor.kill()
  }
}

async function benchmark() {
  const dir = await mkdtemp(join(tmpdir(), 'meow-editor-bench-'))
  const report = {
    date: new Date().toISOString(), platform: process.platform + ' ' + process.arch,
    node: process.version, logicalProcessors: cpus().length,
    method: 'Isolated Node controller with the packaged image child or FFmpeg, including the worker BMP decoder. Synthetic local fixtures only. Excludes Electron, UI and host import. CPU sampled every ~100 ms as a share of all processors. Peak MiB sums observed process peak working sets, including the largest sampled BMP decoder (~40 ms polling). Peaks may occur at different times. Repeated tests reuse one input file. Only preview geometry is cached, each edited output is rendered and encoded.',
    results: {}
  }
  try {
    await fixtures(dir)
    for (const name of Object.keys(cases)) {
      report.results[name] = await measure(name, dir)
      console.log(name, report.results[name])
    }
    await mkdir(new URL('../reports/', import.meta.url), { recursive: true })
    await writeFile(new URL('../reports/benchmark.json', import.meta.url), JSON.stringify(report, null, 2) + '\n')
  } finally {
    for (const name of ['4k.jpg', '8k.jpg', '4k.bmp', '8k.bmp', 'clip.mp4','subject.jpg']) {
      await unlink(join(dir, name)).catch(err => { if (err.code !== 'ENOENT') throw err })
    }
    await rmdir(dir)
  }
}

if (process.argv[2] === '--scenario') await scenario(process.argv[3], process.argv[4],process.argv[5])
else if(import.meta.main)await benchmark()
