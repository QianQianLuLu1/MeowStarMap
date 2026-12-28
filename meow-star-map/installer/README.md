# MeowStarMap 自定义安装器（Tauri）

> 目标：替代 electron-builder NSIS 的安装/覆盖升级体验，提供 Web 风格分步向导（参考 SnowLeopard Vision 安装器）。
> 技术栈：**Tauri v2（Rust + 系统 WebView2）+ React 19 + Vite**。
> 位置：仓库 `installer/` 子工程；构建产物不进入主应用 asar，独立发布为 `MeowStarMap-Installer-<ver>.exe`。

## 1. 目标能力

- 首次安装 / 覆盖安装（升级）/ 修复 / 卸载；
- 读取并复用已有安装（NSIS 旧版或自定义安装器安装的目录/卸载项）；
- 安装信息清单 `install-manifest.json`（安装器用于版本探测；应用侧写入尚未接入，当前以卸载项注册表为准）；
- 内嵌自签名根证书，安装结束用 `certutil -user -addstore -f` 导入当前用户根证书库（外部 `root.cer` 可覆盖，失败仅告警）；
- 快捷方式（桌面/开始菜单）、HKCU 卸载项、版本登记；
- 兼容旧客户端更新契约：`--updated` / `--force-run` / `/S`（静默）/ `/D=<dir>`；载荷可由单文件内嵌、同级 `payload.zip` 或 `MEOW_INSTALLER_PAYLOAD` 提供；
- 更新元数据 `latest.yml` 由主仓库 `scripts/generate-update-feed.ts` 生成（随安装包上传）；
- 卸载向导：进度条 + 日志，可选移除安装时导入的根证书、是否一并删除用户配置与图库数据库（默认保留）；
- 安装失败诊断上报（端点编译期注入；dev 构建未注入正式端点时回退本机 `http://127.0.0.1:8787/api/v1/telemetry/events`，设置 `MSM_TELEMETRY_DISABLED=1` 或 `MSM_SMOKE=1` 时关闭）：失败时上报 `stage/message/installDir/lastLog`，`installDir` 可能包含 Windows 用户名、不做脱敏；启动安装器前设置 `MSM_TELEMETRY_DISABLED=1` 可关闭全部上报（`MSM_SMOKE=1` 同理）。

## 2. 目录结构

```
installer/
├─ src/                     # React 前端（向导 UI）
│  ├─ main.tsx / App.tsx
│  ├─ steps/                # 欢迎 / 安装选项 / 进度 / 完成
│  ├─ api.ts                # invoke 封装
│  └─ types.ts
├─ src-tauri/               # Rust 后端
│  ├─ src/main.rs / lib.rs / commands.rs / platform.rs
│  ├─ tauri.conf.json
│  └─ capabilities/
├─ index.html / vite.config.ts / package.json / tsconfig.json
└─ README.md
```

## 3. 安装器契约（与主应用/更新链对齐）

### 3.1 启动参数

| 参数          | 含义                                       | 行为                                                  |
| ------------- | ------------------------------------------ | ----------------------------------------------------- |
| `--updated`   | 由更新流程拉起                             | 默认静默模式；是否启动应用仍由 `--force-run` 独立决定 |
| `--force-run` | 安装完成后启动应用                         | 安装/升级结束时启动 `喵星图.exe`                      |
| `/S`          | 静默安装（旧 electron-updater 客户端会传） | 无 UI，直接按默认选项安装/升级                        |
| `/D=<dir>`    | 指定安装目录                               | 优先于注册表 `InstallLocation`                        |
| `--uninstall` | 卸载（`UninstallString` 与 `Uninstall.exe` 默认带） | 打开卸载向导；配合 `/S` 时静默卸载（移除根证书、保留用户数据） |

### 3.2 载荷与安装布局

- 默认安装目录 `%LOCALAPPDATA%\Programs\MeowStarMap`；旧代默认目录（`meow-star-map`、`wxnn-photo-manager`）升级时迁到该目录并清理旧目录，用户自定义目录保持原位；
- 载荷 = `electron-builder --dir` 产出的 `win-unpacked` 目录打成的 zip（保持原目录树）；
- 解压后目录必须与 `win-unpacked` 逐字节一致（`resources/app.asar`、`app.asar.unpacked`、`resources/nikkisync`、VC++ DLL 与 exe 同级等）；
- 用户数据目录 `%APPDATA%\meow-star-map`（图库数据库、缩略图、插件配置）：安装/升级始终保留；卸载默认保留，勾选「同时删除用户配置与图库数据库」才会清除（导入的原图不受影响）。

