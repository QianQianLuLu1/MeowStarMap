use std::env;
use std::path::{Path, PathBuf};

use crate::legacy_identity as legacy_id;

use super::detect::{find_app_exe, is_sane_install_path};
use super::win::hidden_command;

/// 读取注册表字符串值。
///
/// 必须走 Unicode API：`reg.exe` 的重定向输出是系统 ANSI 代码页（中文机器为 GBK），
/// 按 UTF-8 解码会把中文安装目录变成替换字符，随后按错误路径安装/启动。
#[cfg(windows)]
pub(crate) fn query_reg_value(key: &str, value: &str) -> Option<String> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    let (root, subkey) = key.split_once('\\')?;
    let root = match root.to_ascii_uppercase().as_str() {
        "HKCU" | "HKEY_CURRENT_USER" => RegKey::predef(HKEY_CURRENT_USER),
        "HKLM" | "HKEY_LOCAL_MACHINE" => RegKey::predef(HKEY_LOCAL_MACHINE),
        _ => return None,
    };
    root.open_subkey(subkey)
        .ok()?
        .get_value::<String, _>(value)
        .ok()
}

#[cfg(not(windows))]
pub(crate) fn query_reg_value(_key: &str, _value: &str) -> Option<String> {
    None
}

/// Windows 机器标识（安装/卸载时为埋点生成匿名设备标识用）。
///
/// 只做一次 `reg query` 复用上面的解析逻辑，不在 telemetry 里复制一份。
pub(crate) fn machine_guid() -> Option<String> {
    query_reg_value(r"HKLM\SOFTWARE\Microsoft\Cryptography", "MachineGuid")
}

/// 现役卸载项里记录的安装版本（卸载会删掉这把键，所以要在卸载前读）。
pub(crate) fn installed_version() -> Option<String> {
    query_reg_value(legacy_id::UNINSTALL_KEY_CURRENT, "DisplayVersion")
}

pub(crate) fn registry_install_dir(key: &str) -> Option<PathBuf> {
    let value = query_reg_value(&legacy_id::uninstall_key(key), "InstallLocation")?;
    let path = PathBuf::from(value);
    is_sane_install_path(&path).then_some(path)
}

pub(crate) fn read_install_dir() -> Option<PathBuf> {
    let value = query_reg_value(legacy_id::UNINSTALL_KEY_CURRENT, "InstallLocation")?;
    let path = PathBuf::from(value);
    // 旧版本写坏的值（替换字符/问号）不能拿来启动或卸载，按未安装处理
    is_sane_install_path(&path).then_some(path)
}

pub(crate) fn verify_registry_write(succeeded: bool, name: &str) -> Result<(), String> {
    if succeeded {
        Ok(())
    } else {
        Err(format!("写入注册表项 {name} 失败"))
    }
}

/// 卸载项 `DisplayIcon` 统一指向主程序 PE 内嵌图标，显式带索引 0。
pub(crate) fn display_icon_value(exe: &Path) -> String {
    let raw = exe.to_string_lossy();
    let path = raw.trim();
    if path.is_empty() {
        String::new()
    } else {
        format!("\"{path}\",0")
    }
}

pub(crate) fn write_uninstall_registry(
    install_dir: &Path,
    uninstaller: Option<&Path>,
    version: &str,
    steps: &mut Vec<String>,
) -> Result<(), String> {
    let exe = find_app_exe(install_dir);
    let display_icon = exe.as_deref().map(display_icon_value).unwrap_or_default();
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
        ("DisplayIcon", display_icon),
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
