import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface RootCertificateStore {
  isInstalled(thumbprint: string): Promise<boolean>
  ensureInstalled(certificatePem: string, thumbprint: string): Promise<void>
}

function certutilPath(): string {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  return path.join(systemRoot, 'System32', 'certutil.exe')
}

/** 当前用户受信任根证书库（浏览器默认读取；无需管理员权限） */
export const windowsRootCertificateStore: RootCertificateStore = {
  async isInstalled(thumbprint) {
    if (process.platform !== 'win32') return false
    try {
      await execFileAsync(certutilPath(), ['-user', '-store', 'Root', thumbprint], {
        windowsHide: true,
        timeout: 15_000
      })
      return true
    } catch {
      return false
    }
  },

  async ensureInstalled(certificatePem, thumbprint) {
    if (process.platform !== 'win32') throw new Error('浏览器本地服务仅支持 Windows')
    if (await this.isInstalled(thumbprint)) return
    const temp = path.join(os.tmpdir(), `msm-local-ca-${process.pid}-${Date.now()}.cer`)
    try {
      fs.writeFileSync(temp, certificatePem, 'utf8')
      await execFileAsync(certutilPath(), ['-user', '-addstore', '-f', 'Root', temp], {
        windowsHide: true,
        timeout: 120_000
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`本地根证书安装失败：${detail}`)
    } finally {
      fs.rmSync(temp, { force: true })
    }
    if (!(await this.isInstalled(thumbprint))) {
      throw new Error('本地根证书安装后未在受信任根证书库中找到')
    }
  }
}
