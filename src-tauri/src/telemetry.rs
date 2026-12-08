//! 使用量遥测（2026-12-08，docs/telemetry-api.md 契约 = 双端唯一依据）：
//! opt-in 每日一次匿名心跳。门闸 = settings.json `telemetryEnabled`（缺键/null
//! = 未询问 = 不上报，主窗首启对话框一次性询问；true/false = 用户选择）。
//! 上报仅三字段 installId / appVersion / os（契约 §2）——安装 ID = `telemetryId`
//! （uuid v4 首次上报时生成）+ `telemetryLastDay`（上次成功上报的 UTC 日期，
//! 同日不重发）；两键 Rust 独有写权（config_cmds PATCH_OWNED_KEYS，防前端整
//! 对象保存回滚）。启动延迟 15s 错峰、5s 超时、失败仅记 debug 日志不重试
//! （成功才写 lastDay，失败下次启动自然重试），永不影响主流程。
//! 纯函数（门闸/ID/payload）配 cargo test。

use serde_json::{Value, json};

/// 上报端点（契约 §1：HTTPS、路径内嵌工具名、无版本号）
pub const ENDPOINT: &str = "https://xlsj.net/x-dir/ping";
/// settings.json 三键：enabled 前端可写（对话框/设置页）；id/last_day Rust 独有
pub const ENABLED_KEY: &str = "telemetryEnabled";
pub const ID_KEY: &str = "telemetryId";
pub const LAST_DAY_KEY: &str = "telemetryLastDay";
/// 启动后延迟秒数：错开首屏渲染与网络栈冷启动（同截图预热「启动期不抢资源」口径）
const DELAY_SECS: u64 = 15;
/// 单次请求超时秒数（契约 §7：5 秒超时失败即放弃不重试）
const TIMEOUT_SECS: u64 = 5;

/// UTC 今日键（YYYY-MM-DD）——服务端 day 桶按 UTC（契约 §2 时间戳规则）；
/// stats::today_str 为本地时区，两处口径刻意不同，勿合并
fn utc_today() -> String {
    let d = time::OffsetDateTime::now_utc().date();
    format!("{:04}-{:02}-{:02}", d.year(), u8::from(d.month()), d.day())
}

/// 上报门闸纯函数：开关显式 true 且今天尚未成功上报（null/false/缺键一律不上报）
fn gated_on(doc: &Value, today: &str) -> bool {
    doc.get(ENABLED_KEY)
        .and_then(Value::as_bool)
        .unwrap_or(false)
        && doc.get(LAST_DAY_KEY).and_then(Value::as_str) != Some(today)
}

/// 读取安装 ID（缺失/空串时生成 uuid v4 并写回 doc），返回 (id, 是否新生成)
fn ensure_install_id(doc: &mut Value) -> (String, bool) {
    if let Some(id) = doc.get(ID_KEY).and_then(Value::as_str)
        && !id.is_empty()
    {
        return (id.to_string(), false);
    }
    let id = uuid::Uuid::new_v4().to_string();
    if let Some(m) = doc.as_object_mut() {
        m.insert(ID_KEY.into(), json!(id.clone()));
    }
    (id, true)
}

/// 请求体纯函数（契约 §2 三字段；多余字段服务端按「未知忽略」兼容）
fn payload(id: &str, version: &str, os: &str) -> Value {
    json!({"installId": id, "appVersion": version, "os": os})
}

/// POST 一次心跳（5s 超时；任何 2xx 视为成功——契约定义成功即 204 空体）
fn post(body: &Value) -> Result<bool, String> {
    let text = serde_json::to_string(body).map_err(|e| e.to_string())?;
    // rustls ring provider：进程级默认只装一次（tauri-plugin-updater 同款
    // 幂等写法，updater.rs L579）——reqwest 走 rustls-no-provider 特性，构建
    // 客户端时要求进程已装 provider，本线程与 updater 检查更新的先后不定，
    // 此处自足保证
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(TIMEOUT_SECS))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(ENDPOINT)
        .header("Content-Type", "application/json")
        .body(text)
        .send()
        .map_err(|e| e.to_string())?;
    Ok(resp.status().is_success())
}

