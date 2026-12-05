use std::env;
use std::fs::{self, File};
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::AppHandle;

use super::fsutil::unique_path;
use super::state::emit_progress;

pub(crate) const PAYLOAD_TRAILER_MAGIC: &[u8; 8] = b"MEOWPAY1";
const PAYLOAD_TRAILER_LEN: u64 = 24;
pub(crate) const MAX_PAYLOAD_MANIFEST_SIZE: u64 = 1024 * 1024;

pub(crate) fn payload_hint() -> Option<String> {
    if let Ok(custom) = env::var("MEOW_INSTALLER_PAYLOAD") {
        let path = PathBuf::from(custom);
        if path.exists() {
            return Some(path.to_string_lossy().to_string());
        }
    }
    if has_embedded_payload() {
        return Some("embedded".to_string());
    }
    let exe_dir = env::current_exe().ok()?.parent()?.to_path_buf();
    for candidate in ["payload.zip", "payload"] {
        let path = exe_dir.join(candidate);
        if path.exists() {
            return Some(path.to_string_lossy().to_string());
        }
    }
    None
}

/// 只读 exe 尾部 footer（不复制/解包载荷），供 detect_state 快速返回。
fn has_embedded_payload() -> bool {
    let Ok(exe) = env::current_exe() else {
        return false;
    };
    let Ok(mut file) = File::open(exe) else {
        return false;
    };
    trailer_zip_offset(&mut file).is_some()
}

pub(crate) fn payload_path() -> Option<Payload> {
    if let Ok(custom) = env::var("MEOW_INSTALLER_PAYLOAD") {
        let path = PathBuf::from(custom);
        if path.exists() {
            return Some(Payload {
                path,
                temp_dir: None,
            });
        }
    }
    let exe = env::current_exe().ok()?;
    if let Some(payload) = extract_embedded_payload(&exe, &env::temp_dir()) {
        return Some(payload);
    }
    let exe_dir = exe.parent()?.to_path_buf();
    for candidate in ["payload.zip", "payload"] {
        let path = exe_dir.join(candidate);
        if path.exists() {
            return Some(Payload {
                path,
                temp_dir: None,
            });
        }
    }
    None
}

/// 尾部 footer：[zip_size u64 le][manifest_size u64 le][magic 8]，返回 (文件长, zip, 清单)。
fn read_trailer(file: &mut File) -> Option<(u64, u64, u64)> {
    let len = file.metadata().ok()?.len();
    if len <= PAYLOAD_TRAILER_LEN {
        return None;
    }
    file.seek(SeekFrom::End(-8)).ok()?;
    let mut magic = [0u8; 8];
    file.read_exact(&mut magic).ok()?;
    if &magic != PAYLOAD_TRAILER_MAGIC {
        return None;
    }
    file.seek(SeekFrom::End(-24)).ok()?;
    let mut sizes = [0u8; 16];
    file.read_exact(&mut sizes).ok()?;
    let zip_size = u64::from_le_bytes(sizes[..8].try_into().ok()?);
    let manifest_size = u64::from_le_bytes(sizes[8..].try_into().ok()?);
    Some((len, zip_size, manifest_size))
}

fn trailer_zip_offset(file: &mut File) -> Option<(u64, u64, u64)> {
    let (len, zip_size, manifest_size) = read_trailer(file)?;
    let zip_offset = parse_payload_footer(len, zip_size, manifest_size)?;
    Some((zip_offset, zip_size, manifest_size))
}

pub(crate) fn parse_payload_footer(
    file_len: u64,
    zip_size: u64,
    manifest_size: u64,
) -> Option<u64> {
    if file_len <= PAYLOAD_TRAILER_LEN
        || zip_size == 0
        || manifest_size == 0
        || manifest_size > MAX_PAYLOAD_MANIFEST_SIZE
    {
        return None;
    }
    let payload_len = zip_size
        .checked_add(manifest_size)?
        .checked_add(PAYLOAD_TRAILER_LEN)?;
    if payload_len >= file_len {
        return None;
    }
    Some(file_len - payload_len)
}

/// 安装器 exe 中 PE 本体长度（PE 之后才是内嵌载荷），用于剥离出卸载器。
pub(crate) fn payload_offset(exe: &Path) -> Option<u64> {
    let mut file = File::open(exe).ok()?;
    trailer_zip_offset(&mut file).map(|(offset, _, _)| offset)
}

pub(crate) struct Payload {
    pub(crate) path: PathBuf,
    temp_dir: Option<PathBuf>,
}

impl Drop for Payload {
    fn drop(&mut self) {
        if let Some(dir) = self.temp_dir.take() {
            let _ = fs::remove_dir_all(dir);
        }
    }
}

/// 读取追加在安装器 exe 末尾的内嵌载荷：
/// [zip][manifest json][zip_size u64 le][manifest_size u64 le][magic 8]，
/// 解出 zip 与同名 .json 清单到独立临时目录，随 Payload 生命周期清理。
pub(crate) fn extract_embedded_payload(exe: &Path, temp_root: &Path) -> Option<Payload> {
    let mut file = File::open(exe).ok()?;
    let (zip_offset, zip_size, manifest_size) = trailer_zip_offset(&mut file)?;
    let manifest_offset = zip_offset.checked_add(zip_size)?;

    let temp_dir = unique_path(temp_root, "meow-installer-payload");
    fs::create_dir(&temp_dir).ok()?;
    let mut payload = Payload {
        path: PathBuf::new(),
        temp_dir: Some(temp_dir.clone()),
    };
    payload.path = temp_dir.join("payload.zip");
    let manifest_path = temp_dir.join("payload.zip.json");
    file.seek(SeekFrom::Start(zip_offset)).ok()?;
    copy_range(&mut file, &payload.path, zip_size)?;
    file.seek(SeekFrom::Start(manifest_offset)).ok()?;
    copy_range(&mut file, &manifest_path, manifest_size)?;
    Some(payload)
}

