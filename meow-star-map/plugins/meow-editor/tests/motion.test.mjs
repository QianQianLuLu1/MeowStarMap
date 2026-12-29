import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  BASE_DURATIONS, DEFAULT_TOKENS, GROUPS, buildTokens, normalizeDurations,
  surfaceSpec, preloadRange
} from '../src/ui/motion/tokens.js'
import {snapshotFromMotion, sameMotionSnapshot, getMotionSource, createFallbackMotionApi} from '../src/ui/motion/settings.js'
import {
  percentile20, slowSample, createPressureModel, minimumHardwarePressure,
  createActivity, createBudgetGate
} from '../src/ui/motion/pressure.js'
import {
  enterTransition, planNavIndicator, navIndicatorPeak, snapNavIndicator, parseTranslateScale
} from '../src/ui/motion/transition.js'
import {undoRoundReceipt, dragDirection} from '../src/ui/organize.js'

const ALL_ON = {controls: true, navigation: true, overlays: true, feedback: true, gallery: true}

function fakeMotionBridge(initial, durations) {
  const listeners = new Set()
  let state = {mode: 'auto', effective: 'full', reason: '', groups: {...ALL_ON}, ...initial}
  let subCount = 0, totalSubscribes = 0
  const api = {
    durations: durations || {...BASE_DURATIONS},
    get() {
      const s = state
      return {
        mode: s.mode, effective: s.effective, reason: s.reason, groups: {...s.groups},
        level: (g) => (s.groups[g] === false ? 'off' : s.effective)
      }
    },
    subscribe(fn) {
      listeners.add(fn); subCount++; totalSubscribes++
      return () => { if (listeners.delete(fn)) subCount-- }
    }
  }
  return {
    api,
    get subCount() { return subCount },
    get totalSubscribes() { return totalSubscribes },
    emit(patch) {
      state = {...state, ...patch, groups: {...state.groups, ...(patch.groups || {})}}
      for (const fn of [...listeners]) fn()
    }
  }
}

// ---------- Tokens & scene presets ----------

test('标准基础时长与派生场景令牌符合 UI-MOTION 规范', () => {
  assert.deepEqual({...BASE_DURATIONS}, {
    press: 80, quick: 120, release: 180, switch: 200, nav: 250, panel: 240, exit: 150, load: 180
  })
  const panel = surfaceSpec('panel')
  assert.deepEqual(panel.hidden, {opacity: 0, x: 0, y: 8, scale: 0.96})
  assert.equal(panel.enterMs, 240)
  assert.equal(panel.bounce, 0.16)
  assert.equal(panel.spatial, true)
  assert.equal(DEFAULT_TOKENS.ms.exit, 150)
  assert.equal(DEFAULT_TOKENS.ms.reduced, 100)

  const menuBelow = surfaceSpec('menu', 'below')
  assert.equal(menuBelow.enterMs, 180)
  assert.equal(menuBelow.hidden.scale, 0.985)
  assert.equal(menuBelow.hidden.y, -5)
  assert.equal(menuBelow.origin, 'center top')
  const menuAbove = surfaceSpec('menu', 'above')
  assert.equal(menuAbove.hidden.y, 5, '向上展开时面板从贴近触发按钮下方回到原位')
  assert.equal(menuAbove.origin, 'center bottom')

  assert.equal(surfaceSpec('toast').enterMs, 180)
  assert.equal(surfaceSpec('fade').enterMs, 180)
  assert.equal(surfaceSpec('fade').spatial, false)
  assert.equal(surfaceSpec('shade').enterMs, 240)
  assert.equal(surfaceSpec('rise').enterMs, 200)
})

test('令牌读取 ctx.ui.motion.durations 并过滤非法值', () => {
  const custom = normalizeDurations({panel: 300, exit: 200, switch: 'bad', press: -5})
  assert.equal(custom.panel, 300)
  assert.equal(custom.exit, 200)
  assert.equal(custom.switch, 200)
  assert.equal(custom.press, 80)
  const tokens = buildTokens(custom)
  assert.equal(surfaceSpec('panel', 'below', tokens).enterMs, 300)
  assert.equal(surfaceSpec('panel', 'below', tokens).hidden.y, 8)
  assert.equal(tokens.ms.page, 200)
})

