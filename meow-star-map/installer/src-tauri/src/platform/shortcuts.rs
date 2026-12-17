use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use crate::legacy_identity as legacy_id;

use super::detect::{dir_has_expected_exe, find_app_exe};
use super::fsutil::{normalize_for_compare, path_within, retry_io};
use super::state::log_line;
use super::win::{hidden_command, write_powershell_script};

/// 桌面与开始菜单里的两代快捷方式路径（`喵星图.lnk` / `无限暖暖相册管理工具.lnk`）。
/// 同时覆盖系统 Known Folder 与旧安装器写入的 `%USERPROFILE%\Desktop` 位置，卸载时可一并清理。
fn shortcut_paths() -> Vec<PathBuf> {
    let mut targets: Vec<PathBuf> = Vec::new();
    for dir in all_shortcut_dirs() {
        for name in legacy_id::SHORTCUT_FILE_NAMES {
            targets.push(dir.join(name));
        }
    }
    targets
}

fn active_shortcut_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(desktop) = active_desktop_dir() {
        push_unique_dir(&mut dirs, desktop);
    }
    if let Some(programs) = active_programs_dir() {
        push_unique_dir(&mut dirs, programs);
    }
    dirs
}

fn all_shortcut_dirs() -> Vec<PathBuf> {
    let mut dirs = active_shortcut_dirs();
    if let Some(desktop) = env_desktop_dir() {
        push_unique_dir(&mut dirs, desktop);
    }
    if let Some(programs) = env_programs_dir() {
        push_unique_dir(&mut dirs, programs);
    }
    dirs
}

fn push_unique_dir(dirs: &mut Vec<PathBuf>, dir: PathBuf) {
    let normalized = normalize_for_compare(&dir);
    if !dirs
        .iter()
        .any(|current| normalize_for_compare(current) == normalized)
    {
        dirs.push(dir);
    }
}

fn env_desktop_dir() -> Option<PathBuf> {
    env::var("USERPROFILE")
        .ok()
        .map(|profile| Path::new(&profile).join("Desktop"))
}