/// 单次上报流程：读档 → 门闸 → 保 ID 落盘 → POST → 成功才 RMW 写 lastDay。
/// 与 save_settings 的并发窗口同 stats::record 补丁键口径（低频小字段读改写）
fn run_once() {
    let today = utc_today();
    let mut doc = crate::config::load_settings_doc().unwrap_or_else(|| json!({}));
    if !gated_on(&doc, &today) {
        return;
    }
    let (id, fresh) = ensure_install_id(&mut doc);
    if fresh && let Err(e) = crate::config::write_settings_doc(&doc) {
        // ID 落不了盘则不发送：否则每次启动生成新 ID 污染统计
        log::debug!("遥测安装 ID 写盘失败：{e}");
        return;
    }
    let body = payload(&id, env!("CARGO_PKG_VERSION"), std::env::consts::OS);
    match post(&body) {
        Ok(true) => {
            let mut doc = crate::config::load_settings_doc().unwrap_or_else(|| json!({}));
            if let Some(m) = doc.as_object_mut() {
                m.insert(LAST_DAY_KEY.into(), json!(today));
            }
            if let Err(e) = crate::config::write_settings_doc(&doc) {
                log::debug!("遥测上报日期写盘失败：{e}");
            }
        }
        Ok(false) => log::debug!("遥测上报被服务端拒绝"),
        Err(e) => log::debug!("遥测上报失败（下次启动重试）：{e}"),
    }
}

/// setup 调用：后台线程延迟错峰后执行（fire-and-forget）
pub fn spawn() {
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(DELAY_SECS));
        run_once();
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gate_requires_explicit_true_and_not_reported_today() {
        let today = "2026-12-08";
        // 未询问（null）/缺键/显式 false 一律不上报（opt-in）
        assert!(!gated_on(&json!({}), today));
        assert!(!gated_on(&json!({ENABLED_KEY: null}), today));
        assert!(!gated_on(&json!({ENABLED_KEY: false}), today));
        assert!(!gated_on(&json!({ENABLED_KEY: "yes"}), today));
        // 开启且从未上报 / 上次上报是别的日子 → 上报
        assert!(gated_on(&json!({ENABLED_KEY: true}), today));
        assert!(gated_on(
            &json!({ENABLED_KEY: true, LAST_DAY_KEY: "2026-12-07"}),
            today
        ));
        // 同日已上报 → 不重发
        assert!(!gated_on(
            &json!({ENABLED_KEY: true, LAST_DAY_KEY: today}),
            today
        ));
    }

    #[test]
    fn install_id_generated_once_and_stable() {
        let mut doc = json!({});
        let (id1, fresh1) = ensure_install_id(&mut doc);
        assert!(fresh1);
        // 生成值必须是合法 uuid v4（服务端正则校验的等价断言）
        let u = uuid::Uuid::parse_str(&id1).expect("生成值应为合法 UUID");
        assert_eq!(u.get_version_num(), 4);
        assert_eq!(id1, id1.to_lowercase());
        // 已有 ID：稳定复用、不再改档
        let mut doc2 = json!({ID_KEY: "3d6f8a52-9b1e-4c47-a3d0-8f2e5b90c7a1"});
        let (id2, fresh2) = ensure_install_id(&mut doc2);
        assert!(!fresh2);
        assert_eq!(id2, "3d6f8a52-9b1e-4c47-a3d0-8f2e5b90c7a1");
        // 空串视为缺失重新生成
        let mut doc3 = json!({ID_KEY: ""});
        let (_id3, fresh3) = ensure_install_id(&mut doc3);
        assert!(fresh3);
    }

    #[test]
    fn payload_matches_contract_shape() {
        let b = payload("3d6f8a52-9b1e-4c47-a3d0-8f2e5b90c7a1", "0.2.1", "windows");
        let o = b.as_object().expect("请求体必须是 JSON 对象");
        assert_eq!(o.len(), 3);
        assert_eq!(o["installId"], "3d6f8a52-9b1e-4c47-a3d0-8f2e5b90c7a1");
        assert_eq!(o["appVersion"], "0.2.1");
        assert_eq!(o["os"], "windows");
    }

    #[test]
    fn utc_today_shape() {
        let t = utc_today();
        assert_eq!(t.len(), 10);
        assert_eq!(&t[4..5], "-");
        assert_eq!(&t[7..8], "-");
    }

    /// 真机联网冒烟（#[ignore] 手动跑：`cargo test telemetry -- --ignored`）：
    /// 验证 ring provider 装配 + reqwest blocking 全链路，向真实端点上报一条
    /// 测试记录（服务端可按此 installId 删除该行）
    #[test]
    #[ignore]
    fn ping_real_endpoint_smoke() {
        let body = payload(
            "11111111-2222-4333-8444-555555555555",
            "0.0.0-smoke",
            "windows",
        );
        assert_eq!(post(&body), Ok(true));
    }
}
