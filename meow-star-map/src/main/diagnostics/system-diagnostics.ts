import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { AppDiagnostics } from '../../shared/contracts/domains/app'

const execFileAsync = promisify(execFile)
const CACHE_MS = 60_000
const WINDOWS_APPLICATION_ID = '55c92734-d682-4d71-983e-d6ec3f16059f'

export function windowsNameFromBuild(build: number | null): string | null {
  if (build === null) return null
  if (build >= 22000) return 'Windows 11'
  if (build >= 10240) return 'Windows 10'
  return null
}

export function activationFromCode(code: number | null): {
  status: 'activated' | 'not-activated' | 'unknown'
  detail: string
} {
  if (code === null) return { status: 'unknown', detail: '未能读取 Windows 许可状态' }
  if (code === 1) return { status: 'activated', detail: 'Windows 已激活（LicenseStatus=1）' }
  const labels: Record<number, string> = {
    0: '未授权',
    2: 'OOB 宽限期',
    3: 'OOT 宽限期',
    4: '非正版宽限期',
    5: '通知模式',
    6: '扩展宽限期'
  }
  return {
    status: 'not-activated',
    detail: `Windows 未处于已激活状态（LicenseStatus=${code}${labels[code] ? `，${labels[code]}` : ''}）`
  }
}

export function integrityFromSignature(
  packaged: boolean,
  signatureStatus: string | null,
  signer: string | null
): {
  status: AppDiagnostics['hostIntegrity']['status']
  detail: string
} {
  if (!packaged) {
    return { status: 'dev', detail: '当前为开发/未打包运行，无法按正式安装包判断完整性。' }
  }
  if (!signatureStatus) {
    return { status: 'unknown', detail: '未能读取宿主可执行文件签名。' }
  }
  const status = signatureStatus.toLowerCase()
  const signerOk = Boolean(signer && /CN=MeowStarMap/i.test(signer))
  if (status === 'valid' && signerOk) {
    return { status: 'official', detail: '宿主可执行文件签名有效，签名者为 MeowStarMap。' }
  }
  if (status === 'notsigned') {
    return { status: 'unsigned', detail: '宿主可执行文件未签名，可能是自编译或非官方构建。' }
  }
  if (signerOk) {
    return {
      status: 'untrusted',
      detail: `签名者为 MeowStarMap，但本机证书链状态为 ${signatureStatus}；可能是根证书未受信任或文件被修改。`
    }
  }
  return {
    status: 'untrusted',
    detail: `宿主签名异常：Status=${signatureStatus}，Signer=${signer ?? '无'}。可能是非官方构建或被修改。`
  }
}

function powershellPath(): string {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

async function runPowerShell(script: string): Promise<string> {
  const { stdout } = await execFileAsync(
    powershellPath(),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, timeout: 12_000, maxBuffer: 1024 * 1024 }
  )
  return stdout.trim()
}

async function readWindowsActivation(): Promise<{
  status: 'activated' | 'not-activated' | 'unknown'
  code: number | null
  detail: string
}> {
  if (process.platform !== 'win32') {
    return { status: 'unknown', code: null, detail: '非 Windows 系统，无 Windows 激活状态。' }
  }
  try {
    const stdout = await runPowerShell(
      `$items = Get-CimInstance SoftwareLicensingProduct -Filter "ApplicationID='${WINDOWS_APPLICATION_ID}' And PartialProductKey IS NOT NULL" | Select-Object -ExpandProperty LicenseStatus; if ($items) { $items -join ',' } else { '' }`
    )
    const codes = stdout
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value))
    if (codes.length === 0) return { status: 'unknown', code: null, detail: '未找到 Windows 许可产品' }
    const code = codes.includes(1) ? 1 : codes[0]!
    return { ...activationFromCode(code), code }
  } catch (error) {
    return {
      status: 'unknown',
      code: null,
      detail: `读取 Windows 激活状态失败：${error instanceof Error ? error.message : String(error)}`
    }
  }
}

async function readSignature(): Promise<{ status: string | null; signer: string | null }> {
  if (process.platform !== 'win32' || !app.isPackaged) return { status: null, signer: null }
  const executable = process.execPath.replace(/'/g, "''")
  try {
    const stdout = await runPowerShell(
      `$sig = Get-AuthenticodeSignature -LiteralPath '${executable}'; [Console]::Out.WriteLine($sig.Status.ToString()); if ($sig.SignerCertificate) { [Console]::Out.WriteLine($sig.SignerCertificate.Subject) }`
    )
    const [status, signer] = stdout.split(/\r?\n/)
    return { status: status?.trim() || null, signer: signer?.trim() || null }
  } catch {
    return { status: null, signer: null }
  }
}

async function hashFile(file: string): Promise<string | null> {
  try {
    const stat = await fs.promises.stat(file)
    if (!stat.isFile()) return null
    const hash = createHash('sha256')
    await new Promise<void>((resolve, reject) => {
      const stream = fs.createReadStream(file)
      stream.on('data', (chunk) => hash.update(chunk))
      stream.once('error', reject)
      stream.once('end', resolve)
    })
    return hash.digest('hex')
  } catch {
    return null
  }
}

/** 宿主诊断结果缓存，避免页面反复触发 PowerShell/大文件 hash */
export class SystemDiagnosticsService {
  private cached: { at: number; value: AppDiagnostics } | null = null

  async inspect(): Promise<AppDiagnostics> {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.value

    const release = os.release()
    const buildMatch = release.match(/^10\.0\.(\d+)/)
    const windowsBuild = buildMatch ? Number(buildMatch[1]) : null
    let osVersion = release
    try {
      osVersion = os.version()
    } catch {
      // 部分平台 os.version 不可用
    }

    const [activation, signature, asarSha256] = await Promise.all([
      readWindowsActivation(),
      readSignature(),
      (() => {
        const appPath = app.getAppPath()
        return appPath.endsWith('.asar') ? hashFile(appPath) : Promise.resolve(null)
      })()
    ])
    const integrity = integrityFromSignature(app.isPackaged, signature.status, signature.signer)

    const value: AppDiagnostics = {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      packaged: app.isPackaged,
      electronVersion: process.versions.electron ?? '',
      os: {
        type: os.type(),
        release,
        version: osVersion,
        windowsBuild,
        windowsName: process.platform === 'win32' ? windowsNameFromBuild(windowsBuild) : null
      },
      windowsActivation: activation,
      hostIntegrity: {
        status: integrity.status,
        signatureStatus: signature.status,
        signer: signature.signer,
        asarSha256,
        detail: integrity.detail
      }
    }
    this.cached = { at: Date.now(), value }
    return value
  }
}
