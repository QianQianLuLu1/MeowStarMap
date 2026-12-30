import { utilityProcess, type UtilityProcess } from 'electron'
import type {
  AiGrant,
  AiState,
  AiTask
} from '../../shared/contracts/domains/ai'
import { AI_TASK_LABELS } from '../../shared/contracts/domains/ai'
import type { PluginManifest } from '../../shared/plugin-kernel/manifest'
import type { AiApprovalStore } from './approvals'
import type { AiModelDefinition } from './catalog'
import type { AiModelManager } from './model-manager'

const WORKER_READY_TIMEOUT_MS = 20_000
const AI_RUN_TIMEOUT_MS = 10 * 60_000

export interface AiRunRequest {
  id: number
  task: AiTask
  adapter: AiModelDefinition['adapter']
  modelPath: string
  runtimeDir: string
  image: string
  mask?: string
  scale?: number
}

export interface AiWorkerRunner {
  run(request: Omit<AiRunRequest, 'id'>): Promise<string>
  dispose(): void
}

interface WorkerMessage {
  type?: string
  id?: number
  dataUrl?: string
  message?: string
}

/** 独立 utilityProcess 中的 ONNX Runtime 推理进程；模型加载与 WASM 不占用主进程事件循环 */
export class UtilityAiWorkerRunner implements AiWorkerRunner {
  private worker: UtilityProcess | null = null
  private readyPromise: Promise<void> | null = null
  private readyResolve: (() => void) | null = null
  private seq = 0
  private readonly pending = new Map<
    number,
    { resolve: (value: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >()

  constructor(
    private readonly workerPath: string,
    private readonly log: (message: string) => void = () => {}
  ) {}

  private ensureWorker(): Promise<void> {
    if (this.worker) return this.readyPromise ?? Promise.resolve()
    const worker = utilityProcess.fork(this.workerPath, ['ai'], {
      serviceName: 'ai-worker',
      stdio: 'pipe'
    })
    this.worker = worker
    this.readyPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.failAll('本机 AI 进程启动超时')
        worker.kill()
        reject(new Error('本机 AI 进程启动超时'))
      }, WORKER_READY_TIMEOUT_MS)
      timer.unref()
      this.readyResolve = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    worker.on('message', (raw: unknown) => {
      if (this.worker !== worker) return
      this.onMessage(raw as WorkerMessage)
    })
    worker.on('exit', (code: number) => {
      if (this.worker !== worker) return
      this.worker = null
      this.readyPromise = null
      this.readyResolve = null
      this.failAll(`本机 AI 进程已退出（code=${code}）`)
      this.log(`[ai-worker] exited (${code})`)
    })
    return this.readyPromise
  }

  private onMessage(message: WorkerMessage): void {
    if (message.type === 'ready') {
      this.readyResolve?.()
      return
    }
    if (typeof message.id !== 'number') return
    const pending = this.pending.get(message.id)
    if (!pending) return
    this.pending.delete(message.id)
    clearTimeout(pending.timer)
    if (message.type === 'result' && typeof message.dataUrl === 'string') {
      pending.resolve(message.dataUrl)
    } else {
      pending.reject(new Error(message.message || '本机 AI 处理失败'))
    }
  }

  private failAll(message: string): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      this.pending.delete(id)
      pending.reject(new Error(message))
    }
  }

  async run(request: Omit<AiRunRequest, 'id'>): Promise<string> {
    await this.ensureWorker()
    const worker = this.worker
    if (!worker) throw new Error('本机 AI 进程不可用')
    const id = ++this.seq
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('本机 AI 处理超时'))
      }, AI_RUN_TIMEOUT_MS)
      timer.unref()
      this.pending.set(id, { resolve, reject, timer })
      try {
        worker.postMessage({ type: 'run', id, ...request })
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  dispose(): void {
    const worker = this.worker
    this.worker = null
    this.readyPromise = null
    this.readyResolve = null
    this.failAll('本机 AI 服务已关闭')
    try {
      worker?.kill()
    } catch {
      /* already exited */
    }
  }
}

