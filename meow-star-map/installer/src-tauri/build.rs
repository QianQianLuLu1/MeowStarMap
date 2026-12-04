fn main() {
    // 端点在编译期由 option_env! 固化；环境变量变化必须触发重编，否则会复用旧端点
    println!("cargo:rerun-if-env-changed=MSM_TELEMETRY_URL");
    tauri_build::build()
}
