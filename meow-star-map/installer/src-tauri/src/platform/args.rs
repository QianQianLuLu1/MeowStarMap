use std::env;
use std::path::PathBuf;

use super::detect::normalized_install_path;

pub fn is_uninstall_requested() -> bool {
    env::args().any(|arg| arg.eq_ignore_ascii_case("--uninstall"))
}

fn current_exe_is_uninstaller() -> bool {
    env::current_exe()
        .ok()
        .and_then(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().to_string())
        })
        .is_some_and(|name| name.eq_ignore_ascii_case("Uninstall.exe"))
}

/// 卸载模式：显式 `--uninstall`，或直接双击安装目录内的 `Uninstall.exe`。
pub fn is_uninstall_mode() -> bool {
    is_uninstall_requested() || current_exe_is_uninstaller()
}

pub fn is_silent() -> bool {
    is_silent_for_args(&env::args().collect::<Vec<_>>())
}

pub fn is_force_run() -> bool {
    is_force_run_for_args(&env::args().collect::<Vec<_>>())
}

pub(crate) fn is_silent_for_args(args: &[String]) -> bool {
    args.iter().any(|arg| {
        ["/s", "--silent", "-s", "--updated"]
            .iter()
            .any(|flag| arg.eq_ignore_ascii_case(flag))
    })
}

pub(crate) fn is_force_run_for_args(args: &[String]) -> bool {
    args.iter()
        .any(|arg| arg.eq_ignore_ascii_case("--force-run"))
}

pub(crate) fn arg_value_from_args(args: &[String], prefix: &str) -> Option<String> {
    args.iter().find_map(|arg| {
        let lower = arg.to_ascii_lowercase();
        let prefix_lower = prefix.to_ascii_lowercase();
        if lower.starts_with(&prefix_lower) {
            Some(arg[prefix.len()..].to_string())
        } else {
            None
        }
    })
}

pub(crate) fn resolve_launch_install_dir(
    registry: Option<PathBuf>,
    args: &[String],
) -> Option<PathBuf> {
    ["--install-dir=", "/D="]
        .iter()
        .find_map(|prefix| arg_value_from_args(args, prefix).and_then(normalized_install_path))
        .or_else(|| {
            registry
                .map(|path| path.to_string_lossy().into_owned())
                .and_then(normalized_install_path)
        })
}

/// 卸载器托管启动参数：多带一个父进程 pid，供子进程等父进程退出后再删安装目录
/// （父进程此时仍映射着安装目录内的 Uninstall.exe，Windows 不允许删除运行中的镜像）。
/// 静默卸载时把 `/S` 一并传下去，否则临时副本会弹出窗口等用户确认。
pub(crate) fn uninstaller_relaunch_args(parent_pid: u32, silent: bool) -> Vec<String> {
    let mut args = vec![
        "--uninstall".to_string(),
        format!("--wait-pid={parent_pid}"),
    ];
    if silent {
        args.push("/S".to_string());
    }
    args
}

pub(crate) fn parse_wait_pid(args: &[String]) -> Option<u32> {
    args.iter()
        .find_map(|arg| arg.strip_prefix("--wait-pid="))
        .and_then(|value| value.trim().parse::<u32>().ok())
}
