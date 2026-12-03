use std::fs;
use std::path::{Path, PathBuf};

fn version_of(path: &Path) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    value
        .get("version")
        .and_then(|version| version.as_str())
        .map(|version| version.to_string())
}

/// 安装目录内应用启动时写入的 `install-manifest.json` 版本。
pub(crate) fn read_manifest_version(install_dir: &Path) -> Option<String> {
    version_of(&install_dir.join("install-manifest.json"))
}

/// 载荷旁的同名清单 `<payload>.json` 版本（`payload.zip.json`）。
pub(crate) fn payload_manifest_version(payload: &Path) -> Option<String> {
    version_of(&PathBuf::from(format!("{}.json", payload.display())))
}
