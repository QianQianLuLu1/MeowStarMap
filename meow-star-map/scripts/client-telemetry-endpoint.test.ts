import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  readClientTelemetryEndpoint,
  verifyClientTelemetryEndpoint
} from './client-telemetry-endpoint.mjs'

const roots: string[] = []

function fakeAsar(source: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-telemetry-endpoint-'))
  roots.push(root)
  const file = path.join(root, 'app.asar')
  fs.writeFileSync(file, source, 'latin1')
  return file
}

function bundleWithEndpoint(literal: string, padding = ''): string {
  return `prefix function resolveTelemetryEndpoint(runtimeUrl = process.env.MSM_TELEMETRY_URL) {
	${padding}
	const candidates = [
		runtimeUrl,
		${literal},
		TELEMETRY_ENDPOINT_DEFAULT
	];
	for (const candidate of candidates) {
		const value = candidate?.trim();
		if (value) return value;
	}
	return TELEMETRY_ENDPOINT_DEFAULT;
}`
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root) fs.rmSync(root, { recursive: true, force: true })
  }
})

describe('客户端构建期埋点端点校验', () => {
  it('读取并校验已注入的远端端点', () => {
    const endpoint = 'https://api.qianqianlulu.cn/api/v1/telemetry/events'
    const file = fakeAsar(bundleWithEndpoint(JSON.stringify(endpoint)))
    expect(readClientTelemetryEndpoint(file)).toBe(endpoint)
    expect(verifyClientTelemetryEndpoint(file)).toBe(endpoint)
  })

  it('不限制函数体长度与端点 URL 长度', () => {
    const endpoint = `https://api.qianqianlulu.cn/${'a'.repeat(700)}`
    const file = fakeAsar(
      bundleWithEndpoint(JSON.stringify(endpoint), `const pad = '${'x'.repeat(700)}';`)
    )
    expect(verifyClientTelemetryEndpoint(file)).toBe(endpoint)
  })

  it('精确匹配 resolveTelemetryEndpoint，不误读带前缀的其它函数', () => {
    const endpoint = 'https://api.qianqianlulu.cn/api/v1/telemetry/events'
    const legacy = bundleWithEndpoint('"https://wrong.example/events"').replace(
      'function resolveTelemetryEndpoint(',
      'function resolveTelemetryEndpointLegacy('
    )
    const file = fakeAsar(`${legacy}\n${bundleWithEndpoint(JSON.stringify(endpoint))}`)
    expect(readClientTelemetryEndpoint(file)).toBe(endpoint)
  })

  it('编译值不是双引号字面量时拒绝，不跳到后面的字符串', () => {
    const source = bundleWithEndpoint(
      "'https://wrong.example/events'",
      'const later = "https://api.qianqianlulu.cn/api/v1/telemetry/events";'
    )
    const file = fakeAsar(source)
    expect(() => verifyClientTelemetryEndpoint(file)).toThrow('不是双引号字符串字面量')
  })

  it('未注入端点（编译为空串）时拒绝', () => {
    const file = fakeAsar(bundleWithEndpoint('""'))
    expect(() => verifyClientTelemetryEndpoint(file)).toThrow('未注入 MSM_TELEMETRY_URL')
  })

  it('端点不是合法 http/https URL 时拒绝', () => {
    const file = fakeAsar(bundleWithEndpoint('"not-a-url"'))
    expect(() => verifyClientTelemetryEndpoint(file)).toThrow('不是合法 URL')
  })

  it('app.asar 中找不到端点解析逻辑时拒绝', () => {
    const file = fakeAsar('unrelated bundle')
    expect(() => verifyClientTelemetryEndpoint(file)).toThrow('无法在客户端 app.asar 中定位')
  })
})