test('虚拟化预载范围按 gallery 档位与压力预算收缩', () => {
  assert.ok(preloadRange('full', 0, 800).px >= 480)
  assert.equal(preloadRange('full', 1, 800).px, Math.max(240, 400))
  assert.equal(preloadRange('full', 2, 800).px, Math.max(150, 240))
  assert.equal(preloadRange('reduced', 0, 800).px, Math.max(150, 240))
  assert.equal(preloadRange('off', 0, 800).maxScreens, 1)
  assert.ok(preloadRange('full', 0, 800).maxScreens > preloadRange('off', 0, 800).maxScreens)
})

// ---------- Host-only preference bridge ----------

test('宿主只读快照逐组给出 level(group)，宿主 auto 与手动 full 语义不被插件篡改', () => {
  // Manual full with system reduced media matches=true must still report full.
  const media = {matches: true}
  const manualFull = fakeMotionBridge({mode: 'full', effective: 'full', reason: ''})
  const s1 = snapshotFromMotion(manualFull.api, media)
  assert.equal(s1.mode, 'full')
  assert.equal(s1.effective, 'full')
  for (const g of GROUPS) assert.equal(s1.levels[g], 'full', '手动完整不能因插件再次查系统 PRM 而变精简')

  // Auto resolved by host to reduced -> plugin follows host's resolved state.
  const autoReduced = fakeMotionBridge({mode: 'auto', effective: 'reduced', reason: '系统已开启减少动态效果', groups: {...ALL_ON, gallery: false}})
  const s2 = snapshotFromMotion(autoReduced.api)
  assert.equal(s2.effective, 'reduced')
  assert.equal(s2.reason, '系统已开启减少动态效果')
  assert.equal(s2.levels.controls, 'reduced')
  assert.equal(s2.levels.gallery, 'off', '分组开关关闭时即使 effective 非 off 该组也为 off')

  const hostOff = fakeMotionBridge({mode: 'off', effective: 'off'})
  const s3 = snapshotFromMotion(hostOff.api)
  for (const g of GROUPS) assert.equal(s3.levels[g], 'off')

  const groupFull = fakeMotionBridge({mode: 'full', effective: 'full', groups: {...ALL_ON, overlays: false, controls: false}})
  const s4 = snapshotFromMotion(groupFull.api)
  assert.equal(s4.effective, 'full')
  assert.equal(s4.levels.overlays, 'off')
  assert.equal(s4.levels.controls, 'off')
  assert.equal(s4.levels.feedback, 'full')
})

test('偏好 store 共享单一宿主订阅、快照稳定去重、监听器异常隔离、取消订阅彻底', () => {
  const host = fakeMotionBridge({mode: 'full', effective: 'full'})
  const source = getMotionSource(host.api)
  let n1 = 0, n2 = 0
  const un1 = source.subscribe(() => { n1++; throw Error('bad listener') })
  const un2 = source.subscribe(() => { n2++ })
  assert.equal(host.subCount, 1, '同一 host 桥多个 Provider 只注册一次宿主订阅')
  const snapA = source.getSnapshot()
  assert.equal(source.getSnapshot(), snapA, '无变化时 getSnapshot 引用稳定')

  assert.doesNotThrow(() => host.emit({reason: ''}), '宿主 publish 循环不会收到插件监听器抛出的异常')
  assert.equal(n1, 0)
  assert.equal(n2, 0, '同值快照去重不触发无意义通知')

  host.emit({effective: 'reduced', mode: 'reduced'})
  assert.equal(n1, 1)
  assert.equal(n2, 1)
  assert.equal(source.getSnapshot().effective, 'reduced')
  assert.notEqual(source.getSnapshot(), snapA)
  assert.doesNotThrow(() => host.emit({mode: 'full', effective: 'full'}), '监听器抛错被 store 隔离，不会抛回宿主 publish')
  assert.equal(n2, 2, '一个监听器抛错不阻断后续监听器')

  un1()
  assert.equal(host.subCount, 1)
  un2()
  assert.equal(host.subCount, 0, '最后一个订阅者卸载后取消宿主订阅')
  const before = n2
  host.emit({mode: 'off', effective: 'off'})
  assert.equal(n2, before, '取消订阅后不再收到通知')
  const un3 = source.subscribe(() => {})
  assert.equal(source.getSnapshot().effective, 'off', '重新打开时读取离开期间变更的偏好')
  un3()
})

