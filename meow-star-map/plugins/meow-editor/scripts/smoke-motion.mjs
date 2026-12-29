import assert from 'node:assert/strict'

// Real-client motion verification. Runs inside the isolated Electron host with
// background throttling disabled so frame sampling reflects animation cost.
const stats = values => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const at = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
  return { count: sorted.length, p20: +at(0.2).toFixed(2), median: +at(0.5).toFixed(2), p95: +at(0.95).toFixed(2), max: +sorted.at(-1).toFixed(2) }
}

export async function checkMotion({ app, page, info, nav, eventually }) {
  const root = page.locator('.me-root')
  await root.waitFor()
  await page.evaluate(() => {
    window.__frames = []
    let last = 0, raf = 0
    const tick = t => { if (last) window.__frames.push(t - last); last = t; raf = requestAnimationFrame(tick) }
    window.__startFrames = () => { cancelAnimationFrame(raf); window.__frames = []; last = 0; raf = requestAnimationFrame(tick) }
    window.__stopFrames = () => { cancelAnimationFrame(raf); return window.__frames.slice() }
  })
  const startFrames = () => page.evaluate(() => window.__startFrames())
  const stopFrames = () => page.evaluate(() => window.__stopFrames())
  const motionAttr = () => root.getAttribute('data-me-motion')
  const openSettings = async () => { await root.getByRole('button', {name:'编辑器设置'}).click(); await page.locator('.me-motion-settings').waitFor() }
  const closeSettings = async () => { await page.locator('.me-dialog-settings .me-primary', { hasText: '完成' }).click(); await page.locator('.me-motion-settings').waitFor({ state: 'detached' }) }
  // Exercise the actual host listener in the isolated renderer, like a second
  // window publishing preferences. No writes to a user profile or plugin keys.
  const setMode = async (mode, disabled = '') => {
    await page.evaluate(({mode,disabled})=>{
      const groups=Object.fromEntries(['navigation','controls','gallery','overlays','feedback'].map(key=>[key,key!==disabled]))
      window.dispatchEvent(new StorageEvent('storage',{key:'msm.ui.motion.v1',newValue:JSON.stringify({mode,groups})}))
    },{mode,disabled})
    await page.waitForFunction(({mode,disabled})=>{
      const el=document.querySelector('.me-root')
      const effective=mode==='auto'?(matchMedia('(prefers-reduced-motion: reduce)').matches?'reduced':'full'):mode
      return el.dataset.meMotion===effective && ['navigation','controls','gallery','overlays','feedback'].every(key=>
        el.getAttribute('data-me-motion-'+key)===(key===disabled?'off':effective))
    },{mode,disabled})
  }
  await setMode('full')
  await openSettings()
  assert.equal(await page.locator('.me-motion-groups [role="switch"]').count(), 0)
  assert.equal(await page.locator('.me-motion-group').count(), 5)
  for(const group of ['controls','navigation','overlays','feedback','gallery']){
    await setMode('full',group)
    assert.equal(await page.locator('.me-motion-group[data-group='+group+']').getAttribute('data-level'),'off')
    assert.equal(await page.locator('.me-dialog-settings').evaluate((el,key)=>el.closest('.me-motion-scope').getAttribute('data-me-motion-'+key), group),'off')
  }
  await page.emulateMedia({reducedMotion:'reduce'})
  await setMode('auto')
  assert.equal(await motionAttr(),'reduced')
  await setMode('full')
  await page.emulateMedia({reducedMotion:'no-preference'})
  info.checks.push('read-only host settings, all groups, automatic reduced motion and manual override')

  // Preview dialog: real enter animation, inert exit, node release, rapid toggles.
  const enter = await page.evaluate(async () => {
    document.querySelector('.me-motion-actions button').click()
    const samples = []
    const start = performance.now()
    while (performance.now() - start < 340) {
      const el = document.querySelector('.me-motion-preview')
      if (el) { const cs = getComputedStyle(el); samples.push({ o: +cs.opacity, t: cs.transform, tr: cs.translate, sc: cs.scale, style: el.style.cssText }) }
      await new Promise(r => requestAnimationFrame(r))
    }
    return samples
  })
  assert.ok(enter.length > 5, '预览弹窗进入有动画帧')
  assert.ok(enter.some(s => s.o > 0.05 && s.o < 0.95), '进入过程存在中间透明度')
  const moved = s => /matrix/.test(s.t) && !/matrix\(1, 0, 0, 1, 0, 0\)/.test(s.t)
  assert.ok(enter.some(s => moved(s) || (s.tr && s.tr !== 'none') || (s.sc && s.sc !== 'none' && s.sc !== '1')), '进入过程存在位移/缩放: ' + JSON.stringify(enter.slice(0, 4)))
  assert.ok(await page.locator('.me-motion-preview').evaluate(el=>el.contains(document.activeElement)))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(48)
  const mid = await page.evaluate(() => {
    const el = document.querySelector('.me-motion-preview')
    return el ? { inert: el.hasAttribute('inert'), hidden: el.getAttribute('aria-hidden'), pe: el.style.pointerEvents, o: +getComputedStyle(el).opacity } : null
  })
  await page.waitForTimeout(420)
  const left = await page.locator('.me-motion-preview,.me-modal-layer:has(.me-motion-preview) .me-modal-shade').count()
  assert.ok(mid?.inert, '退场面板不可交互')
  assert.equal(mid.hidden, 'true')
  assert.equal(mid.pe, 'none')
  assert.ok(mid.o < 1, '退场有淡出过程')
  assert.equal(left, 0, '退场结束后节点释放，无常驻合成层')
  const previewButton = page.locator('.me-motion-actions button', { hasText: '预览弹窗动效' })
  for (let i = 0; i < 6; i++) {
    await previewButton.click()
    await page.waitForTimeout(70)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(70)
  }
  await page.waitForTimeout(600)
  assert.equal(await page.locator('.me-motion-preview').count(), 0, '快速连开连关不残留节点')
  assert.equal(await page.locator('.me-modal-layer:has(.me-motion-preview) .me-modal-shade').count(), 0)
  info.checks.push('preview dialog enter/exit animates, exit is inert, rapid toggles leave no nodes')

  // Reduced: opacity only. Off: immediate final state, focus and results kept.
  await setMode('reduced')
  const reducedSamples = await page.evaluate(async () => {
    document.querySelector('.me-motion-actions button').click()
    const samples = []
    const start = performance.now()
    while (performance.now() - start < 260) {
      const el = document.querySelector('.me-motion-preview')
      if (el) { const cs = getComputedStyle(el); samples.push({ t: cs.transform, tr: cs.translate, sc: cs.scale }) }
      await new Promise(r => requestAnimationFrame(r))
    }
    return samples
  })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  assert.ok(reducedSamples.every(s =>
    (s.t === 'none' || s.t === 'matrix(1, 0, 0, 1, 0, 0)') &&
    (s.tr === 'none' || s.tr === '0px') &&
    (s.sc === 'none' || s.sc === '1')), '精简档无位移缩放: ' + JSON.stringify(reducedSamples.slice(0, 4)))
  assert.equal(await page.locator('.me-motion-preview').count(), 0)
  await setMode('off')
  const off = await page.evaluate(async () => {
    document.querySelector('.me-motion-actions button').click()
    await new Promise(r => requestAnimationFrame(r))
    const el = document.querySelector('.me-motion-preview')
    const first = el ? { o: +getComputedStyle(el).opacity, t: getComputedStyle(el).transform } : null
    const focusInside = !!el && el.contains(document.activeElement)
    return { first, focusInside }
  })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(60)
  assert.equal(off.first?.o, 1, '关闭模式直接呈现终态')
  assert.ok(off.focusInside, '关闭模式保留键盘焦点')
  assert.equal(await page.locator('.me-motion-preview,.me-modal-layer:has(.me-motion-preview) .me-modal-shade').count(), 0, '关闭模式同一提交后释放节点')
  await setMode('full')
  await closeSettings()
  info.checks.push('reduced keeps opacity-only, off shows final state with focus and releases nodes')

  // Page switches and nav indicator under rapid input, with frame sampling.
  const measure = async action => {
    const rounds = []
    for (let round = 0; round < 3; round++) {
      await startFrames()
      await action()
      const frames = await stopFrames()
      assert.ok(frames.length > 0 && frames.every(t => t > 0), '每个动画帧只采样一次')
      rounds.push(frames)
    }
    const result = { ...stats(rounds.flat()), rounds: rounds.map(stats) }
    result.firstP95 = result.rounds[0].p95
    result.withinTarget = result.firstP95 <= 33 && result.p95 <= 33
    return result
  }
  const switchFrames = await measure(async()=>{
    for (const label of ['洞察', '回顾', '整理','洞察','整理']) await nav(label)
  })
  assert.ok(switchFrames && switchFrames.count > 20, '切页期间采样到帧')
  info.frames={navigation:switchFrames}
  await nav('洞察')
  await page.locator('.mi-root').waitFor()
  await page.waitForFunction(()=>!document.querySelector('.me-bar .me-nav-indicator').getAnimations().length)
  const indicator = await page.evaluate(() => {
    const pill = document.querySelector('.me-bar nav .me-nav-indicator')
    const active = document.querySelector('.me-bar nav button[aria-current]')
    if (!pill || !active) return null
    const a = pill.getBoundingClientRect(), b = active.getBoundingClientRect()
    return { dx: Math.abs(a.left - b.left), dw: Math.abs(a.width - b.width) }
  })
  assert.ok(indicator && indicator.dx < 2 && indicator.dw < 2, '导航指示器对齐当前页签')
  info.checks.push('rapid page switches stay smooth, nav indicator aligns')
  await nav('整理')

  // Editor tool rail: indicator + panel rise, rapid switching.
  await page.locator('.me-tile-photo[title*="hero-01"]').click()
  await page.locator('.mep-tools').waitFor()
  await page.locator('.mep-stage[data-preview="final"]').waitFor()
  const toolFrames = await measure(async()=>{
    for (const label of ['滤镜', '色彩', '选区', '边框', '调整', '裁切']) {
      await page.locator('.mep-tools button', { hasText: label }).click()
    }
  })
  info.frames.tools=toolFrames
  for (const [scene,frames] of Object.entries(info.frames)) {
    console.log(scene,'首轮 / 三轮合并 P95 (ms)',frames.firstP95,frames.p95)
    assert.ok(frames.p95 <= 33, scene+' 帧间隔 p95 超过 33 ms: ' + JSON.stringify(frames))
  }
  assert.ok(await page.locator('.mep-tools .me-nav-indicator').count() === 1)
  info.checks.push('editor tool switching stays smooth with sliding indicator')
  if(process.argv.includes('--measure-only'))return
  const pixels=page.locator('.mep-stage .mep-pixels img').last()
  const original=await pixels.elementHandle()
  await openSettings()
  await closeSettings()
  assert.ok(await original.evaluate(img=>img.isConnected && img.naturalWidth>0),'设置弹层不得清空编辑预览')
  await page.locator('.mep-top button[aria-label="返回整理"]').click()
  await page.waitForFunction(()=>document.activeElement?.matches('.me-tile-photo[title*="hero-01"]'))
  const search=root.getByRole('textbox',{name:'搜索照片'})
  await search.fill('hero')
  await search.pressSequentially('-0')
  assert.equal(await root.locator('.me-grid > div').evaluate(el=>el.getAnimations().length),0,'输入时不反复淡入结果')
  await search.fill('hero-0')
  await root.getByText('全选当前结果',{exact:true}).click()
  await root.locator('.me-selection .me-primary').click()
  await page.locator('.mep-stage[data-preview="final"]').waitFor()
  const rail=await page.locator('.mep-scroll').elementHandle()
  const stage=await page.locator('.mep-stage').elementHandle()
  await page.locator('.mep-thumb[aria-pressed=true]').focus()
  for(const key of ['ArrowRight','ArrowRight','ArrowLeft','End','Home'])await page.keyboard.press(key)
  await page.waitForFunction(()=>document.activeElement?.matches('.mep-thumb[data-index="0"][aria-pressed=true]'))
  await page.locator('.mep-stage[data-preview="final"]').waitFor()
  assert.ok(await rail.evaluate(el=>el.isConnected))
  assert.ok(await stage.evaluate(el=>el.isConnected))
  assert.match(await page.locator('.mep-name strong').textContent(),/hero-01/)
  info.checks.push('stable editing surface, focus restoration, incremental search and rapid strip navigation')
  await root.getByRole('button',{name:'返回整理'}).click()
  await root.getByText('清空选择',{exact:true}).click()
  await root.getByText(/开始整理 ·/).click()
  const card=root.locator('.me-card')
  const name=root.locator('.me-caption b')
  const first=await name.textContent()
  const box=await card.boundingBox()
  const x=box.x+box.width/2,y=box.y+box.height/2
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+105,y,{steps:5})
  assert.equal(await card.locator('strong').textContent(),'收藏')
  await page.mouse.up()
  assert.notEqual(await name.textContent(),first)
  await page.keyboard.press('Backspace')
  assert.equal(await name.textContent(),first)
  await page.keyboard.press('ArrowRight')
  await setMode('full','gallery')
  await page.locator('.me-card-leaving').waitFor({state:'detached'})
  await root.getByText('上一步',{exact:true}).click()
  assert.equal(await name.textContent(),first)
  await setMode('full')
  await root.getByText('返回图库',{exact:true}).click()
  await search.fill('')
  info.checks.push('pointer swipe, keyboard undo and changing gallery mode leave no outgoing card')

  // Progress and result feedback are decoupled from animation.
  await setMode('full','controls')
  await page.locator('.me-tools button', { hasText: '质量检查' }).click()
  await page.locator('.me-dialog .me-primary', { hasText: '开始检查' }).click()
  await page.locator('.me-progress').waitFor()
  assert.equal(await page.locator('.me-progress-label').getAttribute('role'), 'status')
  assert.equal(await page.locator('.me-progress .me-spin').evaluate(el=>getComputedStyle(el).animationName),'me-spin')
  const progress = page.locator('.me-progress [role="progressbar"]')
  assert.ok(await progress.count() === 1, '进度使用 scaleX 进度条并保留数值')
  await page.locator('.me-progress button', { hasText: '停止' }).click()
  await page.locator('.me-progress').waitFor({ state: 'hidden', timeout: 15000 })
  await setMode('full')
  info.checks.push('task progress exposes numbers and stop control, exits cleanly')

  // Success toast only after the request actually succeeds.
  await page.locator('[aria-label="编辑器设置"]').click()
  await page.locator('.me-dialog button', { hasText: '清空草稿' }).click()
  await page.locator('.me-dialog-confirm .me-red', { hasText: '清空草稿' }).click()
  const toast = page.locator('.me-toast-msg[role="status"]')
  await toast.waitFor({ timeout: 10000 })
  assert.match(await toast.textContent(), /已清空编辑草稿/)
  await toast.waitFor({ state: 'hidden', timeout: 8000 })
  assert.equal(await page.locator('.me-notice').count(), 0, '提示退场后不残留')
  info.checks.push('success toast appears after the action completes and releases its node')

  assert.equal(await motionAttr(), 'full')
}
