//! 历史安装身份表：喵星图改名、换目录后各代安装的身份常量与候选解析。
//!
//! 三代安装（per-user，目录都落在 `%LOCALAPPDATA%\Programs`）：
//!
//! - **A 代**（2026-10-23 之前）：`name=wxnn-photo-manager`、`productName=无限暖暖相册管理工具`、
//!   `appId=com.qianlu.wxnn-photo-manager`，exe 为 `无限暖暖相册管理工具.exe`；
//! - **B 代**（2026-10-23 ~ 2.5.6，NSIS）：`name=meow-star-map`、`productName=喵星图`、
//!   `appId=com.qianlu.meow-star-map`，exe 为 `喵星图.exe`；
//! - **C 代**（2.5.7 起，Tauri 自研安装器）：目录 `Programs\MeowStarMap`，卸载键为字面量 appId。
//!
//! NSIS 的默认安装目录由 electron-builder `getWindowsInstallationDirName` 决定：`oneClick=false`
//! 时优先用 `productFilename`，但它含中文（不匹配 `^[-_+0-9a-zA-Z .]+$`）会回落到
//! `sanitizedName`（即 package.json 的 `name`），所以 A/B 两代目录是 kebab 名，而 C 代由本安装器
//! 显式写死 `Programs\MeowStarMap`。
//!
//! 卸载项键名：NSIS 用 `UUID v5(appId, 50e065bc-3134-11e6-9bab-38c9862bdaf3)`（electron-builder
//! 的 `ELECTRON_BUILDER_NS_UUID`），Tauri 安装器用字面量 appId。

use std::path::{Path, PathBuf};

/// 现役 appId（`package.json` → `build.appId`）。
pub const CURRENT_APP_ID: &str = "com.qianlu.meow-star-map";
/// 现役卸载项显示名。
pub const CURRENT_DISPLAY_NAME: &str = "喵星图";
/// 现役安装目录名（Tauri 安装器默认目录）。
pub const CURRENT_INSTALL_DIR_NAME: &str = "MeowStarMap";

pub const GENERATION_WXNN: &str = "wxnn";
pub const GENERATION_NSIS: &str = "nsis";
pub const GENERATION_TAURI: &str = "tauri";

pub const UNINSTALL_KEY_ROOT: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall";

/// 现役卸载项完整键路径（写入与卸载删除都用它）。
pub const UNINSTALL_KEY_CURRENT: &str =
    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\com.qianlu.meow-star-map";

pub struct InstallGeneration {
    pub generation: &'static str,
    pub dir_name: &'static str,
}

/// 历史 NSIS 安装代（目录名在 `%LOCALAPPDATA%\Programs` 下）。**新代在前**：
/// 目录兜底探测与卸载键探测同一条规则，先命中 B 代再退到 A 代。
pub const INSTALL_GENERATIONS: [InstallGeneration; 2] = [
    InstallGeneration {
        generation: GENERATION_NSIS,
        dir_name: "meow-star-map",
    },
    InstallGeneration {
        generation: GENERATION_WXNN,
        dir_name: "wxnn-photo-manager",
    },
];

/// 全部卸载项键名：现役字面量 appId + 两代 NSIS 的 UUID v5。
pub const UNINSTALL_KEYS: [&str; 3] = [
    CURRENT_APP_ID,
    "5f8a9edf-09a0-5e13-8482-ce1be4d0cc2c", // UUID v5(com.qianlu.wxnn-photo-manager)
    "d1fcb0a3-3ff3-5aab-8c19-654d0efa225a", // UUID v5(com.qianlu.meow-star-map)
];

/// 历史 NSIS 卸载项键（不含现役字面量键）。**新代在前**：探测取首个命中，
/// B 代（2.5.0–2.5.6）必须先于 A 代，否则两把键同时残留时升级目标会落到 A 代目录。
pub const LEGACY_UNINSTALL_KEYS: [&str; 2] = [UNINSTALL_KEYS[2], UNINSTALL_KEYS[1]];

/// 各代应用可执行文件名（顺序 = 识别优先级）。
pub const EXE_NAMES: [&str; 5] = [
    "喵星图.exe",
    "无限暖暖相册管理工具.exe",
    "MeowStarMap.exe",
    "meow-star-map.exe",
    "wxnn-photo-manager.exe",
];

