# Changelog | 变更日志

本项目所有重要变更记录于此；格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [语义化版本](https://semver.org/lang/zh-CN/spec/v2.0.0.html)。

> **精简口径（2026-12-03 起）**：本文件只保留**当前版本与上一版本**的要点，更早版本各留一行摘要。
> 完整历史（逐轮审查记录、重打包流水、产物哈希与取证细节）已归档到门禁仓 `NikkiGallery-Gates/docs/release/CHANGELOG-archive.md`；追溯某轮回记录请按条目里的 commit 短哈希走 `git log`。

## [Unreleased] | 未发布

新增、即将在下个版本发布的功能或修复。

---

## [2.5.7] - 2026-11-21

> 2.5.7：正式版定版（由 2.5.7-beta 预提交收口演进，beta 轮条目随本节发布）。四处版本声明位（`package.json` / lock 根与 `packages[""]` / preview mock / `release/latest.yml`）同步为 2.5.7，安装包名 `MeowStarMap-Setup-2.5.7.exe`。

### Added | 新增

- **Tauri 自研安装器与正式更新链路**：Windows 分步安装器（全新安装 / 覆盖升级 / 取消回滚 / 旧版 SQLite WAL 迁移 / 单文件内嵌 payload / 进度与日志 / 卸载）；应用侧 `install-manifest.json` 原子写入，更新包取 electron-updater 的可信路径并二次校验。CI 与本地同源产出 NSIS + Tauri 双安装器，`latest.yml` 指向 Tauri；同版本客户端不立即自动升级，新链路从下一版本生效。
- **外部参考数据管道（阶段 1）**：manifest 检查 → 下载（sha256 完整性 / GCM 兜底）→ 7 天磁盘缓存（负缓存 / 冷却 / 去重）→ `media://` 本地供图，渲染层禁直连。
- **拍摄参数解析扩展（阶段 2）**：新增拍照模式 / 风力 / 风向 / 联机信息解析与三组数值→名称映射。
- **枚举与名称映射梳理（阶段 3）**：`enum-mappings.ts` 映射与上游语言包取值对齐，收口 `NETWORK_IMAGE_KINDS`。
- **世界地图定位（阶段 4）**：瓦片主机封闭集（仅官方 `assets.papegames.com`），Leaflet 直连、不缓存不代理。
- **参考数据 CDN 图片合规接入（阶段 5）**：按 RanAxro/nikki_albums#20 与 dastrokes/gongeo.us-nikki-tracker#218 授权接入 `cdn.gongeo.us` / `cdn.nikkialbums.com`，CSP 追加 `assets.papegames.com`，署名四处同步。
- **同步控制台重构**：IA 对齐上游、提升为 sync-gallery 二级界面、灵感库拆为独立二级页、新增自动启用与开机自启设置、诊断日志体系系统性完善。
- **NikkiSync PC 端对齐上游**：`4cb71e2`（v1.0.31）与 `6bdab4b`（v1.0.41-beta）能力同步（Windows-Shell G1–G7、控制台六通道、图库拉齐链），打包前审查修复随之收口。
- **应用图标全槽位生效**：dev 窗口 / 任务栏 / favicon / 预览版 / NSIS / AUMID 全覆盖。

### Fixed | 修复

- 未发布变更多轮全面审查（并发写入与锁粒度、下载限流、协议注入、异步生命周期、资源释放、控制台竞态）逐轮修复，均以 TDD 红-绿闭环。
- 网络可达仍误报「网络繁忙」：更新错误归类补齐传输层信号。
- 软件渲染机器滚动白/黑闪：自动降级 glass-lite。
- 图库识别数量恒 500：新增 `countMediaByType` 真计数（`typeCounts`）并修复逐页拉齐链。
- scanner 心跳看门狗补睡眠/唤醒宽限；mDNS 默认值与常量分叉收口；回收站孤儿页分页与错误文案收口。

> 审查取证见提交 `0138f73` 与 `128bdc6`，各轮结论以本节条目与其 commit 短哈希为准。

### Changed | 变更

- 2.5.7 同源双包（2026-11-28）：同一 `release/win-unpacked` 产物（`app.asar` SHA-256 `e56213ce…`），`MeowStarMap-Setup-2.5.7.exe` 333,143,446 字节。
- 版本声明位 5 处同步：`package.json` / lock 根 / lock `packages[""]` / preview mock / `release/latest.yml`。
- **许可证合规与第三方署名**：新增 `THIRD_PARTY_NOTICES`，MIT 静态语言底座逐字保留上游许可（`THIRD_PARTY_NOTICES` 第 4 节），README / 关于页 / zh-CN 声明键 / 本文件四处同步。

---

## [2.5.6] - 2026-11-01

> 全屏预览与同步图库缺陷修复的收口定版。

- 新增「同步图库自定义照片目录」（可替代系统默认路径，留空回退自动发现），保存即生效。
- 修复全屏预览工具栏点击无响应、切换抖动、放映状态机三处收口；回收站清空失败不再谎报成功；启动闪退设备补 GPU 三级兼容阶梯与取证。
- 图库识别数量恒 500 改为服务端真值，清偿 DEBT-053…059；共鸣录「我的衣橱」六类实体图片接入 `cdn.gongeo.us` 热链。

---

## 更早版本（摘要） | Older Releases

> 完整记录见门禁仓 `NikkiGallery-Gates/docs/release/CHANGELOG-archive.md`。

- **[2.5.6-beta] - 2026-10-27**：全面审查后的缺陷修复定版，追加完整搭配码面板。
- **[2.5.5] - 2026-10-23**：自 2.5.5-beta 定档，不引入新功能；追加正式插画图标与 exe PE 资源编辑。
- **[2.5.5-beta] - 2026-10-16**：设备同步（NikkiSync 协议 v1）整装发布——sync-integration 阶段 0–6 与联调审查修复；同轮含设置页导航整合、全屏翻页、水印与导出通道修复。
- **[2.5.3] - 2026-10-11**：2026-10-01 首发，10-11 重打包并追加变更。
- **[2.5.2] - 2026-09-30**、**[2.5.1] - 2026-09-08**、**[2.5.0] - 2026-09-06**：2.5 系列功能迭代与缺陷修复。
- **[2.3.5] - 2026-08-01**、**[2.3.0] - 2026-07-30**：2.3 系列，相册管理主体成型。
- **[2.2.0] - 2026-07-10**、**[2.1.0] - 2026-06-15**、**[2.0.0] - 2026-05-20**、**[1.0.0] - 2026-03-01**：早期版本。

---

## 编写规范 | Writing Guidelines

1. 每个版本用 `## [版本号] - YYYY-MM-DD`；未发布用 `## [Unreleased]`。
2. 分类顺序：Added → Changed → Deprecated → Removed → Fixed → Security。
3. 条目写「做了什么 + 为什么」，尽量一行说完；关联 Issue 用 `(#123)`；破坏性变更加 **BREAKING:** 前缀并写迁移方式。
4. 发版时把 `[Unreleased]` 整体复制为新区块并清空原区块；同版本重打包前同样要先收口。
5. 只保留当前与上一版本的要点，更早版本各留一行摘要，全文归档到门禁仓。

## 链接定义 | Link References

[Unreleased]: https://github.com/QianQianLuLu1/MeowStarMap/compare/v2.5.7...HEAD
[2.5.7]: https://github.com/QianQianLuLu1/MeowStarMap/releases
[2.5.6]: https://github.com/QianQianLuLu1/MeowStarMap/releases

## English Version | 英文说明

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Keep only the current and previous release details inline; older releases get a one-line summary each, with the full history archived in the gate repo (`NikkiGallery-Gates/docs/release/CHANGELOG-archive.md`).

## 开发者信息 / 作者与社交平台

- **抖音**：纤璐不会玩摄影 ([主页链接](https://v.douyin.com/Dx67wYkw48A/))
- **小红书**：纤璐不会玩摄影 ([主页链接](https://www.xiaohongshu.com/user/profile/69270bb200000000370092db))
- **哔哩哔哩**：纤璐不会玩摄影 ([主页链接](https://b23.tv/zCR5oGE))
- **GitHub**：[QianQianLuLu1](https://github.com/QianQianLuLu1)
- **CSDN博客**：[QianQian-LuLu](https://blog.csdn.net/2604_96788940)
- **作者官网**：https://ppebv9al.qwenwork.host/
