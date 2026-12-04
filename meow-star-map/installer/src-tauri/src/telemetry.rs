//! 安装器埋点上报：安装成功 / 卸载成功 / 安装异常，三个事件各自计数。
//!
//! 后台契约见 `meow-star-map-admin/server/src/contracts/telemetry.ts`（zod schema 是 `.strict()`，
//! 顶层只认 event / source / deviceId / appVersion / platform / dedupeKey / occurredAt / payload，
//! 安装器事件必须带 ≥ 8 字符的 dedupeKey，且 `source` 只能是 `installer`）。
//!
//! 三条硬约束（改这个文件前先读）：
//!
//! 1. **绝不改变安装/卸载结果**：curl 不存在、超时、非 2xx、临时文件写失败，全部只记日志，
//!    返回值永远是 ()。
//! 2. **一次动作一次上报**：由调用点保证（`commands::start_install` 的三个出口、
//!    `commands::uninstall`、`lib::run` 的卸载分支）。托管重启的父进程只拉起临时卸载器、
//!    自己不删东西，所以不上报——真正删完东西的子进程才上报（见 `platform::run_uninstall`）。
//! 3. **进程退出前发完**：静默安装成功后会 `app.exit`，所以这里用阻塞调用；
//!    整体耗时上限由 curl 的 `-m 5` 兜住（端点不通时最多多等 5 秒）。
//!
//! 安装器**不是** dev 模式：打包/静默/交互三种都照常上报，
//! 只有 `MSM_TELEMETRY_DISABLED=1` 或自动化冒烟的 `MSM_SMOKE=1` 才整体 no-op。

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::platform;

/// 默认端点：本机后台（开发/自托管）。正式发布用 `MSM_TELEMETRY_URL` 覆盖。
const DEFAULT_ENDPOINT: &str = "http://127.0.0.1:8787/api/v1/telemetry/events";

const EVENT_INSTALL: &str = "installer_install";
const EVENT_UNINSTALL: &str = "installer_uninstall";
const EVENT_INSTALL_FAILED: &str = "installer_install_failed";

/// 安装器事件的 source 固定为 `installer`（契约里 event 与 source 强绑定）
const SOURCE: &str = "installer";

/// 失败原文 / 日志末行的截断上限（契约要求 ≤ 200 字符）
const MAX_TEXT_CHARS: usize = 200;

/// curl 总超时（秒）：静默安装退出前最多只等这么久
const CURL_TIMEOUT_SECONDS: &str = "5";

/// 设备标识哈希盐：换盐等于换一批新设备，历史数据无法对齐，别动。
const DEVICE_ID_SALT: &str = "meow-star-map-installer";

/// 进程内单调序号：同一进程同一纳秒内连续两次上报也不会撞 dedupeKey。
static DEDUPE_SEQ: AtomicU64 = AtomicU64::new(0);

#[cfg(windows)]
const PLATFORM: &str = "win32";
#[cfg(not(windows))]
const PLATFORM: &str = std::env::consts::OS;

// ---------------------------------------------------------------------------
// 对外入口：三个事件各一个，payload 组装好后统一走 `report`
// ---------------------------------------------------------------------------

/// 安装成功（含覆盖升级）：每次安装各计一次。
pub(crate) fn report_install(mode: &str, version: &str) {
    report(EVENT_INSTALL, install_payload(mode, version));
}

/// 安装异常：`stage` 是失败阶段（如 "install"），`message` 是原始错误串，
/// `last_log` 是安装日志最后一行（可为空）。
pub(crate) fn report_install_failed(stage: &str, message: &str, last_log: Option<&str>) {
    report(
        EVENT_INSTALL_FAILED,
        install_failed_payload(stage, message, last_log),
    );
}

/// 卸载成功：版本读不到就传空串。
pub(crate) fn report_uninstall(version: &str) {
    report(EVENT_UNINSTALL, uninstall_payload(version));
}

