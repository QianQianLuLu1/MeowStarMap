import { useEffect, useState } from 'react'
import { api, type ReportsResponse } from '../api/client'

export function DashboardPage() {
  const [summary, setSummary] = useState<{ total: number; latest: number | null } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    void (async () => {
      try {
        const res = await api.get<ReportsResponse>('/api/admin/reports?page=1&pageSize=1')
        setSummary({
          total: res.total,
          latest: res.items[0]?.receivedAt ?? null
        })
      } catch {
        setError('无法获取上报统计')
      }
    })()
  }, [])

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-semibold">概览</h2>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl bg-white p-5 shadow-sm">
          <div className="text-sm text-slate-500">上报总数</div>
          <div className="mt-2 text-3xl font-semibold">{summary ? summary.total : '—'}</div>
        </div>
        <div className="rounded-xl bg-white p-5 shadow-sm">
          <div className="text-sm text-slate-500">最近上报时间</div>
          <div className="mt-2 text-lg font-medium">
            {summary?.latest ? new Date(summary.latest).toLocaleString() : '—'}
          </div>
        </div>
      </div>
      <p className="text-sm text-slate-500">
        说明：第一批仅提供骨架与上报接收/查询；后续按接入范围扩展控制台功能。
      </p>
    </div>
  )
}
