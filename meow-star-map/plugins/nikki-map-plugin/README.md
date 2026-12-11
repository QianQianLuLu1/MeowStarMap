# 足迹地图（nikki.map）

在「奇迹大陆大地图」上渲染照片里的游戏世界坐标，底图随插件离线发布：

- 离线底图随插件发布：奇迹大陆（世界 1）用 z6 底图按 4×4 拆成 16 张 4096px WebP（`assets/maps/1-q<行>-<列>.webp`，约 17MB 总计），按需加载；其余世界为单张 4096px 图。官方更新地图时重新生成并发布新版本
- 3.0 西西亚：叠纸旧版地图 API 尚未更新，底图取自 TapTap 官方内置地图 z12 瓦片，按 4×4 拼成 8192px WebP（`assets/maps/90000001-q<行>-<列>.webp`，约 1.5MB）；照片坐标用世界 1 户外坐标经相似变换映射到西西亚本地坐标（用学院 / 音乐厅 / 博物馆地标校准，残差约 30–40 单位），室内关卡坐标按固定点位映射
- Leaflet + 官网同款 CRS（`lng=x`、`lat=-y`，`transformation/scale` 照抄官网）；底图通过宿主只读 `plugin://nikki.map/assets/...` 协议加载（`no-store` 防旧图缓存），不联网、无瓦片失败；渲染层按当前 zoom 从大图裁切，避免二次放大发糊
- 官方地名分层展示：区域名常显，传送点/资源点放大后显示（`menuId=1` 为大区域）
- 世界 1 的底图是「奇迹大陆」全图（含心愿原野、伊赞之土等多个地区，心愿原野只位于右下角），不要把它当成单一地区；多世界可切换，没有离线底图的世界不绘制
- 点击圆点（含 18px 命中范围）弹出照片预览：文件名、世界、坐标、游戏时间、在暖暖地图打开
- 世界归属优先使用照片解码的 WorldID，其次按配置多边形与 zRange 推断，最后回退默认世界；没有离线底图的世界不绘制，标题显示「N 张无法定位（缺世界底图）」
- 定位方式与社区工具一致：采用 `api.infinitymomo.com` 的远端正射配置（每世界 `xScale/xBias/yScale/yBias` 线性变换 + 多边形世界归属）；照片坐标按世界宽度先归一到变换区间，再换算成官方地图 lat/lng
- 坐标来自 `nikki.decoder` 的 `decode-many`；未收录底图的世界单独计数，不猜测绘制；首次解析带进度，结果按媒体修改时间缓存

> 底图版权归叠纸游戏所有，页面内已标注来源。

## 构建与安装

```bash
cd meow-star-map/plugins/nikki-map-plugin
npm install
npm run build && npm run typecheck
npm run pack   # release/nikki.map-1.0.0.zip（包含 assets/maps 离线底图）
```

`nikki.decoder` 已随客户端内置并始终启用，无需单独安装。本插件按「设置 → 插件管理 → 安装插件」选择 zip 安装。

## 更新离线地图

底图由官方瓦片生成：按世界下载 `https://assets.papegames.com/maps/<目录>/{z}-{x}-{y}.webp`。心愿原野用 z6 瓦片按 4×4 拼成 16 张 4096px WebP；其余世界用 z4 拼单张 4096px。西西亚暂从 TapTap 官方内置地图取 z12 瓦片（每张 256px PNG）按 4×4 拼成 8192px，坐标变换参数与室内点位见 `src/index.tsx` 的 `CICIA_AFFINE` / `CICIA_INDOOR`。同时刷新 `src/maps.generated.ts`（世界名、mapSize、grid、地名分层）。改完重新构建打包即可。