export interface AiServiceDeps {
  models: AiModelManager
  approvals: AiApprovalStore
  getManifest(name: string): PluginManifest | undefined
  isPluginEnabled(name: string): boolean
  confirmApproval(input: {
    plugin: string
    version: string
    label: string
    tasks: AiTask[]
  }): Promise<boolean>
  confirmDownload(input: { plugin: string; model: AiModelDefinition }): Promise<boolean>
  runner: AiWorkerRunner
  runtimeDir: string
  log(message: string): void
}

/** 宿主统一 AI 服务：插件任务授权、模型选择/下载与统一推理入口 */
export class AiService {
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly deps: AiServiceDeps) {}

  state(): AiState {
    return this.deps.models.list()
  }

  select(task: AiTask, modelId: string): AiState {
    return this.deps.models.select(task, modelId)
  }

  download(modelId: string): { started: boolean } {
    return this.deps.models.download(modelId)
  }

  remove(modelId: string): AiState {
    return this.deps.models.remove(modelId)
  }

  grants(): AiGrant[] {
    return this.deps.approvals.list()
  }

  revoke(plugin: string): void {
    this.deps.approvals.forget(plugin)
  }

  private async authorizePlugin(
    plugin: string,
    manifest: PluginManifest,
    task: AiTask
  ): Promise<void> {
    const declared = manifest.ai
    if (!declared || !declared.tasks.includes(task) || !manifest.permissions.includes('ai.infer')) {
      throw new Error('插件未在清单中声明该 AI 任务或缺少 ai.infer 权限')
    }
    const status = this.deps.approvals.status(plugin, manifest.version, task)
    if (status === 'approved') return
    if (status === 'denied') {
      throw new Error('用户已拒绝插件使用本机 AI；可在「设置 → 插件管理」重置 AI 授权')
    }
    const allowed = await this.deps.confirmApproval({
      plugin,
      version: manifest.version,
      label: manifest.description || plugin,
      tasks: declared.tasks
    })
    this.deps.approvals.set(plugin, manifest.version, allowed, declared.tasks)
    if (!allowed) throw new Error('用户未授权插件使用本机 AI')
  }

  private async ensureModel(plugin: string, task: AiTask): Promise<AiModelDefinition> {
    const model = this.deps.models.selectedModel(task)
    if (!model) throw new Error(`暂无可用的 ${AI_TASK_LABELS[task]} 模型`)
    const info = this.deps.models.modelInfo(model)
    if (info.downloaded) return model
    const allowed = await this.deps.confirmDownload({ plugin, model })
    if (!allowed) {
      throw new Error(
        `AI 模型「${model.name}」尚未下载；可在「设置 → AI 模型」中下载模型或切换其他模型`
      )
    }
    try {
      await this.deps.models.downloadAndWait(model.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`AI 模型下载失败：${message}`)
    }
    return model
  }

  async run(
    plugin: string,
    input: { task: AiTask; image: string; mask?: string; scale?: number }
  ): Promise<{ dataUrl: string }> {
    if (!this.deps.isPluginEnabled(plugin)) throw new Error(`插件未启用：${plugin}`)
    const manifest = this.deps.getManifest(plugin)
    if (!manifest) throw new Error(`插件未注册：${plugin}`)
    await this.authorizePlugin(plugin, manifest, input.task)
    const model = await this.ensureModel(plugin, input.task)
    const modelPath = this.deps.models.modelPath(model)
    const run = (): Promise<string> =>
      this.deps.runner.run({
        task: input.task,
        adapter: model.adapter,
        modelPath,
        runtimeDir: this.deps.runtimeDir,
        image: input.image,
        ...(input.mask ? { mask: input.mask } : {}),
        ...(input.scale ? { scale: input.scale } : {})
      })
    const result = this.queue.then(run)
    this.queue = result.then(
      () => undefined,
      () => undefined
    )
    const dataUrl = await result
    this.deps.log(`[ai] run plugin=${plugin} task=${input.task} model=${model.id}`)
    return { dataUrl }
  }

  dispose(): void {
    this.deps.runner.dispose()
  }
}