test('无宿主桥回退模式：只有 auto 跟随系统 PRM，手动档位忽略 PRM，且取消后移除媒体监听', () => {
  const listeners = new Set()
  const media = {
    matches: false,
    addEventListener(_, fn) { listeners.add(fn) },
    removeEventListener(_, fn) { listeners.delete(fn) },
    set(v) { this.matches = v; for (const fn of [...listeners]) fn({matches: v}) }
  }
  const bridge = createFallbackMotionApi(media)
  assert.equal(listeners.size, 0, '无订阅者不挂常驻媒体监听')
  const unsub = bridge.subscribe(() => {})
  assert.equal(listeners.size, 1, '首个订阅者挂载时接上媒体监听')
  assert.equal(bridge.get().effective, 'full')
  media.set(true)
  assert.equal(bridge.get().effective, 'reduced')
  assert.equal(bridge.get().reason, '系统已开启减少动态效果')
  bridge.setPreferences({mode: 'full'})
  media.set(false)
  assert.equal(bridge.get().effective, 'full')
  bridge.setPreferences({mode: 'auto'})
  assert.equal(bridge.get().effective, 'full')
  media.set(true)
  assert.equal(bridge.get().effective, 'reduced')
  bridge.setPreferences({mode: 'off', groups: {...ALL_ON, controls: false}})
  assert.equal(bridge.get().level('controls'), 'off')
  assert.equal(bridge.get().level('gallery'), 'off')
  unsub()
  assert.equal(listeners.size, 0, '最后一个订阅取消后清理媒体监听')
})

test('快照比较函数覆盖五个分组与 durations', () => {
  const host = fakeMotionBridge({mode: 'full', effective: 'full'})
  const a = snapshotFromMotion(host.api)
  const b = snapshotFromMotion(host.api)
  assert.equal(sameMotionSnapshot(a, b), true)
  assert.notEqual(a.groups, b.groups, 'groups 是拷贝不共享引用')
  assert.notEqual(a.levels, b.levels)
  a.levels.gallery = 'off'
  assert.equal(snapshotFromMotion(host.api).levels.gallery, 'full')
})

// ---------- Pressure model & concurrency budgets ----------

test('压力模型严格复刻宿主窗口、p20、慢帧比例与 3 秒冷却规则', () => {
  assert.ok(Math.abs(percentile20([1, 2, 3, 4, 5]) - 1000 / 240) < 1e-9)
  assert.ok(Math.abs(percentile20([100, 200, 300, 400]) - 1000 / 60) < 1e-9)
  // Exactly 1/4 slow intervals is NOT slow (>25% required).
  assert.equal(slowSample([20, 20, 20, 60, 16, 16, 16, 16, 16, 16, 16, 16], 16), false)
  assert.equal(slowSample([60, 60, 60, 60, 16, 16, 16, 16, 16, 16, 16, 16], 16), true)

  let time = 10000
  const model = createPressureModel({now: () => time})
  assert.equal(model.sample([16, 16, 16]), 0, '少于 4 个间隔不采样')
  assert.equal(model.sample([10, 10, 10, 10]), 0, '窗口不足 200ms 不采样')
  const stable = Array(13).fill(16.6) // sum 215.8ms >= 200ms
  const slow = Array(13).fill(40) // > 16.67*1.65 and sum 520ms >= 200ms
  model.sample(stable)
  model.sample(slow)
  assert.equal(model.basePressure, 0, '单个慢窗口不升压')
  model.sample(slow)
  assert.equal(model.basePressure, 1)
  model.sample(slow); model.sample(slow)
  assert.equal(model.basePressure, 2, '压力封顶 2')

  // Five stable windows within < 3s must NOT lower pressure.
  for (let i = 0; i < 5; i++) { time += 200; model.sample(stable) }
  assert.equal(model.basePressure, 2, '距上次调整不足 3s 时不降压（严格验证冷却而非总时长凑够）')
  time += 2600
  for (let i = 0; i < 5; i++) { time += 210; model.sample(stable) }
  assert.equal(model.basePressure, 1, '冷却期满后五个稳定窗口降一级')
  model.sample(stable)
  assert.equal(model.basePressure, 1)

  model.setMinimumPressure(1)
  assert.equal(model.pressure, 1)
  model.reset()
  assert.equal(model.basePressure, 0)
  assert.equal(model.pressure, 1, '硬件最低压力下 reset 后仍不低于最低压力')
  assert.equal(minimumHardwarePressure({cores: 2, accelerated: true}), 1)
  assert.equal(minimumHardwarePressure({cores: 8, accelerated: true}), 0)
  assert.equal(minimumHardwarePressure({cores: 8, accelerated: false}), 1)
})

