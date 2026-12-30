// Exercise the actual Insights/Memories UI in a fresh offline browser context.
// The fixture is bundled in memory; no host installation or real files required.
import assert from 'node:assert/strict'
import { browserPath } from './browser-path.mjs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../', import.meta.url))
const fixture = `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  createFallbackMotionApi, MotionProvider, useMotion, useModalOcclusion, useMotionRoot,
  motionAttributes, activity, budgetGate, MotionPresence, DialogLayer
} from './src/ui/motion/index.js'
import { Insights, Memories } from './src/ui/Insights.jsx'
import { insightKey } from './src/ui/api.js'
import './src/ui/style.css'

const files = Array.from({length:40}, (_, i) => ({
  id:i+1, fileType:'image', fileName:'img'+(i+1), isFavorite:true,
  createdAt:'2025-10-09T12:00:00', width:800, height:600
}))
const ids = files.map(f => f.id)
const data = {
  libraryKey:insightKey(files), images:40, videos:0, favorites:40, generatedAt:Date.now(),
  months:[['2025-10',22],['2026-06',18]],
  days:[['2025-10-09',22,ids.slice(0,22)],['2026-06-02',18,ids.slice(22)]],
  places:[{key:'gps:test', name:'示例地点', count:40, ids}],
  earth:[[0,0,40,'示例地点',1]], gpsShots:40, worlds:[],
  focal:[['5mm',22],['8mm',18]], apertures:[], devices:[], weather:[], outfits:[],
  gameShots:0, exifShots:40, tags:[['red',6],['blue',2]], missing:0, decodeFailed:0
}
const image = file => 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">' +
  '<rect fill="hsl(' + file.id*70 + ' 65% 50%)" width="800" height="600"/></svg>'
)
const motion = createFallbackMotionApi()
motion.setPreferences({mode:'full'})
const test = window.fixture = { motion, activity, budgetGate, messages:[], stamps:[] }
const decode = HTMLImageElement.prototype.decode
const blocked = Promise.withResolvers()
test.release = blocked.resolve
HTMLImageElement.prototype.decode = async function() {
  await decode.call(this)
  if (this.src.endsWith('#original-1')) await blocked.promise
}
const api = {
  insights:async () => data, thumb:image, photo:file=>image(file)+'#original-'+file.id,
  storage:{
    get:async () => test.stamps,
    async set(key, value) {
      if (test.failSave) throw Error('模拟写入失败')
      test.stamps = value
    }
  },
  toast:text => test.messages.push(text),
  palette:async () => ['#289','#abc','#fff'],
  foreground:async cb => cb(new AbortController().signal, () => {})
}
function Screen() {
  const [memory, update] = useState(true)
  const [extra, show] = useState(false)
  test.show = show
  test.memory = update
  const visible = !useModalOcclusion()
  const View = memory ? Memories : Insights
  return <div ref={useMotionRoot()} className="me-root" {...motionAttributes(useMotion())}>
    <View api={api} files={files} visible={visible} active onEdit={()=>{}} />
    <MotionPresence>
      {extra && <DialogLayer key="extra" label="上层对话框" onDismiss={()=>show(false)}>
        <button>关闭</button>
      </DialogLayer>}
    </MotionPresence>
  </div>
}
createRoot(document.getElementById('app')).render(
  <MotionProvider ctx={{ui:{motion}}}><Screen/></MotionProvider>
)
`

const { outputFiles } = await build({
  stdin: { contents: fixture, resolveDir: root, loader: 'jsx' },
  write: false, bundle: true, minify: true, jsx: 'automatic', format: 'iife',
  outfile: 'smoke-insights.js', define: { 'process.env.NODE_ENV': '"production"' }
})

