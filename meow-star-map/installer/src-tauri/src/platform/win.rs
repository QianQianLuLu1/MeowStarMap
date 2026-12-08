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
    // PowerShell 5.1 对无 BOM 的脚本按系统 ANSI 代码页读取，脚本里一旦出现中文就会乱码；
    // 统一加上 UTF-8 BOM，保证后续脚本内容可以直接写中文路径。
    let mut bytes = Vec::with_capacity(script.len() + 3);
    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    bytes.extend_from_slice(script.as_bytes());
    fs::write(&path, bytes).map_err(|err| format!("写入 PowerShell 脚本失败: {err}"))?;
    Ok(path)
}
