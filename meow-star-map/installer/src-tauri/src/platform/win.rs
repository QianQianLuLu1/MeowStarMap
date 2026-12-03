use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use super::fsutil::unique_path;

/// 启动控制台子进程时隐藏窗口（CREATE_NO_WINDOW），避免安装过程中闪 cmd 黑框。
#[cfg(windows)]
pub(crate) fn hidden_command(program: &str) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(not(windows))]
pub(crate) fn hidden_command(program: &str) -> Command {
    Command::new(program)
}

pub(crate) fn write_powershell_script(script: &str, stem: &str) -> Result<PathBuf, String> {
    let path = unique_path(&env::temp_dir(), stem).with_extension("ps1");
    fs::write(&path, script).map_err(|err| format!("写入 PowerShell 脚本失败: {err}"))?;
    Ok(path)
}
