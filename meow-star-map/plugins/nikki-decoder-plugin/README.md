# Nikki 解码器插件（nikki.decoder）

**内置主进程插件**：随客户端发行（打包后位于 `resources/builtin-plugins/nikki.decoder`），由宿主静态装配，设置页标记「内置」，不可禁用、不可卸载，安装包同名的第三方插件会被拒绝。

本地离线解码 Nikki 游戏照片参数，供信息卡、数据报告、足迹地图等插件通过 `callOther` 调用；也可作为主进程内置插件与跨插件调用的参考实现。

- 后台 handler：`info`（DLL 自检）、`decode`（`{ id, uid? }`）、`decode-many`（`{ ids }`，≤200，结果 1MB 内）
- 数据来源：宿主 `ctx.library` 给出的文件路径；UID 优先取路径中的 9–16 位数字目录，失败时回退相机密钥
- 低清副本回退：`NikkiPhotos_LowQuality` 与 `X6Game\ScreenShot` 的文件本身不携带载荷；解出空数据（或无法解码）时自动改用同名 `NikkiPhotos_HighQuality` 副本再解一次，截图路径缺失的 UID 也从高质副本路径反推
- 返回精简字段：拍摄时间（游戏天/时分秒）、世界坐标、世界 ID、城市名（世界名，如 西西亚）、完整地点名（世界 · 地点，如 奇迹大陆 · 丽维埃拉广场）、天气、拍照模式、相机参数（焦距 mm、变焦倍率、照片内 `f/x` 光圈文本、晕影、滤镜/光源与强度、镜头旋转与位置），与游戏内相机面板口径一致；城市/地点名由 `npm run build:places` 从 `nikki-map-plugin` 的离线地图数据生成（`src/places.generated.ts`），地图更新后重新生成即可
- 同时解析 EXIF（Make/Model/Lens、ISO、光圈、曝光、焦距、拍摄时间），字段与格式化结果和宿主 `media:get-metadata` 保持一致；游戏原图通常没有 EXIF 时为 `null`
- 平台：Windows x64（原生库限制）；其他平台 `info` 返回失败，调用方应降级到 EXIF/文件时间

## 构建

```bash
cd meow-star-map/plugins/nikki-decoder-plugin
npm install
npm run build
npm run typecheck
npm run smoke   # 需要 dist 与 lib/nuan5_decryption.dll
```

开发生成 `dist/` 后重启 dev 即可加载；发行时由客户端根目录 `npm run build:builtin`（`dist:win` 自动调用）把入口、原生库与运行时依赖平铺到 `build/builtin-plugins/nikki.decoder`，再随 `extraResources` 打进安装包。插件类型为 `main-process`、`scheduled` 模式，无页面/菜单入口，常驻但不出托盘。`npm run pack` 仅用于历史 zip 产物，发布不再需要。

## 许可

`lib/nuan5_decryption.dll` 来自 [RanAxro/nikki_albums](https://github.com/RanAxro/nikki_albums)（MIT），黑盒调用、未修改；koffi 为 MIT。完整声明见 `NOTICE.txt`。