/// 各代快捷方式文件名（桌面与开始菜单同名）。
pub const SHORTCUT_FILE_NAMES: [&str; 2] = ["喵星图.lnk", "无限暖暖相册管理工具.lnk"];

/// 拼接注册表完整键路径。
pub fn uninstall_key(key: &str) -> String {
    format!("{UNINSTALL_KEY_ROOT}\\{key}")
}

/// 现役安装器默认目录：`%LOCALAPPDATA%\Programs\MeowStarMap`。
pub fn default_install_dir(local_appdata: &Path) -> PathBuf {
    local_appdata
        .join("Programs")
        .join(CURRENT_INSTALL_DIR_NAME)
}

/// 历史 NSIS 默认安装目录（新代在前：B 代，A 代）。
pub fn candidate_install_dirs(local_appdata: &Path) -> Vec<PathBuf> {
    INSTALL_GENERATIONS
        .iter()
        .map(|generation| local_appdata.join("Programs").join(generation.dir_name))
        .collect()
}

/// 由目录名反推安装代；不在已知目录名之列返回 `None`（自定义目录交给注册表判定）。
pub fn generation_for_dir(dir: &Path) -> Option<&'static str> {
    let name = dir.file_name()?.to_string_lossy().to_lowercase();
    if name == CURRENT_INSTALL_DIR_NAME.to_lowercase() {
        return Some(GENERATION_TAURI);
    }
    INSTALL_GENERATIONS
        .iter()
        .find(|generation| generation.dir_name == name)
        .map(|generation| generation.generation)
}

/// 目录名是否属于「本应用的已知安装目录」（三代任一）。
pub fn is_known_install_dir(dir: &Path) -> bool {
    generation_for_dir(dir).is_some()
}

/// 是否是各代默认目录（`%LOCALAPPDATA%\Programs\<已知代目录名>`）。
/// 只有默认目录升级时迁到统一目录；用户自定义目录始终保留。
pub fn is_default_install_path(dir: &Path, local_appdata: &Path) -> bool {
    let programs = local_appdata.join("Programs");
    let parent_matches = dir
        .parent()
        .is_some_and(|parent| same_path(parent, &programs));
    parent_matches && is_known_install_dir(dir)
}

