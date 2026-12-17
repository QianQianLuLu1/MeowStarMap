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

/// 解析已存在的最长祖先，让尚不存在的目标路径也能与现役目录按同一口径比较。
pub(crate) fn normalize_for_compare(path: &Path) -> PathBuf {
    if let Ok(canonical) = path.canonicalize() {
        return canonical;
    }
    if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
        if !parent.as_os_str().is_empty() {
            return normalize_for_compare(parent).join(name);
        }
    }
    path.to_path_buf()
}

/// 路径等于 ancestor 或位于其内部（按规范化后的路径组件判断）。
pub(crate) fn path_within(path: &Path, ancestor: &Path) -> bool {
    let path = normalize_for_compare(path);
    let ancestor = normalize_for_compare(ancestor);
    path == ancestor || path.starts_with(ancestor)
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

/// 目录改名要求其下所有打开的文件都允许删除共享。
/// 返回阻止改名的文件（相对路径，最多 `limit` 条），用于把「拒绝访问」变成可操作提示。
pub(crate) fn rename_blockers(dir: &Path, limit: usize) -> Vec<String> {
    let mut blockers = Vec::new();
    collect_rename_blockers(dir, dir, limit, &mut blockers);
    blockers
}

fn collect_rename_blockers(root: &Path, dir: &Path, limit: usize, blockers: &mut Vec<String>) {
    if limit == 0 || blockers.len() >= limit {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if blockers.len() >= limit {
            return;
        }
        let path = entry.path();
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if metadata.is_dir() {
            collect_rename_blockers(root, &path, limit, blockers);
            continue;
        }
        if metadata.permissions().readonly() || !blocks_delete_access(&path) {
            continue;
        }
        blockers.push(
            path.strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .to_string(),
        );
    }
}

#[cfg(windows)]
fn blocks_delete_access(path: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    const DELETE_ACCESS: u32 = 0x0001_0000;
    const SHARE_ALL: u32 = 0x0000_0007;
    std::fs::OpenOptions::new()
        .access_mode(DELETE_ACCESS)
        .share_mode(SHARE_ALL)
        .open(path)
        .is_err()
}

#[cfg(not(windows))]
fn blocks_delete_access(_path: &Path) -> bool {
    false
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

/// 就地覆盖：目录无法整体改名（例如文件被只共享读写的编辑器/预览程序占用）时的兜底。
/// 覆盖前先确认所有已存在的目标文件可写，避免写到一半失败留下半新半旧。
pub(crate) fn overwrite_tree(source: &Path, destination: &Path) -> Result<(), String> {
    let mut blocked = Vec::new();
    collect_write_blockers(source, source, destination, &mut blocked, 5);
    if !blocked.is_empty() {
        return Err(format!("以下文件不可覆盖: {}", blocked.join("、")));
    }
    copy_tree_overwrite(source, destination)
}

fn collect_write_blockers(
    root: &Path,
    source_dir: &Path,
    destination_dir: &Path,
    blocked: &mut Vec<String>,
    limit: usize,
) {
    if limit == 0 || blocked.len() >= limit {
        return;
    }
    let Ok(entries) = fs::read_dir(source_dir) else {
        return;
    };
    for entry in entries.flatten() {
        if blocked.len() >= limit {
            return;
        }
        let target = destination_dir.join(entry.file_name());
        if entry.path().is_dir() {
            collect_write_blockers(root, &entry.path(), &target, blocked, limit);
            continue;
        }
        if target.exists() && denies_write_access(&target) {
            blocked.push(
                entry
                    .path()
                    .strip_prefix(root)
                    .unwrap_or(&entry.path())
                    .to_string_lossy()
                    .to_string(),
            );
        }
    }
}

fn copy_tree_overwrite(source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination).map_err(|err| format!("创建目录失败: {err}"))?;
    for entry in fs::read_dir(source).map_err(|err| format!("读取目录失败: {err}"))? {
        let entry = entry.map_err(|err| format!("读取目录项失败: {err}"))?;
        let target = destination.join(entry.file_name());
        if entry.path().is_dir() {
            copy_tree_overwrite(&entry.path(), &target)?;
            continue;
        }
        let mut input = fs::File::open(entry.path())
            .map_err(|err| format!("读取 {} 失败: {err}", entry.path().display()))?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&target)
            .map_err(|err| format!("覆盖 {} 失败: {err}", target.display()))?;
        std::io::copy(&mut input, &mut output)
            .map_err(|err| format!("写入 {} 失败: {err}", target.display()))?;
    }
    Ok(())
}

#[cfg(windows)]
fn denies_write_access(path: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    const SHARE_ALL: u32 = 0x0000_0007;
    fs::OpenOptions::new()
        .write(true)
        .share_mode(SHARE_ALL)
        .open(path)
        .is_err()
}

#[cfg(not(windows))]
fn denies_write_access(_path: &Path) -> bool {
    false
}
