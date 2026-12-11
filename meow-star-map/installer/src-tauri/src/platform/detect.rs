use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use crate::commands::InstallerState;
use crate::legacy_identity as legacy_id;

use super::args::{is_silent, is_uninstall_mode};
use super::manifest::read_manifest_version;
use super::payload::payload_hint;
use super::process::is_app_running;
use super::registry::{query_reg_value, registry_install_dir};
use super::uninstall::{certificate_installed, user_data_dir};

/// 已存在的安装：目录 + 代际（`tauri` / `nsis` / `wxnn`）。
pub(crate) struct DetectedInstall {
    pub(crate) dir: PathBuf,
    pub(crate) generation: &'static str,
}

pub(crate) fn default_install_dir() -> Option<PathBuf> {
    env::var("LOCALAPPDATA")
        .ok()
        .map(|base| legacy_id::default_install_dir(Path::new(&base)))
}

pub(crate) fn is_sane_install_path(path: &Path) -> bool {
    let text = path.to_string_lossy();
    !text.trim().is_empty()
        && path.is_absolute()
        && path.file_name().is_some()
        && !text.chars().any(|ch| {
            ch.is_control()
                || matches!(ch, '?' | '*' | '<' | '>' | '|' | '"')
                // 编码错误产生的替换字符：宁可不识别旧目录，也不要照着坏路径安装
                || ch == '\u{FFFD}'
        })
}

pub(crate) fn normalized_install_path(value: String) -> Option<PathBuf> {
    let path = PathBuf::from(value.trim());
    is_sane_install_path(&path).then_some(path)
}

pub(crate) fn find_expected_app_exe(install_dir: &Path) -> Option<PathBuf> {
    legacy_id::EXE_NAMES
        .iter()
        .map(|name| install_dir.join(name))
        .find(|path| path.exists())
}

pub(crate) fn find_app_exe(install_dir: &Path) -> Option<PathBuf> {
    if let Some(path) = find_expected_app_exe(install_dir) {
        return Some(path);
    }
    let entries = fs::read_dir(install_dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) == Some("exe") {
            let name = path.file_name()?.to_string_lossy().to_string();
            if !name.starts_with("Uninstall") {
                return Some(path);
            }
        }
    }
    None
}

pub(crate) fn dir_has_expected_exe(dir: &Path) -> bool {
    find_expected_app_exe(dir).is_some()
}

/// 安装目标：显式参数 > 旧默认目录迁到统一目录 > 自定义目录保持不变 > 统一默认目录。
/// 只有落在一代默认位置（`%LOCALAPPDATA%\Programs\<已知目录名>`）的旧安装才迁移，
/// 用户自定义的安装路径升级时原样保留。
pub(crate) fn resolve_install_target(
    explicit: Option<PathBuf>,
    detected: Option<&Path>,
    local_appdata: Option<&Path>,
) -> Option<PathBuf> {
    if explicit.is_some() {
        return explicit;
    }
    match (detected, local_appdata) {
        (Some(dir), Some(local)) if legacy_id::is_default_install_path(dir, local) => {
            Some(legacy_id::default_install_dir(local))
        }
        (Some(dir), _) => Some(dir.to_path_buf()),
        (None, Some(local)) => Some(legacy_id::default_install_dir(local)),
        (None, None) => None,
    }
}

/// 按「现役注册表键 → 两代历史 NSIS 键 → 已知默认目录」的顺序探测已安装的喵星图。
pub(crate) fn detect_installed() -> Option<DetectedInstall> {
    if let Some(dir) = registry_install_dir(legacy_id::CURRENT_APP_ID) {
        return Some(DetectedInstall {
            dir,
            generation: legacy_id::GENERATION_TAURI,
        });
    }
    for key in legacy_id::LEGACY_UNINSTALL_KEYS {
        if let Some(dir) = registry_install_dir(key) {
            let generation =
                legacy_id::generation_for_dir(&dir).unwrap_or(legacy_id::GENERATION_NSIS);
            return Some(DetectedInstall { dir, generation });
        }
    }
    let local = env::var("LOCALAPPDATA").ok()?;
    let local = Path::new(&local);
    for dir in legacy_id::candidate_install_dirs(local) {
        if dir_has_expected_exe(&dir) {
            let generation =
                legacy_id::generation_for_dir(&dir).unwrap_or(legacy_id::GENERATION_NSIS);
            return Some(DetectedInstall { dir, generation });
        }
    }
    let dir = legacy_id::default_install_dir(local);
    if dir_has_expected_exe(&dir) {
        return Some(DetectedInstall {
            dir,
            generation: legacy_id::GENERATION_TAURI,
        });
    }
    None
}

