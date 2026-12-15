# 全局交互动效实现清单

当前客户端已基于 `84b24dc50e33e44579efbee6f5ae01615dd371a3` 接入交互动效。上轮交接包和补丁仅保留作历史对照，运行当前客户端时无需应用旧补丁。有关使用和实测，请参阅[交互指南](UI-MOTION.md)和[兼容性报告](UI-MOTION-TEST.md)。

## 接入边界

内置按钮、表单、图库与弹窗由 `core-ui` 管理，页面挂载、标题栏、任务进度和扩展弹窗容器由 Shell 负责。两处共用同一套用户偏好和过渡规则。第三方页面、图库视图、设置分区、卡片和浮层只处理公共外框。扩展自绘内容保留自有样式、事件与状态。主进程、preload 与数据库保持原样；插件 SDK 仅新增渲染层只读 `ctx.ui.motion`（快照、变化订阅与预设时长），让插件按同一偏好适配自绘内容，契约见 [`PLUGIN-DEVELOPMENT.md`](PLUGIN-DEVELOPMENT.md)「动效适配约定」。

## 文件级改动

以下路径均在 `meow-star-map/` 内。仓库级说明同步至 `AGENTS.md`、开发指南及客户端 README。

| 位置 | 文件 | 接入或核查项 |
| --- | --- | --- |
| 客户端根目录 | `package.json`、`package-lock.json` | 固定 Motion 15.0.2，新增 4 个运行时包。检查镜像地址和安装包体积 |
| `plugins-builtin/core-ui/motion/` | `policy.ts`、`settings.ts`、`index.tsx`（新增） | 偏好解析与后台预算、偏好订阅、帧采样、动效组件及就近反馈 |
| 同上 | `policy.test.ts`、`settings.test.ts`（新增） | 异常配置、分组覆盖、减少动态、慢帧下保持完整效果和监听清理 |
| `src/renderer/src/theme/` | `motion.css`（新增）、`tokens.css`、`glass-support.ts` | 分离滤镜支持判断与硬件调度。限定控件样式作用域，保留玻璃主题与扩展自绘样式 |
| `src/shared/plugin-ui/` | `liquid-glass.tsx` | 在渲染组件内部复用法线贴图、分片生成和异步编码，公开接口不变 |
| `src/shared/plugin-sdk/` | `index.ts` | 新增只读 `ui.motion` 类型（`PluginMotionApi` / `PluginMotionState` / 分组与档位） |
| `src/renderer/src/` | `main.tsx`、`App.tsx`、`plugin-host/motion.ts`（新增） | 首帧前解析设置。接入 Provider、菜单、页面切换和状态栏，保留首页与画廊实例；向插件 ctx 注入动效偏好桥接 |
| `src/renderer/src/shell/` | `PluginErrorBoundary.tsx`、`ScrollIndicator.tsx`、`TaskOverlay.tsx` | 宿主错误、滚动指示、并发任务、未知进度与结果 |
| 同上 | `overlay-host.tsx`、`media-detail-host.tsx` | 扩展共用浮层、媒体预览、退场和焦点归还 |
| `plugins-builtin/core-ui/components/` | `MotionSettings.tsx`（新增）、`ui.tsx`、`Segmented.tsx`、`Select.tsx` | 四档五组、预览、默认值、原生交互、键盘选择与下拉退场 |

以下路径相对于 `meow-star-map/plugins-builtin/core-ui/`。