/// 通用入口：组装 JSON、生成 dedupeKey、取版本号与平台，然后发送。
///
/// 三个事件请优先用上面的 `report_install` / `report_install_failed` / `report_uninstall`
/// （payload 结构已被单测钉住）；这个函数留给将来新增事件用。
/// 任何失败只写日志，不 panic、不返回错误。
pub(crate) fn report(event: &str, payload: Value) {
    if disabled_by_env() {
        return;
    }
    let url = endpoint();
    let token = token();
    let body = build_body(
        event,
        &device_id(),
        &dedupe_key(),
        &occurred_at_from(SystemTime::now()),
        &payload,
    );
    match send(&url, token.as_deref(), &body) {
        Ok(code) if code.is_empty() => trace(&format!("埋点已发送（未取到状态码）: {event}")),
        Ok(code) => trace(&format!("埋点上报成功: {event} HTTP {code}")),
        // 埋点失败绝不能冒泡到安装流程：这里吞掉，只留一行日志
        Err(err) => trace(&format!("埋点上报失败（已忽略）: {event}: {err}")),
    }
}

// ---------------------------------------------------------------------------
// payload：与后台契约逐字段对齐，单测直接钉住结构
// ---------------------------------------------------------------------------

fn install_payload(mode: &str, version: &str) -> Value {
    json!({ "mode": mode, "version": version })
}

fn install_failed_payload(stage: &str, message: &str, last_log: Option<&str>) -> Value {
    let mut payload = json!({
        "stage": stage,
        "message": truncate_chars(message, MAX_TEXT_CHARS),
    });
    // 日志末行拿不到（比如安装还没开始就失败）就不带这个字段
    if let Some(last_log) = last_log.map(str::trim).filter(|line| !line.is_empty()) {
        payload["lastLog"] = json!(truncate_chars(last_log, MAX_TEXT_CHARS));
    }
    payload
}

fn uninstall_payload(version: &str) -> Value {
    json!({ "version": version })
}

// ---------------------------------------------------------------------------
// 端点 / 开关 / 令牌
// ---------------------------------------------------------------------------

/// 端点优先级：运行时环境变量 → 编译期 `option_env!` → 默认本机端点。
fn endpoint_from(runtime: Option<&str>, compiled: Option<&str>) -> String {
    [runtime, compiled]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|value| !value.is_empty())
        .unwrap_or(DEFAULT_ENDPOINT)
        .to_string()
}

fn endpoint() -> String {
    let runtime = env::var("MSM_TELEMETRY_URL").ok();
    endpoint_from(runtime.as_deref(), option_env!("MSM_TELEMETRY_URL"))
}

/// 关闭开关：`MSM_TELEMETRY_DISABLED=1` 整体 no-op；`MSM_SMOKE=1`（自动化冒烟）同样 no-op，
/// 否则每次冒烟都会往看板里灌真实的安装/卸载数。
fn is_disabled_from(disabled: Option<&str>, smoke: Option<&str>) -> bool {
    is_on(disabled) || is_on(smoke)
}

fn is_on(value: Option<&str>) -> bool {
    matches!(
        value
            .map(|value| value.trim().to_ascii_lowercase())
            .as_deref(),
        Some("1") | Some("true") | Some("yes") | Some("on")
    )
}

fn disabled_by_env() -> bool {
    let disabled = env::var("MSM_TELEMETRY_DISABLED").ok();
    let smoke = env::var("MSM_SMOKE").ok();
    is_disabled_from(disabled.as_deref(), smoke.as_deref())
}

/// 可选共享令牌：后台配了 `TELEMETRY_INGEST_TOKEN` 时必须带上，否则 401。
fn token() -> Option<String> {
    env::var("MSM_TELEMETRY_TOKEN")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

// ---------------------------------------------------------------------------
// 设备标识
// ---------------------------------------------------------------------------

/// 匿名设备标识：`MachineGuid` 哈希优先，读不到回落 `%LOCALAPPDATA%\MeowStarMap\installer-device-id`。
///
/// 只上报哈希，不含主机名/用户名/路径；哈希加盐后取 sha256 前 32 位十六进制，满足契约的
/// 8..64 字符 + `[A-Za-z0-9_.:-]` 限制。
fn device_id() -> String {
    if let Some(machine_guid) = platform::machine_guid() {
        return hash_device_id(&machine_guid);
    }
    fallback_device_id().unwrap_or_else(generated_device_id)
}

fn hash_device_id(machine_guid: &str) -> String {
    hex32(&format!("{}:{DEVICE_ID_SALT}", machine_guid.trim()))
}

/// 注册表读不到时的兜底：首次生成后落盘，之后每次都读同一个值。
fn fallback_device_id() -> Option<String> {
    let path = device_id_file()?;
    if let Ok(text) = fs::read_to_string(&path) {
        let stored = text.trim();
        if is_valid_device_id(stored) {
            return Some(stored.to_string());
        }
    }
    let generated = generated_device_id();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Err(err) = fs::write(&path, &generated) {
        // 写盘失败不影响本次上报：本次用内存值，下次启动重新生成（设备数会略偏高，可接受）
        trace(&format!("设备标识写盘失败: {err}"));
    }
    Some(generated)
}

fn device_id_file() -> Option<PathBuf> {
    env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|root| root.join("MeowStarMap").join("installer-device-id"))
}