test('activity 幂等租约重复释放不影响其它在途动画，budgetGate 按压力限制装饰并发', () => {
  const act = createActivity()
  const states = []
  act.subscribe(v => states.push(v))
  const r1 = act.begin(), r2 = act.begin()
  assert.equal(act.count, 2)
  r1(); r1(); r1()
  assert.equal(act.count, 1, '同一租约重复释放只扣一次、不偷扣其它动画计数')
  assert.equal(act.active, true)
  r2()
  assert.equal(act.count, 0)
  r1(); r2()
  assert.equal(act.count, 0)
  assert.deepEqual(states, [true, false])

  const gate = createBudgetGate([2, 1, 0])
  assert.equal(gate.limitFor(0), 2)
  const a = gate.tryAcquire(0, 'decorative')
  const b = gate.tryAcquire(0, 'decorative')
  assert.ok(a && b)
  assert.equal(gate.tryAcquire(0, 'decorative'), null, '达到并发上限立即返回 null 不排队')
  const essential = gate.tryAcquire(2, 'essential')
  assert.ok(essential, '必要浮层不受装饰并发上限限制')
  a(); a()
  assert.equal(gate.active, 1, '释放幂等')
  b()
  assert.equal(gate.active, 0)
  assert.equal(gate.tryAcquire(2, 'decorative'), null, '压力 2 不批准新的非必要装饰动画')
  essential()
})

// ---------- Indicator & interruptible WAAPI ----------

test('纵向工具轨按高度约束拉伸，贴边位移不越界，分段缓动只应用一遍',()=>{
  const plan=(top)=>planNavIndicator({
    from:{left:0,top:0,width:48,height:46}, to:{left:0,top,width:48,height:46},
    container:{width:48,height:230},axis:'y',animate:true
  }).animation
  assert.equal(plan(92).scaleKeyframes[1].scale,'1 1.28')
  assert.equal(plan(184).scaleKeyframes[1].scale,'1 1')
  assert.equal(plan(92).easing,'linear')
  assert.equal(plan(184).translateKeyframes[0].easing,'cubic-bezier(0.22, 1, 0.36, 1)')
})
test('planNavIndicator 视觉矩形接续、滚动无关纯几何、容器峰值钳制', () => {
  const to = {left: 20, top: 0, width: 60, height: 30}
  assert.equal(snapNavIndicator(to).kind, 'snap')
  assert.deepEqual(snapNavIndicator(to).style, {width: '60px', height: '30px', translate: '20px 0px', scale: '1 1'})
  const plan = planNavIndicator({
    from: {left: 120, top: 0, width: 60, height: 30}, to,
    container: {width: 300, height: 40}, animate: true
  })
  assert.equal(plan.kind, 'animate')
  assert.equal(plan.animation.duration, 300)
  assert.equal(plan.animation.translateKeyframes[0].translate, '120px 0px')
  assert.equal(plan.animation.translateKeyframes.at(-1).translate, '20px 0px')
  assert.ok(plan.animation.scaleKeyframes.every(f => f.scale && !('transform' in f)), '关键帧使用独立 scale 属性')

  // Mid-flight visual rect of different size -> translate accounts for center.
  const moved = planNavIndicator({
    from: {left: 40, top: 0, width: 100, height: 40}, to: {left: 0, top: 0, width: 50, height: 20},
    container: {width: 100, height: 30}, animate: true
  })
  // Visual center = 90, target center at left 0 = 25 -> translateX = 90 - 25 = 65.
  assert.equal(moved.animation.translateKeyframes[0].translate, '65px 10px')
  assert.ok(planNavIndicator({from: null, to, container: {width: 300, height: 40}, animate: true}).kind === 'snap')
  assert.ok(navIndicatorPeak({left: 0, top: 0, width: 100, height: 30}, {width: 120, height: 40}) <= 1, '贴边胶囊峰值被钳制不超过容器宽度')
  assert.deepEqual(parseTranslateScale('matrix(1.2, 0, 0, 1, 42, 8)'), {x: 42, y: 8, scaleX: 1.2, scaleY: 1})
})