| 文件 | 接入或核查项 |
| --- | --- |
| `AppearancePage.tsx`、`SettingsPage.tsx`、`ImportPage.tsx` | 外观入口、配置保存、失焦与失败回读、目录与扫描状态 |
| `CategoriesPage.tsx`、`ProfilesPage.tsx`、`use-profiles.ts` | 修改和删除结果，保存失败不丢草稿 |
| `GalleryPage.tsx`、`RecycleBinPage.tsx` | 选中、筛选、批量操作、恢复、部分失败、第三方视图隔离 |
| `PluginsPage.tsx`、`SyncPage.tsx`、`AboutPage.tsx` | 插件生命周期、扩展设置、端点、同步及更新结果 |
| `HistoryPage.tsx`、`DiagnosticsPage.tsx` | 加载、撤销、清理和错误 |
| `gallery/DialogPortal.tsx`、`gallery/ConfirmDialog.tsx`、`gallery/ScanDialog.tsx` | Portal 作用域、Esc、焦点、再次打开时重置危险选项 |
| `gallery/DetailOverlay.tsx`、`gallery/Slideshow.tsx` | 图片变换、备注与收藏反馈，退场停止媒体、计时器和快捷键 |
| `gallery/GalleryToolbar.tsx`、`gallery/GlassControls.tsx`、`gallery/SelectionBar.tsx` | 筛选、玻璃控件、密度、批量操作栏 |
| `gallery/GridGalleryView.tsx`、`gallery/ListGalleryView.tsx`、`gallery/TimelineGalleryView.tsx` | 共用媒体策略，保留虚拟化、焦点和滚动位置 |
| `gallery/MasonryGalleryView.tsx`、`gallery/VirtualGrid.tsx`、`gallery/MediaCard.tsx` | 重排时同步尺寸和位置，缓存近期缩略图地址。图片加载、选中与收藏保持独立 |
| `gallery/HeroCarousel.tsx`、`gallery/use-wheel-scroll.ts` | 暂停轮播、隐藏停播、精简和关闭时使用原生滚动 |
| `gallery/gallery-layout.ts`、`gallery/use-gallery-window.ts`（新增） | 分配列、缓存、视口裁剪、预加载和跨布局阅读锚点 |
| `gallery/FloatingDock.tsx`、`gallery/GalleryTile.tsx`、`gallery/gallery-motion.ts`（新增） | 工具栏形变、卡片布局接续和屏外任务预算 |
| `gallery/gallery-motion.test.ts`、`gallery/hero-track.test.ts`（新增） | 位移与动画重定向、首屏优先和连续换图 |
| `gallery/scroll-motion.ts`（新增） | 滚轮输入分类、反向和按时间衰减的惯性曲线 |
| `gallery/gallery-layout.test.ts`、`gallery/scroll-motion.test.ts`（新增） | 万条媒体布局、缓存失效、断点回差、滚速和刷新率独立性 |

## 集成与运行

工作区已经安装依赖并构建。直接在 `meow-star-map/` 运行 `npm run dev`，进入「设置 → 外观 → 交互动效」。如需在另一个全新副本复现，先准备 Node.js 22.12 及以上版本，在客户端目录按顺序执行下列命令。

```powershell
npm ci
npm run rebuild:electron
npm run typecheck
npm run lint
npm test
npm run build
npm run dev
```

插件首次构建时，先在各插件目录安装依赖。随后的插件联调检查在客户端目录执行。

```powershell
npm --prefix plugins/hello-plugin run build
npm --prefix plugins/nikkisync-plugin run typecheck
npm --prefix plugins/nikkisync-plugin run smoke
```

## 连续交互核查

1. 先用独立的 `MSM_USER_DATA_DIR` 和测试图片运行真实客户端。记录帧时间、媒体 ID、首个完整可见媒体的视口横纵坐标、图片宽高以及当前列数。连续拖动、侧栏五次开合、密度连切均需在动作过程中采样。
2. 用同一批媒体往返切换四种视图，检查媒体 ID 和焦点。连续向下滚动再反向，跟踪首个反向事件之后是否仍沿原方向位移。鼠标点击或键盘滚动应能打断惯性。
3. 重复切页、进入和退出预览、加载中换图，检查是否残留透明遮罩、锁住输入或重复播放。用扩展自绘按钮检查样式隔离。
4. 切换减少动态、硬件加速和负载，验证自动模式只跟随系统减少动态偏好。持续慢帧和无硬件加速时，检查完整动效的实际中间帧、时间和玻璃滤镜。系统关闭透明效果时，深浅两套主题均应保留足够对比度。

## 回退与定位

可以先关闭单组动效定位异常，或通过全局关闭立即停用动画。设置保存在本地，不会改动相册数据。关闭时仍会加载运行时依赖，若需对比包体或启动开销，请在独立基线版本上测试。对照旧版时不要在当前工作区反向应用上轮的补丁，实时布局实现已发生变化。
