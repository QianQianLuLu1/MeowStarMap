import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type {
  AiModelInfo,
  AiModelProgressEvent,
  AiState,
  AiTask
} from '../../shared/contracts/domains/ai'
import { DEFAULT_AI_MODELS, findAiModel, type AiModelDefinition } from './catalog'

export type AiFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>

interface DownloadState {
  kind: 'downloading' | 'error'
  receivedBytes: number
  totalBytes: number | null
  progress: number | null
  error: string | null
}

interface AiModelStateFile {
  schema: 1
  selected: Record<string, string>
}

const MAX_MODEL_BYTES = 512 * 1024 * 1024
const HASH_READ_CHUNK = 1024 * 1024

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  const stream = fs.createReadStream(filePath, { highWaterMark: HASH_READ_CHUNK })
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 宿主统一模型管理：官方目录、在线下载校验、按任务选择与删除 */
export class AiModelManager {
  private readonly catalog: AiModelDefinition[]
  private readonly downloads = new Map<string, DownloadState>()
  private readonly downloadPromises = new Map<string, Promise<void>>()
  private readonly controllers = new Map<string, AbortController>()
  private selected: Record<string, string>

  constructor(
    private readonly modelsDir: string,
    private readonly stateFile: string,
    private readonly fetchImpl: AiFetch,
    private readonly onProgress: (event: AiModelProgressEvent) => void,
    private readonly log: (message: string) => void = () => {},
    catalog: AiModelDefinition[] = DEFAULT_AI_MODELS
  ) {
    this.catalog = catalog
    this.selected = this.loadState()
    for (const model of this.catalog) {
      const part = `${this.modelPath(model)}.part`
      try {
        if (fs.existsSync(part)) fs.rmSync(part, { force: true })
      } catch {
        /* 清理残留临时文件失败不阻断启动 */
      }
    }
  }