fn same_path(left: &Path, right: &Path) -> bool {
    let normalize = |path: &Path| {
        path.to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .to_string()
    };
    normalize(left).eq_ignore_ascii_case(&normalize(right))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_dirs_probe_newest_generation_first() {
        // 与卸载键同一条规则：目录兜底探测也取首个命中，B 代目录必须先于 A 代。
        let dirs = candidate_install_dirs(Path::new(r"C:\Users\u\AppData\Local"));
        assert_eq!(
            dirs.first()
                .map(|dir| dir.file_name().unwrap().to_string_lossy().to_string()),
            Some("meow-star-map".to_string())
        );
    }

    #[test]
    fn candidate_dirs_cover_both_legacy_generations_in_order() {
        let dirs = candidate_install_dirs(Path::new(r"C:\Users\u\AppData\Local"));
        assert_eq!(
            dirs,
            vec![
                PathBuf::from(r"C:\Users\u\AppData\Local\Programs\meow-star-map"),
                PathBuf::from(r"C:\Users\u\AppData\Local\Programs\wxnn-photo-manager"),
            ]
        );
    }

    #[test]
    fn default_dir_is_tauri_layout() {
        assert_eq!(
            default_install_dir(Path::new(r"C:\Users\u\AppData\Local")),
            PathBuf::from(r"C:\Users\u\AppData\Local\Programs\MeowStarMap")
        );
    }

    #[test]
    fn generation_lookup_is_case_insensitive_and_covers_three_generations() {
        assert_eq!(
            generation_for_dir(Path::new(r"C:\x\Programs\wxnn-photo-manager")),
            Some(GENERATION_WXNN)
        );
        assert_eq!(
            generation_for_dir(Path::new(r"C:\x\Programs\meow-star-map")),
            Some(GENERATION_NSIS)
        );
        assert_eq!(
            generation_for_dir(Path::new(r"C:\x\Programs\MEOWSTARMAP")),
            Some(GENERATION_TAURI)
        );
        assert_eq!(generation_for_dir(Path::new(r"C:\x\Programs\other")), None);
    }

    #[test]
    fn known_dir_covers_all_three_generations_but_not_arbitrary_dirs() {
        assert!(is_known_install_dir(Path::new(
            r"C:\x\Programs\wxnn-photo-manager"
        )));
        assert!(is_known_install_dir(Path::new(
            r"C:\x\Programs\meow-star-map"
        )));
        assert!(is_known_install_dir(Path::new(
            r"C:\x\Programs\MeowStarMap"
        )));
        assert!(!is_known_install_dir(Path::new(r"C:\x\Programs\other-app")));
    }

    #[test]
    fn default_path_covers_all_generations_in_programs_dir_only() {
        let local = Path::new(r"C:\Users\u\AppData\Local");
        assert!(is_default_install_path(
            Path::new(r"C:\Users\u\AppData\Local\Programs\wxnn-photo-manager"),
            local
        ));
        assert!(is_default_install_path(
            Path::new(r"C:\Users\u\AppData\Local\Programs\meow-star-map"),
            local
        ));
        // Windows 路径大小写不敏感，统一目录的任意写法都算默认目录
        assert!(is_default_install_path(
            Path::new(r"C:\Users\u\AppData\Local\Programs\MEOWSTARMAP"),
            local
        ));
        assert!(is_default_install_path(
            Path::new(r"C:\Users\u\AppData\Local\Programs\MeowStarMap\"),
            local
        ));
        // 自定义目录 / 同名目录但不在 Programs 下，都不算默认目录
        assert!(!is_default_install_path(
            Path::new(r"D:\Games\meow-star-map"),
            local
        ));
        assert!(!is_default_install_path(
            Path::new(r"C:\Users\u\AppData\Local\Programs\custom-app"),
            local
        ));
    }

    #[test]
    fn uninstall_keys_include_current_and_both_nsis_guids() {
        assert_eq!(UNINSTALL_KEYS.len(), 3);
        assert_eq!(UNINSTALL_KEYS[0], CURRENT_APP_ID);
        assert_eq!(LEGACY_UNINSTALL_KEYS.len(), 2);
        assert!(uninstall_key(CURRENT_APP_ID).ends_with(r"Uninstall\com.qianlu.meow-star-map"));
        // 两代 NSIS GUID 都在表内（顺序由 legacy_uninstall_keys_probe_newest_generation_first 钉住）
        assert!(LEGACY_UNINSTALL_KEYS
            .iter()
            .any(|key| uninstall_key(key).contains("5f8a9edf")));
        assert!(LEGACY_UNINSTALL_KEYS
            .iter()
            .any(|key| uninstall_key(key).contains("d1fcb0a3")));
    }

    #[test]
    fn legacy_uninstall_keys_probe_newest_generation_first() {
        // 同时残留 A/B 两把键的机器（A 代装过、未卸载就直接装 B 代）必须先命中 B 代：
        // 探测按数组顺序取首个命中，A 代在前会把升级目标落到 A 代目录，
        // 随后 cleanup 又把现役 B 代目录当旧代删掉。
        assert_eq!(LEGACY_UNINSTALL_KEYS[0], UNINSTALL_KEYS[2]);
        assert_eq!(LEGACY_UNINSTALL_KEYS[1], UNINSTALL_KEYS[1]);
    }

    #[test]
    fn exe_names_cover_legacy_and_current_binaries() {
        assert!(EXE_NAMES.contains(&"无限暖暖相册管理工具.exe"));
        assert!(EXE_NAMES.contains(&"喵星图.exe"));
        assert!(EXE_NAMES.contains(&"MeowStarMap.exe"));
    }

    #[test]
    fn shortcut_names_cover_both_display_names() {
        assert!(SHORTCUT_FILE_NAMES.contains(&"喵星图.lnk"));
        assert!(SHORTCUT_FILE_NAMES.contains(&"无限暖暖相册管理工具.lnk"));
    }
}
