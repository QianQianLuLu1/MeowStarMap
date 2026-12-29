import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Film, ImageOff } from 'lucide-react'
import { LIMITS } from './motion/tokens.js'
import { playOwned } from './motion/transition.js'
import { useMotionLevel, useMotionTokens, useMotionBudget } from './motion/react.jsx'

// Host thumbnail protocol serves images; video frames come from local media URL.
// Track decoded URLs in a small bounded LRU so virtual scroll never replays the
// entrance fade on thumbnails the user has already seen.
const seenThumbs = new Set()
function rememberThumb(url) {
  if (seenThumbs.has(url)) return false
  seenThumbs.add(url)
  while (seenThumbs.size > LIMITS.thumbHistory) {
    seenThumbs.delete(seenThumbs.values().next().value)
  }
  return true
}

// Concurrency-limited FIFO for video metadata + single-frame seeks so a grid
// never opens dozens of video decoders at once.
const videoQueue = []
let videoActive = 0
function pumpVideoQueue() {
  while (videoActive < LIMITS.videoDecode && videoQueue.length) {
    const job = videoQueue.shift()
    if (job.cancelled) continue
    videoActive++
    let finished = false
    job.finish = () => {
      if (finished) return
      finished = true
      videoActive = Math.max(0, videoActive - 1)
      pumpVideoQueue()
    }
    job.run(job.finish)
  }
}
function enqueueVideo(run) {
  const job = { run, finish: null, cancelled: false }
  videoQueue.push(job)
  pumpVideoQueue()
  return () => {
    if (job.cancelled) return
    job.cancelled = true
    if (job.finish) job.finish()
    else {
      const index = videoQueue.indexOf(job)
      if (index >= 0) videoQueue.splice(index, 1)
    }
  }
}

// A queue slot belongs to one source until its first frame is ready. Changing
// the rendered src must not restart the effect which granted the slot.
function VideoFrame({ src, name, onError }) {
  const ref = useRef(null)
  const done = useRef(null)
  const ready = useRef(false)
  const [near, setNear] = useState(false)
  const [admitted, setAdmitted] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const observer = new IntersectionObserver(entries => setNear(!!entries.at(-1)?.isIntersecting),
      { rootMargin: '240px 0px', threshold: 0.01 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (ready.current) return
    if (!near) { setAdmitted(false); return }
    const cancel = enqueueVideo(finish => {
      done.current = finish
      setAdmitted(true)
    })
    return () => { done.current = null; cancel() }
  }, [near])
  const release = (el, error = false) => {
    if (!done.current || !el.hasAttribute('src')) return
    const finish = done.current
    done.current = null
    ready.current = true
    finish()
    if (error) onError()
    else el.pause()
  }
  return <video ref={ref} muted playsInline tabIndex={-1} aria-label={name}
    preload={admitted ? 'metadata' : 'none'} src={admitted ? src : undefined}
    onLoadedMetadata={({ currentTarget: el }) => {
      if (!done.current) return
      try {
        const time = Math.min(0.1, el.duration / 2 || 0)
        if (time > 0) el.currentTime = time
        else if (el.readyState >= 2) release(el)
        else el.preload = 'auto'
      } catch { release(el, true) }
    }}
    onLoadedData={({currentTarget: el}) => { if (!el.seeking) release(el) }}
    onSeeked={({currentTarget: el}) => release(el)}
    onError={({currentTarget: el}) => release(el, true)}
  />
}

const sources = new WeakMap()
const revision = file => JSON.stringify([file.id, file.filePath, file.modifiedAt, file.fileSize])

export function matchesThumbnail(image, file) {
  return !!image?.complete && !!image.naturalWidth && sources.get(image) === revision(file)
}

export const Thumbnail = memo(function Thumbnail({ api, file, quality = 'standard' }) {
  const source = revision(file)
  return <MediaThumbnail key={source} source={source} api={api} file={file} quality={quality}/>
})

function MediaThumbnail({ api, file, quality, source }) {
  const [broken, setBroken] = useState(null)
  const level = useMotionLevel('gallery')
  const tokens = useMotionTokens()
  const {pressure} = useMotionBudget()
  const animation = useRef(null)
  const video = file.fileType === 'video'
  const thumb = video ? null : api.thumb(file, quality)
  const original = api.photo(file)
  const src = video || broken === thumb || broken === original ? original : thumb
  const animate = level === 'full' && pressure < 2
  useLayoutEffect(() => () => { animation.current?.cancel() }, [src, animate])

  if (broken === src) {
    const Icon = video ? Film : ImageOff
    return <span className="me-thumb-error" title="无法预览"><Icon size={24}/></span>
  }
  if (video) return <VideoFrame key={src} src={src} name={file.fileName} onError={() => setBroken(src)} />
  return <img key={src} loading="lazy" decoding="async" alt={file.fileName}
    ref={image => { if (image) sources.set(image, source) }}
    src={src} draggable={false} onError={() => setBroken(src)}
    onLoad={({currentTarget: el}) => {
      if (!rememberThumb(src) || !animate || el.closest('[hidden]')) return
      animation.current?.cancel()
      animation.current = playOwned(el, [
        { opacity: 0, transform: 'scale(' + tokens.amplitude.thumbFadeScale + ')' },
        { opacity: 1, transform: 'scale(1)' }
      ], {duration: tokens.ms.thumb, easing: tokens.ease.standard}, {decorative: true, pressure})
    }}
  />
}
