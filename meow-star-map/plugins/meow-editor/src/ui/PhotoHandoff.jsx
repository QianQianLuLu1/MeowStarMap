import {useLayoutEffect, useRef} from 'react'
import {playOwned, useMotionBudget, useMotionLevel, useMotionTokens} from './motion/index.js'
import {matchesThumbnail} from './Thumbnail.jsx'

// Borrow a decoded image only for the navigation commit. No second URL fetch,
// saved bitmap, or preview token. Never transfer pixels between file revisions.
export function photoOrigin(file, image) {
  if (file?.fileType !== 'image' || !matchesThumbnail(image, file)) return null
  const rect = image.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return {image, rect}
}

function travel(from, to) {
  // Grid covers are cropped to fill. Keep the photo's proportions intact
  // while uncropping the edges on the way to the centred, fitted view.
  const s = Math.max(from.width / to.width, from.height / to.height)
  const x = from.left - to.left + (from.width - to.width) / 2
  const y = from.top - to.top + (from.height - to.height) / 2
  const insetX = Math.max(0, (to.width - from.width / s) / 2)
  const insetY = Math.max(0, (to.height - from.height / s) / 2)
  return [
    {translate: x+'px '+y+'px', scale: String(s), clipPath: 'inset('+insetY+'px '+insetX+'px round '+12/s+'px)'},
    {translate: '0px 0px', scale:'1', clipPath:'inset(0px 0px round 0px)'}
  ]
}

// This visual is a sibling of the workspace inside this instance's main area,
// outside the stage's clip and all editable/samplable pixels. Mounting the
// first real preview removes it synchronously, even in the middle of a flight.
export function PhotoHandoff({file, origin}) {
  const target = useRef(null)
  const level = useMotionLevel('gallery')
  const {pressure} = useMotionBudget()
  const tokens = useMotionTokens()
  const moving = level === 'full' && pressure < 2
  useLayoutEffect(() => {
    const slot = target.current
    const main = slot.closest('.me-main')
    const editor = slot.closest('.mep-layout')
    if (!main || !editor || slot.ownerDocument.hidden) return
    const launch = origin?.current
    if (origin) origin.current = null
    let canvas, effect, resize
    const place = () => {
      const view = slot.getBoundingClientRect(), parent = canvas.parentElement.getBoundingClientRect()
      if (!view.width || !view.height) return
      const fit = Math.min(view.width / canvas.width, view.height / canvas.height)
      const width = canvas.width * fit, height = canvas.height * fit
      Object.assign(canvas.style, {
        width: width+'px', height: height+'px',
        left: (view.left - parent.left + (view.width - width) / 2)+'px',
        top: (view.top - parent.top + (view.height - height) / 2)+'px'
      })
    }
    // Only the moving copy needs to escape the stage's clipping rectangle.
    // Dock the same canvas below the slow-load notice as soon as it arrives.
    const dock = () => {
      if (canvas.parentNode !== slot) slot.appendChild(canvas)
      place()
    }
    const show = (image, from) => {
      if (canvas || !matchesThumbnail(image, file) || !image.naturalHeight) return
      const node = slot.ownerDocument.createElement('canvas')
      const ratio = Math.min(1, tokens.limits.posterEdge / Math.max(image.naturalWidth, image.naturalHeight))
      node.width = Math.max(1, Math.round(image.naturalWidth * ratio))
      node.height = Math.max(1, Math.round(image.naturalHeight * ratio))
      try {
        const context = node.getContext('2d')
        if (!context) return
        context.drawImage(image, 0, 0, node.width, node.height)
      } catch { return }
      canvas = node
      canvas.className = 'me-photo-handoff'
      canvas.setAttribute('aria-hidden','true')
      canvas.dataset.mediaId = file.id
      if (from && moving) {
        main.appendChild(canvas)
        place()
        const to = canvas.getBoundingClientRect()
        if (to.width && to.height) {
          effect = playOwned(canvas, travel(from, to), {
            duration: tokens.ms.handoff, easing: tokens.ease.standard, fill: 'none'
          }, {decorative:true, pressure, onFinish:dock})
        }
      }
      if (!effect) dock()
      if (typeof ResizeObserver !== 'undefined') {
        let last = slot.getBoundingClientRect()
        resize = new ResizeObserver(() => {
          const next = slot.getBoundingClientRect()
          if (next.width === last.width && next.height === last.height) return
          last = next
          effect?.cancel()
          dock()
        })
        resize.observe(slot)
      }
    }
    const pick = () => {
      if (canvas) return
      show(editor.querySelector('.mep-thumb[aria-pressed="true"] img'))
      if (!canvas) show(main.querySelector('.me-tile[data-media-id="'+CSS.escape(String(file.id))+'"] img'))
    }
    if (launch) show(launch.image, launch.rect)
    if (!canvas) pick()
    // End/Home can move to a virtual item that isn't mounted until after
    // this commit. A late load from another thumbnail cannot take its place.
    if (!canvas) editor.addEventListener('load', pick, true)
    return () => {
      editor.removeEventListener('load', pick, true)
      resize?.disconnect()
      effect?.cancel()
      canvas?.remove()
    }
  }, [file.id, file.filePath, file.modifiedAt, file.fileSize, origin, moving])
  return <div ref={target} className="mep-view mep-handoff-slot" aria-hidden="true"/>
}
