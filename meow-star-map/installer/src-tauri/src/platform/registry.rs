use std::env;
use std::path::{Path, PathBuf};

use crate::legacy_identity as legacy_id;

use super::detect::{find_app_exe, is_sane_install_path};
use super::win::hidden_command;

pub(crate) fn query_reg_value(key: &str, value: &str) -> Option<String> {
    let output = hidden_command("reg")
        .args(["query", key, "/v", value])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    for line in text.lines() {
        if let Some(position) = line.find("REG_SZ") {
            let value = line[position + "REG_SZ".len()..].trim();
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

pub(crate) fn registry_install_dir(key: &str) -> Option<PathBuf> {
    let value = query_reg_value(&legacy_id::uninstall_key(key), "InstallLocation")?;
    let path = PathBuf::from(value);
    is_sane_install_path(&path).then_some(path)
}

pub(crate) fn read_install_dir() -> Option<PathBuf> {
    let value = query_reg_value(legacy_id::UNINSTALL_KEY_CURRENT, "InstallLocation")?;
    Some(PathBuf::from(value))
}

pub(crate) fn verify_registry_write(succeeded: bool, name: &str) -> Result<(), String> {
    if succeeded {
        Ok(())
    } else {
        Err(format!("写入注册表项 {name} 失败"))
    }
}

pub(crate) fn write_uninstall_registry(
    install_dir: &Path,
    uninstaller: Option<&Path>,
    version: &str,
    steps: &mut Vec<String>,
) -> Result<(), String> {
    let exe = find_app_exe(install_dir)
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_default();
    let uninstall_string = uninstaller
        .map(|path| format!("\"{}\" --uninstall", path.display()))
        .or_else(|| {
            env::current_exe()
                .ok()
                .map(|path| format!("\"{}\" --uninstall", path.display()))
        })
        .unwrap_or_default();
    let pairs: [(&str, String); 5] = [
        ("DisplayName", legacy_id::CURRENT_DISPLAY_NAME.to_string()),
        ("DisplayVersion", version.to_string()),
        ("InstallLocation", install_dir.to_string_lossy().to_string()),
        ("DisplayIcon", exe),
        ("UninstallString", uninstall_string),
    ];

    for (name, value) in pairs {
        let status = hidden_command("reg")
            .args([
                "add",
                legacy_id::UNINSTALL_KEY_CURRENT,
                "/v",
                name,
                "/t",
                "REG_SZ",
                "/d",
                &value,
                "/f",
            ])
            .status()
            .map_err(|err| format!("写入注册表项 {name} 失败: {err}"))?;
        verify_registry_write(status.success(), name)?;
    }
    steps.push("写入卸载项注册表".to_string());
    Ok(())
}
