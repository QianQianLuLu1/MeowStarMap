use std::env;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tauri::AppHandle;

use crate::commands::{InstallOptions, InstallSummary};
use crate::legacy;
use crate::legacy_identity as legacy_id;

use super::detect::{
    classify_install_target, detect_state, detected_legacy_install_dirs, dir_has_expected_exe,
    InstallTargetState,
};
use super::fsutil::{
    copy_dir_all, dir_size, normalize_for_compare, overwrite_tree, path_within, rename_blockers,
    retry_io, unique_path,
};
use super::lock::InstallLock;
use super::manifest::{payload_manifest_version, read_manifest_version};
use super::payload::{extract_archive_script, payload_offset, payload_path, verify_payload};
use super::process::{stop_running_app, wait_for_child_output};
use super::registry::{query_reg_value, read_install_dir, write_uninstall_registry};
use super::shortcuts::{cleanup_legacy_installs, create_shortcuts};
use super::state::{
    begin_install, check_cancel, clear_commit_point, clear_log, emit_progress, is_cancel_requested,
    log_line, mark_commit_point, reset_cancel_on_drop,
};
use super::win::{hidden_command, write_powershell_script};

/// 自签名根证书随单文件安装器内嵌；外部 root.cer 仍可覆盖（便于换证不重编）。
pub(crate) const EMBEDDED_ROOT_CER: &[u8] = include_bytes!("../../trust/root.cer");

pub fn install(options: InstallOptions, app: &AppHandle) -> Result<InstallSummary, String> {
    let install_dir = PathBuf::from(options.install_dir.trim());
    if !install_dir.is_absolute() {
        return Err("安装目录必须是绝对路径".to_string());
    }
    let _install_lock = InstallLock::acquire(&install_dir)?;

    let installed_before = detect_state().installed;
    // 覆盖升级可能落在旧代目录上，清理时必须跳过当前安装目录，先留快照。
    let mut legacy_dirs = detected_legacy_install_dirs();
    // 现役安装换盘/换目录：旧目录同样在成功后清理，避免留下第二份安装
    if let Some(previous) =
        install_relocation_cleanup_dir(read_install_dir(), &install_dir, &legacy_dirs)
    {
        legacy_dirs.push(previous);
    }
    let mut steps: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    begin_install()?;
    let _cancel_reset = reset_cancel_on_drop();
    clear_log();
    log_line(format!("安装目录: {}", install_dir.display()));
    check_cancel()?;

    emit_progress(app, 2, "准备安装");
    log_line("开始安装");
    stop_running_app(&mut steps)?;
    emit_progress(app, 8, "已结束旧进程（如有）");
    log_line("已结束旧进程（如有）");

    let payload = payload_path();
    if let Some(payload) = payload.as_ref() {
        log_line(format!("载荷: {}", payload.path.display()));
        let unpacked_size = verify_payload(&payload.path, app)?;
        log_line("载荷 sha256/大小校验通过");
        let staging = staging_dir(&install_dir)?;
        let prepare_result: Result<(), String> = (|| {
            emit_progress(app, 20, "正在解包安装文件…");
            extract_to(&payload.path, &staging, app, unpacked_size)?;
            check_cancel()?;
            emit_progress(app, 85, "安装文件已展开");
            emit_progress(app, 90, "正在替换安装目录…");
            swap_in(&install_dir, &staging, &mut steps, &mut warnings)?;
            Ok(())
        })();
        if let Err(err) = prepare_result {
            // 取消/失败：清理暂存目录；swap_in 内部已负责恢复旧版本目录
            let _ = fs::remove_dir_all(&staging);
            log_line(format!("安装失败: {err}"));
            return Err(err);
        }
        emit_progress(app, 92, "文件替换完成");
        log_line("安装文件替换完成");
    } else {
        // 没有载荷属于安装包不完整：必须失败并保持安装目录/注册表不变（可回滚）。
        return Err("未找到安装载荷：安装包不完整（缺少 payload.zip 或内嵌载荷）".to_string());
    }

    match legacy::prepare() {
        Ok(Some(message)) => {
            log_line(message.clone());
            steps.push(message);
        }
        Ok(None) => log_line("未检测到旧版数据"),
        Err(err) => {
            log_line(format!("旧版数据迁移准备失败: {err}"));
            warnings.push(format!("旧版数据迁移准备失败: {err}"));
        }
    }
    let uninstaller = match write_uninstaller(&install_dir) {
        Ok(path) => {
            log_line(format!("卸载器已写入: {}", path.display()));
            Some(path)
        }
        Err(err) => {
            log_line(format!("写入卸载器失败: {err}"));
            warnings.push(format!("写入卸载器失败: {err}"));
            None
        }
    };
    let version = read_manifest_version(&install_dir)
        .or_else(|| {
            payload
                .as_ref()
                .and_then(|payload| payload_manifest_version(&payload.path))
        })
        .or_else(|| query_reg_value(legacy_id::UNINSTALL_KEY_CURRENT, "DisplayVersion"))
        .unwrap_or_else(|| "0.0.0".to_string());

    write_uninstall_registry(&install_dir, uninstaller.as_deref(), &version, &mut steps)?;
    log_line("卸载项注册表已写入");
    if options.import_certificate {
        import_certificate(&mut warnings);
        log_line("证书导入完成（如有）");
    }
    if options.create_desktop_shortcut {
        create_shortcuts(&install_dir, &mut warnings);
        log_line("快捷方式创建完成");
    }
    cleanup_legacy_installs(&install_dir, &legacy_dirs, &mut steps, &mut warnings);
    emit_progress(app, 100, "安装完成");
    log_line("安装完成");

    Ok(InstallSummary {
        ok: true,
        mode: if installed_before {
            "upgrade"
        } else {
            "install"
        }
        .to_string(),
        install_dir: install_dir.to_string_lossy().to_string(),
        version,
        steps,
        warnings,
    })
}

