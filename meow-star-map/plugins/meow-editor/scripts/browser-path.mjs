import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

export function browserPath() {
  const { BROWSER_PATH, CHROME_PATH, EDGE_PATH, ProgramFiles, LOCALAPPDATA } = process.env
  const override = BROWSER_PATH || CHROME_PATH || EDGE_PATH
  const candidates = override ? [override] : [
    ...[ProgramFiles, process.env['ProgramFiles(x86)'], LOCALAPPDATA].filter(Boolean).flatMap(root => [
      join(root, 'Google/Chrome/Application/chrome.exe'),
      join(root, 'Microsoft/Edge/Application/msedge.exe')
    ]),
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    chromium.executablePath()
  ]
  const found = candidates.find(path => existsSync(path))
  if (!found) throw Error('未找到浏览器，请将 CHROME_PATH 或 EDGE_PATH 设为可执行文件路径')
  return found
}
