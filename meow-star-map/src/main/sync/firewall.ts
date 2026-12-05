import { execFile } from 'node:child_process'
import path from 'node:path'

export const FIREWALL_RULE_NAME = 'MeowStarMap LAN'
export type FirewallStatus = 'present' | 'missing' | 'unknown'

const POWERSHELL_TIMEOUT_MS = 15_000
const ELEVATED_TIMEOUT_MS = 120_000

function run(command: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, windowsHide: true }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout)
    })
  })
}

/** 查询本机是否已有应用级入站放行规则（只读，无需管理员；规则按程序路径生效） */
export async function getFirewallStatus(): Promise<FirewallStatus> {
  if (process.platform !== 'win32') return 'unknown'
  try {
    const stdout = await run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-NetFirewallRule -DisplayName '${FIREWALL_RULE_NAME}' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty DisplayName`
      ],
      POWERSHELL_TIMEOUT_MS
    )
    return stdout.trim() ? 'present' : 'missing'
  } catch {
    return 'unknown'
  }
}

export async function addFirewallRule(exePath: string): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const script = buildAddRuleScript(exePath)
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  try {
    await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      ELEVATED_TIMEOUT_MS
    )
    return true
  } catch {
    return false
  }
}

/** netsh 需要每个参数整体为一个 token；路径/规则名含空格时在参数内加双引号 */
export function buildAddRuleScript(exePath: string): string {
  const netsh = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'netsh.exe')
  const args = [
    'advfirewall',
    'firewall',
    'add',
    'rule',
    `name="${FIREWALL_RULE_NAME}"`,
    'dir=in',
    'action=allow',
    `program="${exePath}"`,
    'enable=yes',
    'profile=private,domain',
    'description="MeowStarMap LAN sync"'
  ]
  const list = args.map(psQuote).join(',')
  return `$p = Start-Process -FilePath ${psQuote(netsh)} -ArgumentList @(${list}) -Verb RunAs -Wait -PassThru; exit $p.ExitCode`
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}