/// 现役安装迁到新目录时返回成功后应清理的旧目录；目标未变、旧目录已无程序本体、
/// 或已在旧代清理列表里时跳过，避免误删当前安装或重复清理。
pub(crate) fn install_relocation_cleanup_dir(
    previous: Option<PathBuf>,
    install_dir: &Path,
    legacy_dirs: &[PathBuf],
) -> Option<PathBuf> {
    let previous = previous?;
    let same_target = normalize_for_compare(&previous) == normalize_for_compare(install_dir);
    let contains_target = path_within(install_dir, &previous);
    (!same_target
        && !contains_target
        && dir_has_expected_exe(&previous)
        && !legacy_dirs.contains(&previous))
    .then_some(previous)
}

fn staging_dir(install_dir: &Path) -> Result<PathBuf, String> {
    let parent = install_dir
        .parent()
        .ok_or("安装目录缺少父目录")?
        .to_path_buf();
    fs::create_dir_all(&parent).map_err(|err| format!("创建安装父目录失败: {err}"))?;
    let name = install_dir
        .file_name()
        .map(|item| item.to_string_lossy().to_string())
        .unwrap_or_else(|| "meow-starmap".to_string());
    Ok(unique_path(&parent, &format!(".{name}.staging")))
}

fn extract_to(
    payload: &Path,
    staging: &Path,
    app: &AppHandle,
    expected_unpacked: Option<u64>,
) -> Result<(), String> {
    if staging.exists() {
        fs::remove_dir_all(staging).map_err(|err| format!("清理暂存目录失败: {err}"))?;
    }
    fs::create_dir_all(staging).map_err(|err| format!("创建暂存目录失败: {err}"))?;

    if payload.is_dir() {
        copy_dir_all(payload, staging)?;
        return Ok(());
    }
    if payload.extension().and_then(|ext| ext.to_str()) != Some("zip") {
        return Err(format!("暂不支持的载荷类型: {}", payload.display()));
    }
    let script_path = write_powershell_script(&extract_archive_script(), "meow-extract")?;
    let result = (|| {
        let mut child = hidden_command("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .args(["-Payload"])
            .arg(payload)
            .args(["-Destination"])
            .arg(staging)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|err| format!("调用 PowerShell 解包失败: {err}"))?;
        let (status, output) = wait_for_child_output(&mut child, &is_cancel_requested, || {
            if let Some(expected) = expected_unpacked.filter(|value| *value > 0) {
                let extracted = dir_size(staging);
                let percent =
                    20 + ((extracted.min(expected) as f64 / expected as f64) * 65.0) as u8;
                emit_progress(app, percent.min(84), "正在解包安装文件…");
            }
        })?;
        for line in output.lines().filter(|line| !line.trim().is_empty()) {
            log_line(format!("[unzip] {line}"));
        }
        if !status.success() {
            log_line("解包失败");
            return Err("解包安装文件失败".to_string());
        }
        log_line("解包完成");
        Ok(())
    })();
    let _ = fs::remove_file(script_path);
    result
}

