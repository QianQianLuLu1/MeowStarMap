use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter};

static PROGRESS_PERCENT: AtomicU8 = AtomicU8::new(0);
static PROGRESS_MESSAGE: Mutex<String> = Mutex::new(String::new());
static INSTALL_LOGS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);
static COMMIT_POINT: AtomicBool = AtomicBool::new(false);

pub fn log_line(message: impl Into<String>) {
    if let Ok(mut logs) = INSTALL_LOGS.lock() {
        logs.push(message.into());
        if logs.len() > 500 {
            let drain = logs.len() - 500;
            logs.drain(0..drain);
        }
    }
}

pub fn install_log() -> Vec<String> {
    INSTALL_LOGS
        .lock()
        .map(|logs| logs.clone())
        .unwrap_or_default()
}

pub(crate) fn clear_log() {
    if let Ok(mut logs) = INSTALL_LOGS.lock() {
        logs.clear();
    }
}

pub fn request_cancel() {
    if !is_commit_point() {
        CANCEL_REQUESTED.store(true, Ordering::SeqCst);
    }
}

#[cfg(test)]
pub(crate) fn reset_cancel() {
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    COMMIT_POINT.store(false, Ordering::SeqCst);
}

pub(crate) fn begin_install() -> Result<(), String> {
    COMMIT_POINT.store(false, Ordering::SeqCst);
    if CANCEL_REQUESTED.swap(false, Ordering::SeqCst) {
        Err("安装已取消".to_string())
    } else {
        Ok(())
    }
}

pub(crate) fn is_cancel_requested() -> bool {
    CANCEL_REQUESTED.load(Ordering::SeqCst)
}

pub(crate) fn is_commit_point() -> bool {
    COMMIT_POINT.load(Ordering::SeqCst)
}

pub(crate) fn mark_commit_point() {
    COMMIT_POINT.store(true, Ordering::SeqCst);
}

/// 回滚后撤销提交点，恢复「可取消」状态。
pub(crate) fn clear_commit_point() {
    COMMIT_POINT.store(false, Ordering::SeqCst);
}

pub(crate) fn check_cancel() -> Result<(), String> {
    if is_cancel_requested() {
        Err("安装已取消".to_string())
    } else {
        Ok(())
    }
}

fn set_progress(percent: u8, message: &str) {
    PROGRESS_PERCENT.store(percent, Ordering::Relaxed);
    if let Ok(mut guard) = PROGRESS_MESSAGE.lock() {
        *guard = message.to_string();
    }
}

pub fn progress_snapshot() -> (u8, String, bool) {
    let percent = PROGRESS_PERCENT.load(Ordering::Relaxed);
    let message = PROGRESS_MESSAGE
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();
    (percent, message, !is_commit_point())
}

pub(crate) fn emit_progress(app: &AppHandle, percent: u8, message: &str) {
    set_progress(percent, message);
    let _ = app.emit(
        "installer-progress",
        serde_json::json!({
            "percent": percent,
            "message": message,
            "cancellable": !is_commit_point()
        }),
    );
}
