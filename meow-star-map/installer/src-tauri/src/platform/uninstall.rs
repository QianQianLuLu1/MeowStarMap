use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::legacy_identity as legacy_id;

use super::args::{parse_wait_pid, uninstaller_relaunch_args};
use super::detect::{
    classify_install_target, detected_legacy_install_dirs, dir_has_expected_exe, InstallTargetState,
};
use super::fsutil::{retry_io, unique_path};
use super::install::EMBEDDED_ROOT_CER;
use super::lock::InstallLock;
use super::process::{process_exists, stop_running_app, wait_for_pid_exit};
use super::registry::read_install_dir;
use super::shortcuts::remove_shortcuts;
use super::state::{emit_progress, log_line, reset_progress};
use super::win::{hidden_command, write_powershell_script};

fn default_remove_certificate() -> bool {
    true
}

/// 卸载选项。静默卸载（默认值）移除安装时导入的根证书，但保留用户配置与图库数据库。
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallOptions {
    #[serde(default = "default_remove_certificate")]
    pub remove_certificate: bool,
    #[serde(default)]
    pub remove_user_data: bool,
}

impl Default for UninstallOptions {
    fn default() -> Self {
        Self {
            remove_certificate: true,
            remove_user_data: false,
        }
    }
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallSummary {
    pub steps: Vec<String>,
    pub warnings: Vec<String>,
}

pub(crate) fn validate_uninstall_target(install_dir: &Path) -> Result<(), String> {
    if !install_dir.exists() {
        return Ok(());
    }
    if classify_install_target(install_dir, legacy_id::CURRENT_APP_ID, Some(install_dir))
        == InstallTargetState::Recognized
    {
        Ok(())
    } else {
        Err("注册表记录的目录不是受支持的喵星图安装目录，已拒绝卸载".to_string())
    }
}

/// 卸载器位于安装目录内时先复制到临时目录：Windows 不允许删除运行中的镜像，
/// 复制后由临时副本显示卸载界面并完成删除。
pub fn relaunch_uninstaller_if_needed() -> Result<bool, String> {
    let Some(current) = env::current_exe().ok() else {
        return Ok(false);
    };
    let Some(dir) = read_install_dir().filter(|dir| dir.exists()) else {
        return Ok(false);
    };
    if !current.starts_with(&dir) {
        return Ok(false);
    }
    let temp = unique_path(&env::temp_dir(), "MeowStarMap-Uninstaller").with_extension("exe");
    fs::copy(&current, &temp).map_err(|err| format!("准备卸载器失败: {err}"))?;
    Command::new(&temp)
        .args(uninstaller_relaunch_args(
            std::process::id(),
            super::args::is_silent(),
        ))
        .spawn()
        .map_err(|err| format!("启动卸载器失败: {err}"))?;
    Ok(true)
}

/// 临时卸载器退出后自删除（成功、取消、直接关窗都由同一段脚本兜底）。
pub fn schedule_temp_uninstaller_cleanup() {
    let Some(exe) = env::current_exe().ok() else {
        return;
    };
    let name = exe
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    if !name.starts_with("MeowStarMap-Uninstaller-") {
        return;
    }
    let script = "param([string]$Path,[int]$ProcessId)\nWait-Process -Id $ProcessId -Timeout 600 -ErrorAction SilentlyContinue\nRemove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue\nRemove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue\n";
    if let Ok(script_path) = write_powershell_script(script, "meow-self-delete") {
        let _ = hidden_command("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .arg("-Path")
            .arg(&exe)
            .arg("-ProcessId")
            .arg(std::process::id().to_string())
            .spawn();
    }
}

/// 执行卸载并滚动上报进度。UI 与埋点都由本函数所在进程负责（一次卸载只报一次）。
/// `app` 为空时是无窗口静默卸载，只写日志、不广播进度。
pub fn uninstall(
    app: Option<&AppHandle>,
    options: UninstallOptions,
) -> Result<UninstallSummary, String> {
    let mut summary = UninstallSummary::default();
    reset_progress();
    report_progress(app, 2, "准备卸载");

    // 托管卸载：安装目录内的 Uninstall.exe 已先复制到临时目录并退出，
    // 删除前再兜底等父进程消失，避免它仍映射着待删目录里的 exe。
    if let Some(parent_pid) = parse_wait_pid(&env::args().collect::<Vec<_>>()) {
        if parent_pid != std::process::id()
            && !wait_for_pid_exit(parent_pid, Duration::from_secs(30), process_exists)
        {
            return Err("等待原卸载器退出超时，已取消卸载".to_string());
        }
    }

    let install_dir = read_install_dir();
    if let Some(dir) = install_dir.as_ref() {
        validate_uninstall_target(dir)?;
    }
    let _lock = install_dir
        .as_ref()
        .filter(|dir| dir.exists())
        .map(|dir| InstallLock::acquire(dir.as_path()))
        .transpose()?;

    report_progress(app, 8, "关闭正在运行的喵星图");
    stop_running_app(&mut summary.steps)?;

    if options.remove_certificate {
        report_progress(app, 18, "移除喵星图根证书");
        remove_certificate(&mut summary);
    }

    if options.remove_user_data {
        report_progress(app, 32, "清除用户配置与图库数据库");
        remove_user_data(&mut summary);
    } else {
        summary.steps.push("已保留用户配置与图库数据库".to_string());
    }

    report_progress(app, 46, "删除快捷方式");
    remove_shortcuts()?;
    summary.steps.push("已删除快捷方式".to_string());

    if let Some(dir) = install_dir.as_ref().filter(|dir| dir.exists()) {
        report_progress(app, 56, "删除安装目录");
        retry_io(3, Duration::from_millis(200), || fs::remove_dir_all(dir))
            .map_err(|err| format!("删除安装目录失败: {err}"))?;
        summary
            .steps
            .push(format!("已删除安装目录：{}", dir.display()));
    }

    report_progress(app, 72, "清理旧版残留目录");
    for dir in detected_legacy_install_dirs() {
        if Some(&dir) == install_dir.as_ref() || !dir_has_expected_exe(&dir) {
            continue;
        }
        let _ = retry_io(3, Duration::from_millis(200), || fs::remove_dir_all(&dir));
    }

    report_progress(app, 84, "删除卸载项");
    // 三把卸载键全删：现役键失败仍算卸载失败，历史键尽力而为
    for key in legacy_id::UNINSTALL_KEYS {
        let full = legacy_id::uninstall_key(key);
        let required = key == legacy_id::CURRENT_APP_ID && install_dir.is_some();
        let status = hidden_command("reg")
            .args(["delete", &full, "/f"])
            .status()
            .map_err(|err| format!("删除卸载注册表失败: {err}"))?;
        if required && !status.success() {
            return Err("删除卸载注册表失败".to_string());
        }
    }
    summary.steps.push("已删除卸载项".to_string());

    report_progress(app, 94, "收尾");
    report_progress(app, 100, "卸载完成");
    log_line("卸载完成");
    Ok(summary)
}

fn report_progress(app: Option<&AppHandle>, percent: u8, message: &str) {
    if let Some(app) = app {
        emit_progress(app, percent, message);
    }
}

/// 内嵌根证书的 SHA-1 指纹（与 certutil 显示的 Thumbprint 一致，大写十六进制）。
pub(crate) fn embedded_cert_thumbprint() -> Option<String> {
    let path = env::temp_dir().join(format!("meow-root-{}.cer", std::process::id()));
    if let Err(err) = fs::write(&path, EMBEDDED_ROOT_CER) {
        log_line(format!("写入根证书失败: {err}"));
        return None;
    }
    let thumbprint = hidden_command("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-FileHash -LiteralPath $env:MSM_CERT -Algorithm SHA1).Hash",
        ])
        .env("MSM_CERT", &path)
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|value| value.trim().to_ascii_uppercase())
        .filter(|value| value.len() == 40 && value.chars().all(|ch| ch.is_ascii_hexdigit()));
    let _ = fs::remove_file(&path);
    thumbprint
}