pub(crate) fn swap_in(
    install_dir: &Path,
    staging: &Path,
    steps: &mut Vec<String>,
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    let parent = install_dir.parent().ok_or("安装目录缺少父目录")?;
    let registry_dir = read_install_dir();
    if classify_install_target(
        install_dir,
        legacy_id::CURRENT_APP_ID,
        registry_dir.as_deref(),
    ) == InstallTargetState::Rejected
    {
        return Err("安装目录非空且不是受支持的喵星图安装目录，已拒绝替换".to_string());
    }
    check_cancel()?;
    let name = install_dir
        .file_name()
        .map(|item| item.to_string_lossy().to_string())
        .unwrap_or_else(|| "meow-starmap".to_string());
    let backup = unique_path(parent, &format!(".{name}.backup"));
    let had_existing = install_dir.exists();
    if had_existing {
        // 杀进程后句柄释放、杀软扫描都可能短暂占用目录，重试十几秒再判定失败
        match retry_io(30, Duration::from_millis(400), || {
            fs::rename(install_dir, &backup)
        }) {
            Ok(()) => {
                mark_commit_point();
                steps.push("已备份旧版本".to_string());
            }
            Err(err) => {
                // 目录里有只共享读写的文件句柄（编辑器、预览、索引器）时，目录改名必然失败；
                // 文件本身仍可写，就地覆盖是继续安装的唯一出路。
                let blockers = rename_blockers(install_dir, 5);
                log_line(format!(
                    "备份改名失败（{err}），占用文件: [{}]，尝试就地覆盖",
                    blockers.join(", ")
                ));
                overwrite_tree(staging, install_dir).map_err(|fallback| {
                    let hint = if blockers.is_empty() {
                        String::new()
                    } else {
                        format!("；被占用文件: {}", blockers.join("、"))
                    };
                    format!("备份旧版本失败: {err}{hint}；就地覆盖失败: {fallback}")
                })?;
                mark_commit_point();
                warnings.push(
                    "安装目录被其它程序占用，已就地覆盖安装（旧版多余文件可能残留）".to_string(),
                );
                steps.push(format!("安装文件已就地覆盖: {}", install_dir.display()));
                log_line("就地覆盖安装完成");
                cleanup_staging(staging, warnings);
                return Ok(());
            }
        }
    }

    // 刚解压的 exe/dll 常被杀软实时扫描短暂占用，目录改名会报 error 5；与备份改名同样有限重试
    let rename_result = retry_io(30, Duration::from_millis(400), || {
        fs::rename(staging, install_dir)
    });
    finish_swap(
        install_dir,
        staging,
        &backup,
        had_existing,
        rename_result,
        steps,
        warnings,
    )
}

pub(crate) fn finish_swap(
    install_dir: &Path,
    staging: &Path,
    backup: &Path,
    had_existing: bool,
    rename_result: std::io::Result<()>,
    steps: &mut Vec<String>,
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    match rename_result {
        Ok(()) => {
            mark_commit_point();
            cleanup_backup(backup, had_existing, warnings);
            steps.push(format!("安装文件已就位: {}", install_dir.display()));
            Ok(())
        }
        Err(err) => {
            log_line(format!("替换安装目录改名失败（{err}），尝试复制安装"));
            match copy_into_place(staging, install_dir) {
                Ok(()) => {
                    mark_commit_point();
                    cleanup_backup(backup, had_existing, warnings);
                    warnings.push("文件被其它程序占用，已改为复制安装".to_string());
                    steps.push(format!("安装文件已复制就位: {}", install_dir.display()));
                    log_line("复制安装完成");
                    cleanup_staging(staging, warnings);
                    Ok(())
                }
                Err(fallback) => {
                    if had_existing {
                        retry_io(30, Duration::from_millis(400), || {
                            fs::rename(backup, install_dir)
                        })
                        .map_err(|rollback| {
                            format!(
                                "替换安装目录失败: {err}；回滚失败: {rollback}；旧版本保留在 {}；复制兜底失败: {fallback}",
                                backup.display()
                            )
                        })?;
                        clear_commit_point();
                        warnings.push("文件替换失败，已回滚到安装前状态".to_string());
                    }
                    let blockers = rename_blockers(staging, 5);
                    let hint = if blockers.is_empty() {
                        String::new()
                    } else {
                        format!("；被占用文件: {}", blockers.join("、"))
                    };
                    Err(format!(
                        "替换安装目录失败: {err}{hint}；复制安装失败: {fallback}"
                    ))
                }
            }
        }
    }
}