### 3.3 安装登记

- HKCU `Software\Microsoft\Windows\CurrentVersion\Uninstall\{GUID}`（与 NSIS 字段兼容：DisplayName/DisplayVersion/InstallLocation/UninstallString/DisplayIcon/Publisher）；`DisplayIcon` 指向 `"<安装目录>\喵星图.exe",0`；
- 卸载器 `Uninstall.exe`（安装时截取安装器 PE 本体，沿用同一嵌入图标）；`UninstallString` 指向安装目录内副本，卸载时先复制到临时目录并等待原进程退出，再清理自身；临时副本退出（成功、取消、关窗）时由后台脚本自删除。
- 卸载向导：确认页展示安装目录/版本与两个选项（移除根证书、删除用户数据），执行页实时显示进度与日志且不提供取消；完成后列出执行记录与警告。
- 快捷方式：桌面 + 开始菜单（lnk 名称「喵星图」）；显式写 `IconLocation="<exe>,0"`、`System.AppUserModel.ID=com.qianlu.meow-star-map` 并通知 Shell 刷新图标缓存。
- 安装器图标唯一来源为主仓库 `resources/icons/icon-master.png`，由 `npm run icons:build` 生成 `src-tauri/icons/*` 与 `public/favicon.ico`；不要手改生成物。

## 4. 开发前置

1. Rust stable（发布构建使用 `x86_64-pc-windows-msvc`）；
2. Visual Studio Build Tools（C++ 工作负载）+ Windows SDK；
3. Node 22+ / pnpm 或 npm；
4. 主仓库已执行 `npm run dist:win`，保证 `release/win-unpacked/resources/app.asar` 存在，用于打载荷。

> 以上为开发机构建要求，最终用户无需安装 Rust / MSVC / Windows SDK。
> 本机工具链已具备（Rust 1.100.0 / VS Build Tools 2022 MSVC 14.44 / Windows SDK 10.0.26100）；Rust 位于 `%USERPROFILE%\.cargo`，未写入系统/用户 PATH；运行 `tauri` 或 `cargo` 前在会话临时前置 PATH：
> `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"`（bash：`export PATH="$HOME/.cargo/bin:$PATH"`）。
> MSVC 发布构建需要完整 C++ 工具链；仅安装 Rust target 或替换 CRT 启动对象不能作为有效构建环境。

## 5. 常用命令

```bash
# 客户端目录（meow-star-map/）：生成 payload → 构建 Tauri 安装器 → 内嵌 → 生成更新元数据
cd meow-star-map
npm run dist:win
npm run build:installer
npm run build:installer:payload
npm run icons:build        # 修改 resources/icons/icon-master.png 后重建全端图标

# 单独开发安装器
cd installer
npm install
npm run dev                # predev 自动执行 icons:check
npm run build              # tauri build --no-bundle（prebuild 先校验图标，产出独立 exe 不内嵌 payload）
```

`tauri dev` 会自动执行 `dev:web`（Vite 1420），`tauri build` 会先执行 `build:web`；完整脚本说明见 [`docs/DEVELOPMENT.md`](../../docs/DEVELOPMENT.md) 的「脚本与 Vite 命令」。

## 6. 当前进度与下一步

