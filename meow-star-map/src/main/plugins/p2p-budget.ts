import fs from 'node:fs'
import path from 'node:path'

export interface P2pBudgetState {
  uploadedTodayBytes: number
  uploadedMonthBytes: number
  capMbps: number
  throttled: boolean
}

export interface P2pBudgetDecision extends P2pBudgetState {
  approved: boolean
  needsConfirm: boolean
  softLimit: boolean
  message?: string
}

interface Stored {
  day: string
  month: string
  dayBytes: number
  monthBytes: number
  /** 用户已确认的额外额度，只对当前自然日/自然月有效 */
  dayGrantBytes: number
  monthGrantBytes: number
}

interface Options {
  capMbps?: number
  daySoftBytes?: number
  dayConfirmBytes?: number
  monthSoftBytes?: number
  monthConfirmBytes?: number
  now?: () => Date
}

const GB = 1024 ** 3

const DEFAULTS = {
  capMbps: 20,
  daySoftBytes: 8 * GB,
  dayConfirmBytes: 10 * GB,
  monthSoftBytes: 400 * GB,
  monthConfirmBytes: 600 * GB
}

/** 本地上行预算：自然日/自然月计量；越确认线返回 needsConfirm，由宿主弹窗。 */
export class P2pBudgetService {
  private readonly options: Required<Options>

  constructor(
    private readonly file: string,
    options: Options = {}
  ) {
    this.options = {
      capMbps: options.capMbps ?? DEFAULTS.capMbps,
      daySoftBytes: options.daySoftBytes ?? DEFAULTS.daySoftBytes,
      dayConfirmBytes: options.dayConfirmBytes ?? DEFAULTS.dayConfirmBytes,
      monthSoftBytes: options.monthSoftBytes ?? DEFAULTS.monthSoftBytes,
      monthConfirmBytes: options.monthConfirmBytes ?? DEFAULTS.monthConfirmBytes,
      now: options.now ?? (() => new Date())
    }
  }

  state(): P2pBudgetState {
    const stored = this.read()
    return {
      uploadedTodayBytes: stored.dayBytes,
      uploadedMonthBytes: stored.monthBytes,
      capMbps: this.options.capMbps,
      throttled: false
    }
  }

  authorize(bytes: number): P2pBudgetDecision {
    assertBytes(bytes)
    const stored = this.read()
    const projectedDay = safeProjected(stored.dayBytes, bytes)
    const projectedMonth = safeProjected(stored.monthBytes, bytes)
    const softLimit =
      projectedDay >= this.options.daySoftBytes || projectedMonth >= this.options.monthSoftBytes
    const needsConfirm =
      bytes > 0 &&
      (projectedDay > this.options.dayConfirmBytes + stored.dayGrantBytes ||
        projectedMonth > this.options.monthConfirmBytes + stored.monthGrantBytes)
    return {
      ...this.toState(stored),
      approved: true,
      needsConfirm,
      softLimit,
      ...(needsConfirm
        ? {
            message: `本次传输约 ${formatGb(bytes)}，预计今日上传 ${formatGb(projectedDay)}、本月 ${formatGb(projectedMonth)}，将超过确认线。`
          }
        : {})
    }
  }

  /** 用户确认本次传输后放宽当前自然日/自然月的额度，覆盖本次预计字节数。 */
  confirm(bytes: number): void {
    assertBytes(bytes)
    if (bytes === 0) return
    const current = this.current()
    const projectedDay = safeProjected(current.dayBytes, bytes)
    const projectedMonth = safeProjected(current.monthBytes, bytes)
    current.dayGrantBytes = Math.max(
      current.dayGrantBytes,
      Math.max(0, projectedDay - this.options.dayConfirmBytes)
    )
    current.monthGrantBytes = Math.max(
      current.monthGrantBytes,
      Math.max(0, projectedMonth - this.options.monthConfirmBytes)
    )
    this.write(current)
  }

  /** 记录实际发送字节；超出用户已确认的额度时返回 paused。 */
  report(bytes: number): P2pBudgetState & { paused: boolean; message?: string } {
    assertBytes(bytes)
    const current = this.current()
    current.dayBytes = safeProjected(current.dayBytes, bytes)
    current.monthBytes = safeProjected(current.monthBytes, bytes)
    this.write(current)
    const paused =
      current.dayBytes > this.options.dayConfirmBytes + current.dayGrantBytes ||
      current.monthBytes > this.options.monthConfirmBytes + current.monthGrantBytes
    return {
      ...this.toState(current),
      paused,
      ...(paused
        ? { message: '已超过本地上传确认线，传输暂停；确认后可继续本次传输。' }
        : {})
    }
  }

  private toState(stored: Stored): P2pBudgetState {
    return {
      uploadedTodayBytes: stored.dayBytes,
      uploadedMonthBytes: stored.monthBytes,
      capMbps: this.options.capMbps,
      throttled: false
    }
  }

  private current(): Stored {
    const now = this.options.now()
    const day = localDate(now)
    const month = day.slice(0, 7)
    const stored = this.readRaw()
    return {
      day,
      month,
      dayBytes: stored?.day === day ? stored.dayBytes : 0,
      monthBytes: stored?.month === month ? stored.monthBytes : 0,
      dayGrantBytes: stored?.day === day ? stored.dayGrantBytes : 0,
      monthGrantBytes: stored?.month === month ? stored.monthGrantBytes : 0
    }
  }

  private read(): Stored {
    return this.current()
  }

  private readRaw(): Stored | null {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Stored>
      if (
        typeof parsed.day === 'string' &&
        typeof parsed.month === 'string' &&
        Number.isFinite(parsed.dayBytes) &&
        Number.isFinite(parsed.monthBytes)
      ) {
        return {
          day: parsed.day,
          month: parsed.month,
          dayBytes: Math.max(0, Number(parsed.dayBytes)),
          monthBytes: Math.max(0, Number(parsed.monthBytes)),
          dayGrantBytes: nonNegative(parsed.dayGrantBytes),
          monthGrantBytes: nonNegative(parsed.monthGrantBytes)
        }
      }
    } catch {
      // 首次运行或文件损坏按 0 处理
    }
    return null
  }

  private write(stored: Stored): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const temp = `${this.file}.tmp`
    fs.writeFileSync(temp, JSON.stringify(stored))
    fs.renameSync(temp, this.file)
  }
}

function assertBytes(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('上传字节数不合法')
}

function safeProjected(total: number, bytes: number): number {
  const projected = total + bytes
  if (!Number.isSafeInteger(projected)) throw new Error('上传字节数不合法')
  return projected
}

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function localDate(date: Date): string {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

function formatGb(bytes: number): string {
  return `${(bytes / GB).toFixed(2)} GB`
}