  private loadState(): Record<string, string> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf-8')) as Partial<AiModelStateFile>
      if (raw.schema !== 1 || !raw.selected || typeof raw.selected !== 'object') return {}
      const selected: Record<string, string> = {}
      for (const [task, id] of Object.entries(raw.selected)) {
        if (typeof id === 'string') selected[task] = id
      }
      return selected
    } catch {
      return {}
    }
  }

  private saveState(): void {
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true })
    const tmp = `${this.stateFile}.tmp`
    const payload: AiModelStateFile = { schema: 1, selected: this.selected }
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.stateFile)
  }

  modelPath(model: AiModelDefinition): string {
    return path.join(this.modelsDir, model.fileName)
  }

  private inspect(model: AiModelDefinition): { downloaded: boolean; error: string | null } {
    try {
      const stats = fs.statSync(this.modelPath(model))
      if (!stats.isFile()) return { downloaded: false, error: null }
      if (stats.size !== model.sizeBytes) {
        return { downloaded: false, error: '模型文件不完整，请重新下载' }
      }
      return { downloaded: true, error: null }
    } catch {
      return { downloaded: false, error: null }
    }
  }

  private selectedId(task: AiTask): string | null {
    const models = this.catalog.filter((model) => model.task === task)
    if (models.length === 0) return null
    const stored = this.selected[task]
    const storedModel = stored ? models.find((model) => model.id === stored) : undefined
    if (storedModel && this.inspect(storedModel).downloaded) return storedModel.id
    const recommended = models.find((model) => model.recommended) ?? models[0]
    if (recommended && this.inspect(recommended).downloaded) return recommended.id
    const downloaded = models.find((model) => this.inspect(model).downloaded)
    if (downloaded) return downloaded.id
    if (storedModel) return storedModel.id
    return recommended?.id ?? null
  }

  selectedModel(task: AiTask): AiModelDefinition | null {
    const id = this.selectedId(task)
    return id ? findAiModel(id, this.catalog) : null
  }

  getModel(modelId: string): AiModelDefinition | null {
    return findAiModel(modelId, this.catalog)
  }

  modelInfo(model: AiModelDefinition): AiModelInfo {
    const download = this.downloads.get(model.id)
    const inspected = this.inspect(model)
    const state = download?.kind === 'downloading'
      ? 'downloading'
      : inspected.downloaded
        ? 'ready'
        : inspected.error || download?.kind === 'error'
          ? 'error'
          : 'missing'
    return {
      id: model.id,
      task: model.task,
      name: model.name,
      description: model.description,
      version: model.version,
      sizeBytes: model.sizeBytes,
      license: model.license,
      recommended: model.recommended,
      selected: inspected.downloaded && this.selectedId(model.task) === model.id,
      downloaded: inspected.downloaded,
      state,
      progress: download?.kind === 'downloading' ? download.progress : inspected.downloaded ? 100 : null,
      error:
        download?.kind === 'downloading'
          ? null
          : inspected.error ?? (download?.kind === 'error' ? download.error : null)
    }
  }

  list(): AiState {
    return { models: this.catalog.map((model) => this.modelInfo(model)) }
  }

  select(task: AiTask, modelId: string): AiState {
    const model = findAiModel(modelId, this.catalog)
    if (!model || model.task !== task) throw new Error('模型不存在或不属于该 AI 任务')
    if (!this.inspect(model).downloaded) throw new Error('模型尚未下载，请先下载后再选用')
    this.selected[task] = modelId
    this.saveState()
    return this.list()
  }

  download(modelId: string): { started: boolean } {
    const model = findAiModel(modelId, this.catalog)
    if (!model) throw new Error('模型不存在')
    if (this.inspect(model).downloaded) return { started: false }
    if (this.downloadPromises.has(modelId)) return { started: true }
    const promise = this.downloadModel(model).finally(() => {
      this.downloadPromises.delete(modelId)
      this.controllers.delete(modelId)
    })
    promise.catch(() => undefined)
    this.downloadPromises.set(modelId, promise)
    return { started: true }
  }

  async downloadAndWait(modelId: string): Promise<void> {
    const model = findAiModel(modelId, this.catalog)
    if (!model) throw new Error('模型不存在')
    if (this.inspect(model).downloaded) return
    const existing = this.downloadPromises.get(modelId)
    if (existing) {
      await existing
      return
    }
    this.download(modelId)
    const promise = this.downloadPromises.get(modelId)
    if (promise) await promise
  }

  cancelDownload(modelId: string): void {
    this.controllers.get(modelId)?.abort()
  }

  remove(modelId: string): AiState {
    const model = findAiModel(modelId, this.catalog)
    if (!model) throw new Error('模型不存在')
    if (this.downloadPromises.has(modelId)) {
      throw new Error('模型正在下载，请等待下载完成后操作')
    }
    const target = this.modelPath(model)
    try {
      if (fs.existsSync(target)) fs.rmSync(target, { force: true })
    } catch (error) {
      throw new Error(`删除模型文件失败：${formatError(error)}`)
    }
    try {
      fs.rmSync(`${target}.part`, { force: true })
    } catch {
      /* ignore */
    }
    this.downloads.delete(modelId)
    if (this.selected[model.task] === modelId) {
      delete this.selected[model.task]
      this.saveState()
    }
    return this.list()
  }

  private emitProgress(model: AiModelDefinition, event: Omit<AiModelProgressEvent, 'modelId'>): void {
    this.onProgress({ modelId: model.id, ...event })
  }

  private async downloadModel(model: AiModelDefinition): Promise<void> {
    if (model.sizeBytes > MAX_MODEL_BYTES) throw new Error('模型超过宿主允许的大小上限')
    const target = this.modelPath(model)
    const part = `${target}.part`
    const initial: DownloadState = {
      kind: 'downloading',
      receivedBytes: 0,
      totalBytes: model.sizeBytes,
      progress: 0,
      error: null
    }
    this.downloads.set(model.id, initial)
    this.emitProgress(model, {
      state: 'downloading',
      receivedBytes: 0,
      totalBytes: model.sizeBytes,
      progress: 0,
      error: null
    })
    const controller = new AbortController()
    this.controllers.set(model.id, controller)
    let handle: fsp.FileHandle | null = null
    try {
      fs.mkdirSync(this.modelsDir, { recursive: true })
      const response = await this.fetchImpl(model.url, { signal: controller.signal })
      if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`)
      const totalHeader = Number(response.headers.get('content-length') ?? '')
      const totalBytes =
        Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : model.sizeBytes
      if (totalBytes > MAX_MODEL_BYTES) throw new Error('模型超过宿主允许的大小上限')
      const body = response.body
      if (!body) throw new Error('下载响应没有内容')
      handle = await fsp.open(part, 'w')
      const reader = body.getReader()
      let received = 0
      let lastEmit = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        received += value.byteLength
        if (received > MAX_MODEL_BYTES) throw new Error('模型超过宿主允许的大小上限')
        await handle.write(value)
        const now = Date.now()
        if (now - lastEmit >= 120 || received === totalBytes) {
          lastEmit = now
          const progress = Math.min(100, Math.round((received / totalBytes) * 100))
          const state: DownloadState = {
            kind: 'downloading',
            receivedBytes: received,
            totalBytes,
            progress,
            error: null
          }
          this.downloads.set(model.id, state)
          this.emitProgress(model, {
            state: 'downloading',
            receivedBytes: received,
            totalBytes,
            progress,
            error: null
          })
        }
      }
      await handle.close()
      handle = null
      if (received !== model.sizeBytes) {
        throw new Error(`模型文件大小不符（期望 ${model.sizeBytes}，实际 ${received}）`)
      }
      const digest = await hashFile(part)
      if (digest.toLowerCase() !== model.sha256.toLowerCase()) {
        throw new Error('模型文件校验失败，请重试')
      }
      await fsp.rm(target, { force: true }).catch(() => {})
      await fsp.rename(part, target)
      this.downloads.delete(model.id)
      this.emitProgress(model, {
        state: 'ready',
        receivedBytes: received,
        totalBytes: model.sizeBytes,
        progress: 100,
        error: null
      })
      this.log(`AI 模型下载完成：${model.id}`)
    } catch (error) {
      try {
        await handle?.close()
      } catch {
        /* ignore */
      }
      await fsp.rm(part, { force: true }).catch(() => {})
      const message = controller.signal.aborted ? '下载已取消' : formatError(error)
      const failed: DownloadState = {
        kind: 'error',
        receivedBytes: 0,
        totalBytes: model.sizeBytes,
        progress: null,
        error: message
      }
      this.downloads.set(model.id, failed)
      this.emitProgress(model, {
        state: 'error',
        receivedBytes: 0,
        totalBytes: model.sizeBytes,
        progress: null,
        error: message
      })
      this.log(`AI 模型下载失败：${model.id}：${message}`)
      throw new Error(message)
    }
  }
}
