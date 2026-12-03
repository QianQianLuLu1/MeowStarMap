// @core-change: 新增 app:getUpdateSource / app:setUpdateSource 更新源切换通道
import { ipcMain, app } from 'electron'
import { z } from 'zod'
import type { HandlerContext } from '../handler-context'
import { schemas, wrapHandler, wrapHandlerNoArgs } from '../validator'
// 自动更新：handler 直接委托给 auto-update 模块的已初始化实例
import {
  checkForUpdates,
  downloadUpdate,
  quitAndInstall,
  getUpdateSource,
  setUpdateSource
} from '../../app/auto-update'
// 需求五.2：权限不足（E003）时由渲染层触发「一键重启并提升权限」
import { requestAdminRelaunch } from '../../app/permission'
// GPU 状态可观测：只读聚合探针（硬件加速开关态/活动显卡/特性降级/独显偏好）
import { collectGpuStatus } from '../../app/gpu-status'

/**
 * app 域 IPC handler：应用重启 / 版本号查询。
 */
export function registerAppHandlers(_ctx: HandlerContext): void {
  // ---- app 域 ----
  // 重启应用（自定义目录切换后调用）
  // 修复：用 app.quit 触发 before-quit 清理流程，确保数据库 checkpoint 和子进程 kill
  ipcMain.handle(
    'app:relaunch',
    wrapHandlerNoArgs(_ctx, async () => {
      app.relaunch()
      app.quit()
      return { relaunching: true }
    })
  )

  // 需求五.2：以管理员权限重启（目录访问被拒绝 E003 时的一键提权入口）。
  // requestAdminRelaunch 内部按打包/dev 分别走 PowerShell Start-Process -Verb RunAs 与 app.relaunch，
  // 最终会 quit 当前实例，故返回值仅在异常路径下被观察。
  ipcMain.handle(
    'app:relaunchAsAdmin',
    wrapHandlerNoArgs(_ctx, async () => {
      await requestAdminRelaunch()
      return { ok: true }
    })
  )

  // U1：获取应用版本号，避免渲染层硬编码 v2.5.0
  ipcMain.handle(
    'app:getVersion',
    wrapHandlerNoArgs(_ctx, async () => app.getVersion())
  )

  // GPU 状态只读探针：诊断面板展示硬件加速开关态/原因、活动显卡、
  // 特性降级、崩溃回退状态、独显偏好注册表应用结果（无副作用）
  ipcMain.handle(
    'app:gpu-status',
    wrapHandlerNoArgs(_ctx, async () => collectGpuStatus())
  )

  // 自动更新：渲染端主动触发检查。生产环境生效；dev 默认未初始化 ⇒ 该通道失败为
  // IPC_PRECONDITION_FAILED（唯一调用方 about-sections 的 catch 据此兜底打开仓库页），
  // 需要 dev 真检查时由 MEOW_DEV_UPDATE_FEED=1 + 仓库根 dev-app-update.yml 显式打开假更新源
  ipcMain.handle(
    'app:update:check',
    wrapHandlerNoArgs(_ctx, async () => {
      await checkForUpdates()
      return { checking: true }
    })
  )

  // 自动更新：用户确认后开始下载（autoDownload=false 时显式触发）
  ipcMain.handle(
    'app:update:download',
    wrapHandlerNoArgs(_ctx, async () => {
      await downloadUpdate()
      return { downloading: true }
    })
  )

  // 自动更新：用户确认「安装并重启」。
  // 安全约束：不再接受渲染层传入的安装器路径（避免任意 exe 执行）；自定义安装器
  // 只能由主进程在持有可信下载产物时内部调用。
  ipcMain.handle(
    'app:update:install',
    wrapHandlerNoArgs(_ctx, async () => {
      await quitAndInstall()
      return { installing: true }
    })
  )

  // 更新源：读取当前选择（'atomgit' | 'github'，持久化在 settings 的 update.source）。
  // 单独开通道而不是复用 settings:get/set：该值决定出站请求目标与安装包来源，
  // 值域校验与 provider 重配必须成对发生（见 auto-update.setUpdateSource）。
  ipcMain.handle(
    'app:getUpdateSource',
    wrapHandlerNoArgs(_ctx, async () => ({ source: getUpdateSource() }))
  )

  // 更新源：切换。落库失败会 reject（不谎报成功），渲染层据此提示并回滚选中态
  ipcMain.handle(
    'app:setUpdateSource',
    wrapHandler(_ctx, z.tuple([schemas.updateSource]), async ([source]) => {
      setUpdateSource(source)
      return { saved: true, source }
    })
  )
}