const browser = await chromium.launch({ executablePath: browserPath(), headless: true })
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 790 }, offline: true, serviceWorkers: 'block'
  })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route(/^https?:/, route => {
    errors.push('意外的网络请求 ' + route.request().url())
    return route.abort()
  })
  page.setDefaultTimeout(6000)
  await page.setContent('<style>html,body,#app{height:100%;margin:0}</style><div id="app"></div>')
  await page.addStyleTag({ content: outputFiles.find(o => o.path.endsWith('.css')).text })
  await page.addScriptTag({ content: outputFiles.find(o => o.path.endsWith('.js')).text })

  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const photo = n => page.locator('.mi-story-foot strong').filter({ hasText: new RegExp('^img' + n + '$') })
  const settle = () => page.waitForFunction(() =>
    window.fixture.activity.count === 0 && window.fixture.budgetGate.active === 0 &&
    !document.getAnimations().some(a => a.playState === 'running'))
  const mode = async value => {
    await page.evaluate(mode => window.fixture.motion.setPreferences({mode}), value)
    await page.locator('[data-me-motion="' + value + '"].me-root').waitFor()
  }

  await photo(1).waitFor()
  await page.locator('.mi-haze > *').waitFor()
  const backdrop=await page.locator('.mi-haze').evaluate(el=>({
    filter:getComputedStyle(el).filter,edge:Math.max(el.firstChild.width,el.firstChild.height)
  }))
  assert.ok(backdrop.filter==='none'&&backdrop.edge<=128,'回顾背景一次缩小并虚化 '+JSON.stringify(backdrop))
  await settle()
  const selected = page.locator('.mi-slide[aria-current="true"] img')
  assert.equal(await selected.count(),1,'原图解码前使用本张预览')
  assert.ok(await selected.evaluate(img=>img.naturalWidth>0&&!img.src.includes('#original-')))
  await click('下一张')
  await photo(2).waitFor()
  await page.evaluate(()=>window.fixture.release())
  await page.waitForFunction(()=>document.querySelector('.mi-slide[aria-current="true"] img')?.src.endsWith('#original-2'))
  await settle()
  assert.equal(await page.locator('.mi-haze > *').last().getAttribute('data-media-id'),'2')
  await click('上一张')
  await photo(1).waitFor()
  await settle()
  const inline = await page.locator('.mi-story').boundingBox()
  assert.equal(await page.locator('.mi-slide').count(), 36)
  await click('沉浸回顾')
  await settle()
  const expanded = await page.locator('.mi-expanded').boundingBox()
  assert.ok(expanded.height > inline.height && expanded.width > inline.width)
  await page.keyboard.press('Escape')
  await settle()
  assert.equal(await page.locator('.mi-expanded').count(), 0)
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '沉浸回顾')

  await click('上一张')
  await photo(40).waitFor()
  await click('下一张')
  await photo(1).waitFor()
  await page.evaluate(() => {
    for (let i = 0; i < 35; i++) document.querySelector('.mi-next').click()
  })
  await photo(36).waitFor()
  await click('下一张')
  await photo(37).waitFor()
  assert.equal(await page.locator('.mi-slide').count(), 4)
  await mode('reduced')
  await click('下一张')
  await photo(38).waitFor()
  assert.ok(await button('自动播放').isDisabled())
  await mode('off')
  const box = await page.locator('.mi-viewport').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2)
  await page.mouse.up()
  await photo(39).waitFor()
  await settle()
  assert.ok(await page.locator('.mi-slide img').count() <= 3)
  assert.equal(await page.locator('.mi-haze > *').count(), 1)
  console.log('回顾通过，覆盖沉浸恢复、首尾、跨批次、精简与关闭模式手势')

  await mode('full')
  await click('地点集邮')
  await page.evaluate(() => { window.fixture.failSave = true })
  await click('盖章收集')
  await page.waitForFunction(() => window.fixture.messages.includes('模拟写入失败'))
  assert.equal(await page.locator('.mi-seal').getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('.mi-pulse').count(), 0)
  await page.evaluate(() => { window.fixture.failSave = false })
  await click('盖章收集')
  await button('取消盖章').waitFor()
  assert.deepEqual(await page.evaluate(() => window.fixture.stamps), ['gps:test'])
  assert.equal(await page.locator('.mi-meter [role=progressbar]').getAttribute('aria-valuenow'), '1')
  await mode('off')
  await page.locator('.mi-pulse').waitFor({ state:'detached' })
  await mode('full')
  assert.equal(await page.locator('.mi-pulse').count(), 0)
  await click('取消盖章')
  await button('盖章收集').waitFor()
  assert.deepEqual(await page.evaluate(() => window.fixture.stamps), [])

  await click('回顾 示例地点')
  await click('自动播放')
  await button('暂停').waitFor()
  await photo(2).waitFor({ timeout: 9000 })
  await page.evaluate(() => window.fixture.show(true))
  await page.getByRole('dialog', { name:'上层对话框' }).waitFor()
  await button('自动播放').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name:'上层对话框' }).waitFor({ state:'detached' })
  await click('关闭回顾')
  await page.locator('.me-dialog-story').waitFor({ state:'detached' })
  await settle()
  console.log('集邮通过，覆盖保存失败、盖章与撤销、顶层回顾播放以及遮挡停播')

  await page.setViewportSize({width:1200,height:335})
  await page.evaluate(() => window.fixture.memory(false))
  await page.locator('.mi-chart canvas').first().waitFor()
  assert.equal(await page.locator('.mi-calendar canvas').count(),0,'屏幕外日历不抢占首次绘制')
  await page.locator('.mi-calendar').scrollIntoViewIfNeeded()
  await page.locator('.mi-calendar canvas').first().waitFor()
  await page.setViewportSize({width:1200,height:790})
  await page.locator('.mi-wrap').evaluate(el=>{el.scrollTop=0})
  for (const name of ['年度','月度']) {
    await click(name)
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true')
    await settle()
  }
  await click('提取色调')
  await page.waitForFunction(() => document.querySelectorAll('.mi-tone-grid button').length === 12)
  await click('拍摄足迹')
  await settle()
  const globe = page.locator('.mi-globe canvas')
  const webgl = await globe.isVisible()
  if (webgl) {
    await globe.press('ArrowRight')
    await globe.press('ArrowLeft')
    await settle()
    await globe.click()
  } else {
    await page.locator('.mi-rank button').first().click()
  }
  await photo(1).waitFor()
  await click('关闭回顾')
  await click('热力')
  await page.locator('[aria-label="实拍经纬度热力"] canvas').first().waitFor()
  await settle()
  // Exercise the CPU-only fallback in this disposable page even on a GPU host.
  await page.evaluate(() => {
    const context = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      return type.startsWith('webgl') ? null : context.call(this, type, options)
    }
  })
  await click('地球')
  await page.getByText('当前设备不支持 WebGL', { exact: false }).waitFor()
  await page.locator('[aria-label="实拍经纬度热力"] canvas').first().waitFor()
  await page.locator('.mi-rank button').first().click()
  await photo(1).waitFor()
  await click('关闭回顾')
  await page.locator('.me-dialog-story').waitFor({state:'detached'})
  await settle()
  assert.deepEqual(errors, [])
  console.log('洞察通过，覆盖趋势、色调、' + (webgl ? '地球旋转与点选、' : '') + '热力图和无 WebGL 回退，动画资源均已释放')
} finally {
  await browser.close()
}