fn copy_range(file: &mut File, target: &Path, mut remaining: u64) -> Option<()> {
    let mut out = File::create(target).ok()?;
    let mut buffer = [0u8; 64 * 1024];
    while remaining > 0 {
        let want = std::cmp::min(buffer.len() as u64, remaining) as usize;
        let read = file.read(&mut buffer[..want]).ok()?;
        if read == 0 {
            break;
        }
        out.write_all(&buffer[..read]).ok()?;
        remaining -= read as u64;
    }
    if remaining == 0 {
        Some(())
    } else {
        let _ = fs::remove_file(target);
        None
    }
}

pub(crate) fn read_payload_manifest(path: &Path) -> Result<serde_json::Value, String> {
    let size = fs::metadata(path)
        .map_err(|err| format!("读取载荷清单失败: {err}"))?
        .len();
    if size > MAX_PAYLOAD_MANIFEST_SIZE {
        return Err("载荷清单超过大小上限".to_string());
    }
    let raw = fs::read_to_string(path).map_err(|err| format!("读取载荷清单失败: {err}"))?;
    serde_json::from_str(&raw).map_err(|err| format!("解析载荷清单失败: {err}"))
}

fn valid_version(version: &str) -> bool {
    let core = version.split(['-', '+']).next().unwrap_or_default();
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

pub(crate) fn validate_payload_manifest(
    value: &serde_json::Value,
    payload: &Path,
) -> Result<(), String> {
    let sha256 = value
        .get("sha256")
        .and_then(|item| item.as_str())
        .ok_or("载荷清单缺少 sha256")?;
    if sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("载荷清单 sha256 格式非法".to_string());
    }
    for field in ["size", "unpackedSize"] {
        if value.get(field).is_some_and(|item| item.as_u64().is_none()) {
            return Err(format!("载荷清单 {field} 必须是正整数"));
        }
    }
    if let Some(file) = value.get("file") {
        let file = file.as_str().ok_or("载荷清单 file 必须是字符串")?;
        if payload.file_name().and_then(|name| name.to_str()) != Some(file) {
            return Err("载荷清单 file 与载荷文件名不一致".to_string());
        }
    }
    if let Some(version) = value.get("version") {
        let version = version.as_str().ok_or("载荷清单 version 必须是字符串")?;
        if !valid_version(version) {
            return Err("载荷清单 version 格式非法".to_string());
        }
    }
    if let Some(format) = value.get("format") {
        if format.as_str() != Some("zip") {
            return Err("载荷清单 format 必须是 zip".to_string());
        }
    }
    Ok(())
}

fn sha256_file_with_progress(path: &Path, app: &AppHandle) -> Result<String, String> {
    let file = File::open(path).map_err(|err| format!("打开载荷失败: {err}"))?;
    let total = file
        .metadata()
        .map_err(|err| format!("读取载荷大小失败: {err}"))?
        .len();
    let mut reader = BufReader::new(file);
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 1024 * 1024];
    let mut done: u64 = 0;
    let mut last_percent = 0u8;
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|err| format!("读取载荷失败: {err}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        done += read as u64;
        let percent = if total > 0 {
            2 + ((done.min(total) as f64 / total as f64) * 18.0) as u8
        } else {
            2
        };
        if percent != last_percent {
            last_percent = percent;
            emit_progress(app, percent, "正在校验载荷…");
        }
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// 校验载荷清单（可选）与 zip 本体，返回清单声明的解包后大小（用于解包进度）。
pub(crate) fn verify_payload(payload: &Path, app: &AppHandle) -> Result<Option<u64>, String> {
    let manifest_path = PathBuf::from(format!("{}.json", payload.display()));
    if !manifest_path.exists() {
        return Ok(None);
    }
    let value = read_payload_manifest(&manifest_path)?;
    validate_payload_manifest(&value, payload)?;
    let expected = value
        .get("sha256")
        .and_then(|item| item.as_str())
        .ok_or("载荷清单缺少 sha256")?;
    if let Some(size) = value.get("size").and_then(|item| item.as_u64()) {
        let actual_size = fs::metadata(payload)
            .map_err(|err| format!("读取载荷大小失败: {err}"))?
            .len();
        if actual_size != size {
            return Err(format!("载荷大小不匹配（期望 {size}，实际 {actual_size}）"));
        }
    }
    let actual = sha256_file_with_progress(payload, app)?;
    if !actual.eq_ignore_ascii_case(expected) {
        return Err("载荷 sha256 校验失败，安装包可能已损坏".to_string());
    }
    Ok(value.get("unpackedSize").and_then(|item| item.as_u64()))
}

pub(crate) fn extract_archive_script() -> String {
    "param([string]$Payload, [string]$Destination)\n\
     $ErrorActionPreference = 'Stop'\n\
     Expand-Archive -LiteralPath $Payload -DestinationPath $Destination -Force\n"
        .to_string()
}
