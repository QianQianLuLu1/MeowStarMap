import { useEffect, useState } from 'react'
import { api, type ReportsResponse } from '../api/client'

const PAGE_SIZE = 20

const KIND_LABEL: Record<string, string> = {
  crash: '崩溃',
  error: '错误',
  usage: '使用统计',
  plugin_health: '插件健康'
}

export function ReportsPage() {
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ReportsResponse | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    void (async () => {
      try {
        const res = await api.get<ReportsResponse>(
          `/api/admin/reports?page=${page}&pageSize=${PAGE_SIZE}`
        )
        if (!cancelled) setData(res)
      } catch {
        if (!cancelled) setError('加载上报数据失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [page])

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">上报数据</h2>
        {data && <span className="text-sm text-slate-500">共 {data.total} 条</span>}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">ID</th>
              <th className="px-4 py-3 font-medium">设备</th>
              <th className="px-4 py-3 font-medium">版本</th>
              <th className="px-4 py-3 font-medium">平台</th>
              <th className="px-4 py-3 font-medium">类型</th>
              <th className="px-4 py-3 font-medium">接收时间</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  加载中…
                </td>
              </tr>
            )}
            {!loading && data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  暂无上报数据
                </td>
              </tr>
            )}
            {!loading &&
              data?.items.map((item) => (
                <tr key={item.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-3">{item.id}</td>
                  <td className="px-4 py-3 font-mono text-xs">{item.deviceId}</td>
                  <td className="px-4 py-3">{item.appVersion}</td>
                  <td className="px-4 py-3">{item.platform}</td>
                  <td className="px-4 py-3">{KIND_LABEL[item.kind] ?? item.kind}</td>
                  <td className="px-4 py-3">{new Date(item.receivedAt).toLocaleString()}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-3 text-sm">
        <button
          type="button"
          disabled={page <= 1 || loading}
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          className="rounded-md border border-slate-300 px-3 py-1.5 disabled:opacity-40"
        >
          上一页
        </button>
        <span className="text-slate-500">
          第 {page} / {totalPages} 页
        </span>
        <button
          type="button"
          disabled={page >= totalPages || loading}
          onClick={() => setPage((p) => p + 1)}
          className="rounded-md border border-slate-300 px-3 py-1.5 disabled:opacity-40"
        >
          下一页
        </button>
      </div>
    </div>
  )
}
