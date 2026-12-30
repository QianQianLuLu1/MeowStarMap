// Portal children do not inherit the transform of their trigger. Follow only
// this instance's ancestors while Motion writes its panel style or a finite
// WAAPI/transition is running. A resting popup has no frame loop.
export function followAnchor(anchor, popup, position) {
  const parents = []
  for (let el = anchor; el; el = el.parentElement) {
    parents.push(el)
    if (el.matches('.me-motion-scope,.me-root')) break
  }
  let frame = 0
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
  const update = () => {
    frame = 0
    if (!anchor.isConnected || !popup.isConnected || anchor.ownerDocument.hidden) return
    position(anchor.getBoundingClientRect())
    if (parents.some(el => el.getAnimations?.().some(a =>
      (a.pending || a.playState === 'running') && a.effect?.getTiming?.().iterations !== Infinity))) schedule()
  }
  const mutations = new MutationObserver(schedule)
  for (const parent of parents) mutations.observe(parent, { attributeFilter: ['style', 'class'] })
  const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
  resize?.observe(anchor)
  resize?.observe(popup)
  update()
  return () => {
    mutations.disconnect()
    resize?.disconnect()
    if (frame) cancelAnimationFrame(frame)
  }
}