fn generated_device_id() -> String {
    // 只求匿名且稳定到本机：纳秒时间戳 + pid 足够，不是硬件指纹
    hex32(&format!(
        "{}-{}",
        unix_nanos(SystemTime::now()),
        std::process::id()
    ))
}

fn is_valid_device_id(value: &str) -> bool {
    (8..=64).contains(&value.len())
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | ':' | '-'))
}

fn hex32(text: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    let hex: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    hex[..32].to_string()
}

// ---------------------------------------------------------------------------
// 幂等键 / 时间
// ---------------------------------------------------------------------------

/// 每次动作唯一：后台按 (day, event, deviceId, dedupeKey) 去重，撞键会被当重放吞掉。
fn dedupe_key() -> String {
    dedupe_key_from(
        unix_nanos(SystemTime::now()),
        std::process::id(),
        DEDUPE_SEQ.fetch_add(1, Ordering::Relaxed),
    )
}

/// 32 位定宽纳秒时间戳 + pid + 进程内序号，全十六进制，长度恒 ≤ 64。
fn dedupe_key_from(nanos: u128, pid: u32, seq: u64) -> String {
    let key = format!("{nanos:032x}-{pid:x}-{seq:x}");
    if key.len() <= 64 {
        key
    } else {
        key[..64].to_string()
    }
}

fn unix_nanos(time: SystemTime) -> u128 {
    time.duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0)
}

/// RFC3339 UTC（如 `2026-12-04T13:30:00Z`）。不用 chrono 之类的额外依赖，自己算日期。
fn occurred_at_from(time: SystemTime) -> String {
    let seconds = time
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0);
    let days = seconds.div_euclid(86_400);
    let rest = seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rest / 3_600,
        (rest % 3_600) / 60,
        rest % 60
    )
}

/// Howard Hinnant 的 civil_from_days：把「1970-01-01 起的天数」还原成公历年月日。
fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let year = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let month = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32; // [1, 12]
    (if month <= 2 { year + 1 } else { year }, month, day)
}

// ---------------------------------------------------------------------------
// 请求体 / 发送
// ---------------------------------------------------------------------------

/// 契约里的 8 个顶层字段（`.strict()` 多一个都会被 400）。
fn build_body(
    event: &str,
    device_id: &str,
    dedupe_key: &str,
    occurred_at: &str,
    payload: &Value,
) -> Value {
    json!({
        "event": event,
        "source": SOURCE,
        "deviceId": device_id,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "platform": PLATFORM,
        "dedupeKey": dedupe_key,
        "occurredAt": occurred_at,
        "payload": payload,
    })
}

/// 用系统自带 `curl.exe` 发送：JSON 先落临时文件再 `--data-binary @file`，
/// 绕开 Windows 命令行引号地狱；结束删临时文件。
fn send(url: &str, token: Option<&str>, body: &Value) -> Result<String, String> {
    let data = serde_json::to_vec(body).map_err(|err| format!("序列化埋点 JSON 失败: {err}"))?;
    let path = body_file();
    fs::write(&path, &data).map_err(|err| format!("写入埋点临时文件失败: {err}"))?;
    let output = platform::hidden_command("curl.exe")
        .args(curl_args(url, &path, token))
        .stdin(Stdio::null())
        .output();
    let _ = fs::remove_file(&path);
    let output = output.map_err(|err| format!("调用 curl.exe 失败: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "curl 退出码 {}: {}",
            output
                .status
                .code()
                .map(|code| code.to_string())
                .unwrap_or_else(|| "unknown".to_string()),
            truncate_chars(stderr.trim(), MAX_TEXT_CHARS)
        ));
    }
    let code = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if code.is_empty() || code.starts_with('2') {
        // 空状态码（老 curl 不支持 -w）只能算「已投递、结果未知」，不当失败刷日志
        Ok(code)
    } else {
        // 4xx/5xx：后台拒收（令牌不对、契约不符），必须留痕
        Err(format!("服务端返回 HTTP {code}"))
    }
}