fn cleanup_backup(backup: &Path, had_existing: bool, warnings: &mut Vec<String>) {
    if !had_existing {
        return;
    }
    if let Err(err) = fs::remove_dir_all(backup) {
        warnings.push(format!("旧版本备份清理失败，已保留: {}", backup.display()));
        log_line(format!("备份清理失败: {err}"));
    }
}

/// 目录改名的失败原因常是杀软/索引器临时持有句柄，删除同样需要等待句柄释放。
fn remove_dir_with_retry(path: &Path) -> io::Result<()> {
    retry_io(
        10,
        Duration::from_millis(200),
        || match fs::remove_dir_all(path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err),
        },
    )
}

fn cleanup_staging(staging: &Path, warnings: &mut Vec<String>) {
    if let Err(err) = remove_dir_with_retry(staging) {
        warnings.push(format!("暂存目录清理失败，已保留: {}", staging.display()));
        log_line(format!("暂存目录清理失败（{}）: {err}", staging.display()));
    }
}

/// 目录改名持续失败时的兜底：直接复制到目标；中途失败要清掉半成品，否则回滚无法还原目录名。
pub(crate) fn copy_into_place(staging: &Path, install_dir: &Path) -> Result<(), String> {
    match overwrite_tree(staging, install_dir) {
        Ok(()) => Ok(()),
        Err(err) => match remove_dir_with_retry(install_dir) {
            Ok(()) => Err(err),
            Err(cleanup) => Err(format!(
                "{err}；清理半成品失败: {cleanup}（安装目录可能残留部分文件: {}）",
                install_dir.display()
            )),
        },
    }
}

fn write_uninstaller(install_dir: &Path) -> Result<PathBuf, String> {
    let current = env::current_exe().map_err(|err| format!("读取安装器路径失败: {err}"))?;
    let total = fs::metadata(&current)
        .map_err(|err| format!("读取安装器大小失败: {err}"))?
        .len();
    // 单文件安装包 = [原始 exe][payload][footer]；只复制 PE 本体，卸载器约 10MB
    let exe_len = payload_offset(&current).unwrap_or(total);
    let destination = install_dir.join("Uninstall.exe");
    let source = File::open(&current).map_err(|err| format!("打开安装器失败: {err}"))?;
    let mut target = File::create(&destination).map_err(|err| format!("创建卸载器失败: {err}"))?;
    let copied = std::io::copy(&mut source.take(exe_len), &mut target)
        .map_err(|err| format!("写入卸载器失败: {err}"))?;
    if copied != exe_len {
        let _ = fs::remove_file(&destination);
        return Err("写入卸载器不完整".to_string());
    }
    Ok(destination)
}

fn import_certificate(warnings: &mut Vec<String>) {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("root.cer"));
            candidates.push(dir.join("resources").join("trust").join("root.cer"));
        }
    }

    let external = candidates.into_iter().find(|path| path.exists());
    let temporary = if external.is_none() {
        let path = env::temp_dir().join(format!("meow-root-{}.cer", std::process::id()));
        if let Err(err) = fs::write(&path, EMBEDDED_ROOT_CER) {
            warnings.push(format!("写入内嵌根证书失败: {err}"));
            return;
        }
        Some(path)
    } else {
        None
    };
    let Some(cert) = external.or_else(|| temporary.clone()) else {
        warnings.push("未找到根证书文件，已跳过证书导入".to_string());
        return;
    };

    let status = hidden_command("certutil")
        .args(["-user", "-addstore", "-f", "Root"])
        .arg(&cert)
        .status();
    if let Some(path) = temporary {
        let _ = fs::remove_file(path);
    }
    match status {
        Ok(status) if status.success() => {}
        _ => warnings.push("导入根证书失败（不影响安装）".to_string()),
    }
}
