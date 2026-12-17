mod commands;
mod legacy;
mod legacy_identity;
mod platform;
mod telemetry;

use tauri::Manager;

pub fn run() {
    // 卸载模式（UninstallString / 双击 Uninstall.exe / --uninstall）：默认弹卸载向导。
    let uninstall_mode = platform::is_uninstall_mode();
    if uninstall_mode {
        // 安装目录内的 Uninstall.exe 会先复制到临时目录再托管启动：
        // 当前进程仍映射着待删目录里的 exe，Windows 不允许删除运行中的镜像。
        match platform::relaunch_uninstaller_if_needed() {
            Ok(true) => std::process::exit(0),
            Ok(false) => {}
            Err(err) => {
                platform::log_line(format!("托管重启卸载器失败，直接在当前进程卸载: {err}"))
            }
        }
        // 临时副本退出后自删除（成功、取消、直接关窗都由同一段脚本兜底）
        platform::schedule_temp_uninstaller_cleanup();

        if platform::is_silent() {
            // 静默卸载保持无窗口（安装器 /S 的语义），默认移除根证书、保留用户数据
            let version = platform::installed_version().unwrap_or_default();
            let code = match platform::uninstall(None, platform::UninstallOptions::default()) {
                Ok(_) => {
                    telemetry::report_uninstall(&version);
                    0
                }
                Err(err) => {
                    platform::log_line(format!("静默卸载失败: {err}"));
                    1
                }
            };
            std::process::exit(code);
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            if let Some(window) = app.get_webview_window("main") {
                match app.default_window_icon().cloned() {
                    Some(icon) => {
                        if let Err(err) = window.set_icon(icon) {
                            platform::log_line(format!("设置窗口图标失败: {err}"));
                        }
                    }
                    None => platform::log_line("安装器缺少默认窗口图标资源"),
                }
                if uninstall_mode {
                    let _ = window.set_title("喵星图 卸载程序");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::detect_state,
            commands::get_install_progress,
            commands::get_install_log,
            commands::start_install,
            commands::cancel_install,
            commands::start_uninstall,
            commands::close_installer,
            commands::launch_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
