use std::env;
use std::io::{BufReader, Read};
use std::process::{Child, Command, ExitStatus};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::legacy_identity as legacy_id;

use super::args::resolve_launch_install_dir;
use super::detect::find_app_exe;
use super::registry::read_install_dir;
use super::win::hidden_command;

pub(crate) fn process_exists(pid: u32) -> bool {
    let Ok(output) = hidden_command("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
        .output()
    else {
        return true;
    };
    if !output.status.success() {
        return true;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().any(|line| {
        line.split(',')
            .nth(1)
            .is_some_and(|value| value.trim().trim_matches('"') == pid.to_string())
    })
}

/// 轮询等待目标进程消失；超时返回 false。probe 注入使判据可在单测里替换。
pub(crate) fn wait_for_pid_exit<F>(pid: u32, timeout: Duration, mut probe: F) -> bool
where
    F: FnMut(u32) -> bool,
{
    let deadline = Instant::now() + timeout;
    loop {
        if !probe(pid) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(100));
    }
}

pub(crate) fn parse_pids(output: &str) -> Vec<u32> {
    output
        .lines()
        .filter_map(|line| line.trim().parse::<u32>().ok())
        .collect()
}

/// 取本应用各代 exe 的进程 PID。
/// 不用 tasklist 文本匹配：中文 Windows 的 tasklist 输出是 GBK，
/// 按 UTF-8 解析后 `喵星图.exe` 永远匹配不上，导致旧进程检测失效。
fn running_app_pids() -> Result<Vec<u32>, String> {
    let names = legacy_id::EXE_NAMES
        .iter()
        .map(|name| format!("'{name}'"))
        .collect::<Vec<_>>()
        .join(",");
    let script = format!(
        "$names=@({names}); Get-Process -ErrorAction SilentlyContinue | Where-Object {{ $names -contains ($_.Name + '.exe') }} | ForEach-Object {{ $_.Id }}"
    );
    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|err| format!("查询喵星图进程失败: {err}"))?;
    if !output.status.success() {
        return Err("查询喵星图进程失败".to_string());
    }
    Ok(parse_pids(&String::from_utf8_lossy(&output.stdout)))
}

pub(crate) fn is_app_running() -> Result<bool, String> {
    Ok(!running_app_pids()?.is_empty())
}

pub(crate) fn verify_app_stopped(
    taskkill_succeeded: bool,
    still_running: bool,
    steps: &mut Vec<String>,
) -> Result<(), String> {
    if !taskkill_succeeded {
        return Err("结束喵星图进程失败，请手动关闭后重试".to_string());
    }
    if still_running {
        return Err("喵星图进程仍在运行，请手动关闭后重试".to_string());
    }
    steps.push("已结束正在运行的喵星图进程".to_string());
    Ok(())
}

pub(crate) fn stop_running_app(steps: &mut Vec<String>) -> Result<(), String> {
    let pids = running_app_pids()?;
    if pids.is_empty() {
        return Ok(());
    }
    let mut succeeded = true;
    for pid in &pids {
        let status = hidden_command("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status()
            .map_err(|err| format!("结束喵星图进程失败: {err}"))?;
        // taskkill 与进程自然退出可能竞争，只要进程确实消失就算成功
        let exited = wait_for_pid_exit(*pid, Duration::from_secs(5), process_exists);
        succeeded = succeeded && (status.success() || exited);
    }
    // 给系统一点时间释放 exe/dll 句柄，避免紧接着的目录改名仍报 os error 32
    thread::sleep(Duration::from_millis(300));
    verify_app_stopped(succeeded, is_app_running()?, steps)
}

pub(crate) fn wait_for_successful_start(
    mut child: Child,
    observe_for: Duration,
) -> Result<Child, String> {
    let deadline = Instant::now() + observe_for;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return Err(format!("应用启动后提前退出（{status}），请查看应用日志"));
            }
            Ok(None) => {}
            Err(err) => return Err(format!("等待应用启动失败: {err}")),
        }
        if Instant::now() >= deadline {
            return Ok(child);
        }
        thread::sleep(Duration::from_millis(50));
    }
}

pub fn launch_app(app: AppHandle) -> Result<(), String> {
    let args = env::args().collect::<Vec<_>>();
    let install_dir = resolve_launch_install_dir(read_install_dir(), &args)
        .ok_or("未找到安装目录".to_string())?;
    let exe = find_app_exe(&install_dir).ok_or("安装目录中未找到应用可执行文件".to_string())?;
    let child = Command::new(exe)
        .spawn()
        .map_err(|err| format!("启动应用失败: {err}"))?;
    let _child = wait_for_successful_start(child, Duration::from_millis(800))?;
    // 应用进程成功创建后自动关闭安装器，避免残留窗口
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(800));
        app.exit(0);
    });
    Ok(())
}

pub(crate) fn wait_for_child_output(
    child: &mut Child,
    cancelled: &dyn Fn() -> bool,
    mut on_wait: impl FnMut(),
) -> Result<(ExitStatus, String), String> {
    const MAX_OUTPUT: usize = 1024 * 1024;

    let output = Arc::new(Mutex::new(Vec::new()));
    let mut readers = Vec::new();
    let pipes = [
        child
            .stdout
            .take()
            .map(|pipe| Box::new(pipe) as Box<dyn Read + Send>),
        child
            .stderr
            .take()
            .map(|pipe| Box::new(pipe) as Box<dyn Read + Send>),
    ];
    for pipe in pipes.into_iter().flatten() {
        let output = Arc::clone(&output);
        readers.push(thread::spawn(move || {
            let mut reader = BufReader::new(pipe);
            let mut buffer = [0u8; 8192];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => {
                        let mut output = output.lock().unwrap_or_else(|err| err.into_inner());
                        let remaining = MAX_OUTPUT.saturating_sub(output.len());
                        if remaining > 0 {
                            output.extend_from_slice(&buffer[..count.min(remaining)]);
                        }
                    }
                    Err(_) => break,
                }
            }
        }));
    }

    let mut cancelled_by_user = false;
    let result = loop {
        if cancelled() {
            cancelled_by_user = true;
            break Err("安装已取消".to_string());
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => {
                on_wait();
                thread::sleep(Duration::from_millis(200));
            }
            Err(err) => break Err(format!("等待解包进程失败: {err}")),
        }
    };
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    for reader in readers {
        let _ = reader.join();
    }
    if cancelled_by_user {
        super::state::log_line("用户取消：已终止解包进程");
    }
    let status = result?;
    let bytes = output.lock().unwrap_or_else(|err| err.into_inner()).clone();
    Ok((status, String::from_utf8_lossy(&bytes).into_owned()))
}
