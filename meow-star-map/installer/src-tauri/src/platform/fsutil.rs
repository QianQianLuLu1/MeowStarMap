use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::Duration;

static NEXT_UNIQUE_PATH: AtomicU64 = AtomicU64::new(0);

/// 进程内唯一编号：路径/锁 token 复用同一计数器，避免同名碰撞。
pub(crate) fn unique_token() -> String {
    format!(
        "{}-{}",
        std::process::id(),
        NEXT_UNIQUE_PATH.fetch_add(1, Ordering::Relaxed)
    )
}

pub(crate) fn unique_path(directory: &Path, stem: &str) -> PathBuf {
    loop {
        let candidate = directory.join(format!("{stem}-{}", unique_token()));
        if fs::symlink_metadata(&candidate).is_err() {
            return candidate;
        }
    }
}

/// 有限次重试：杀软/索引器短暂持有句柄时，删除目录类动作不该一次失败就放弃。
pub(crate) fn retry_io<F>(attempts: u32, delay: Duration, mut op: F) -> std::io::Result<()>
where
    F: FnMut() -> std::io::Result<()>,
{
    let mut last = Ok(());
    for attempt in 0..attempts.max(1) {
        match op() {
            Ok(()) => return Ok(()),
            Err(err) => {
                last = Err(err);
                if attempt + 1 < attempts.max(1) {
                    thread::sleep(delay);
                }
            }
        }
    }
    last
}

pub(crate) fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if metadata.is_dir() {
            total += dir_size(&entry.path());
        } else {
            total += metadata.len();
        }
    }
    total
}

pub(crate) fn copy_dir_all(source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination).map_err(|err| format!("创建目录失败: {err}"))?;
    for entry in fs::read_dir(source).map_err(|err| format!("读取目录失败: {err}"))? {
        let entry = entry.map_err(|err| format!("读取目录项失败: {err}"))?;
        let target = destination.join(entry.file_name());
        if entry.path().is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target).map_err(|err| format!("复制文件失败: {err}"))?;
        }
    }
    Ok(())
}