- [x] 工程骨架（React 向导 UI + Tauri 后端命令桩）
- [x] 工具链已具备（开发机：Rust 1.100.0 / VS Build Tools 2022 MSVC 14.44 / Windows SDK 10.0.26100）；Rust 位于 `%USERPROFILE%\.cargo\bin`，未写入默认 PATH，构建前需在会话中前置 PATH（开发机要求，最终用户无需安装）
- [x] 向导 UI 本机启动截图验证（欢迎页/侧边栏步骤）
- [x] `detect_state` 读取旧安装（注册表/install-manifest）
- [x] 载荷 sha256/size 校验（`payload.zip.json` 清单；正式发布由 `build-installer.mjs` 调用的 `verifyReleaseArtifacts` 强制清单完整；兼容模式下运行期允许缺清单或缺 `size`，此时跳过对应校验，安装日志仍写“载荷 sha256/大小校验通过”仅表示流程结束，不能据此判断两项都执行过）
- [x] 子进程统一 CREATE_NO_WINDOW，安装过程不闪 cmd/控制台窗口
- [x] 安装目录内生成 `Uninstall.exe`（截取安装器 PE 本体，约 10MB），UninstallString 指向它；卸载时先复制到临时目录避免自删失败
- [x] 关闭按钮走 `close_installer`/app.exit(0)；启动应用成功后约 800ms 自动关闭安装器
- [x] 进度：sha256 按字节推进、解包/替换分阶段、UI 单调不回退
- [x] 单文件安装包：payload 追加在 exe 末尾（`[zip][manifest][size][magic]`），不依赖同目录 `payload.zip`
- [x] 缺少载荷视为安装失败（不再“安装完成”并写空目录/注册表）
- [x] staged 解包 + 备份替换 + 失败回滚（`installer-progress` 事件 0→100%）
- [x] 安装命令放到 blocking 线程（2026-11-25 冒烟发现页面卡 0%，已修复）
- [x] 进度事件 + `get_install_progress` 轮询兜底（事件通道不可用时 UI 仍能刷新）
- [x] 静默模式安装完成后直接退出进程（供旧 electron-updater 等待退出码）
- [x] 取消安装：提取/校验阶段可取消（保留旧版本目录、清理 staging）；失败自动回滚
- [x] 替换文件前失败/取消不会修改安装目录；`swap_in` 失败会恢复旧目录
- [x] 最终替换目录改名有限重试（应对杀软扫描等瞬时占用导致的 `os error 5`），仍失败则复制兜底；兜底失败清理半成品并回滚旧版本，清理半成品或暂存目录失败均有限重试并给出告警
- [x] 安装目录被外部程序占用（文件只共享读写、目录无法整体改名）时，重试后自动就地覆盖安装，失败才报出占用文件名
- [x] 版本号回退 payload 清单（`payload.zip.json` 的 version）
- [x] 进程互斥/结束旧应用（taskkill）
- [x] 快捷方式 + HKCU 卸载项 + 内嵌根证书导入（PS1 加 UTF-8 BOM + 预建目录，修复开始菜单 lnk 缺失）
- [x] `/S`、`--silent`、`-s` 静默检测；静默模式自动安装并在完成后退出
- [x] `/D=` / `--install-dir=` 目录覆盖参数
- [x] `--uninstall`：卸载向导（进度/日志/完成页），可选移除根证书与用户数据；`/S` 仍为无窗口静默卸载，退出码 0
- [x] 卸载器“自删除”边界（卸载器位于安装目录内时先复制到临时目录；临时副本退出时自删除）
- [ ] 覆盖安装“旧 NSIS 注册表”迁移联调
- [ ] 旧客户端更新联调（2.5.6 实包 → 自定义安装器）
- [x] 打包流程接入（`dist:win` 产 NSIS 与同源构建标识 → `build:installer` 构建并内嵌 Tauri → latest.yml）

## 7. 复测记录（2026-11-25，dev `235ecfc`）

| 用例                 | 结果                                                                               |
| -------------------- | ---------------------------------------------------------------------------------- |
| 全新安装（UIA 点击） | 成功；384 文件 / 659.2 MB；版本 2.5.7；桌面 + 开始菜单 lnk 均生成；28.4s           |
| 覆盖安装（UIA 点击） | 识别「覆盖安装」；28s；384 文件；`已备份旧版本` 步骤出现；staging/backup 无残留    |
| 静默 `/S`            | 35.4s；退出码 0；384 文件；2 个 lnk；版本 2.5.7                                    |
| `--uninstall`        | 退出码 0；安装目录、桌面/开始菜单 lnk、HKCU 卸载项全部清除；无 staging/backup 残留 |
| sha256 篡改          | 被拒；安装目录与注册表均未创建                                                     |
| 进度                 | CDP 轮询读数 0/2/16/78%；UIA 树不暴露百分比文本（仅 API 可读）                     |
| 日志/堆栈            | 安装器 stderr 为空；无崩溃事件                                                     |

已知边界：运行期 `payload.zip.json` 缺失时会跳过哈希校验并告警；正式发布不允许缺清单，`build-installer.mjs` 调用的 `verifyReleaseArtifacts` 会强制校验 version/file/format/size/sha256、footer、内嵌字节、`build-identity.json` 同源标识与双 feed。UIA 读不到进度百分比属于可访问性限制，不影响 UI 显示。
