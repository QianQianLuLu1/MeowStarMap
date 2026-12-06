# NikkiSync 同步插件（参考实现）

基于宿主 hybrid 能力的第三方插件参考实现，按 NikkiSync Protocol v1 提供只读局域网同步：

- 一次性配对令牌与 NS1 二维码内容、设备公钥入库、Ed25519 请求签名校验
- `GET /v1/server`、`POST /v1/pair`、资产列表/详情、资源流（宿主负责 Range/206）、
  `GET /v1/changes`、JPEG 无损 EXIF 导出、`/ws/v1` 事件
- 媒体与变更数据来自宿主 `ctx.library`；TLS、监听端口、授权与防火墙由宿主负责

## 构建与安装

```bash
cd meow-star-map/examples/nikkisync-plugin
npm install
npm run build   # dist/index.js + dist/background.js
npm run pack    # release/nikkisync.companion-1.0.0.zip
```

客户端「设置 → 插件管理 → 安装插件」选择 zip，首次监听会弹出授权窗。
安装后打开侧边栏「同步」页，在插件卡片内生成配对二维码、管理设备。

## 结构

```
manifest.json               清单（hybrid + net.listen + library.read + main.handlers）
src/background/index.ts     后台入口：监听、图库缓存、状态快照、UI 命令 handler
src/background/router.ts    v1 路由与响应
src/background/auth.ts      Ed25519 请求签名校验（移植自 legacy）
src/background/pairing.ts   配对令牌/设备（ctx.storage 持久化）
src/background/library.ts   只读图库缓存与增量变更
src/background/row-mappers.ts  媒体行 → v1 协议映射（移植自 legacy）
src/background/jpeg-export.ts  无损 JPEG EXIF 导出（移植自 legacy）
src/renderer/index.jsx      设置分区：状态、配对二维码、设备列表
```

## 已知限制

- 变更记录由图库 `updated_at` 推导（无独立 journal），同毫秒批量更新的游标可能合并；
- 只读协议：元数据 PATCH 返回 `bad_request`（与 legacy 一致）；
- 服装/套装搜索与统计返回空结果；动态照片（motion）未接入；
- 渲染层通过 `ctx.handlers.call('command'/'snapshot')` 直达后台，后台状态变化经 `ctx.events.emit('change')` 推送（远端 HTTP 配对/撤销保留 15s 低频兜底）。
