import type { ScanComplete, ScannerStatus } from '../../shared/contracts/domains/scanner'
import { HOST_TASK_SOURCE } from '../../shared/contracts/domains/tasks'
import type { BackgroundTaskUpdate } from '../plugins/background/protocol'
import type { ScannerManager } from '../scanner/scanner-manager'

const SCANNER_TASK_LABEL = '扫描图库'

function runningScannerTask(status: ScannerStatus): BackgroundTaskUpdate {
  const message =
    status.status === 'stopping'
      ? '正在停止…'
      : status.phase === 'discovering'
        ? '正在发现可扫描目录…'
        : status.phase === 'integrity'
          ? `已扫描 ${status.scanned} · 正在校验文件`
          : `已扫描 ${status.scanned} · 已保存 ${status.saved}`
  return {
    plugin: HOST_TASK_SOURCE,
    label: SCANNER_TASK_LABEL,
    percent: null,
    message,
    state: 'running'
  }
}

function scannerTerminalTask(result: ScanComplete): BackgroundTaskUpdate {
  const state = result.success ? 'done' : result.message === '扫描已停止' ? 'cancelled' : 'error'
  return {
    plugin: HOST_TASK_SOURCE,
    label: SCANNER_TASK_LABEL,
    percent: null,
    message: result.message,
    state
  }
}

interface TaskCenterDeps {
  background: Pick<
    import('../plugins/background/manager').PluginBackgroundManager,
    'listTasks' | 'cancelTask' | 'dismissTask'
  >
  scanner: Pick<ScannerManager, 'stop'>
  broadcast: (event: 'plugins:task', task: BackgroundTaskUpdate) => void
}

/** 统一任务中心：合并插件后台长任务与宿主扫描任务，供任务页查询和操作 */
export class TaskCenter {
  private scannerTask: BackgroundTaskUpdate | null = null

  constructor(private readonly deps: TaskCenterDeps) {}

  list(): BackgroundTaskUpdate[] {
    const tasks = this.deps.background.listTasks()
    if (
      this.scannerTask &&
      (this.scannerTask.state === 'running' || this.scannerTask.state === 'error')
    ) {
      return [...tasks, { ...this.scannerTask }]
    }
    return tasks
  }

  onScannerProgress(status: ScannerStatus): void {
    if (status.status !== 'running' && status.status !== 'stopping') return
    this.setScannerTask(runningScannerTask(status))
  }

  onScannerComplete(result: ScanComplete): void {
    this.setScannerTask(scannerTerminalTask(result))
  }

  cancel(id: string): void {
    if (id === HOST_TASK_SOURCE) {
      void this.deps.scanner.stop()
      return
    }
    this.deps.background.cancelTask(id)
  }

  dismiss(id: string): void {
    if (id === HOST_TASK_SOURCE) {
      if (this.scannerTask?.state !== 'running') this.scannerTask = null
      return
    }
    this.deps.background.dismissTask(id)
  }

  private setScannerTask(task: BackgroundTaskUpdate): void {
    this.scannerTask = task
    this.deps.broadcast('plugins:task', task)
  }
}
