use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::legacy_identity as legacy_id;

use super::win::write_powershell_script;
use super::*;

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);
static TEST_STATE_LOCK: Mutex<()> = Mutex::new(());

fn temp_dir(label: &str) -> PathBuf {
    let path = env::temp_dir().join(format!(
        "meow-installer-test-{label}-{}-{}",
        std::process::id(),
        NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&path).unwrap();
    path
}

#[test]
fn expected_exe_recognizes_a_generation_binary_name() {
    let dir = temp_dir("legacy-exe");
    fs::write(dir.join("无限暖暖相册管理工具.exe"), b"stub").unwrap();
    let found = find_expected_app_exe(&dir).expect("应识别 A 代 exe");
    assert_eq!(
        found.file_name().unwrap().to_string_lossy(),
        "无限暖暖相册管理工具.exe"
    );
}

#[test]
fn classify_accepts_known_generation_dir_without_registry_or_manifest() {
    let root = temp_dir("known-dir");
    let target = root.join("meow-star-map");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("喵星图.exe"), b"stub").unwrap();
    assert_eq!(
        classify_install_target(&target, legacy_id::CURRENT_APP_ID, None),
        InstallTargetState::Recognized
    );
}

#[test]
fn classify_still_rejects_unknown_non_empty_dir() {
    let root = temp_dir("unknown-dir");
    let target = root.join("someone-else");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("喵星图.exe"), b"stub").unwrap();
    assert_eq!(
        classify_install_target(&target, legacy_id::CURRENT_APP_ID, None),
        InstallTargetState::Rejected
    );
}

#[test]
fn launch_install_dir_prefers_explicit_long_option() {
    let registry = Some(PathBuf::from(r"C:\old"));
    let args = vec!["--install-dir=C:\\new".to_string()];
    assert_eq!(
        resolve_launch_install_dir(registry, &args),
        Some(PathBuf::from(r"C:\new"))
    );
}

#[test]
fn launch_install_dir_accepts_nsis_d_option_case_insensitively() {
    let registry = Some(PathBuf::from(r"C:\old"));
    let args = vec!["/d=C:\\new".to_string()];
    assert_eq!(
        resolve_launch_install_dir(registry, &args),
        Some(PathBuf::from(r"C:\new"))
    );
}

#[test]
fn launch_install_dir_falls_back_for_empty_or_invalid_explicit_value() {
    let registry = Some(PathBuf::from(r"C:\old"));
    assert_eq!(
        resolve_launch_install_dir(registry.clone(), &["--install-dir=".to_string()]),
        registry
    );
    assert_eq!(
        resolve_launch_install_dir(registry.clone(), &["/D=C:\\bad?".to_string()]),
        registry
    );
    assert_eq!(
        resolve_launch_install_dir(registry.clone(), &["--install-dir=   ".to_string()]),
        registry
    );
    assert_eq!(
        resolve_launch_install_dir(
            registry.clone(),
            &["--install-dir=relative\\path".to_string()]
        ),
        registry
    );
    assert_eq!(
        resolve_launch_install_dir(registry.clone(), &["/D=C:\\".to_string()]),
        registry
    );
}

#[test]
fn launch_install_dir_uses_registry_without_override() {
    let registry = Some(PathBuf::from(r"C:\old"));
    assert_eq!(
        resolve_launch_install_dir(registry, &[]),
        Some(PathBuf::from(r"C:\old"))
    );
}

#[cfg(windows)]
#[test]
fn child_output_is_drained_while_process_runs() {
    let cancelled = Arc::new(AtomicBool::new(false));
    let timer_flag = Arc::clone(&cancelled);
    thread::spawn(move || {
        // 保险超时只用于防止测试挂死；powershell 冷启动在高负载机器上可能超过
        // 数秒，过短会把"输出被排空"的正向断言误报为取消
        thread::sleep(Duration::from_secs(30));
        timer_flag.store(true, Ordering::SeqCst);
    });
    let mut child = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg("$out = 'O' * 140000 + '<STDOUT-END>'; $err = 'E' * 140000 + '<STDERR-END>'; [Console]::Out.Write($out); [Console]::Error.Write($err);")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    let result = wait_for_child_output(&mut child, &|| cancelled.load(Ordering::SeqCst), || {});

    assert!(
        result.is_ok(),
        "large child output blocked: {:?}",
        result.as_ref().err()
    );
    let (status, output) = result.unwrap();
    assert!(status.success());
    assert!(output.contains("<STDOUT-END>"));
    assert!(output.contains("<STDERR-END>"));
    assert!(output.len() > 280_000);
}

#[cfg(windows)]
#[test]
fn cancellation_kills_and_reaps_long_running_child() {
    let started = Instant::now();
    let mut child = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg("Start-Sleep -Seconds 30")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    let result = wait_for_child_output(
        &mut child,
        &|| started.elapsed() >= Duration::from_millis(100),
        || {},
    );

    assert_eq!(result.unwrap_err(), "安装已取消");
    assert!(matches!(child.try_wait(), Ok(Some(_))));
}