function fakeWAAPIModel() {
  // Simulate realistic WAAPI fill:none behavior: while running, getComputedStyle
  // returns animated visual values; on cancel they revert to base immediately.
  const previousGetComputedStyle = globalThis.getComputedStyle
  globalThis.getComputedStyle = (el) => el._visual
  function makeEl() {
    const el = {
      style: {},
      animations: [],
      _visual: {opacity: '1', translate: '0px 0px', scale: '1 1'},
      animate(frames, options) {
        const a = {
          frames, options, cancelled: false, finished: false, onfinish: null, oncancel: null, playState: 'running',
          cancel() {
            if (this.playState !== 'running') return
            this.cancelled = true; this.playState = 'idle'
            el._visual = {opacity: '1', translate: '0px 0px', scale: '1 1'}
            this.oncancel?.()
          },
          finishNow() {
            if (this.playState !== 'running') return
            this.finished = true; this.playState = 'finished'
            const last = frames.at(-1)
            el._visual = {opacity: String(last.opacity), translate: last.translate || '0px 0px', scale: last.scale || '1 1'}
            this.onfinish?.()
          }
        }
        el.animations.push(a)
        return a
      }
    }
    return el
  }
  return {
    makeEl,
    restore() { globalThis.getComputedStyle = previousGetComputedStyle }
  }
}

test('enterTransition 打断从当前视觉值接续、off 也取消旧动画、reduced 仅 100ms 透明度、租约零泄漏', () => {
  const model = fakeWAAPIModel()
  const tracker = createActivity()
  let count = 0
  tracker.subscribe(v => { if (v) count++ })
  try {
    const el = model.makeEl()
    const first = enterTransition(el, {level: 'full', opacity: 0, y: 6, tokens: DEFAULT_TOKENS, tracker})
    assert.ok(first)
    assert.equal(tracker.count, 1)
    assert.equal(el.style.opacity, undefined, 'WAAPI 不写内联 opacity')

    // Simulate animation running mid-flight at opacity 0.4, translate 0 3px.
    el._visual = {opacity: '0.4', translate: '0px 3px', scale: '1 1'}
    const second = enterTransition(el, {level: 'full', opacity: 0, y: 6, tokens: DEFAULT_TOKENS, tracker})
    assert.ok(el.animations[0].cancelled, '旧动画被取消')
    assert.equal(second.animation.frames[0].opacity, 0.4, '从打断时的当前透明度而非 0 起始')
    assert.equal(second.animation.frames[0].translate, '0px 3px', '从当前视觉位移而非 6px 起始')
    assert.equal(tracker.count, 1, '新旧交替后活动计数仍为 1')

    // Switching to off cancels in-flight WAAPI even though off returns null.
    const off = enterTransition(el, {level: 'off', tracker})
    assert.equal(off, null)
    assert.ok(el.animations.at(-1).cancelled)
    assert.equal(tracker.count, 0, '取消路径释放活动计数')

    // Reduced keeps 100ms opacity-only.
    el._visual = {opacity: '0.2', translate: '0px 0px', scale: '1 1'}
    const reduced = enterTransition(el, {level: 'reduced', tokens: DEFAULT_TOKENS, tracker})
    assert.equal(reduced.animation.options.duration, 100)
    assert.ok(reduced.animation.frames.every(f => Object.keys(f).join(',') === 'opacity'), '精简关键帧只含 opacity')
    reduced.cancel()
    assert.equal(tracker.count, 0)

    // opacityOnly in full still uses requested page ms (not 100ms).
    const pageFade = enterTransition(el, {level: 'full', opacityOnly: true, opacity: 0.65, ms: 200, tokens: DEFAULT_TOKENS, tracker})
    assert.equal(pageFade.animation.options.duration, 200)
    pageFade.animation.finishNow()
    assert.equal(tracker.count, 0)
    assert.equal(count >= 1, true)
  } finally {
    model.restore()
  }
})

// ---------- Verified undo & drag hysteresis ----------

test('dragDirection 迟滞回差避免方向标签在阈值附近闪烁', () => {
  assert.equal(dragDirection(60, 0), '')
  assert.equal(dragDirection(75, 0), 'right')
  assert.equal(dragDirection(62, 0, 'right'), 'right')
  assert.equal(dragDirection(35, 0, 'right'), '')
  assert.equal(dragDirection(0, -80), 'up')
  assert.equal(dragDirection(0, 85), 'down')
  assert.equal(dragDirection(-90, 10), 'left')
})

