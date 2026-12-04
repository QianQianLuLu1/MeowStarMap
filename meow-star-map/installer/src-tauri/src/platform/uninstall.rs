use std::env;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use crate::legacy_identity as legacy_id;

use super::args::{parse_wait_pid, uninstaller_relaunch_args};
use super::detect::{
    classify_install_target, detected_legacy_install_dirs, dir_has_expected_exe, InstallTargetState,
};
use super::fsutil::{retry_io, unique_path};
use super::lock::InstallLock;
use super::process::{process_exists, wait_for_pid_exit};
use super::registry::read_install_dir;
use super::shortcuts::remove_shortcuts;
use super::win::{hidden_command, write_powershell_script};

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

/// 执行卸载；返回 `Ok(true)` 表示本进程真正删完了东西，`Ok(false)` 表示已把活儿托管给
/// 重启的临时卸载器（父进程只是拉起子进程就退出）。
///
/// 调用方靠这个返回值决定埋点归属：一次卸载只允许上报一次，父进程不能替子进程上报。
pub fn run_uninstall() -> Result<bool, String> {
    let current = env::current_exe().ok();
    // 托管卸载：父进程（安装目录内的 Uninstall.exe）退出前仍映射着待删目录里的 exe，
    // 必须等它消失再动手，否则删除必然撞上占用并让卸载半途而废。
    if let Some(parent_pid) = parse_wait_pid(&env::args().collect::<Vec<_>>()) {
        if parent_pid != std::process::id()
            && !wait_for_pid_exit(parent_pid, Duration::from_secs(30), process_exists)
        {
            return Err("等待原安装器退出超时，已取消卸载".to_string());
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

    // 卸载器位于安装目录内时，先复制到临时目录再执行，避免删除正在运行的文件失败
    if let (Some(dir), Some(exe)) = (install_dir.as_ref(), current.as_ref()) {
        if exe.starts_with(dir) {
            let temp =
                unique_path(&env::temp_dir(), "MeowStarMap-Uninstaller").with_extension("exe");
            fs::copy(exe, &temp).map_err(|err| format!("准备卸载器失败: {err}"))?;
            Command::new(&temp)
                .args(uninstaller_relaunch_args(std::process::id()))
                .spawn()
                .map_err(|err| format!("启动卸载器失败: {err}"))?;
            // 真正的删除交给子进程：这里既不能报成功，也不能让埋点在此重复上报
            return Ok(false);
        }
    }

    remove_shortcuts()?;
    if let Some(dir) = install_dir.as_ref().filter(|dir| dir.exists()) {
        retry_io(3, Duration::from_millis(200), || fs::remove_dir_all(dir))
            .map_err(|err| format!("删除安装目录失败: {err}"))?;
    }
    // 旧代安装目录一并清理（只碰已识别的本应用目录；失败不阻断卸载）
    for dir in detected_legacy_install_dirs() {
        if Some(&dir) == install_dir.as_ref() || !dir_has_expected_exe(&dir) {
            continue;
        }
        let _ = retry_io(3, Duration::from_millis(200), || fs::remove_dir_all(&dir));
    }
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

    // 临时卸载器：退出前安排删除自身
    if let Some(exe) = current {
        let name = exe
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default();
        if name.starts_with("MeowStarMap-Uninstaller-") {
            let script_path = write_powershell_script(
                "param([string]$Path)\nStart-Sleep -Seconds 1\nRemove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue\nRemove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue\n",
                "meow-self-delete",
            )?;
            hidden_command("powershell")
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
                .spawn()
                .map_err(|err| format!("安排卸载器自删除失败: {err}"))?;
        }
    }
    // 删目录 + 删三把卸载键 + 安排自删除都做完了：本进程就是「卸载成功」的责任方
    Ok(true)
}

/// 命令层入口（UI 卸载）：返回值语义同 [`run_uninstall`]。
pub fn uninstall() -> Result<bool, String> {
    run_uninstall()
}
