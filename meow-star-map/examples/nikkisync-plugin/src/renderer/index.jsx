import { useEffect, useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'

const STATUS_KEY = 'sync.status'
const PAIRING_KEY = 'sync.pairing'
const DEVICES_KEY = 'sync.devices'
const COMMAND_KEY = 'sync.command'

function sendCommand(ctx, action, deviceId) {
  return ctx.storage.set(COMMAND_KEY, {
    nonce: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    action,
    ...(deviceId ? { deviceId } : {})
  })
}

function qrSvg(content) {
  try {
    const qr = qrcode(0, 'M')
    qr.addData(content, 'Byte')
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2 })
  } catch {
    return ''
  }
}

function SyncSection({ ctx }) {
  const [status, setStatus] = useState(null)
  const [pairing, setPairing] = useState(null)
  const [devices, setDevices] = useState([])
  const [error, setError] = useState('')

  const load = async () => {
    try {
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
    const timer = window.setInterval(() => void load(), 2000)
    return () => window.clearInterval(timer)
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

  return (
    <div className="space-y-3">
      {error && <p className="text-xs text-danger">{error}</p>}

      <div className="space-y-1 text-xs text-ink-2">
        <div>
          状态：
          {status?.running ? '运行中' : status ? '未运行（等待监听授权）' : '后台服务尚未就绪'}
          {status?.port ? ` · 端口 ${status.port}` : ''}
        </div>
        {status?.addresses?.length > 0 && (
          <div className="break-all">地址：{status.addresses.join('、')}</div>
        )}
        {status?.fingerprintSha256 && (
          <div className="break-all font-mono text-ink-3">{status.fingerprintSha256}</div>
        )}
        {status && (
          <div>
            图库版本 {status.libraryRevision} · 已配对设备 {status.deviceCount}
          </div>
        )}
      </div>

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
      </div>

      {pairContent ? (
        <div className="space-y-2">
          <div
            className="w-44 rounded-md bg-white p-2"
            dangerouslySetInnerHTML={{ __html: qrSvg(pairContent) }}
          />
          <div className="break-all text-[11px] text-ink-3">{pairContent}</div>
          <div className="text-[11px] text-ink-3">
            有效期至 {new Date(pairing.expiresAt).toLocaleString()}，过期后重新生成。
          </div>
        </div>
      ) : pairing ? (
        <p className="text-xs text-ink-3">配对码已过期，请重新生成。</p>
      ) : null}

      {devices.length > 0 && (
        <ul className="space-y-1 text-xs">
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
  ctx.registerSettingsSection({
    id: 'nikkisync.pairing',
    title: '同步',
    description: 'NikkiSync v1 局域网配对与设备管理；端口、证书与防火墙由宿主负责。',
    component: Section,
    order: 400
  })
}