function roundModel(overrides = {}) {
  const db = new Map([
    [1, {id: 1, fileName: 'a.jpg', filePath: '/lib/a.jpg', isDeleted: false, isFavorite: false}],
    [2, {id: 2, fileName: 'b.jpg', filePath: '/lib/b.jpg', isDeleted: true, isFavorite: false}],
    [3, {id: 3, fileName: 'c.jpg', filePath: '/moved/c.jpg', isDeleted: false, isFavorite: true}]
  ])
  const calls = []
  const invoke = async (method, args = {}) => {
    calls.push([method, args])
    if (overrides[method]) return overrides[method](args, db)
    if (method === 'media:get') return {...db.get(args.id)}
    if (method === 'media:restore') {
      const row = db.get(args.ids[0])
      if (!row || !row.isDeleted) return {affected: 0}
      row.isDeleted = false
      return {affected: 1}
    }
    if (method === 'media:set-favorite') {
      db.get(args.id).isFavorite = args.favorite
      return {updated: true}
    }
    if (method === 'history:list') {
      return {items: [{id: 99, kind: 'move', undone: false, payload: {id: 3, fromPath: '/lib/c.jpg', toPath: '/moved/c.jpg'}}]}
    }
    if (method === 'history:undo') {
      db.get(3).filePath = '/lib/c.jpg'
      return {undone: true}
    }
    throw Error('unexpected ' + method)
  }
  return {db, invoke, calls}
}

test('undoRoundReceipt 核验通过后才移除条目并支持幂等重试', async () => {
  const {invoke} = roundModel()
  const patched = []
  const entries = [
    {d: 'left', before: {id: 2, fileName: 'b.jpg', filePath: '/lib/b.jpg'}},
    {d: 'down', before: {id: 3, fileName: 'c.jpg', filePath: '/lib/c.jpg'}, to: '/moved/c.jpg'}
  ]
  const result = await undoRoundReceipt(entries, {invoke, patch: f => patched.push(f)})
  assert.deepEqual(result.remaining, [])
  assert.deepEqual(result.problems, [])
  assert.equal(result.restoredIds.length, 2)
  assert.equal(patched.length, 2)
})

test('undoRoundReceipt 对假成功与已在外部恢复的情况分别处理，绝不虚报成功', async () => {
  // Case 1: media:restore resolves but reports affected 0 and file remains deleted.
  const failing = roundModel({
    'media:restore': () => ({affected: 0})
  })
  const r1 = await undoRoundReceipt([{d: 'left', before: {id: 2, fileName: 'b.jpg', filePath: '/lib/b.jpg'}}], {invoke: failing.invoke})
  assert.equal(r1.remaining.length, 1, '仍 isDeleted 时保留在待撤销中')
  assert.equal(r1.problems.length, 1)

  // Case 2: entry already restored externally -> verified by media:get, treated restored without false failure.
  const idempotent = roundModel()
  idempotent.db.get(2).isDeleted = false
  const r2 = await undoRoundReceipt([{d: 'left', before: {id: 2, fileName: 'b.jpg', filePath: '/lib/b.jpg'}}], {invoke: idempotent.invoke})
  assert.equal(r2.remaining.length, 0)
  assert.deepEqual(r2.restoredIds, [2])

  // Case 3: history undo returns undone false and path unchanged -> remains pending.
  const moveFail = roundModel({'history:undo': () => ({undone: false})})
  const r3 = await undoRoundReceipt([{d: 'down', before: {id: 3, fileName: 'c.jpg', filePath: '/lib/c.jpg'}, to: '/moved/c.jpg'}], {invoke: moveFail.invoke})
  assert.equal(r3.remaining.length, 1)
})

// ---------- Static architecture & CSS guards ----------

