use serde::{Deserialize, Serialize};

use crate::platform;
use crate::telemetry;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallerState {
    pub installed: bool,
    pub version: Option<String>,
    pub install_dir: Option<String>,
    pub app_running: bool,
    pub mode: String,
    pub payload_path: Option<String>,
    /// 默认安装目录（输入框兜底，避免空值）
    pub default_install_dir: String,
    /// 检测到的旧代安装目录（A/B 代）；现役 C 代或未安装时为 None
    pub legacy_install_dir: Option<String>,
    /// 旧代代际：`wxnn`（无限暖暖相册管理工具）/ `nsis`（2.5.0–2.5.6）
    pub legacy_generation: Option<String>,
    /// 是否由更新流程/命令行以静默模式启动（/S、--silent、-s、--updated）
    pub silent: bool,
    /// 由 Uninstall.exe / `--uninstall` 启动：UI 走卸载流程
    pub uninstall: bool,
    /// 客户端 userData 目录（卸载选项展示用；仅卸载模式填充）
    pub app_data_dir: Option<String>,
    pub app_data_exists: bool,
    /// 当前用户证书存储里是否有安装时导入的根证书
    pub certificate_installed: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallOptions {
    pub install_dir: String,
    pub create_desktop_shortcut: bool,
    pub import_certificate: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSummary {
    pub ok: bool,
    pub mode: String,
    pub install_dir: String,
    pub version: String,
    pub steps: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgress {
    pub percent: u8,
    pub message: String,
    pub cancellable: bool,
}

#[tauri::command]
pub fn get_install_progress() -> InstallProgress {
    let (percent, message, cancellable) = platform::progress_snapshot();
    InstallProgress {
        percent,
        message,
        cancellable,
    }
}

#[tauri::command]
pub fn get_install_log() -> Vec<String> {
    platform::install_log()
}

#[tauri::command]
pub async fn detect_state() -> Result<InstallerState, String> {
    tauri::async_runtime::spawn_blocking(platform::detect_state)
        .await
        .map_err(|err| err.to_string())
}

#[derive(Debug, PartialEq, Eq)]
enum InstallCompletion {
    Exit(i32, Result<InstallSummary, String>),
    Ui(Result<InstallSummary, String>),
    LaunchAndExit(Result<InstallSummary, String>),
}

fn resolve_install_completion(
    silent: bool,
    force_run: bool,
    result: Result<Result<InstallSummary, String>, String>,
) -> InstallCompletion {
    let result = result
        .map_err(|err| format!("安装线程异常: {err}"))
        .and_then(|result| result);

    if result.is_ok() && force_run {
        InstallCompletion::LaunchAndExit(result)
    } else if silent {
        let code = if result.is_ok() { 0 } else { 1 };
        InstallCompletion::Exit(code, result)
    } else {
        InstallCompletion::Ui(result)
    }
}

/// 用户取消也走 Err("安装已取消")，但它既不是成功也不是异常，计失败会带偏失败率。
fn failure_is_reportable(cancelled: bool, message: &str) -> bool {
    !(cancelled || message == "安装已取消")
}

/// 安装结果埋点：三个出口各调一次，因此一次安装恰好一条；阻塞发送，失败只记日志。
fn report_install_result(result: &Result<InstallSummary, String>, install_dir: &str) {
    match result {
        Ok(summary) => telemetry::report_install(&summary.mode, &summary.version),
        Err(message) => {
            if !failure_is_reportable(platform::is_cancel_requested(), message) {
                return;
            }
            // 失败事件带安装目录与日志末行，看板才能定位是哪个目录、哪个阶段挂的
            let last_log = platform::install_log().last().cloned();
            telemetry::report_install_failed("install", message, last_log.as_deref(), install_dir);
        }
    }
}

#[tauri::command]
pub async fn start_install(
    app: tauri::AppHandle,
    options: InstallOptions,
) -> Result<InstallSummary, String> {
    // 安装是大文件 IO（解包/哈希/替换），放到 blocking 线程，避免阻塞主线程导致
    // 进度事件无法重绘（2026-11-25 冒烟测试发现页面会停在 0%）。
    let install_app = app.clone();
    let install_dir = options.install_dir.clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || platform::install(options, &install_app))
            .await
            .map_err(|err| format!("安装线程异常: {err}"));

    let silent = platform::is_silent();
    let force_run = platform::is_force_run();
    match resolve_install_completion(silent, force_run, result) {
        InstallCompletion::Exit(code, result) => {
            // 先发埋点再 exit：静默安装退出后就没有发送机会了
            report_install_result(&result, &install_dir);
            app.exit(code);
            result
        }
        InstallCompletion::LaunchAndExit(result) => {
            // 先拉应用（别让埋点的 5 秒超时推迟启动），再上报，最后才 exit
            let launch_result = platform::launch_app(app.clone());
            report_install_result(&result, &install_dir);
            if silent {
                app.exit(if launch_result.is_ok() { 0 } else { 1 });
            }
            launch_result?;
            result
        }
        InstallCompletion::Ui(result) => {
            report_install_result(&result, &install_dir);
            result
        }
    }
}

#[tauri::command]
pub fn cancel_install() -> Result<(), String> {
    platform::request_cancel();
    Ok(())
}

#[tauri::command]
pub async fn start_uninstall(
    app: tauri::AppHandle,
    options: platform::UninstallOptions,
) -> Result<platform::UninstallSummary, String> {
    // 卸载会删掉卸载项注册表键：版本必须先读，删完 DisplayVersion 就查不到了
    let version = platform::installed_version().unwrap_or_default();
    let summary =
        tauri::async_runtime::spawn_blocking(move || platform::uninstall(Some(&app), options))
            .await
            .map_err(|err| format!("卸载线程异常: {err}"))??;
    telemetry::report_uninstall(&version);
    Ok(summary)
}

#[tauri::command]
pub fn launch_app(app: tauri::AppHandle) -> Result<(), String> {
    platform::launch_app(app).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn close_installer(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn successful_summary() -> InstallSummary {
        InstallSummary {
            ok: true,
            mode: "install".to_string(),
            install_dir: r"C:\MeowStarMap".to_string(),
            version: "2.5.7".to_string(),
            steps: vec!["安装完成".to_string()],
            warnings: vec![],
        }
    }

    #[test]
    fn silent_join_failure_exits_with_code_one() {
        // 外层 Err 对应 spawn_blocking join 失败。
        let result: Result<Result<InstallSummary, String>, String> =
            Err("worker panicked".to_string());

        assert_eq!(
            resolve_install_completion(true, false, result),
            InstallCompletion::Exit(1, Err("安装线程异常: worker panicked".to_string()))
        );
    }

    #[test]
    fn silent_install_failure_exits_with_code_one() {
        // 内层 Err 对应 platform::install 返回 Err。
        let result: Result<Result<InstallSummary, String>, String> =
            Ok(Err("磁盘空间不足".to_string()));

        assert_eq!(
            resolve_install_completion(true, false, result),
            InstallCompletion::Exit(1, Err("磁盘空间不足".to_string()))
        );
    }

    #[test]
    fn silent_success_exits_with_code_zero() {
        let result: Result<Result<InstallSummary, String>, String> = Ok(Ok(successful_summary()));

        assert_eq!(
            resolve_install_completion(true, false, result),
            InstallCompletion::Exit(0, Ok(successful_summary()))
        );
    }

    #[test]
    fn silent_update_success_requests_launch_then_exit() {
        let result: Result<Result<InstallSummary, String>, String> = Ok(Ok(successful_summary()));

        assert_eq!(
            resolve_install_completion(true, true, result),
            InstallCompletion::LaunchAndExit(Ok(successful_summary()))
        );
    }

    #[test]
    fn interactive_force_run_success_requests_launch_then_exit() {
        let result: Result<Result<InstallSummary, String>, String> = Ok(Ok(successful_summary()));

        assert_eq!(
            resolve_install_completion(false, true, result),
            InstallCompletion::LaunchAndExit(Ok(successful_summary()))
        );
    }

    #[test]
    fn silent_update_failure_exits_without_launching() {
        let result: Result<Result<InstallSummary, String>, String> =
            Ok(Err("磁盘空间不足".to_string()));

        assert_eq!(
            resolve_install_completion(true, true, result),
            InstallCompletion::Exit(1, Err("磁盘空间不足".to_string()))
        );
    }

    #[test]
    fn interactive_join_failure_returns_error_to_ui() {
        let result: Result<Result<InstallSummary, String>, String> =
            Err("worker panicked".to_string());

        assert_eq!(
            resolve_install_completion(false, false, result),
            InstallCompletion::Ui(Err("安装线程异常: worker panicked".to_string()))
        );
    }

    #[test]
    fn interactive_install_failure_returns_error_to_ui() {
        let result: Result<Result<InstallSummary, String>, String> =
            Ok(Err("磁盘空间不足".to_string()));

        assert_eq!(
            resolve_install_completion(false, false, result),
            InstallCompletion::Ui(Err("磁盘空间不足".to_string()))
        );
    }

    #[test]
    fn interactive_force_run_failure_returns_error_to_ui() {
        let result: Result<Result<InstallSummary, String>, String> =
            Ok(Err("磁盘空间不足".to_string()));

        assert_eq!(
            resolve_install_completion(false, true, result),
            InstallCompletion::Ui(Err("磁盘空间不足".to_string()))
        );
    }

    #[test]
    fn interactive_success_returns_summary_to_ui() {
        let result: Result<Result<InstallSummary, String>, String> = Ok(Ok(successful_summary()));

        assert_eq!(
            resolve_install_completion(false, false, result),
            InstallCompletion::Ui(Ok(successful_summary()))
        );
    }

    #[test]
    fn real_failure_is_reported_as_install_failed() {
        assert!(failure_is_reportable(false, "磁盘空间不足"));
        assert!(failure_is_reportable(false, "解包安装文件失败"));
    }

    #[test]
    fn user_cancel_is_not_reported() {
        // 取消标记已置位
        assert!(!failure_is_reportable(true, "安装已取消"));
        // 即使标记已被复位，取消文案本身也不计入异常
        assert!(!failure_is_reportable(false, "安装已取消"));
    }
}