#[test]
fn cancellation_before_install_is_consumed_without_starting() {
    let _guard = TEST_STATE_LOCK.lock().unwrap();
    reset_cancel();
    request_cancel();

    let err = begin_install().unwrap_err();

    assert_eq!(err, "安装已取消");
    assert!(!is_cancel_requested());
}

#[test]
fn updated_flag_implies_silent_and_force_run_is_independent() {
    let updated = vec!["--updated".to_string()];
    let silent = vec!["--UPDATED".to_string()];
    let force_run = vec!["--force-run".to_string()];
    let interactive = vec!["--install-dir=C:\\MeowStarMap".to_string()];

    assert!(is_silent_for_args(&updated));
    assert!(is_silent_for_args(&silent));
    assert!(!is_force_run_for_args(&updated));
    assert!(!is_silent_for_args(&force_run));
    assert!(is_force_run_for_args(&force_run));
    assert!(!is_silent_for_args(&interactive));
    assert!(!is_force_run_for_args(&interactive));
}

fn embedded_fixture(root: &Path) -> PathBuf {
    let zip = b"zip";
    let sha256 = format!("{:x}", Sha256::digest(zip));
    let manifest =
        format!(r#"{{"file":"payload.zip","format":"zip","size":3,"sha256":"{sha256}"}}"#);
    let mut bytes = b"MZ".to_vec();
    bytes.extend_from_slice(zip);
    bytes.extend_from_slice(manifest.as_bytes());
    let mut footer = [0u8; 24];
    footer[..8].copy_from_slice(&(zip.len() as u64).to_le_bytes());
    footer[8..16].copy_from_slice(&(manifest.len() as u64).to_le_bytes());
    footer[16..].copy_from_slice(PAYLOAD_TRAILER_MAGIC);
    bytes.extend_from_slice(&footer);
    let exe = root.join("installer.exe");
    fs::write(&exe, bytes).unwrap();
    exe
}

#[test]
fn embedded_payload_matches_manifest_and_cleans_temp_dir_on_drop() {
    let root = temp_dir("embedded-payload");
    let exe = embedded_fixture(&root);
    let temp_root = root.join("temp");
    fs::create_dir_all(&temp_root).unwrap();

    let payload = extract_embedded_payload(&exe, &temp_root).unwrap();

    assert_eq!(
        payload.path.file_name().and_then(|name| name.to_str()),
        Some("payload.zip")
    );
    let manifest_path = PathBuf::from(format!("{}.json", payload.path.display()));
    let manifest = read_payload_manifest(&manifest_path).unwrap();
    assert_eq!(validate_payload_manifest(&manifest, &payload.path), Ok(()));
    let cleanup_dir = payload.path.parent().unwrap().to_path_buf();
    drop(payload);
    assert!(!cleanup_dir.exists());
    fs::remove_dir_all(root).unwrap();
}

fn pe_prefix_with_certificate(certificate_offset: u32) -> Vec<u8> {
    let mut bytes = vec![0u8; 0x200];
    bytes[0..2].copy_from_slice(b"MZ");
    bytes[0x3c..0x40].copy_from_slice(&0x80u32.to_le_bytes());
    let pe = 0x80usize;
    bytes[pe..pe + 4].copy_from_slice(b"PE\0\0");
    bytes[pe + 20..pe + 22].copy_from_slice(&240u16.to_le_bytes());
    let optional = pe + 24;
    bytes[optional..optional + 2].copy_from_slice(&0x020bu16.to_le_bytes());
    let security = optional + 112 + 32;
    bytes[security..security + 4].copy_from_slice(&certificate_offset.to_le_bytes());
    bytes[security + 4..security + 8].copy_from_slice(&4u32.to_le_bytes());
    bytes
}

#[test]
fn embedded_payload_reads_footer_before_certificate_table() {
    let root = temp_dir("signed-payload");
    let zip = b"zip";
    let sha256 = format!("{:x}", Sha256::digest(zip));
    let manifest =
        format!(r#"{{"file":"payload.zip","format":"zip","size":3,"sha256":"{sha256}"}}"#);
    let footer_offset = 0x200 + zip.len() + manifest.len();
    let padding = 4usize;
    let certificate_offset = footer_offset + 24 + padding;
    let mut bytes = pe_prefix_with_certificate(certificate_offset as u32);
    bytes.extend_from_slice(zip);
    bytes.extend_from_slice(manifest.as_bytes());
    let mut footer = [0u8; 24];
    footer[..8].copy_from_slice(&(zip.len() as u64).to_le_bytes());
    footer[8..16].copy_from_slice(&(manifest.len() as u64).to_le_bytes());
    footer[16..].copy_from_slice(PAYLOAD_TRAILER_MAGIC);
    bytes.extend_from_slice(&footer);
    bytes.extend(std::iter::repeat_n(0u8, padding));
    bytes.extend_from_slice(b"cert");
    let exe = root.join("installer.exe");
    fs::write(&exe, bytes).unwrap();

    assert_eq!(payload_offset(&exe), Some(0x200));
    let temp_root = root.join("temp");
    fs::create_dir_all(&temp_root).unwrap();
    let payload = extract_embedded_payload(&exe, &temp_root).unwrap();
    let manifest_path = PathBuf::from(format!("{}.json", payload.path.display()));
    let value = read_payload_manifest(&manifest_path).unwrap();
    assert_eq!(validate_payload_manifest(&value, &payload.path), Ok(()));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn embedded_payload_failure_cleans_temp_dir() {
    let root = temp_dir("embedded-payload-failure");
    let temp_root = root.join("temp");
    fs::create_dir_all(&temp_root).unwrap();
    let manifest = br#"{"file":"payload.zip"}"#;
    let mut footer = [0u8; 24];
    footer[..8].copy_from_slice(&10u64.to_le_bytes());
    footer[8..16].copy_from_slice(&(manifest.len() as u64).to_le_bytes());
    footer[16..].copy_from_slice(PAYLOAD_TRAILER_MAGIC);
    let mut bytes = b"MZ".to_vec();
    bytes.extend_from_slice(manifest);
    bytes.extend_from_slice(&footer);
    let exe = root.join("installer.exe");
    fs::write(&exe, bytes).unwrap();

    assert!(extract_embedded_payload(&exe, &temp_root).is_none());
    assert_eq!(fs::read_dir(&temp_root).unwrap().count(), 0);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn cancellation_is_ignored_after_the_commit_point() {
    let _guard = TEST_STATE_LOCK.lock().unwrap();
    reset_cancel();
    request_cancel();
    assert!(is_cancel_requested());

    reset_cancel();
    mark_commit_point();
    request_cancel();
    assert!(!is_cancel_requested());
    assert!(is_commit_point());
    reset_cancel();
}

#[test]
fn powershell_pid_output_parses_without_locale_text() {
    assert_eq!(parse_pids("1234\r\n5678\r\n"), vec![1234, 5678]);
    assert_eq!(parse_pids("警告: 某些进程无法访问\n"), Vec::<u32>::new());
}

#[test]
fn stop_result_rejects_failed_or_still_running_processes() {
    let mut steps = Vec::new();
    assert!(verify_app_stopped(false, false, &mut steps).is_err());
    assert!(verify_app_stopped(true, true, &mut steps).is_err());
    assert!(verify_app_stopped(true, false, &mut steps).is_ok());
    assert_eq!(steps, vec!["已结束正在运行的喵星图进程".to_string()]);
}

#[cfg(windows)]
#[test]
fn launch_probe_rejects_a_child_that_exits_early() {
    let child = hidden_command("cmd")
        .args(["/C", "exit", "7"])
        .spawn()
        .unwrap();
    assert!(wait_for_successful_start(child, Duration::from_millis(500)).is_err());
}

#[test]
fn registry_write_failure_is_an_install_failure() {
    assert!(verify_registry_write(false, "DisplayName").is_err());
    assert!(verify_registry_write(true, "DisplayName").is_ok());
}

#[test]
fn uninstall_target_rejects_an_unowned_nonempty_directory() {
    let root = temp_dir("uninstall-target");
    let target = root.join("app");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("unrelated.txt"), "keep").unwrap();

    assert!(validate_uninstall_target(&target).is_err());
    assert_eq!(
        fs::read_to_string(target.join("unrelated.txt")).unwrap(),
        "keep"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn install_target_whitelist_requires_the_expected_application_executable() {
    let root = temp_dir("wrong-exe");
    let target = root.join("app");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("Other.exe"), "MZ").unwrap();
    fs::write(
        target.join("install-manifest.json"),
        r#"{"appId":"com.qianlu.meow-star-map"}"#,
    )
    .unwrap();

    assert_eq!(
        classify_install_target(&target, legacy_id::CURRENT_APP_ID, None),
        InstallTargetState::Rejected
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn install_lock_excludes_concurrent_installers_and_releases_on_drop() {
    let root = temp_dir("lock");
    let target = root.join("app");
    fs::create_dir_all(&target).unwrap();
    let first = InstallLock::try_acquire(&target).unwrap();

    assert!(InstallLock::try_acquire(&target).is_err());
    drop(first);
    let second = InstallLock::try_acquire(&target).unwrap();
    drop(second);
    assert!(!lock_path(&target).unwrap().exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn install_lock_recovers_a_stale_owner() {
    let root = temp_dir("stale-lock");
    let target = root.join("app");
    fs::create_dir_all(&target).unwrap();
    let path = lock_path(&target).unwrap();
    let mut child = hidden_command("cmd")
        .args(["/C", "exit", "0"])
        .spawn()
        .unwrap();
    let stale_pid = child.id();
    child.wait().unwrap();
    fs::create_dir_all(&path).unwrap();
    fs::write(path.join("owner"), format!("{stale_pid}-0")).unwrap();

    let lock = InstallLock::try_acquire(&target).unwrap();
    drop(lock);
    assert!(!lock_path(&target).unwrap().exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn install_target_migrates_default_generation_dirs_to_unified_dir() {
    let local = Path::new(r"C:\Users\u\AppData\Local");
    let unified = PathBuf::from(r"C:\Users\u\AppData\Local\Programs\MeowStarMap");
    // A/B 代默认目录升级时统一收拢到现役目录
    for dir in [
        r"C:\Users\u\AppData\Local\Programs\wxnn-photo-manager",
        r"C:\Users\u\AppData\Local\Programs\meow-star-map",
    ] {
        assert_eq!(
            super::detect::resolve_install_target(None, Some(Path::new(dir)), Some(local)),
            Some(unified.clone())
        );
    }
    // 用户自定义目录原样保留
    let custom = Path::new(r"D:\Games\Miao");
    assert_eq!(
        super::detect::resolve_install_target(None, Some(custom), Some(local)),
        Some(custom.to_path_buf())
    );
    // 命令行显式指定的目录优先于迁移规则
    assert_eq!(
        super::detect::resolve_install_target(
            Some(PathBuf::from(r"E:\Apps\Miao")),
            Some(custom),
            Some(local)
        ),
        Some(PathBuf::from(r"E:\Apps\Miao"))
    );
    // 全新安装落到统一默认目录
    assert_eq!(
        super::detect::resolve_install_target(None, None, Some(local)),
        Some(unified)
    );
    assert_eq!(
        super::detect::resolve_install_target(None, None, None),
        None
    );
}

#[test]
fn install_path_validation_accepts_unicode_and_rejects_windows_invalid_chars() {
    assert!(is_sane_install_path(Path::new(r"C:\用户\喵星图")));
    assert!(!is_sane_install_path(Path::new(r"C:\bad?")));
    assert!(!is_sane_install_path(Path::new("C:\\bad\npath")));
    // 编码错误的替换字符：不能当成可安装目录
    assert!(!is_sane_install_path(Path::new("C:\\bad\u{FFFD}path")));
}

/// 回归：reg.exe 输出按 ANSI 解码会把中文安装目录读成替换字符/问号。
#[cfg(windows)]
#[test]
fn registry_reader_preserves_unicode_values() {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let sub = format!(
        "Software\\MeowStarMap-Installer-Test-{}",
        std::process::id()
    );
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = root.create_subkey(&sub).unwrap();
    key.set_value("InstallLocation", &r"D:\AAA\喵星图").unwrap();
    drop(key);
    let value = super::registry::query_reg_value(&format!("HKCU\\{sub}"), "InstallLocation");
    let _ = root.delete_subkey_all(&sub);
    assert_eq!(value.as_deref(), Some(r"D:\AAA\喵星图"));
}

#[test]
fn powershell_scripts_are_written_with_utf8_bom() {
    let path = write_powershell_script("Write-Output '喵星图'\n", "meow-bom").unwrap();
    let bytes = fs::read(&path).unwrap();
    let _ = fs::remove_file(&path);
    assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
    assert!(String::from_utf8_lossy(&bytes[3..]).contains("喵星图"));
}

#[test]
fn payload_manifest_rejects_malformed_metadata_fields() {
    let payload = PathBuf::from("payload.zip");
    let mut manifest = serde_json::json!({
        "file": "payload.zip",
        "version": "2.5.7",
        "format": "zip",
        "size": 7,
        "unpackedSize": 9,
        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    });
    assert!(validate_payload_manifest(&manifest, &payload).is_ok());

    manifest["size"] = serde_json::json!("7");
    assert!(validate_payload_manifest(&manifest, &payload).is_err());
    manifest["size"] = serde_json::json!(7);
    manifest["file"] = serde_json::json!("other.zip");
    assert!(validate_payload_manifest(&manifest, &payload).is_err());
    manifest["file"] = serde_json::json!("payload.zip");
    manifest["version"] = serde_json::json!("bad");
    assert!(validate_payload_manifest(&manifest, &payload).is_err());
    manifest["version"] = serde_json::json!("2.5.7");
    manifest["format"] = serde_json::json!("tar");
    assert!(validate_payload_manifest(&manifest, &payload).is_err());
    manifest["format"] = serde_json::json!("zip");
    manifest["sha256"] = serde_json::json!("abc");
    assert!(validate_payload_manifest(&manifest, &payload).is_err());
}

#[test]
fn payload_manifest_reader_rejects_oversized_files() {
    let root = temp_dir("manifest-limit");
    let manifest = root.join("payload.zip.json");
    fs::write(
        &manifest,
        vec![b' '; (MAX_PAYLOAD_MANIFEST_SIZE + 1) as usize],
    )
    .unwrap();

    assert!(read_payload_manifest(&manifest).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn payload_footer_rejects_overflow_and_oversized_manifest() {
    assert!(parse_payload_footer(100, u64::MAX, 1).is_none());
    assert!(parse_payload_footer(100, 1, u64::MAX).is_none());
    assert!(parse_payload_footer(100, 1, MAX_PAYLOAD_MANIFEST_SIZE + 1).is_none());
    assert!(parse_payload_footer(100, 1, 0).is_none());
}

#[test]
fn payload_footer_returns_checked_zip_offset() {
    assert_eq!(parse_payload_footer(100, 40, 20), Some(40));
}

#[test]
fn payload_offset_rejects_overflow_without_panicking() {
    let root = temp_dir("footer");
    let exe = root.join("installer.exe");
    let mut bytes = vec![0u8; 25];
    bytes[17..25].copy_from_slice(PAYLOAD_TRAILER_MAGIC);
    bytes[1..9].copy_from_slice(&u64::MAX.to_le_bytes());
    bytes[9..17].copy_from_slice(&1u64.to_le_bytes());
    fs::write(&exe, bytes).unwrap();

    let result = std::panic::catch_unwind(|| payload_offset(&exe));
    assert!(result.is_ok(), "malformed footer must not panic");
    assert_eq!(result.unwrap(), None);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn install_target_whitelist_rejects_unowned_nonempty_directory() {
    let root = temp_dir("target");
    let target = root.join("app");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("unrelated.txt"), "keep").unwrap();

    assert_eq!(
        classify_install_target(&target, "com.qianlu.meow-star-map", None),
        InstallTargetState::Rejected
    );
    assert_eq!(
        fs::read_to_string(target.join("unrelated.txt")).unwrap(),
        "keep"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn install_target_whitelist_accepts_empty_manifest_and_registry_directories() {
    let root = temp_dir("target");
    let empty = root.join("empty");
    fs::create_dir_all(&empty).unwrap();
    assert_eq!(
        classify_install_target(&empty, "com.qianlu.meow-star-map", None),
        InstallTargetState::Empty
    );

    let manifest = root.join("manifest");
    fs::create_dir_all(&manifest).unwrap();
    fs::write(manifest.join("MeowStarMap.exe"), "MZ").unwrap();
    fs::write(
        manifest.join("install-manifest.json"),
        r#"{"appId":"com.qianlu.meow-star-map"}"#,
    )
    .unwrap();
    assert_eq!(
        classify_install_target(&manifest, "com.qianlu.meow-star-map", None),
        InstallTargetState::Recognized
    );

    let registry = root.join("registry");
    fs::create_dir_all(&registry).unwrap();
    fs::write(registry.join("MeowStarMap.exe"), "MZ").unwrap();
    assert_eq!(
        classify_install_target(&registry, "com.qianlu.meow-star-map", Some(&registry)),
        InstallTargetState::Recognized
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn swap_in_rejects_unowned_nonempty_target_without_changing_it() {
    let root = temp_dir("swap-target");
    let target = root.join("app");
    let staging = root.join("staging");
    fs::create_dir_all(&target).unwrap();
    fs::create_dir_all(&staging).unwrap();
    fs::write(target.join("unrelated.txt"), "keep").unwrap();
    fs::write(staging.join("new.txt"), "new").unwrap();
    let mut steps = Vec::new();
    let mut warnings = Vec::new();

    assert!(swap_in(&target, &staging, &mut steps, &mut warnings).is_err());
    assert_eq!(
        fs::read_to_string(target.join("unrelated.txt")).unwrap(),
        "keep"
    );
    assert!(!target.join("new.txt").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn swap_in_preserves_unrelated_preexisting_backup() {
    let _guard = TEST_STATE_LOCK.lock().unwrap();
    let root = temp_dir("swap-backup");
    let target = root.join("app");
    let staging = root.join("staging");
    let old_backup = root.join(".app.backup");
    fs::create_dir_all(&target).unwrap();
    fs::create_dir_all(&staging).unwrap();
    fs::create_dir_all(&old_backup).unwrap();
    fs::write(old_backup.join("keep.txt"), "keep").unwrap();
    fs::write(staging.join("new.txt"), "new").unwrap();
    let mut steps = Vec::new();
    let mut warnings = Vec::new();

    assert!(swap_in(&target, &staging, &mut steps, &mut warnings).is_ok());
    assert_eq!(
        fs::read_to_string(old_backup.join("keep.txt")).unwrap(),
        "keep"
    );
    assert_eq!(fs::read_to_string(target.join("new.txt")).unwrap(), "new");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn finish_swap_copies_when_final_rename_is_denied() {
    let _guard = TEST_STATE_LOCK.lock().unwrap();
    let root = temp_dir("swap-copy-fallback");
    let target = root.join("app");
    let staging = root.join("staging");
    let backup = root.join(".app.backup");
    fs::create_dir_all(&staging).unwrap();
    fs::write(staging.join("new.txt"), "new").unwrap();
    let mut steps = Vec::new();
    let mut warnings = Vec::new();

    let outcome = finish_swap(
        &target,
        &staging,
        &backup,
        false,
        Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied)),
        &mut steps,
        &mut warnings,
    );

    assert!(outcome.is_ok(), "复制兜底应成功: {outcome:?}");
    assert_eq!(fs::read_to_string(target.join("new.txt")).unwrap(), "new");
    assert!(!staging.exists());
    assert!(warnings.iter().any(|item| item.contains("复制安装")));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn finish_swap_cleans_backup_after_copy_fallback_on_upgrade() {
    let _guard = TEST_STATE_LOCK.lock().unwrap();
    let root = temp_dir("swap-copy-upgrade");
    let target = root.join("app");
    let staging = root.join("staging");
    let backup = root.join(".app.backup");
    fs::create_dir_all(&staging).unwrap();
    fs::create_dir_all(&backup).unwrap();
    fs::write(staging.join("new.txt"), "new").unwrap();
    fs::write(backup.join("old.txt"), "old").unwrap();
    let mut steps = Vec::new();
    let mut warnings = Vec::new();

    let outcome = finish_swap(
        &target,
        &staging,
        &backup,
        true,
        Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied)),
        &mut steps,
        &mut warnings,
    );

    assert!(outcome.is_ok(), "升级复制兜底应成功: {outcome:?}");
    assert_eq!(fs::read_to_string(target.join("new.txt")).unwrap(), "new");
    assert!(!backup.exists());
    assert!(!staging.exists());
    assert!(warnings.iter().any(|item| item.contains("复制安装")));
    assert!(steps.iter().any(|item| item.contains("复制就位")));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn finish_swap_rolls_back_old_version_when_copy_fallback_also_fails() {
    let _guard = TEST_STATE_LOCK.lock().unwrap();
    let root = temp_dir("swap-copy-fail");
    let target = root.join("app");
    let staging = root.join("missing-staging");
    let backup = root.join(".app.backup");
    fs::create_dir_all(&backup).unwrap();
    fs::write(backup.join("old.txt"), "old").unwrap();
    let mut steps = Vec::new();
    let mut warnings = Vec::new();
    mark_commit_point();

    let outcome = finish_swap(
        &target,
        &staging,
        &backup,
        true,
        Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied)),
        &mut steps,
        &mut warnings,
    );

    let message = outcome.unwrap_err();
    assert!(
        message.contains("复制安装失败"),
        "应带上兜底失败原因: {message}"
    );
    assert_eq!(fs::read_to_string(target.join("old.txt")).unwrap(), "old");
    assert!(!backup.exists());
    assert!(!is_commit_point(), "回滚后应恢复可取消状态");
    fs::remove_dir_all(root).unwrap();
}

#[cfg(windows)]
#[test]
fn copy_into_place_reports_partial_cleanup_failure() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 0x0000_0001;

    let root = temp_dir("copy-partial-cleanup");
    let staging = root.join("staging");
    let target = root.join("app");
    fs::create_dir_all(&staging).unwrap();
    fs::create_dir_all(&target).unwrap();
    fs::write(staging.join("new.txt"), "new").unwrap();
    fs::write(target.join("new.txt"), "old").unwrap();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(target.join("new.txt"))
        .unwrap();

    let outcome = copy_into_place(&staging, &target);
    drop(held);

    let message = outcome.unwrap_err();
    assert!(message.contains("清理半成品失败"), "{message}");
    assert!(message.contains("残留部分文件"), "{message}");
    assert!(target.join("new.txt").exists());
    fs::remove_dir_all(root).unwrap();
}

#[cfg(windows)]
#[test]
fn finish_swap_warns_when_staging_cleanup_fails() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 0x0000_0001;

    let _guard = TEST_STATE_LOCK.lock().unwrap();
    let root = temp_dir("swap-staging-cleanup");
    let target = root.join("app");
    let staging = root.join("staging");
    let backup = root.join(".app.backup");
    fs::create_dir_all(&staging).unwrap();
    fs::write(staging.join("new.txt"), "new").unwrap();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(staging.join("new.txt"))
        .unwrap();
    let mut steps = Vec::new();
    let mut warnings = Vec::new();

    let outcome = finish_swap(
        &target,
        &staging,
        &backup,
        false,
        Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied)),
        &mut steps,
        &mut warnings,
    );
    drop(held);

    assert!(outcome.is_ok(), "复制兜底应成功: {outcome:?}");
    assert_eq!(fs::read_to_string(target.join("new.txt")).unwrap(), "new");
    assert!(warnings
        .iter()
        .any(|item| item.contains("暂存目录清理失败")));
    assert!(staging.exists());
    fs::remove_dir_all(root).unwrap();
}

#[cfg(windows)]
#[test]
fn shortcut_creation_writes_icon_index_and_app_user_model_id() {
    let root = temp_dir("shortcut");
    let workdir = root.join("owner's 喵星图, app");
    fs::create_dir_all(&workdir).unwrap();
    let exe = workdir.join("喵星图.exe");
    fs::write(&exe, "MZ").unwrap();
    let target = root.join("owner's 快捷方式.lnk");

    if let Err(err) = create_shortcut(&target, &exe, &workdir) {
        panic!("create_shortcut 失败: {err}");
    }
    assert!(target.exists());

    let read_script =
        write_powershell_script(&read_shortcut_properties_script(), "meow-shortcut-read").unwrap();
    let output = hidden_command("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&read_script)
        .args(["-Target"])
        .arg(&target)
        .output()
        .unwrap();
    let _ = fs::remove_file(&read_script);
    assert!(
        output.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let info = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let fields: Vec<&str> = info.split('|').collect();
    assert_eq!(fields.len(), 4, "快捷方式属性格式异常: {info}");
    let normalize = |value: &str| {
        fs::canonicalize(value)
            .unwrap()
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_ascii_lowercase()
    };
    let icon_path = fields[0].strip_suffix(",0").unwrap_or(fields[0]);
    assert_eq!(normalize(icon_path), normalize(&exe.to_string_lossy()));
    assert_eq!(normalize(fields[1]), normalize(&exe.to_string_lossy()));
    assert_eq!(normalize(fields[2]), normalize(&workdir.to_string_lossy()));
    assert_eq!(fields[3], legacy_id::CURRENT_APP_ID);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn shortcut_rejects_empty_parameters() {
    assert!(create_shortcut(Path::new(""), Path::new(""), Path::new("")).is_err());
    assert_eq!(display_icon_value(Path::new("")), "");
    assert_eq!(
        display_icon_value(Path::new(r"C:\用户\喵星图, Pro\喵星图.exe")),
        r#""C:\用户\喵星图, Pro\喵星图.exe",0"#
    );
}

#[test]
fn powershell_scripts_parameterize_paths_instead_of_interpolating_them() {
    let extract = extract_archive_script();
    assert!(extract.contains("param([string]$Payload, [string]$Destination)"));
    assert!(extract.contains("-LiteralPath $Payload"));
    assert!(!extract.contains("'{}'"));

    let shortcut = create_shortcut_script();
    assert!(shortcut.contains("[string]$Target"));
    assert!(shortcut.contains("[string]$Exe"));
    assert!(shortcut.contains("[string]$WorkDir"));
    assert!(shortcut.contains("[string]$AppId"));
    assert!(shortcut
        .contains("[ShortcutInterop]::Create($Target, $Exe, $WorkDir, $Description, $Exe, 0)"));
    assert!(shortcut.contains("link.SetIconLocation(iconPath, iconIndex)"));
    assert!(!shortcut.contains("WScript.Shell"));
    assert!(shortcut.contains("SetAppUserModelId($Target, $AppId)"));
    assert!(shortcut.contains("NotifyShell()"));
    assert!(!shortcut.contains("'{}'"));
}

#[test]
fn uninstaller_relaunch_waits_for_the_parent_installer_pid() {
    // 安装目录内的 Uninstall.exe 会把自身复制到临时目录再托管卸载；父进程此时
    // 仍映射着安装目录里的 exe，子进程必须先等它退出，否则删除目录必然撞上占用。
    assert_eq!(
        uninstaller_relaunch_args(4321, false),
        vec!["--uninstall".to_string(), "--wait-pid=4321".to_string()]
    );
    // 静默卸载必须把 /S 传给临时副本，否则中途会冒出卸载窗口
    assert_eq!(
        uninstaller_relaunch_args(4321, true),
        vec![
            "--uninstall".to_string(),
            "--wait-pid=4321".to_string(),
            "/S".to_string()
        ]
    );
    assert_eq!(parse_wait_pid(&["--uninstall".to_string()]), None);
    assert_eq!(
        parse_wait_pid(&["--uninstall".to_string(), "--wait-pid=99".to_string()]),
        Some(99)
    );
    assert_eq!(parse_wait_pid(&["--wait-pid=abc".to_string()]), None);
}

#[test]
fn uninstall_options_default_to_removing_certificate_and_keeping_user_data() {
    let options = UninstallOptions::default();
    assert!(options.remove_certificate);
    assert!(!options.remove_user_data);

    // 前端命令参数是 camelCase，字段改名会让选项静默失效
    let parsed: UninstallOptions =
        serde_json::from_str(r#"{"removeCertificate":false,"removeUserData":true}"#).unwrap();
    assert!(!parsed.remove_certificate);
    assert!(parsed.remove_user_data);
}

#[test]
fn wait_for_pid_exit_polls_until_the_process_disappears() {
    let mut probes = 0;
    let exited = wait_for_pid_exit(7, Duration::from_millis(500), |_| {
        probes += 1;
        probes < 3
    });
    assert!(exited);
    assert!(probes >= 3);
}

#[test]
fn wait_for_pid_exit_reports_timeout_for_a_live_process() {
    assert!(!wait_for_pid_exit(7, Duration::from_millis(60), |_| true));
}

#[test]
fn retry_io_recovers_from_a_transient_failure() {
    let mut attempts = 0;
    let outcome = retry_io(3, Duration::ZERO, || {
        attempts += 1;
        if attempts < 3 {
            Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied))
        } else {
            Ok(())
        }
    });
    assert!(outcome.is_ok());
    assert_eq!(attempts, 3);
}

#[test]
fn retry_io_surfaces_the_last_error_after_exhausting_attempts() {
    let mut attempts = 0;
    let outcome = retry_io(3, Duration::ZERO, || {
        attempts += 1;
        Err::<(), _>(std::io::Error::from(std::io::ErrorKind::PermissionDenied))
    });
    assert_eq!(
        outcome.unwrap_err().kind(),
        std::io::ErrorKind::PermissionDenied
    );
    assert_eq!(attempts, 3);
}

#[cfg(windows)]
#[test]
fn rename_blockers_lists_files_held_without_delete_sharing() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ_WRITE: u32 = 0x0000_0001 | 0x0000_0002;

    let dir = temp_dir("rename-blockers");
    let nested = dir.join("resources");
    fs::create_dir_all(&nested).unwrap();
    fs::write(dir.join("free.bin"), b"stub").unwrap();
    let held = nested.join("app.asar");
    fs::write(&held, b"stub").unwrap();

    let handle = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(FILE_SHARE_READ_WRITE)
        .open(&held)
        .unwrap();
    let blockers = rename_blockers(&dir, 5);
    drop(handle);

    assert_eq!(blockers.len(), 1);
    assert!(blockers[0].ends_with("app.asar"));
    assert!(rename_blockers(&dir, 5).is_empty());
}

#[cfg(windows)]
#[test]
fn overwrite_tree_updates_files_despite_a_write_shared_handle() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ_WRITE: u32 = 0x0000_0001 | 0x0000_0002;

    let root = temp_dir("overwrite-shared");
    let source = root.join("staging");
    let target = root.join("installed");
    fs::create_dir_all(source.join("resources")).unwrap();
    fs::create_dir_all(target.join("resources")).unwrap();
    fs::write(source.join("resources").join("app.asar"), b"new").unwrap();
    fs::write(source.join("app.bin"), b"newbin").unwrap();
    let existing = target.join("resources").join("app.asar");
    fs::write(&existing, b"old").unwrap();

    // 模拟编辑器：读写共享、不含删除共享
    let handle = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(FILE_SHARE_READ_WRITE)
        .open(&existing)
        .unwrap();

    let outcome = overwrite_tree(&source, &target);
    drop(handle);

    assert!(outcome.is_ok(), "{outcome:?}");
    assert_eq!(fs::read(&existing).unwrap(), b"new");
    assert_eq!(fs::read(target.join("app.bin")).unwrap(), b"newbin");
}

#[cfg(windows)]
#[test]
fn overwrite_tree_refuses_when_a_target_denies_write() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 0x0000_0001;

    let root = temp_dir("overwrite-denied");
    let source = root.join("staging");
    let target = root.join("installed");
    fs::create_dir_all(&source).unwrap();
    fs::create_dir_all(&target).unwrap();
    fs::write(source.join("app.asar"), b"new").unwrap();
    let existing = target.join("app.asar");
    fs::write(&existing, b"old").unwrap();

    let handle = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&existing)
        .unwrap();

    let outcome = overwrite_tree(&source, &target);
    drop(handle);

    let message = outcome.unwrap_err();
    assert!(message.contains("app.asar"), "{message}");
    assert_eq!(fs::read(&existing).unwrap(), b"old");
}

#[test]
fn relocation_cleanup_targets_previous_install_when_moving() {
    let root = temp_dir("relocate-move");
    let previous = root.join("old");
    fs::create_dir_all(&previous).unwrap();
    fs::write(previous.join("喵星图.exe"), b"stub").unwrap();
    let target = root.join("new");
    assert_eq!(
        install_relocation_cleanup_dir(Some(previous.clone()), &target, &[]),
        Some(previous)
    );
}

#[test]
fn relocation_cleanup_skips_previous_dir_that_contains_target() {
    let root = temp_dir("relocate-nested");
    let previous = root.join("old");
    let target = previous.join("new");
    fs::create_dir_all(&previous).unwrap();
    fs::write(previous.join("喵星图.exe"), b"stub").unwrap();
    assert_eq!(
        install_relocation_cleanup_dir(Some(previous), &target, &[]),
        None
    );
}

#[test]
fn relocation_cleanup_skips_same_target_dir() {
    let root = temp_dir("relocate-same");
    let target = root.join("app");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("喵星图.exe"), b"stub").unwrap();
    assert_eq!(
        install_relocation_cleanup_dir(Some(target.clone()), &target, &[]),
        None
    );
}

#[test]
fn relocation_cleanup_skips_previous_dir_without_app_exe() {
    let root = temp_dir("relocate-gone");
    let previous = root.join("old");
    fs::create_dir_all(&previous).unwrap();
    assert_eq!(
        install_relocation_cleanup_dir(Some(previous), &root.join("new"), &[]),
        None
    );
}

#[test]
fn relocation_cleanup_skips_dir_already_queued_for_legacy_cleanup() {
    let root = temp_dir("relocate-dup");
    let previous = root.join("old");
    fs::create_dir_all(&previous).unwrap();
    fs::write(previous.join("喵星图.exe"), b"stub").unwrap();
    assert_eq!(
        install_relocation_cleanup_dir(
            Some(previous.clone()),
            &root.join("new"),
            std::slice::from_ref(&previous)
        ),
        None
    );
}