function listFiles(dir, ext) {
  const out = []
  for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...listFiles(p, ext))
    else if (ext.some(s => e.name.endsWith(s))) out.push(p)
  }
  return out
}

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('静态边界守护：不写宿主偏好/属性、无 m 组件、无原生 select 残留、无本地偏好键', () => {
  const srcDir = path.join(pluginRoot, 'src', 'ui')
  const files = listFiles(srcDir, ['.js', '.jsx'])
  const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const file of files) {
    const text = stripComments(fs.readFileSync(file, 'utf8'))
    const rel = path.relative(pluginRoot, file)
    assert.ok(!text.includes('data-msm-scope'), rel + ' 不得伪造宿主 data-msm-scope')
    assert.ok(!text.includes('msm.ui.motion.v1'), rel + ' 不得读写宿主存储键')
    assert.ok(!text.includes('meow.editor.motion.v1'), rel + ' 已废弃插件本地偏好键不应再出现')
    assert.ok(!/<motion\.[a-z]/.test(text) && !/<m\.[a-z]/.test(text), rel + ' 不使用注入常驻 will-change 的 m/motion 组件')
    assert.ok(!text.includes('LazyMotion') && !text.includes('MotionConfig'), rel + ' 不引入 LazyMotion/MotionConfig 干扰逐组档位')
    if (!file.endsWith('motion/select.jsx')) {
      assert.ok(!/<select[\s>]/.test(text), rel + ' 下拉应统一使用 Select 组件而非原生 <select>')
    }
  }
  // Motion barrel must import plugin-bundled AnimatePresence (same copy as usePresence).
  const presenceSrc = fs.readFileSync(path.join(srcDir, 'motion', 'presence.jsx'), 'utf8')
  assert.ok(presenceSrc.includes("from 'motion/react'") && presenceSrc.includes('AnimatePresence') && presenceSrc.includes('usePresence'))
})

test('CSS 动效规范守护：无常驻合成提示、无媒体查询覆盖手动档位、分组与关闭门控齐备', () => {
  const strip = css => css.replace(/\/\*[\s\S]*?\*\//g, '')
  const uiDir = path.join(pluginRoot, 'src', 'ui')
  const cssFiles = listFiles(uiDir, ['.css'])
  for (const file of cssFiles) {
    const css = strip(fs.readFileSync(file, 'utf8'))
    const rel = path.relative(pluginRoot, file)
    assert.ok(!/will-change\s*:/.test(css), rel + ' CSS 不得声明 will-change')
    assert.ok(!/prefers-reduced-motion/.test(css), rel + ' CSS 不得以媒体查询覆盖手动完整档位')
    assert.ok(!/mep-spin/.test(css), rel + ' spinner 关键帧只有一份定义')
  }
  const motionCss = strip(fs.readFileSync(path.join(uiDir, 'motion', 'motion.css'), 'utf8'))
  for (const group of ['controls', 'gallery', 'feedback']) {
    assert.ok(motionCss.includes(`data-me-motion-${group}="reduced"`), '缺少 CSS 分组精简门控 ' + group)
    assert.ok(motionCss.includes(`data-me-motion-${group}="off"`), '缺少 CSS 分组关闭门控 ' + group)
  }
  assert.ok(motionCss.includes('[data-me-motion-navigation="full"]'), '导航滑块透明底仅在 navigation full 生效，reduced/off 回落静态选中态')
  assert.ok(motionCss.includes('[data-me-motion="off"]'))
  const presenceJs = fs.readFileSync(path.join(uiDir, 'motion', 'presence.jsx'), 'utf8')
  assert.ok(presenceJs.includes('useMotionLevel(group)'), 'MotionSurface 逐组读取 level(group)，overlays 精简/关闭由 JS 档位门控')
  assert.ok(motionCss.includes('[data-page-hidden="true"]'))
  assert.ok(motionCss.includes('forced-colors: active'))
  assert.ok(motionCss.includes('background-color') && motionCss.includes('100ms'), '精简保留颜色与 100ms')
  assert.equal((motionCss.match(/@keyframes me-spin\b/g) || []).length, 1)
})

test('构建产物守护：使用宿主 React 外部桥、导出 MSM_PLUGIN、NOTICE 含 motion 许可证且不含已移除依赖', () => {
  const distIndex = path.join(pluginRoot, 'dist', 'index.js')
  const noticeFile = path.join(pluginRoot, 'dist', 'NOTICE.txt')
  if (!fs.existsSync(distIndex) || !fs.existsSync(noticeFile)) return // pretest build always creates them
  const script = fs.readFileSync(distIndex, 'utf8')
  assert.ok(script.includes('MSM_PLUGIN') && script.includes('MSM_HOST'))
  assert.ok(!script.includes('react.production'), 'React 必须来自宿主 MSM_HOST.React 而非打包第二份')
  const notice = fs.readFileSync(noticeFile, 'utf8')
  assert.ok(notice.includes('framer-motion') || notice.includes('motion '), 'NOTICE 应包含 motion 组件许可')
  assert.ok(!notice.includes('lottie-web\n') && !notice.includes('lottie-web 5.'), 'Lottie 已移除，不应残留于第三方许可')
})
