import { createRoot, type Root } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { StudioPanel } from './studio'
import type { MediaFile, PluginContext } from './shared'

interface StudioWindowHandle {
  win: Window
  root: Root
  mount: HTMLDivElement
}

let current: StudioWindowHandle | null = null

function copyExistingStyles(doc: Document): void {
  for (const node of Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'))) {
    const clone = node.cloneNode(true)
    if (node instanceof HTMLLinkElement && clone instanceof HTMLLinkElement) {
      clone.href = node.href
    }
    doc.head.appendChild(clone)
  }
}

/** 独立窗口是 about:blank：复制主题属性、样式与基准地址，保证与主窗口视觉一致 */
function copyChrome(doc: Document): void {
  for (const attr of Array.from(document.documentElement.attributes)) {
    doc.documentElement.setAttribute(attr.name, attr.value)
  }
  doc.body.className = document.body.className
  const base = doc.createElement('base')
  base.href = document.baseURI
  doc.head.appendChild(base)
  copyExistingStyles(doc)
  const layout = doc.createElement('style')
  layout.textContent =
    'html,body{height:100%;margin:0;overflow:hidden;background:var(--bg-primary);color:var(--text-primary)}#msm-studio-root{height:100%}'
  doc.head.appendChild(layout)
}

function workshopTitle(files: MediaFile[]): string {
  return files[0]?.fileType === 'video' ? '视频工坊' : '照片工坊'
}

function render(handle: StudioWindowHandle, ctx: PluginContext, files: MediaFile[]): void {
  const key = files.map((file) => file.id).join('-')
  handle.win.document.title = workshopTitle(files)
  handle.root.render(
    createPortal(
      <div id="msm-studio-root">
        <StudioPanel key={key} ctx={ctx} files={files} />
      </div>,
      handle.win.document.body
    )
  )
}

/**
 * 工坊在独立窗口中渲染：插件代码仍运行在主窗口渲染进程，
 * 通过 React portal 把面板挂到 about:blank 子窗口的 body。
 */
export function openStudioWindow(
  ctx: PluginContext,
  files: MediaFile[],
  fallback: () => void
): void {
  try {
    if (current && !current.win.closed) {
      render(current, ctx, files)
      current.win.focus()
      // 渲染层 focus 会被 Windows 前台锁拦下，交给主进程强制置顶
      void ctx.invoke('window:raise-popups').catch(() => {})
      return
    }
    const win = window.open('about:blank', 'msm-photostudio', 'width=1440,height=900')
    if (!win) throw new Error('独立窗口被拦截')
    win.document.open()
    win.document.write(
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body></body></html>'
    )
    win.document.close()
    copyChrome(win.document)
    const mount = document.createElement('div')
    mount.style.display = 'none'
    document.body.appendChild(mount)
    const root = createRoot(mount)
    const handle: StudioWindowHandle = { win, root, mount }
    current = handle
    // 拼图/信息卡组件挂载时才注入样式，需要同步到独立窗口
    const observer = new MutationObserver((records) => {
      if (win.closed) return
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (!(node instanceof HTMLStyleElement || node instanceof HTMLLinkElement)) continue
          const clone = node.cloneNode(true)
          if (node instanceof HTMLLinkElement && clone instanceof HTMLLinkElement) {
            clone.href = node.href
          }
          win.document.head.appendChild(clone)
        }
      }
    })
    observer.observe(document.head, { childList: true })
    win.addEventListener(
      'pagehide',
      () => {
        observer.disconnect()
        try {
          root.unmount()
        } catch {
          // 子窗口已销毁时卸载可能抛错
        }
        mount.remove()
        if (current?.win === win) current = null
      },
      { once: true }
    )
    render(handle, ctx, files)
    win.focus()
  } catch (error) {
    console.error('[photostudio] 独立窗口打开失败，回退浮层', error)
    fallback()
  }
}
