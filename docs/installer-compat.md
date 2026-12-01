# Windows 安装器与更新链路

> 状态：2.5.7 正式更新链路使用 Tauri 自研安装器；NSIS 安装包同时保留用于兼容分发。

## 1. 安装与升级

- 默认安装目录为 `%LOCALAPPDATA%\Programs\MeowStarMap`，也接受显式绝对路径。
- 已存在目录只有满足以下任一条件才允许覆盖：空目录、`install-manifest.json` 匹配的应用目录、注册表记录且含预期应用 exe 的旧安装目录、或目录名属于已知代际（`MeowStarMap` / `meow-star-map` / `wxnn-photo-manager`）且含本应用 exe。其他非空目录拒绝替换。
- 解包与校验阶段可取消并清理 staging；首次重命名旧目录后进入不可逆提交点，取消禁用。
- payload 清单可选；缺清单时保留跳过 SHA256 的行为，但 footer、长度、版本、格式与算术边界仍强制校验。
- 旧版 `wxnn-photo-manager` 数据迁移前必须确认旧进程已停止（`无限暖暖相册管理工具.exe`、`喵星图.exe`、`MeowStarMap.exe`、`meow-star-map.exe`、`wxnn-photo-manager.exe` 逐个探测），并一致复制 SQLite 主库、WAL 与 SHM；失败不写迁移标记；`userData/logs/legacy-migration-report.json` 已存在时跳过二次准备。
- 卸载注册表写入失败视为安装失败，不留“文件已安装但无法卸载”的成功假象。

### 1.1 历史安装识别与接管

喵星图改过两次名、安装目录换过三代，安装器按下面的顺序识别旧安装（`installer/src-tauri/src/legacy_identity.rs`）：

1. 现役注册表键 `HKCU\...\Uninstall\com.qianlu.meow-star-map` 的 `InstallLocation`；
2. 两代 NSIS 键（新代优先）：`d1fcb0a3-…`（2.5.0–2.5.6 喵星图）先于 `5f8a9edf-…`（无限暖暖相册管理工具），两把键同时残留时升级目标落在新代目录；
3. 已知默认目录 `Programs\MeowStarMap`、`Programs\meow-star-map`、`Programs\wxnn-photo-manager`（须含本应用 exe 才算命中）。

命中旧代（`legacyGeneration`）时：安装目录预填为旧目录，覆盖升级；安装成功后清理旧安装目录（仅限仍含本应用 exe 的目录）、两把 NSIS 卸载键与旧快捷方式（`无限暖暖相册管理工具.lnk`），失败只记 warning。卸载时同样删除三代卸载键与全部快捷方式。

## 2. 应用侧契约

- `src/main/app/install-manifest.ts` 在打包态启动时向安装目录与 `userData` 原子写入 `install-manifest.json`。
- `src/main/app/external-installer.ts` 只接受绝对、非 UNC、非符号链接、存在且非空的 `.exe`，启动前再次核对 dev/ino/size/mtime。
- 正式更新只使用 electron-updater `downloadUpdate()` 返回路径或 `update-downloaded.downloadedFile`，经主进程校验后保存在内存；渲染层不能传安装器路径。
- `app:update:install` 与 preload `installUpdate()` 保持无参契约。安装器以 `--updated --force-run` 启动，完成后由安装器负责重启应用。
- 2.5.7 同版本客户端不会立即自动升级；Tauri 更新链路从下一版本实际生效。

## 3. 发布产物

最终打包必须使用同一份 `release/win-unpacked`：

```bash
npm run dist:win
npm run build:installer
npm run verify:dist
npm run verify:release
```

- NSIS：`release/MeowStarMap-Setup-<version>.exe`
- Tauri：`release/MeowStarMap-Installer-<version>.exe`
- payload：`release/payload.zip` 与 `release/payload.zip.json`
- 同源构建标识：`release/build-identity.json`（记录本次 `app.asar`、完整 `win-unpacked` 树清单与 NSIS 的大小/SHA-256）
- 正式更新元数据：`release/latest.yml`，`path` 与 `files[].url` 指向 Tauri 安装器
- 兼容元数据：`release/latest-installer.yml`

`latest.yml` 的 SHA512 使用 base64，size 为 Tauri 安装器实际字节数；两个安装器必须来自同一次最终 `win-unpacked`。

`build:installer` 在双 feed 写入后自动执行严格校验（不要求 NSIS，兼容 `--payload-only` 之外的独立安装器构建）；`verify:release` 额外要求 NSIS 与 `build-identity.json` 存在，并重算完整 `win-unpacked` 树清单、`app.asar`、payload 清单和 NSIS 的大小/SHA-256，拒绝载荷树或标识文件混用。NSIS 与 `win-unpacked` 的同源关系由 `dist:win` 中 electron-builder 完成后立即记录标识的构建顺序保证；校验器不解包 NSIS 重新提取内部 `app.asar`。校验器流式计算 SHA-256/SHA-512，以 64 KiB 区间逐字节比较内嵌 payload，核对 24 字节 `MEOWPAY1` footer、安全整数偏移、不超过 1 MiB 的 manifest、单 file 条目、64 字节 SHA-512 base64、可解析 `releaseDate` 与双 feed 逐字一致；任一不一致退出 1。

## 4. 验证

- Rust：`cargo test`、`cargo fmt --check`、`cargo clippy -- -D warnings`。
- 应用侧：更新路径、外部安装器二次校验、原子清单与 IPC 无参契约测试。
- 打包后：`verify:dist`、`verify:release`、Playwright 冒烟、性能基线；`verify:release` 覆盖 payload footer/内嵌字节/哈希/版本与双 feed 一致性。