fn curl_args(url: &str, body_path: &Path, token: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = [
        "-s",
        "-S",
        "-m",
        CURL_TIMEOUT_SECONDS,
        "-X",
        "POST",
        "-H",
        "content-type: application/json",
    ]
    .iter()
    .map(|arg| arg.to_string())
    .collect();
    if let Some(token) = token.map(str::trim).filter(|token| !token.is_empty()) {
        args.push("-H".to_string());
        args.push(format!("x-ingest-token: {token}"));
    }
    // 只要状态码：正文丢给 NUL（安装器是 Windows 专用，NUL 就是空设备）
    args.push("-o".to_string());
    args.push("NUL".to_string());
    args.push("-w".to_string());
    args.push("%{http_code}".to_string());
    args.push("--data-binary".to_string());
    args.push(format!("@{}", body_path.display()));
    args.push(url.to_string());
    args
}

fn body_file() -> PathBuf {
    let seq = DEDUPE_SEQ.fetch_add(1, Ordering::Relaxed);
    env::temp_dir().join(format!(
        "meow-telemetry-{}-{seq}-{:x}.json",
        std::process::id(),
        unix_nanos(SystemTime::now())
    ))
}

// ---------------------------------------------------------------------------
// 日志：安装器是 GUI 子系统，没有控制台，必须落文件才查得到
// ---------------------------------------------------------------------------

fn trace(message: &str) {
    eprintln!("[telemetry] {message}");
    let Some(path) = log_file() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    // 超过 512 KiB 就重来：埋点日志只是排障用，不占用户的盘
    if fs::metadata(&path)
        .map(|meta| meta.len() > 512 * 1024)
        .unwrap_or(false)
    {
        let _ = fs::remove_file(&path);
    }
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        use std::io::Write;
        let _ = writeln!(
            file,
            "{} [telemetry] {message}",
            occurred_at_from(SystemTime::now())
        );
    }
}

fn log_file() -> Option<PathBuf> {
    env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|root| root.join("MeowStarMap").join("installer-telemetry.log"))
}

