# Nikki 解码器插件（nikki.decoder）

主进程插件：本地离线解码 Nikki 游戏照片参数，供信息卡、数据报告、足迹地图等插件通过 `callOther` 调用。

- 后台 handler：`info`（DLL 自检）、`decode`（`{ id, uid? }`）、`decode-many`（`{ ids }`，≤200，结果 1MB 内）
- 数据来源：宿主 `ctx.library` 给出的文件路径；UID 优先取路径中的 9–16 位数字目录，失败时回退相机密钥
- 返回精简字段：拍摄时间（游戏天/时分秒）、世界坐标、世界 ID、天气、拍照模式、相机参数（焦距 mm、变焦倍率、照片内 `f/x` 光圈文本、晕影、滤镜/光源与强度、镜头旋转与位置），与游戏内相机面板口径一致
- 同时解析 EXIF（Make/Model/Lens、ISO、光圈、曝光、焦距、拍摄时间），字段与格式化结果和宿主 `media:get-metadata` 保持一致；游戏原图通常没有 EXIF 时为 `null`
- 平台：Windows x64（原生库限制）；其他平台 `info` 返回失败，调用方应降级到 EXIF/文件时间

## 构建与安装

```bash
cd meow-star-map/plugins/nikki-decoder-plugin
npm install
npm run build
npm run typecheck
npm run smoke   # 需要 dist 与 lib/nuan5_decryption.dll
npm run pack    # release/nikki.decoder-1.0.0.zip
```

客户端「设置 → 插件管理 → 安装插件」选择 zip。插件类型为 `main-process`，无页面/菜单入口；`scheduled` 模式常驻但不出托盘。

## 许可

`lib/nuan5_decryption.dll` 来自 [RanAxro/nikki_albums](https://github.com/RanAxro/nikki_albums)（MIT），黑盒调用、未修改；koffi 为 MIT。完整声明见 `NOTICE.txt`。