/// 所有已存在的历史（A/B 代）安装目录：注册表键逐个查 + 已知默认目录兜底。
pub(crate) fn detected_legacy_install_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for key in legacy_id::LEGACY_UNINSTALL_KEYS {
        if let Some(dir) = registry_install_dir(key) {
            if dir_has_expected_exe(&dir) && !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
    }
    if let Ok(local) = env::var("LOCALAPPDATA") {
        for dir in legacy_id::candidate_install_dirs(Path::new(&local)) {
            if dir_has_expected_exe(&dir) && !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
    }
    dirs
}

pub fn detect_state() -> InstallerState {
    let args = env::args().collect::<Vec<_>>();
    let detected = detect_installed();
    let explicit_dir = super::args::resolve_launch_install_dir(None, &args);
    let local_appdata = env::var("LOCALAPPDATA").ok().map(PathBuf::from);
    let install_dir = resolve_install_target(
        explicit_dir,
        detected.as_ref().map(|item| item.dir.as_path()),
        local_appdata.as_deref(),
    );

    let installed = detected.is_some()
        || install_dir
            .as_ref()
            .map(|dir| dir.exists())
            .unwrap_or(false);
    let version = install_dir
        .as_ref()
        .and_then(|dir| read_manifest_version(dir))
        .or_else(|| {
            detected
                .as_ref()
                .and_then(|item| read_manifest_version(&item.dir))
        })
        .or_else(|| {
            legacy_id::UNINSTALL_KEYS
                .iter()
                .find_map(|key| query_reg_value(&legacy_id::uninstall_key(key), "DisplayVersion"))
        });
    let legacy = detected
        .as_ref()
        .filter(|item| item.generation != legacy_id::GENERATION_TAURI);
    let app_running = is_app_running().unwrap_or(true);
    let uninstall = is_uninstall_mode();
    // 卸载页只在卸载模式下探测证书与用户数据目录：安装流程不该为两个选项多起 PowerShell
    let app_data_dir = uninstall.then(user_data_dir).flatten();
    let mode = if uninstall {
        "uninstall"
    } else if installed {
        "upgrade"
    } else {
        "install"
    };

    InstallerState {
        installed,
        version,
        install_dir: install_dir.map(|dir| dir.to_string_lossy().to_string()),
        app_running,
        mode: mode.to_string(),
        payload_path: payload_hint(),
        default_install_dir: default_install_dir()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        silent: is_silent(),
        legacy_install_dir: legacy.map(|item| item.dir.to_string_lossy().to_string()),
        legacy_generation: legacy.map(|item| item.generation.to_string()),
        uninstall,
        app_data_dir: app_data_dir
            .as_ref()
            .map(|dir| dir.to_string_lossy().to_string()),
        app_data_exists: app_data_dir.is_some_and(|dir| dir.exists()),
        certificate_installed: uninstall && certificate_installed(),
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum InstallTargetState {
    Missing,
    Empty,
    Recognized,
    Rejected,
}

pub(crate) fn classify_install_target(
    target: &Path,
    app_id: &str,
    registry_dir: Option<&Path>,
) -> InstallTargetState {
    if !target.exists() {
        return InstallTargetState::Missing;
    }
    if !target.is_dir() {
        return InstallTargetState::Rejected;
    }
    let Ok(mut entries) = fs::read_dir(target) else {
        return InstallTargetState::Rejected;
    };
    if entries.next().is_none() {
        return InstallTargetState::Empty;
    }
    if find_expected_app_exe(target).is_none() {
        return InstallTargetState::Rejected;
    }

    let registry_match = registry_dir.is_some_and(|recorded| {
        recorded == target
            || match (recorded.canonicalize(), target.canonicalize()) {
                (Ok(recorded), Ok(target)) => recorded == target,
                _ => false,
            }
    });
    let manifest_match = fs::read_to_string(target.join("install-manifest.json"))
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|value| value.get("appId")?.as_str().map(str::to_string))
        .is_some_and(|id| id == app_id);

    if registry_match || manifest_match || legacy_id::is_known_install_dir(target) {
        InstallTargetState::Recognized
    } else {
        InstallTargetState::Rejected
    }
}
