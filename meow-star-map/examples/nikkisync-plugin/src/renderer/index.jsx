import { useEffect, useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'

const STATUS_KEY = 'sync.status'
const PAIRING_KEY = 'sync.pairing'
const DEVICES_KEY = 'sync.devices'

function sendCommand(ctx, action, deviceId) {
  return ctx.handlers.call('command', { action, ...(deviceId ? { deviceId } : {}) })
}

function qrSvg(content) {
  try {
    const qr = qrcode(0, 'M')
    qr.addData(content, 'Byte')
    qr.make()
    return qr.createSvgTag({ cellSize: 2, margin: 1 })
  } catch {
    return ''
  }
}

function SyncSection({ ctx }) {
  const [status, setStatus] = useState(null)
  const [pairing, setPairing] = useState(null)
  const [devices, setDevices] = useState([])
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const load = async () => {
    try {
      let snapshot = null
      try {
        snapshot = await ctx.handlers.call('snapshot')
      } catch {
        // 后台未运行时回落到快照存储
      }
      if (snapshot) {
        setStatus(snapshot.status ?? null)
        setPairing(snapshot.pairing ?? null)
        setDevices(Array.isArray(snapshot.devices) ? snapshot.devices : [])
        return
      }
      const [nextStatus, nextPairing, nextDevices] = await Promise.all([
        ctx.storage.get(STATUS_KEY),
        ctx.storage.get(PAIRING_KEY),
        ctx.storage.get(DEVICES_KEY)
      ])
      setStatus(nextStatus)
      setPairing(nextPairing)
      setDevices(Array.isArray(nextDevices) ? nextDevices : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    void load()
    const off = ctx.events.on('change', () => void load())
    // 远端设备经 HTTP 配对/撤销时后台不经过 handler，保留低频兜底
    const timer = window.setInterval(() => void load(), 15000)
    return () => {
      off()
      window.clearInterval(timer)
    }
  }, [])

  const pairContent = useMemo(() => {
    if (!pairing?.content) return ''
    if (Date.parse(pairing.expiresAt) <= Date.now()) return ''
    return pairing.content
  }, [pairing])

  const run = async (action, deviceId) => {
    setError('')
    try {
      await sendCommand(ctx, action, deviceId)
      window.setTimeout(() => void load(), 800)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const revoke = (device) => {
    if (!window.confirm(`撤销设备 ${device.deviceName || device.deviceId}？已建立的连接会在下一次请求时失效。`)) {
      return
    }
    void run('revoke', device.deviceId)
  }

  const copyLink = async () => {
    if (!pairing?.content) return
    setError('')
    try {
      await navigator.clipboard.writeText(pairing.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      window.prompt('复制配对链接', pairing.content)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium text-ink">配对与设备</h2>
        <span className="text-[11px] text-ink-3">
          {status?.running ? '服务运行中' : status ? '等待监听授权' : '服务未就绪'}
          {status ? ` · 图库 ${status.libraryRevision} · 设备 ${status.deviceCount}` : ''}
        </span>
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void run('pair')}
          className="rounded bg-accent px-2 py-1 text-xs text-white hover:opacity-90"
        >
          生成配对二维码
        </button>
        <button
          type="button"
          onClick={() => void run('refresh')}
          className="rounded border border-[var(--border-strong)] px-2 py-1 text-xs hover:bg-hover-strong"
        >
          刷新图库
        </button>
        {pairContent && (
          <button
            type="button"
            onClick={() => void copyLink()}
            className="rounded border border-[var(--border-strong)] px-2 py-1 text-xs hover:bg-hover-strong"
          >
            {copied ? '已复制' : '复制配对链接'}
          </button>
        )}
      </div>

      {pairContent ? (
        <div className="flex flex-wrap items-start gap-3">
          <div
            className="w-36 shrink-0 rounded-md bg-white p-1.5"
            dangerouslySetInnerHTML={{ __html: qrSvg(pairContent) }}
          />
          <div className="min-w-[150px] flex-1 space-y-1 text-[11px] text-ink-3">
            <div>手机端扫描二维码完成配对。</div>
            <div>有效期至 {new Date(pairing.expiresAt).toLocaleString()}，过期后重新生成。</div>
          </div>
        </div>
      ) : pairing ? (
        <p className="text-xs text-ink-3">配对码已过期，请重新生成。</p>
      ) : null}

      {devices.length > 0 && (
        <ul className="space-y-1 border-t border-line pt-2 text-xs">
          {devices.map((device) => (
            <li key={device.deviceId} className="flex items-center justify-between gap-2">
              <span className="text-ink-2">
                {device.deviceName || device.deviceId} · {device.platform}
                {device.revokedAt ? ' · 已撤销' : ''}
              </span>
              {!device.revokedAt && (
                <button
                  type="button"
                  onClick={() => revoke(device)}
                  className="rounded border border-[var(--border-strong)] px-2 py-0.5 text-[11px] text-danger hover:bg-hover-strong"
                >
                  撤销
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function activate(ctx) {
  const Section = () => <SyncSection ctx={ctx} />
  ctx.registerPageWidget({
    id: 'nikkisync.pairing',
    pageId: 'core:sync',
    component: Section,
    order: 100
  })
}
