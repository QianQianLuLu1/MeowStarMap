import fs from 'node:fs'

/**
 * 从打包后的 app.asar 中读取客户端构建期注入的埋点端点。
 * 未注入 MSM_TELEMETRY_URL 的构建会把第二个候选端点编译成空串，运行时回落到本机端点。
 */
export function readClientTelemetryEndpoint(appAsar) {
  const archive = fs.readFileSync(appAsar).toString('latin1')
  const fnStart = archive.indexOf('function resolveTelemetryEndpoint')
  if (fnStart < 0) throw new Error('无法在客户端 app.asar 中定位埋点端点解析逻辑')
  const block = archive.slice(fnStart, fnStart + 512)
  const marker = block.indexOf('runtimeUrl,')
  if (marker < 0) throw new Error('无法从客户端 app.asar 解析构建期埋点端点')
  const startQuote = block.indexOf('"', marker)
  let endQuote = -1
  if (startQuote >= 0) {
    for (let index = startQuote + 1; index < block.length; index += 1) {
      if (block[index] === '\\') {
        index += 1
        continue
      }
      if (block[index] === '"') {
        endQuote = index
        break
      }
    }
  }
  if (startQuote < 0 || endQuote < 0) throw new Error('无法从客户端 app.asar 解析构建期埋点端点')
  let compiled
  try {
    compiled = JSON.parse(block.slice(startQuote, endQuote + 1))
  } catch {
    throw new Error('客户端构建期埋点端点格式异常')
  }
  if (typeof compiled !== 'string') throw new Error('客户端构建期埋点端点格式异常')
  return compiled
}

/** 发布产物必须带非空的构建期端点，返回校验通过的端点地址 */
export function verifyClientTelemetryEndpoint(appAsar) {
  const endpoint = readClientTelemetryEndpoint(appAsar).trim()
  if (!endpoint) {
    throw new Error('客户端构建未注入 MSM_TELEMETRY_URL，发布包会回落到本机端点；请设置环境变量后重新构建')
  }
  let parsed
  try {
    parsed = new URL(endpoint)
  } catch {
    throw new Error(`客户端构建期埋点端点不是合法 URL: ${endpoint}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`客户端构建期埋点端点协议必须为 http/https: ${endpoint}`)
  }
  return endpoint
}
