# 宿主检查（host-doctor）

故障诊断外部插件，入口在「设置 → 插件设置 → 宿主检查」，不占用左侧导航菜单。首版覆盖：

- 系统：Windows 版本/Build、Windows 激活状态
- 宿主完整性：打包状态、Authenticode 签名、签名者、app.asar SHA-256
- UI 异常：根节点/语义令牌/视口/侧栏挂载与对比度/可疑空白浮层/破图/页面横向溢出
- 插件状态：禁用原因、异常插件、未签名第三方插件
- 网络：官方 API 可达性与响应耗时

结果以「正常 / 警告 / 异常」汇总，每个异常/警告项附带对应解决方案，可一键复制文本报告。不修改宿主配置，不自动修复。

```bash
npm install
npm run typecheck
npm run pack   # release/meow-star-map.host-doctor-3.0.5.zip
```

发布前在管理后台以 `meow-star-map.host-doctor` 创建插件并上传 zip。
