//! 安装器平台层：按职责拆分为 状态 / 文件 / 注册表 / 探测 / 载荷 / 进程 / 快捷方式 / 锁 / 安装 / 卸载。
//!
//! 对外只暴露命令层需要的最小 API；其余均为 crate 内可见。

mod args;
mod detect;
mod fsutil;
mod install;
mod lock;
mod manifest;
mod payload;
mod process;
mod registry;
mod shortcuts;
mod state;
mod uninstall;
mod win;

pub use args::{is_force_run, is_silent, is_uninstall_mode};
pub use detect::detect_state;
pub use install::install;
pub use process::launch_app;
pub use state::{install_log, log_line, progress_snapshot, request_cancel};
pub use uninstall::{
    relaunch_uninstaller_if_needed, schedule_temp_uninstaller_cleanup, uninstall, UninstallOptions,
    UninstallSummary,
};

/// 安装埋点要区分「用户取消」与「真异常」：取消不产生任何事件
pub(crate) use state::is_cancel_requested;

#[cfg(test)]
pub(crate) use args::{
    is_force_run_for_args, is_silent_for_args, parse_wait_pid, resolve_launch_install_dir,
    uninstaller_relaunch_args,
};
#[cfg(test)]
pub(crate) use detect::{
    classify_install_target, find_expected_app_exe, is_sane_install_path, InstallTargetState,
};
#[cfg(test)]
pub(crate) use fsutil::{overwrite_tree, rename_blockers, retry_io};
#[cfg(test)]
pub(crate) use install::{copy_into_place, finish_swap, install_relocation_cleanup_dir, swap_in};
#[cfg(test)]
pub(crate) use lock::{lock_path, InstallLock};
#[cfg(test)]
pub(crate) use payload::{
    extract_archive_script, extract_embedded_payload, parse_payload_footer, payload_offset,
    read_payload_manifest, validate_payload_manifest, MAX_PAYLOAD_MANIFEST_SIZE,
    PAYLOAD_TRAILER_MAGIC,
};
#[cfg(test)]
pub(crate) use process::{
    parse_pids, verify_app_stopped, wait_for_child_output, wait_for_pid_exit,
    wait_for_successful_start,
};
#[cfg(test)]
pub(crate) use registry::display_icon_value;
#[cfg(test)]
pub(crate) use registry::verify_registry_write;
#[cfg(test)]
pub(crate) use shortcuts::{
    create_shortcut, create_shortcut_script, read_shortcut_properties_script,
};
#[cfg(test)]
pub(crate) use state::{begin_install, is_commit_point, mark_commit_point, reset_cancel};
#[cfg(test)]
pub(crate) use uninstall::validate_uninstall_target;

// 安装/卸载埋点也要用：注册表读取（机器标识、安装版本）与隐藏窗口起进程。
pub(crate) use registry::{installed_version, machine_guid};
pub(crate) use win::hidden_command;

#[cfg(test)]
mod tests;
