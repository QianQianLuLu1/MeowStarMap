use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime};

use super::fsutil::unique_token;
use super::process::process_exists;

pub(crate) fn lock_path(install_dir: &Path) -> Result<PathBuf, String> {
    let parent = install_dir.parent().ok_or("安装目录缺少父目录")?;
    let name = install_dir
        .file_name()
        .map(|item| item.to_string_lossy().to_string())
        .unwrap_or_else(|| "meow-starmap".to_string());
    Ok(parent.join(format!(".{name}.installer.lock")))
}

/// 锁目录存在但无人持有（崩溃残留）时回收；判定逻辑单独成函数便于单测。
fn clear_stale_lock(path: &Path) -> bool {
    match fs::read_to_string(path.join("owner")) {
        Ok(owner) => {
            let alive = owner
                .split_once('-')
                .and_then(|(pid, _)| pid.parse::<u32>().ok())
                .is_none_or(process_exists);
            if alive {
                return false;
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            let fresh = match fs::metadata(path) {
                Ok(meta) => meta
                    .modified()
                    .ok()
                    .and_then(|modified| SystemTime::now().duration_since(modified).ok())
                    .is_some_and(|age| age < Duration::from_secs(30)),
                Err(_) => return false,
            };
            if fresh {
                return false;
            }
        }
        Err(_) => return false,
    }
    fs::remove_dir_all(path).is_ok()
}

/// `try_acquire` 的失败原因：Busy 可重试，Io 属于环境错误应立即上报。
#[derive(Debug)]
pub(crate) enum AcquireError {
    Busy,
    Io(String),
}

pub(crate) struct InstallLock {
    path: PathBuf,
    token: String,
}

impl InstallLock {
    pub(crate) fn try_acquire(install_dir: &Path) -> Result<Self, AcquireError> {
        let path = lock_path(install_dir).map_err(AcquireError::Io)?;
        loop {
            match fs::create_dir(&path) {
                Ok(()) => {
                    let token = unique_token();
                    if let Err(err) = fs::write(path.join("owner"), &token) {
                        let _ = fs::remove_dir_all(&path);
                        return Err(AcquireError::Io(format!("写入安装锁失败: {err}")));
                    }
                    return Ok(Self { path, token });
                }
                Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                    if clear_stale_lock(&path) {
                        continue;
                    }
                    return Err(AcquireError::Busy);
                }
                Err(err) => return Err(AcquireError::Io(format!("创建安装锁失败: {err}"))),
            }
        }
    }

    pub(crate) fn acquire(install_dir: &Path) -> Result<Self, String> {
        let parent = install_dir.parent().ok_or("安装目录缺少父目录")?;
        fs::create_dir_all(parent).map_err(|err| format!("创建安装父目录失败: {err}"))?;
        for _ in 0..50 {
            match Self::try_acquire(install_dir) {
                Ok(lock) => return Ok(lock),
                Err(AcquireError::Busy) => thread::sleep(Duration::from_millis(100)),
                Err(AcquireError::Io(message)) => return Err(message),
            }
        }
        Err("等待另一安装器超时，请稍后重试".to_string())
    }
}

impl Drop for InstallLock {
    fn drop(&mut self) {
        if fs::read_to_string(self.path.join("owner")).is_ok_and(|owner| owner == self.token) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}
