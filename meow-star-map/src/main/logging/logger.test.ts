import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { JsonLineFileSink, Logger, type LogEntry, type LogSink } from './logger'

describe('标准日志', () => {
  it('输出固定结构的条目：时间/级别/模块/事件/消息/字段', () => {
    const seen: LogEntry[] = []
    const logger = new Logger({ now: () => new Date('2026-12-04T13:30:00.000Z') })
    logger.subscribe((entry) => seen.push(entry))

    logger.event('warn', 'database', 'db.slow', '查询较慢', { ms: 120 })

    expect(seen).toEqual([
      {
        time: '2026-12-04T13:30:00.000Z',
        level: 'warn',
        scope: 'database',
        event: 'db.slow',
        message: '查询较慢',
        data: { ms: 120 }
      }
    ])
  })

  it('低于 minLevel 的日志不进入 sink 与订阅者', () => {
    const sink: LogSink = { write: vi.fn() }
    const subscriber = vi.fn()
    const logger = new Logger({ sinks: [sink], minLevel: 'warn' })
    logger.subscribe(subscriber)

    logger.debug('app', 'debug')
    logger.info('app', 'info')
    logger.warn('app', 'warn')

    expect(sink.write).toHaveBeenCalledTimes(1)
    expect(subscriber).toHaveBeenCalledTimes(1)
    expect(subscriber.mock.calls[0]![0]).toMatchObject({ level: 'warn', message: 'warn' })
  })

  it('订阅者与 sink 抛错不影响其他订阅者与调用方', () => {
    const survivor = vi.fn()
    const logger = new Logger({
      sinks: [
        {
          write: () => {
            throw new Error('disk full')
          }
        }
      ]
    })
    logger.subscribe(() => {
      throw new Error('observer boom')
    })
    logger.subscribe(survivor)

    expect(() => logger.info('app', '仍然写入')).not.toThrow()
    expect(survivor).toHaveBeenCalledTimes(1)
  })

  it('文件 sink 每行一个 JSON，并按上限轮转', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'msm-log-'))
    const file = path.join(dir, 'main.log')
    try {
      const sink = new JsonLineFileSink(file, 1)
      sink.write({ time: 't1', level: 'info', scope: 'app', message: 'a' })
      sink.write({ time: 't2', level: 'info', scope: 'app', message: 'b' })
      sink.write({ time: 't3', level: 'info', scope: 'app', message: 'c' })

      const lines = readFileSync(file, 'utf8').trim().split('\n')
      expect(lines).toHaveLength(1)
      expect(JSON.parse(lines[0]!).message).toBe('c')

      const rotated = readFileSync(`${file}.1`, 'utf8').trim().split('\n')
      expect(rotated).toHaveLength(1)
      expect(JSON.parse(rotated[0]!).message).toBe('b')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