fn env_programs_dir() -> Option<PathBuf> {
    env::var("APPDATA").ok().map(|appdata| {
        Path::new(&appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
    })
}

/// 桌面可能被重定向（例如 Known Folder 指向 D 盘），必须优先用 Known Folder 而非 `%USERPROFILE%\Desktop`。
fn active_desktop_dir() -> Option<PathBuf> {
    known_desktop_dir().or_else(env_desktop_dir)
}

fn active_programs_dir() -> Option<PathBuf> {
    known_programs_dir().or_else(env_programs_dir)
}

#[cfg(windows)]
#[repr(C)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[cfg(windows)]
const FOLDERID_DESKTOP: Guid = Guid {
    data1: 0xB4BF_CC3A,
    data2: 0xDB2C,
    data3: 0x424C,
    data4: [0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41],
};

#[cfg(windows)]
const FOLDERID_PROGRAMS: Guid = Guid {
    data1: 0xA77F_5D77,
    data2: 0x2E2B,
    data3: 0x44C3,
    data4: [0xA6, 0xA2, 0xAB, 0xA6, 0x01, 0x05, 0x4A, 0x51],
};

#[cfg(windows)]
fn known_folder_path(id: &Guid) -> Option<PathBuf> {
    use std::ffi::{c_void, OsString};
    use std::os::windows::ffi::OsStringExt;
    use std::ptr;

    #[link(name = "shell32")]
    extern "system" {
        fn SHGetKnownFolderPath(
            rfid: *const Guid,
            dwflags: u32,
            htoken: *mut c_void,
            ppszpath: *mut *mut u16,
        ) -> i32;
    }
    #[link(name = "ole32")]
    extern "system" {
        fn CoTaskMemFree(pv: *mut c_void);
    }

    let mut raw: *mut u16 = ptr::null_mut();
    let hr = unsafe { SHGetKnownFolderPath(id, 0, ptr::null_mut(), &mut raw) };
    if hr < 0 || raw.is_null() {
        return None;
    }
    let path = unsafe {
        let mut len = 0usize;
        while *raw.add(len) != 0 {
            len += 1;
        }
        OsString::from_wide(std::slice::from_raw_parts(raw, len))
    };
    unsafe { CoTaskMemFree(raw.cast::<c_void>()) };
    Some(PathBuf::from(path))
}

#[cfg(windows)]
fn known_desktop_dir() -> Option<PathBuf> {
    known_folder_path(&FOLDERID_DESKTOP)
}

#[cfg(windows)]
fn known_programs_dir() -> Option<PathBuf> {
    known_folder_path(&FOLDERID_PROGRAMS)
}

#[cfg(not(windows))]
fn known_desktop_dir() -> Option<PathBuf> {
    None
}

#[cfg(not(windows))]
fn known_programs_dir() -> Option<PathBuf> {
    None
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
    let current = normalize_for_compare(install_dir);
    for dir in legacy_dirs {
        if path_within(&current, dir) || !dir_has_expected_exe(dir) {
            continue;
        }
        match retry_io(3, std::time::Duration::from_millis(200), || {
            fs::remove_dir_all(dir)
        }) {
            Ok(()) => {
                let message = format!("已清理旧安装目录: {}", dir.display());
                log_line(message.clone());
                steps.push(message);
            }
            Err(err) => {
                let message = format!(
                    "旧安装目录清理失败（可手动删除）: {} ({err})",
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

    let current_name = format!("{}.lnk", legacy_id::CURRENT_DISPLAY_NAME);
    let active_dirs = active_shortcut_dirs();
    let targets: Vec<PathBuf> = active_dirs
        .iter()
        .map(|dir| dir.join(&current_name))
        .collect();
    let mut created_any = false;
    for target in targets {
        match create_shortcut(&target, &exe, install_dir) {
            Ok(()) => created_any = true,
            Err(err) => warnings.push(format!("创建快捷方式失败: {err}")),
        }
    }

    // 旧版本按 %USERPROFILE%\Desktop 写入；桌面被重定向后那里会残留一份不可见旧快捷方式，
    // 成功写到真实 Known Folder 后顺手清理旧环境变量路径下的同名现役 lnk。
    if created_any {
        for dir in [env_desktop_dir(), env_programs_dir()]
            .into_iter()
            .flatten()
        {
            let normalized = normalize_for_compare(&dir);
            if active_dirs
                .iter()
                .any(|active| normalize_for_compare(active) == normalized)
            {
                continue;
            }
            let stale = dir.join(&current_name);
            match fs::remove_file(&stale) {
                Ok(()) => log_line(format!("已清理重定向前的旧快捷方式: {}", stale.display())),
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => log_line(format!("旧快捷方式清理失败: {} ({err})", stale.display())),
            }
        }
    }
}

pub(crate) fn create_shortcut(target: &Path, exe: &Path, workdir: &Path) -> Result<(), String> {
    if target.as_os_str().is_empty() || exe.as_os_str().is_empty() || workdir.as_os_str().is_empty()
    {
        return Err("快捷方式参数不能为空".to_string());
    }
    if !exe.is_file() {
        return Err(format!("目标程序不存在: {}", exe.display()));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("创建快捷方式目录失败: {err}"))?;
    }
    let script_path = write_powershell_script(&create_shortcut_script(), "meow-shortcut")?;
    let result = (|| {
        let output = hidden_command("powershell")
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
            .args(["-AppId"])
            .arg(legacy_id::CURRENT_APP_ID)
            .args(["-Description"])
            .arg(legacy_id::CURRENT_DISPLAY_NAME)
            .output()
            .map_err(|err| err.to_string())?;
        if !output.status.success() {
            let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if detail.is_empty() {
                format!("PowerShell 创建快捷方式失败: {}", target.display())
            } else {
                format!(
                    "PowerShell 创建快捷方式失败: {} ({detail})",
                    target.display()
                )
            });
        }
        for line in String::from_utf8_lossy(&output.stderr).lines() {
            let line = line.trim();
            if !line.is_empty() {
                log_line(format!("快捷方式属性告警: {line}"));
            }
        }
        Ok(())
    })();
    let _ = fs::remove_file(script_path);
    result
}

pub(crate) fn create_shortcut_script() -> String {
    r#"param(
  [string]$Target,
  [string]$Exe,
  [string]$WorkDir,
  [string]$AppId,
  [string]$Description
)
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Target) -or [string]::IsNullOrWhiteSpace($Exe) -or [string]::IsNullOrWhiteSpace($WorkDir) -or [string]::IsNullOrWhiteSpace($AppId)) {
  throw '快捷方式参数不能为空'
}
if (-not (Test-Path -LiteralPath $Exe -PathType Leaf)) {
  throw "目标程序不存在: $Exe"
}
if (Test-Path -LiteralPath $Target) {
  Remove-Item -LiteralPath $Target -Force
}

$W = New-Object -ComObject WScript.Shell
$s = $W.CreateShortcut($Target)
$s.TargetPath = $Exe
$s.WorkingDirectory = $WorkDir
$s.IconLocation = $Exe + ',0'
if (-not [string]::IsNullOrWhiteSpace($Description)) {
  $s.Description = $Description
}
$s.Save()

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class ShortcutAumid {
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  struct PROPERTYKEY {
    public Guid fmtid;
    public uint pid;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct PROPVARIANT {
    public ushort vt;
    public ushort r1;
    public ushort r2;
    public ushort r3;
    public IntPtr p;
    public IntPtr p2;
  }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    [PreserveSig] int GetCount(out uint cProps);
    [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
    [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
    [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
    [PreserveSig] int Commit();
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHGetPropertyStoreFromParsingName(string pszPath, IntPtr pbc, uint flags, ref Guid riid, out IPropertyStore propertyStore);

  [DllImport("ole32.dll")]
  static extern int PropVariantClear(ref PROPVARIANT pvar);

  [DllImport("shell32.dll")]
  static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

  public static void SetAppUserModelId(string lnkPath, string appId) {
    Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
    IPropertyStore store;
    SHGetPropertyStoreFromParsingName(lnkPath, IntPtr.Zero, 2, ref iid, out store);
    if (store == null) throw new InvalidOperationException("无法打开快捷方式属性存储");
    PROPERTYKEY key = new PROPERTYKEY();
    key.fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
    key.pid = 5;
    PROPVARIANT pv = new PROPVARIANT();
    pv.vt = 31;
    pv.p = Marshal.StringToCoTaskMemUni(appId);
    try {
      int hr = store.SetValue(ref key, ref pv);
      if (hr != 0) Marshal.ThrowExceptionForHR(hr);
      hr = store.Commit();
      if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    } finally {
      PropVariantClear(ref pv);
      Marshal.ReleaseComObject(store);
    }
  }

  public static void NotifyShell() {
    SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
  }
}
"@

try {
  [ShortcutAumid]::SetAppUserModelId($Target, $AppId)
} catch {
  [Console]::Error.WriteLine("写入 AppUserModelID 失败: " + $_.Exception.Message)
}
try {
  [ShortcutAumid]::NotifyShell()
} catch {
  [Console]::Error.WriteLine("刷新系统图标缓存失败: " + $_.Exception.Message)
}
"#
    .to_string()
}
