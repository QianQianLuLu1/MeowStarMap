/**
 * 自定义更新源插件：不渲染界面，只通过 manifest 声明一个可配置更新源。
 * 地址在「关于」页填写，检查/下载/校验仍由主进程完成。
 */
export function activate(): void {
  // 更新源由宿主根据 manifest.updateProviders 注册
}
