use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use crate::legacy_identity as legacy_id;

use super::detect::{dir_has_expected_exe, find_app_exe};
use super::fsutil::retry_io;
use super::state::log_line;
use super::win::{hidden_command, write_powershell_script};

/// 桌面与开始菜单里的两代快捷方式路径（`喵星图.lnk` / `无限暖暖相册管理工具.lnk`）。
fn shortcut_paths() -> Vec<PathBuf> {
    let mut targets: Vec<PathBuf> = Vec::new();
    if let Ok(profile) = env::var("USERPROFILE") {
        for name in legacy_id::SHORTCUT_FILE_NAMES {
            targets.push(Path::new(&profile).join("Desktop").join(name));
        }
    }
    if let Ok(appdata) = env::var("APPDATA") {
        for name in legacy_id::SHORTCUT_FILE_NAMES {
            targets.push(
                Path::new(&appdata)
                    .join("Microsoft")
                    .join("Windows")
                    .join("Start Menu")
                    .join("Programs")
                    .join(name),
            );
        }
    }
    targets
}

pub(crate) fn remove_shortcuts() -> Result<(), String> {
    for target in shortcut_paths() {
        match fs::remove_file(target) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(format!("删除快捷方式失败: {err}")),
        }
    }
    Ok(())
}

/// 只清历史快捷方式；现役 `喵星图.lnk` 刚由 `create_shortcuts` 覆盖写入，不动。
fn remove_legacy_shortcuts(warnings: &mut Vec<String>) {
    let current_name = format!("{}.lnk", legacy_id::CURRENT_DISPLAY_NAME);
    for target in shortcut_paths() {
        if target
            .file_name()
            .is_some_and(|name| name == current_name.as_str())
        {
            continue;
        }
        if let Err(err) = fs::remove_file(&target) {
            if err.kind() != std::io::ErrorKind::NotFound {
                warnings.push(format!(
                    "旧版快捷方式清理失败: {} ({err})",
                    target.display()
                ));
            }
        }
    }
}

/// 安装成功后接管旧代安装：删旧目录（仅限已识别的本应用目录）、删旧卸载键、删旧快捷方式。
pub(crate) fn cleanup_legacy_installs(
    install_dir: &Path,
    legacy_dirs: &[PathBuf],
    steps: &mut Vec<String>,
    warnings: &mut Vec<String>,
) {
    let current = install_dir
        .canonicalize()
        .unwrap_or_else(|_| install_dir.to_path_buf());
    for dir in legacy_dirs {
        let normalized = dir.canonicalize().unwrap_or_else(|_| dir.clone());
        if normalized == current || !dir_has_expected_exe(dir) {
            continue;
        }
        match retry_io(3, std::time::Duration::from_millis(200), || {
            fs::remove_dir_all(dir)
        }) {
            Ok(()) => {
                let message = format!("已清理旧版安装目录: {}", dir.display());
                log_line(message.clone());
                steps.push(message);
            }
            Err(err) => {
                let message = format!(
                    "旧版安装目录清理失败（可手动删除）: {} ({err})",
                    dir.display()
                );
                log_line(message.clone());
                warnings.push(message);
            }
        }
    }
    for key in legacy_id::LEGACY_UNINSTALL_KEYS {
        let full = legacy_id::uninstall_key(key);
        let removed = hidden_command("reg")
            .args(["delete", &full, "/f"])
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        if removed {
            log_line("已移除旧版卸载项");
            steps.push("已移除旧版卸载项".to_string());
        }
    }
    remove_legacy_shortcuts(warnings);
}

pub(crate) fn create_shortcuts(install_dir: &Path, warnings: &mut Vec<String>) {
    let Some(exe) = find_app_exe(install_dir) else {
        warnings.push("未找到应用可执行文件，已跳过快捷方式创建".to_string());
        return;
    };

    let mut targets: Vec<PathBuf> = Vec::new();
    if let Ok(profile) = env::var("USERPROFILE") {
        targets.push(Path::new(&profile).join("Desktop").join("喵星图.lnk"));
    }
    if let Ok(appdata) = env::var("APPDATA") {
        targets.push(
            Path::new(&appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join("喵星图.lnk"),
        );
    }

    for target in targets {
        if let Err(err) = create_shortcut(&target, &exe, install_dir) {
            warnings.push(format!("创建快捷方式失败: {err}"));
        }
    }
}

pub(crate) fn create_shortcut(target: &Path, exe: &Path, workdir: &Path) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("创建快捷方式目录失败: {err}"))?;
    }
    let script_path = write_powershell_script(&create_shortcut_script(), "meow-shortcut")?;
    let result = (|| {
        let status = hidden_command("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .args(["-Target"])
            .arg(target)
            .args(["-Exe"])
            .arg(exe)
            .args(["-WorkDir"])
            .arg(workdir)
            .status()
            .map_err(|err| err.to_string())?;
        if !status.success() {
            return Err(format!("PowerShell 创建快捷方式失败: {}", target.display()));
        }
        Ok(())
    })();
    let _ = fs::remove_file(script_path);
    result
}

pub(crate) fn create_shortcut_script() -> String {
    "param([string]$Target, [string]$Exe, [string]$WorkDir)\n\
     $ErrorActionPreference = 'Stop'\n\
     $W = New-Object -ComObject WScript.Shell\n\
     $s = $W.CreateShortcut($Target)\n\
     $s.TargetPath = $Exe\n\
     $s.WorkingDirectory = $WorkDir\n\
     $s.IconLocation = $Exe\n\
     $s.Save()\n"
        .to_string()
}
