import { useEffect, useState, type ReactNode } from 'react'
import type { UpdateCheckResult, UpdateSourceDto } from '@shared/contracts/domains/update'
import { invoke } from '@shared/plugin-sdk'

const REPOSITORY_URL = 'https://github.com/Utaoki-henji/MeowStarMap'

const THIRD_PARTY: Array<[string, string]> = [
  ['Electron', 'MIT'],
  ['React', 'MIT'],
  ['better-sqlite3', 'MIT'],
  ['sharp', 'Apache-2.0'],
  ['zod', 'MIT'],
  ['Tauri', 'MIT / Apache-2.0']
]

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4">
      <h2 className="text-xs font-semibold text-ink">{title}</h2>
      <div className="mt-2 text-xs leading-relaxed text-ink-2">{children}</div>
    </section>
  )
}

export function AboutPage() {
  const [info, setInfo] = useState<{ version: string; platform: string; arch: string } | null>(null)
  const [sources, setSources] = useState<UpdateSourceDto[]>([])
  const [currentId, setCurrentId] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([invoke('app:get-info', undefined), invoke('update:get-config', undefined)])
      .then(([appInfo, config]) => {
        if (cancelled) return
        setInfo(appInfo)
        setSources(config.sources)
        setCurrentId(config.currentId)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleSourceChange = (sourceId: string): void => {
    const previous = currentId
    setCurrentId(sourceId)
    setSaving(true)
    setError(null)
    invoke('update:set-source', { sourceId })
      .catch((err: unknown) => {
        setCurrentId(previous)
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => setSaving(false))
  }

  const currentSource = sources.find((source) => source.id === currentId)

  const handleCheck = (): void => {
    setChecking(true)
    setError(null)
    setNotice(null)
    invoke('update:check', undefined)
      .then(setCheckResult)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setChecking(false))
  }

  const handleInstall = (): void => {
    setInstalling(true)
    setError(null)
    invoke('update:install', undefined)
      .then((result) => setNotice(`安装器已启动（v${result.version}），应用即将退出`))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setInstalling(false))
  }

  const updateHint = (): string | null => {
    if (!checkResult) return null
    if (checkResult.status === 'available') {
      const size = checkResult.size
        ? ` · ${(checkResult.size / 1024 / 1024).toFixed(1)} MB`
        : ''
      return `发现新版本 v${checkResult.latestVersion ?? ''}${size}`
    }
    if (checkResult.status === 'up-to-date') {
      return `已是最新版本${checkResult.latestVersion ? `（v${checkResult.latestVersion}）` : ''}`
    }
    return '当前更新源暂无发布'
  }

  return (
    <section className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        <div className="max-w-2xl">
          <h1 className="text-lg font-semibold text-ink">关于</h1>

          {error && (
            <div className="mt-3 rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
              {error}
            </div>
          )}

          <div className="mt-4 space-y-3">
            <Section title="应用信息">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-accent-soft text-lg font-semibold text-accent-deep">
                  喵
                </span>
                <div>
                  <p className="text-sm font-medium text-ink">喵星图 MeowStarMap</p>
                  <p className="mt-0.5 text-ink-3">
                    版本 {info?.version ?? '读取中…'}
                    {info ? ` · ${info.platform} ${info.arch}` : ''}
                  </p>
                </div>
              </div>
            </Section>

            <Section title="更新源">
              <p className="text-ink-3">
                核心内置 AtomGit；其他更新源由插件提供。插件只声明更新元数据地址，
                检查更新与安装包校验由应用完成。
              </p>
              <div className="mt-2 flex items-center gap-2">
                <select
                  aria-label="更新源"
                  value={currentId}
                  disabled={saving || sources.length === 0}
                  onChange={(event) => handleSourceChange(event.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
                >
                  {sources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.label}
                      {source.origin === 'plugin' ? '（插件）' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={checking || installing || !info}
                  onClick={handleCheck}
                  className="h-8 shrink-0 rounded-md border border-[var(--border-strong)] px-3 text-xs text-ink disabled:opacity-60"
                >
                  {checking ? '检查中…' : '检查更新'}
                </button>
              </div>
              {updateHint() && (
                <div className="mt-2 flex items-center gap-2 text-xs">
                  <span className="text-ink-2">{updateHint()}</span>
                  {checkResult?.status === 'available' && (
                    <button
                      type="button"
                      disabled={installing}
                      onClick={handleInstall}
                      className="h-7 shrink-0 rounded-md bg-accent px-2.5 text-[11px] text-white disabled:opacity-60"
                    >
                      {installing ? '下载校验中…' : '下载并安装'}
                    </button>
                  )}
                </div>
              )}
              {notice && <p className="mt-2 text-xs text-accent-deep">{notice}</p>}
              <p className="mt-2 text-[11px] text-ink-3">
                当前源：{currentSource?.label ?? '…'}
                {currentSource ? `（${currentSource.origin === 'builtin' ? '内置' : `插件 ${currentSource.plugin ?? ''}`}）` : ''}
                ；安装包需通过 https 下载并匹配元数据 sha512 后才会执行。
              </p>
            </Section>

            <Section title="反馈与联系">
              <p>
                问题反馈与版本发布：
                <a
                  href={REPOSITORY_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-1 text-accent hover:underline"
                >
                  {REPOSITORY_URL}
                </a>
              </p>
            </Section>

            <Section title="致谢与开源许可">
              <p>本应用基于以下开源项目构建，感谢作者与社区：</p>
              <ul className="mt-1.5 space-y-0.5">
                {THIRD_PARTY.map(([name, license]) => (
                  <li key={name} className="flex justify-between gap-4">
                    <span>{name}</span>
                    <span className="text-ink-3">{license}</span>
                  </li>
                ))}
              </ul>
            </Section>
          </div>
        </div>
      </div>
    </section>
  )
}