/// 安装器把根证书导入当前用户的「受信任的根证书颁发机构」。
fn certificate_in_user_store(thumbprint: &str) -> bool {
    let script = "$thumb=$env:MSM_CERT_THUMBPRINT; if (Get-ChildItem Cert:\\CurrentUser\\Root -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $thumb }) { 'yes' }";
    hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("MSM_CERT_THUMBPRINT", thumbprint)
        .output()
        .ok()
        .filter(|output| output.status.success())
        .is_some_and(|output| String::from_utf8_lossy(&output.stdout).trim() == "yes")
}

/// 当前用户证书存储里是否有安装时导入的喵星图根证书（卸载页默认勾选移除）。
pub(crate) fn certificate_installed() -> bool {
    embedded_cert_thumbprint().is_some_and(|thumbprint| certificate_in_user_store(&thumbprint))
}

fn remove_certificate(summary: &mut UninstallSummary) {
    let Some(thumbprint) = embedded_cert_thumbprint() else {
        summary
            .warnings
            .push("读取根证书指纹失败，已跳过证书移除".to_string());
        return;
    };
    if !certificate_in_user_store(&thumbprint) {
        summary
            .steps
            .push("未在证书存储中找到喵星图根证书，已跳过".to_string());
        return;
    }
    let status = hidden_command("certutil")
        .args(["-user", "-delstore", "Root", &thumbprint])
        .status();
    if matches!(status, Ok(status) if status.success()) && !certificate_in_user_store(&thumbprint) {
        summary.steps.push("已移除喵星图根证书".to_string());
    } else {
        summary
            .warnings
            .push("根证书移除失败（不影响卸载），可在「管理用户证书」中手动删除".to_string());
    }
}

fn remove_user_data(summary: &mut UninstallSummary) {
    let Some(dir) = user_data_dir() else {
        summary
            .warnings
            .push("未找到用户配置目录，已跳过".to_string());
        return;
    };
    if !dir.exists() {
        summary.steps.push("未发现用户配置目录，已跳过".to_string());
        return;
    }
    match retry_io(5, Duration::from_millis(300), || fs::remove_dir_all(&dir)) {
        Ok(()) => summary
            .steps
            .push(format!("已清除用户配置与图库数据库：{}", dir.display())),
        Err(err) => summary.warnings.push(format!(
            "用户配置删除失败（可能仍被占用），可稍后手动清理 {}：{err}",
            dir.display()
        )),
    }
}

/// 客户端 userData：`%APPDATA%\meow-star-map`（图库数据库、缩略图、插件配置都在这里）。
pub(crate) fn user_data_dir() -> Option<PathBuf> {
    env::var_os("APPDATA").map(|base| PathBuf::from(base).join("meow-star-map"))
}