/// 按**字符**截断（后台校验的是字符数，中文错误串按字节截会超长）。
fn truncate_chars(value: &str, limit: usize) -> String {
    let mut truncated = String::new();
    for (index, ch) in value.chars().enumerate() {
        if index >= limit {
            break;
        }
        truncated.push(ch);
    }
    truncated
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::time::Duration;

    use super::*;

    #[test]
    fn endpoint_prefers_runtime_env_over_compiled_default() {
        assert_eq!(
            endpoint_from(Some("http://10.0.0.1:8787/api/v1/telemetry/events"), None),
            "http://10.0.0.1:8787/api/v1/telemetry/events"
        );
        assert_eq!(
            endpoint_from(
                Some("  http://10.0.0.1/e  "),
                Some("http://compiled.example/e")
            ),
            "http://10.0.0.1/e"
        );
    }

    #[test]
    fn endpoint_falls_back_to_compiled_then_default() {
        assert_eq!(
            endpoint_from(None, Some("http://compiled.example/e")),
            "http://compiled.example/e"
        );
        // 空/全空白的运行时变量不能把端点变成空串（否则 curl 会打到本地目录）
        assert_eq!(
            endpoint_from(Some("   "), Some("")),
            "http://127.0.0.1:8787/api/v1/telemetry/events"
        );
        assert_eq!(endpoint_from(None, None), DEFAULT_ENDPOINT);
        assert_eq!(endpoint_from(Some(""), None), DEFAULT_ENDPOINT);
    }

    #[test]
    fn disabled_switch_covers_disabled_and_smoke() {
        // 两个开关任一为真都整体 no-op
        assert!(is_disabled_from(Some("1"), None));
        assert!(is_disabled_from(None, Some("1")));
        assert!(is_disabled_from(Some("true"), Some("1")));
        // 未设置/显式 0/空串都照常上报（安装器不是 dev 模式）
        assert!(!is_disabled_from(None, None));
        assert!(!is_disabled_from(Some("0"), Some("0")));
        assert!(!is_disabled_from(Some(""), None));
        assert!(!is_disabled_from(Some("  "), None));
        assert!(!is_disabled_from(Some("no"), None));
    }

    #[test]
    fn dedupe_keys_are_unique_for_every_action() {
        let keys: HashSet<String> = (0..1_000).map(|_| dedupe_key()).collect();
        assert_eq!(keys.len(), 1_000, "dedupeKey 撞键会被后台当重放吞掉");
        for key in &keys {
            assert!((8..=64).contains(&key.len()), "dedupeKey 长度非法: {key}");
            assert!(
                key.chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-')),
                "dedupeKey 字符集非法: {key}"
            );
        }
    }

    #[test]
    fn dedupe_key_stays_unique_within_the_same_nanosecond() {
        let first = dedupe_key_from(1_796_391_000_000_000_000, 4321, 0);
        let second = dedupe_key_from(1_796_391_000_000_000_000, 4321, 1);
        assert_ne!(first, second);
        assert_eq!(first.len(), 32 + 1 + 4 + 1 + 1);
    }

    #[test]
    fn body_matches_server_contract() {
        let payload = install_payload("upgrade", "2.5.7");
        let body = build_body(
            EVENT_INSTALL,
            &hash_device_id("6f1b8c5e-1111-2222-3333-444455556666"),
            &dedupe_key(),
            "2026-12-04T13:30:00Z",
            &payload,
        );

        assert_eq!(body["event"], "installer_install");
        assert_eq!(body["source"], "installer");
        assert_eq!(body["appVersion"], "0.1.0");
        assert_eq!(body["platform"], "win32");
        assert_eq!(body["occurredAt"], "2026-12-04T13:30:00Z");
        assert_eq!(body["payload"]["mode"], "upgrade");
        assert_eq!(body["payload"]["version"], "2.5.7");

        let device = body["deviceId"].as_str().unwrap();
        assert_eq!(device.len(), 32);
        assert!(is_valid_device_id(device));
        let key = body["dedupeKey"].as_str().unwrap();
        assert!((8..=64).contains(&key.len()));
        // 后台 schema 是 strict 的：顶层只能有这 8 个字段
        let object = body.as_object().unwrap();
        assert_eq!(object.len(), 8);
        for field in [
            "event",
            "source",
            "deviceId",
            "appVersion",
            "platform",
            "dedupeKey",
            "occurredAt",
            "payload",
        ] {
            assert!(object.contains_key(field), "缺少契约字段 {field}");
        }
    }

    #[test]
    fn uninstall_payload_carries_version_even_when_empty() {
        let payload = uninstall_payload("");
        assert_eq!(payload["version"], "");
        let payload = uninstall_payload("2.5.7");
        assert_eq!(payload["version"], "2.5.7");
    }

    #[test]
    fn install_failed_payload_has_stage_message_and_last_log() {
        let payload =
            install_failed_payload("install", "删除安装目录失败: 拒绝访问", Some("安装失败"));
        assert_eq!(payload["stage"], "install");
        assert_eq!(payload["message"], "删除安装目录失败: 拒绝访问");
        assert_eq!(payload["lastLog"], "安装失败");

        // 没有日志末行就不带这个字段，别上报空串
        let payload = install_failed_payload("install", "磁盘空间不足", None);
        assert!(payload.get("lastLog").is_none());
        let payload = install_failed_payload("install", "磁盘空间不足", Some("   "));
        assert!(payload.get("lastLog").is_none());
    }

    #[test]
    fn failure_message_is_truncated_to_two_hundred_chars() {
        let message = "错误".repeat(500);
        let last_log = "日志".repeat(500);
        let payload = install_failed_payload("install", &message, Some(&last_log));

        let message = payload["message"].as_str().unwrap();
        assert_eq!(message.chars().count(), MAX_TEXT_CHARS);
        assert_eq!(message.len(), 3 * MAX_TEXT_CHARS); // 中文 3 字节，按字符截才对
        let last_log = payload["lastLog"].as_str().unwrap();
        assert_eq!(last_log.chars().count(), MAX_TEXT_CHARS);
    }

    #[test]
    fn device_id_is_anonymous_hash_of_machine_guid() {
        let first = hash_device_id("6f1b8c5e-1111-2222-3333-444455556666");
        let second = hash_device_id("  6f1b8c5e-1111-2222-3333-444455556666  ");
        assert_eq!(first, second, "去掉首尾空白后哈希必须稳定");
        assert_eq!(first.len(), 32);
        assert!(first.chars().all(|ch| ch.is_ascii_hexdigit()));
        assert!(is_valid_device_id(&first));
        // 不同机器必然不同
        assert_ne!(
            first,
            hash_device_id("00000000-0000-0000-0000-000000000000")
        );
        // 哈希里不能出现明文 GUID
        assert!(!first.contains("6f1b8c5e"));
    }

    #[test]
    fn device_id_validation_matches_contract_regex() {
        assert!(is_valid_device_id("0123456789abcdef0123456789abcdef"));
        assert!(is_valid_device_id("A.b_c:d-1234"));
        assert!(!is_valid_device_id("short")); // < 8
        assert!(!is_valid_device_id(&"a".repeat(65))); // > 64
        assert!(!is_valid_device_id("bad id with space"));
        assert!(!is_valid_device_id("bad/id"));
        assert!(!is_valid_device_id("中文中文中文中文"));
    }

    #[test]
    fn generated_fallback_device_id_is_valid() {
        let generated = generated_device_id();
        assert_eq!(generated.len(), 32);
        assert!(is_valid_device_id(&generated));
        // 两次生成应该不同（纳秒 + pid 相同才会撞，实际上不会）
        assert_ne!(generated, generated_device_id());
    }

    #[test]
    fn occurred_at_is_rfc3339_utc() {
        let at = |seconds: u64| occurred_at_from(UNIX_EPOCH + Duration::from_secs(seconds));
        assert_eq!(at(0), "1970-01-01T00:00:00Z");
        assert_eq!(at(86_400), "1970-01-02T00:00:00Z");
        assert_eq!(at(1_709_164_800), "2024-02-29T00:00:00Z"); // 闰日
        assert_eq!(at(1_796_391_000), "2026-12-04T13:30:00Z");
    }

    #[test]
    fn curl_args_carry_required_flags_and_optional_token() {
        let path = Path::new(r"C:\Temp\meow-telemetry-1.json");
        let url = "http://127.0.0.1:8787/api/v1/telemetry/events";

        let plain = curl_args(url, path, None);
        let head: Vec<String> = [
            "-s",
            "-S",
            "-m",
            "5",
            "-X",
            "POST",
            "-H",
            "content-type: application/json",
        ]
        .iter()
        .map(|arg| arg.to_string())
        .collect();
        assert_eq!(&plain[..8], head.as_slice());
        assert!(plain.contains(&"--data-binary".to_string()));
        assert!(plain.contains(&r"@C:\Temp\meow-telemetry-1.json".to_string()));
        assert_eq!(plain.last().unwrap(), url);
        assert!(!plain.iter().any(|arg| arg.starts_with("x-ingest-token")));
        // 超时兜底必须存在，否则端点不通会卡住安装器退出
        assert_eq!(
            plain[plain.iter().position(|arg| arg == "-m").unwrap() + 1],
            "5"
        );

        let with_token = curl_args(url, path, Some("  s3cret  "));
        assert!(with_token.contains(&"x-ingest-token: s3cret".to_string()));
        // 空令牌等于没配
        let empty_token = curl_args(url, path, Some("   "));
        assert!(!empty_token
            .iter()
            .any(|arg| arg.starts_with("x-ingest-token")));
    }

    #[test]
    fn truncate_chars_keeps_short_text_intact() {
        assert_eq!(truncate_chars("abd", MAX_TEXT_CHARS), "abd");
        assert_eq!(truncate_chars("", MAX_TEXT_CHARS), "");
        assert_eq!(truncate_chars("abcd", 3), "abc");
    }
}
