import { useEffect, useState } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'
import { IconRefresh } from '@shared/plugin-ui/icons'
import { Button } from '../components/ui'
import { InfoRow } from './InfoRow'
import {
  requestNikkiParams,
  type NikkiParamsResult,
  type ParamsGroup
} from './nikki-params'

type CardState = { phase: 'loading' } | NikkiParamsResult

const FALLBACK_ERROR: NikkiParamsResult = {
  phase: 'error',
  groups: [],
  warnings: [],
  message: '参数解析失败，请稍后重试。',
  canRetry: true
}

function LoadingBody() {
  return (
    <div role="status" aria-live="polite" aria-label="正在解析照片参数" className="mt-2 min-h-[96px]">
      <p className="text-[11px] text-ink-3">正在解析照片参数…</p>
      <div className="mt-2 space-y-2" aria-hidden>
        <div className="msm-skeleton h-3 w-full rounded-full bg-hover-strong" />
        <div className="msm-skeleton h-3 w-5/6 rounded-full bg-hover-strong" />
        <div className="msm-skeleton h-3 w-2/3 rounded-full bg-hover-strong" />
      </div>
    </div>
  )
}

function ReadyBody({
  groups,
  warnings,
  status
}: {
  groups: ParamsGroup[]
  warnings: string[]
  status?: string
}) {
  const warningText = warnings.join('；')
  return (
    <div className="mt-1">
      {groups.map((group, index) => (
        <div
          key={group.id}
          className={index > 0 ? 'mt-2 border-t border-[var(--border-subtle)] pt-2' : ''}
        >
          <h4 className="text-[11px] text-ink-3">{group.title}</h4>
          <div className="mt-0.5">
            {group.rows.map((row) => (
              <InfoRow key={row.label} label={row.label} value={row.value} />
            ))}
          </div>
        </div>
      ))}
      {warningText && (
        <p className="mt-1 border-t border-[var(--border-subtle)] pt-2 text-[10px] leading-relaxed text-ink-3">
          {status === 'partial' ? '部分字段未能解析：' : '提示：'}
          {warningText}
        </p>
      )}
    </div>
  )
}

function MessageBody({
  message,
  code,
  actionLabel,
  canRetry,
  tone = 'muted',
  onRetry
}: {
  message: string
  code?: string
  actionLabel: string
  canRetry: boolean
  tone?: 'muted' | 'error'
  onRetry(): void
}) {
  return (
    <div className="mt-2">
      <p
        role={tone === 'error' ? 'alert' : 'status'}
        className={`text-[11px] leading-relaxed ${tone === 'error' ? 'text-ink-2' : 'text-ink-3'}`}
      >
        {message}
      </p>
      {code && <p className="mt-1 break-all text-[10px] text-ink-3">代码：{code}</p>}
      {canRetry && (
        <div className="mt-2">
          <Button variant="outline" size="sm" onClick={onRetry}>
            <IconRefresh size={12} aria-hidden />
            {actionLabel}
          </Button>
        </div>
      )}
    </div>
  )
}

export function NikkiParamsCard({
  file
}: {
  file: Pick<MediaFileDto, 'id' | 'fileType' | 'filePath'>
}) {
  const { id, fileType, filePath } = file
  const [state, setState] = useState<CardState>({ phase: 'loading' })
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState({ phase: 'loading' })
    requestNikkiParams((input) => invoke('plugins:handler-call', input), {
      id,
      fileType,
      filePath
    })
      .then((result) => {
        if (!cancelled) setState(result)
      })
      .catch(() => {
        if (!cancelled) setState(FALLBACK_ERROR)
      })
    return () => {
      cancelled = true
    }
  }, [id, fileType, filePath, retryTick])

  const retry = (): void => setRetryTick((tick) => tick + 1)
  const hint =
    state.phase === 'loading'
      ? '解析中'
      : state.phase === 'ready' && (state.status === 'partial' || state.warnings.length > 0)
        ? '部分字段'
        : undefined

  return (
    <section
      className="mt-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] p-3"
      aria-label="参数"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="shrink-0 text-[11px] font-medium text-ink-3">参数</h3>
        {hint && <span className="min-w-0 truncate text-[10px] text-ink-3">{hint}</span>}
      </div>

      {state.phase === 'loading' && <LoadingBody />}

      {state.phase === 'ready' && (
        <ReadyBody groups={state.groups} warnings={state.warnings} status={state.status} />
      )}

      {state.phase === 'empty' && (
        <MessageBody
          message={state.message ?? '这张照片没有可解析的拍照参数。'}
          actionLabel="重新检测"
          canRetry={state.canRetry}
          onRetry={retry}
        />
      )}

      {state.phase === 'unavailable' && (
        <MessageBody
          message={state.message ?? '未检测到可用的 Nikki 解码器插件。'}
          code={state.code}
          actionLabel="重新检测"
          canRetry={state.canRetry}
          onRetry={retry}
        />
      )}

      {state.phase === 'error' && (
        <MessageBody
          message={state.message ?? '参数解析失败，请稍后重试。'}
          code={state.code}
          actionLabel="重新解析"
          canRetry={state.canRetry}
          tone="error"
          onRetry={retry}
        />
      )}
    </section>
  )
}