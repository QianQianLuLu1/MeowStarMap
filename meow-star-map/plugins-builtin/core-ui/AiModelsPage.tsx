// @core-change: 新增宿主内置 AI 模型入口，统一管理模型下载、选择与删除。
import { useEffect, useState } from 'react'
import { AI_TASK_LABELS, type AiModelInfo, type AiModelProgressEvent, type AiState, type AiTask } from '@shared/contracts/domains/ai'
import { invoke } from '@shared/plugin-sdk'
import { Button } from './components/ui'
import { ConfirmDialog } from './gallery/ConfirmDialog'
import { Feedback, MotionPresence } from './motion'

const TASK_ORDER: AiTask[] = ['segment', 'inpaint', 'upscale']

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function AiModelsPage() {
  const [state, setState] = useState<AiState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<AiModelInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    invoke('ai:models', undefined)
      .then((next) => {
        if (!cancelled) setState(next)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    const off = bridge?.on?.('ai:model-progress', (payload) => {
      const event = payload as AiModelProgressEvent
      setState((prev) => {
        if (!prev) return prev
        return {
          models: prev.models.map((model) =>
            model.id === event.modelId
              ? {
                  ...model,
                  state: event.state,
                  downloaded: event.state === 'ready' ? true : event.state === 'missing' ? false : model.downloaded,
                  progress: event.progress,
                  error: event.error
                }
              : model
          )
        }
      })
    })
    return () => {
      cancelled = true
      off?.()
    }
  }, [])

  const selectModel = async (task: AiTask, modelId: string): Promise<void> => {
    setBusy(modelId)
    setError(null)
    try {
      setState(await invoke('ai:model-select', { task, modelId }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const downloadModel = async (modelId: string): Promise<void> => {
    setBusy(modelId)
    setError(null)
    try {
      await invoke('ai:model-download', { modelId })
      setState((prev) =>
        prev
          ? {
              models: prev.models.map((model) =>
                model.id === modelId
                  ? { ...model, state: 'downloading', progress: 0, error: null }
                  : model
              )
            }
          : prev
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const removeModel = async (modelId: string): Promise<void> => {
    setBusy(modelId)
    setError(null)
    try {
      setState(await invoke('ai:model-remove', { modelId }))
      setRemoveTarget(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const models = state?.models ?? []
  const tasks = TASK_ORDER.filter((task) => models.some((model) => model.task === task))

  return (
    <section className="flex h-full flex-col gap-5 overflow-y-auto p-5">
      <header>
        <h1 className="text-2xl font-semibold text-ink">AI 模型</h1>
        <p className="mt-1 text-sm text-ink-2">
          本机 AI 模型由宿主统一管理，安装包不包含模型文件。插件只声明需要的 AI 任务，模型下载、选择和推理运行均由宿主完成。
        </p>
      </header>

      {error && <Feedback kind="error">{error}</Feedback>}
      {!state && !error && <Feedback kind="info">正在读取模型列表…</Feedback>}

      {tasks.map((task) => (
        <section key={task} className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold text-ink">{AI_TASK_LABELS[task]}</h2>
            <p className="mt-0.5 text-xs text-ink-3">
              {task === 'segment'
                ? '为选区等功能识别人像或主体轮廓。可同时保留高速与高质量模型按需切换。'
                : task === 'inpaint'
                  ? '用周围画面补全涂抹区域，适合消除小中型物体、路人与瑕疵。'
                  : '放大并补全画面细节。'}
            </p>
          </div>
          <div className="space-y-3">
            {models
              .filter((model) => model.task === task)
              .map((model) => {
                const downloading = model.state === 'downloading'
                const progress = model.progress ?? 0
                return (
                  <article key={model.id} className="msm-panel p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-ink">{model.name}</span>
                          {model.recommended && (
                            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] text-accent-deep">
                              推荐
                            </span>
                          )}
                          {model.selected && (
                            <span className="rounded-full bg-hover-strong px-2 py-0.5 text-[10px] text-ink-2">
                              当前使用
                            </span>
                          )}
                          <span className="rounded-full bg-hover-strong px-2 py-0.5 text-[10px] text-ink-3">
                            {formatBytes(model.sizeBytes)}
                          </span>
                          <span className="text-[10px] text-ink-3">{model.license}</span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-ink-2">{model.description}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {downloading ? (
                          <Button variant="outline" size="sm" disabled>
                            下载中…
                          </Button>
                        ) : model.downloaded ? (
                          <>
                            {!model.selected && (
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={busy !== null}
                                onClick={() => void selectModel(task, model.id)}
                              >
                                {busy === model.id ? '切换中…' : '选用'}
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy !== null}
                              onClick={() => setRemoveTarget(model)}
                              className="text-danger hover:text-danger"
                            >
                              删除
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={busy !== null}
                            onClick={() => void downloadModel(model.id)}
                          >
                            {busy === model.id ? '准备中…' : model.state === 'error' ? '重新下载' : '下载'}
                          </Button>
                        )}
                      </div>
                    </div>

                    {downloading && (
                      <div className="mt-3 space-y-1.5">
                        <div
                          className="h-1.5 overflow-hidden rounded-full bg-hover-strong"
                          role="progressbar"
                          aria-label={`${model.name} 下载进度`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(progress)}
                        >
                          <div
                            data-msm-motion="feedback"
                            className="msm-progress h-full rounded-full bg-accent"
                            style={{ transform: `scaleX(${Math.max(0, Math.min(100, progress)) / 100})` }}
                          />
                        </div>
                        <div role="status" className="flex justify-between text-[11px] text-ink-3">
                          <span>正在下载模型并校验完整性…</span>
                          <span className="tabular-nums">{Math.round(progress)}%</span>
                        </div>
                      </div>
                    )}

                    {model.state === 'error' && model.error && (
                      <Feedback kind="error" className="mt-2">{model.error}</Feedback>
                    )}
                  </article>
                )
              })}
          </div>
        </section>
      ))}

      <div className="rounded-xl border border-line bg-surface p-4 text-xs leading-relaxed text-ink-2">
        模型仅保存在本机，下载后按目录校验 SHA-256；插件不能读取模型文件，也不能自带模型权重。
        在「设置 → 插件管理」中可随时撤回插件的本机 AI 授权。
      </div>

      <MotionPresence>
        {removeTarget && (
          <ConfirmDialog
            title="删除 AI 模型"
            description={`确定删除模型「${removeTarget.name}」？删除后相关插件需要重新下载才能使用。`}
            confirmLabel="删除"
            busy={busy === removeTarget.id}
            onConfirm={() => void removeModel(removeTarget.id)}
            onCancel={() => setRemoveTarget(null)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
