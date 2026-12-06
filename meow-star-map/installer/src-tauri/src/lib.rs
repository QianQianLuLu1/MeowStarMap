mod commands;
mod legacy;
mod legacy_identity;
mod platform;
mod telemetry;

pub fn run() {
    // 卸载模式（UninstallString 调用，或直接双击安装目录内的 Uninstall.exe）
    let is_uninstaller_binary = std::env::current_exe()
        .ok()
        .and_then(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().to_string())
        })
        .map(|name| name.eq_ignore_ascii_case("Uninstall.exe"))
        .unwrap_or(false);
    if platform::is_uninstall_requested() || is_uninstaller_binary {
        // 版本要在卸载删键之前读，删完 DisplayVersion 就查不到了
        let version = platform::installed_version().unwrap_or_default();
        let code = match platform::run_uninstall() {
            Ok(performed) => {
                // 托管重启时父进程只负责拉起临时卸载器（performed = false），
                // 真正删完东西的是子进程，埋点也只在子进程里上报这一次。
                if performed {
                    telemetry::report_uninstall(&version);
                }
                0
            }
            Err(_) => 1,
        };
        std::process::exit(code);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::detect_state,
            commands::get_install_progress,
            commands::get_install_log,
            commands::start_install,
            commands::cancel_install,
            commands::uninstall,
            commands::close_installer,
            commands::launch_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
