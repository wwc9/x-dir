//! 工具使用统计（2026-12-03 用户需求「为工具增加一个统计功能，让用户了解自己
//! 使用工具的情况」；指标/图表/入口定案经用户四选，入口 = 顶栏会话工具组
//! 第 4 钮，见 features.md §12.11）：
//! 数据本体 settings.json `toolStats` 字段，**Rust 端独有写权**——主窗前端
//! store 不持有该字段，`save_settings` 经 PATCH_OWNED_KEYS 回填磁盘值；所有
//! 写入（主窗工具完成 / 截图窗收尾 / 剪贴板监听线程）统一汇到 [`record`]
//! 读改写单通道，规避多 WebView 整对象覆盖互踩（同 cliphistWinW/H 补丁键口径）。
//!
//! 结构 = 聚合计数（byTool 累计 + lastUsed 最近使用 + daily 按日滚动），无明细
//! 事件流，体积有界；开关（`toolStatsEnabled` 默认开）与保留天数
//! （`toolStatsKeepDays` 默认 180，0 = 永久）在写入时读档生效。统计键/分组
//! 的单一来源在前端 `lib/toolStats.ts`（页面渲染用）；本模块只管计数与裁剪。
//! 纯函数（bump/prune/snapshot）配 cargo test。

use serde_json::{Value, json};

/// settings.json 中的字段名（前端 Settings 类型不含此字段，只读走 stats_get）
pub const FIELD: &str = "toolStats";
/// daily 滚动窗口缺省保留天数（0 = 永久；settings.toolStatsKeepDays 可覆盖）
pub const KEEP_DAYS_DEFAULT: i64 = 180;

/// 本地时区今日键（YYYY-MM-DD；取不到本地时区回落 UTC——聚合口径全程一致即可）
pub fn today_str() -> String {
    let d = time::OffsetDateTime::now_local()
        .unwrap_or_else(|_| time::OffsetDateTime::now_utc())
        .date();
    format!("{:04}-{:02}-{:02}", d.year(), u8::from(d.month()), d.day())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn empty(today: &str) -> Value {
    json!({"v": 1, "firstDay": today, "byTool": {}, "lastUsed": {}, "daily": {}})
}

/// 归一化：根非对象 / toolStats 缺失或非对象 / 子字段缺失一律补默认
/// （旧档首用、手改损坏档兜底）
fn ensure_object(doc: &mut Value, today: &str) {
    if !doc.is_object() {
        *doc = json!({});
    }
    let m = doc.as_object_mut().expect("just ensured object");
    let ts = m.entry(FIELD).or_insert_with(|| empty(today));
    if !ts.is_object() {
        *ts = empty(today);
    }
    let t = ts.as_object_mut().expect("just ensured object");
    if t.get("v").is_none() {
        t.insert("v".into(), json!(1));
    }
    if t.get("firstDay").and_then(Value::as_str).is_none() {
        t.insert("firstDay".into(), json!(today));
    }
    for f in ["byTool", "lastUsed", "daily"] {
        if !t.get(f).map(Value::is_object).unwrap_or(false) {
            t.insert(f.into(), json!({}));
        }
    }
}

/// YYYY-MM-DD 位移 n 天（本地日历日；用于裁剪边界）
fn shift_day(today: &str, days: i64) -> String {
    let mut ymd = today.split('-').map(|p| p.parse::<i32>().unwrap_or(0));
    let (y, m, d) = (
        ymd.next().unwrap_or(0),
        ymd.next().unwrap_or(1),
        ymd.next().unwrap_or(1),
    );
    match time::Date::from_calendar_date(
        y,
        time::Month::try_from(m.clamp(1, 12) as u8).unwrap_or(time::Month::January),
        d.clamp(1, 31) as u8,
    ) {
        Ok(date) => {
            let s = date + time::Duration::days(days);
            format!("{:04}-{:02}-{:02}", s.year(), u8::from(s.month()), s.day())
        }
        Err(_) => today.to_string(),
    }
}

/// daily 滚动窗口裁剪（keep_days <= 0 = 永久保留）：键早于「今日往前
/// keep_days 天」即删除（边界日保留）
pub fn prune(doc: &mut Value, keep_days: i64, today: &str) {
    if keep_days <= 0 {
        return;
    }
    let Some(d) = doc
        .get_mut(FIELD)
        .and_then(|t| t.get_mut("daily"))
        .and_then(Value::as_object_mut)
    else {
        return;
    };
    let cutoff = shift_day(today, -keep_days);
    let dead: Vec<String> = d
        .keys()
        .filter(|k| k.as_str() < cutoff.as_str())
        .cloned()
        .collect();
    for k in dead {
        d.remove(&k);
    }
}

/// 计一次：开关关闭或键为空 = 不写返回 false；否则累加 byTool/daily、
/// 覆写 lastUsed，顺带懒裁剪 daily 超窗项，返回 true（调用方落盘）。
/// firstDay 只在缺失时补今日，绝不重置（保留「首次使用至今」口径）
pub fn bump(
    doc: &mut Value,
    key: &str,
    enabled: bool,
    keep_days: i64,
    now_ms: i64,
    today: &str,
) -> bool {
    if !enabled || key.is_empty() {
        return false;
    }
    ensure_object(doc, today);
    let ts = doc.get_mut(FIELD).unwrap().as_object_mut().unwrap();
    if let Some(d) = ts.get_mut("byTool").and_then(Value::as_object_mut) {
        let cur = d.get(key).and_then(Value::as_i64).unwrap_or(0);
        d.insert(key.to_string(), json!(cur + 1));
    }
    if let Some(d) = ts.get_mut("lastUsed").and_then(Value::as_object_mut) {
        d.insert(key.to_string(), json!(now_ms));
    }
    if let Some(d) = ts.get_mut("daily").and_then(Value::as_object_mut) {
        let cur = d.get(today).and_then(Value::as_i64).unwrap_or(0);
        d.insert(today.to_string(), json!(cur + 1));
    }
    prune(doc, keep_days, today);
    true
}

/// 读取端归一化副本（stats_get 返回；不落盘）
pub fn snapshot(doc: &Value, today: &str) -> Value {
    let mut copy = doc.clone();
    ensure_object(&mut copy, today);
    copy.get(FIELD).cloned().unwrap_or_else(|| empty(today))
}

/// 同步记录一次（读档 → 判开关/保留天数 → bump → 原子落盘）。tauri 命令
/// （spawn_blocking 包裹）与剪贴板监听线程共用；RMW 与 save_settings 的并发
/// 窗口同既有补丁键口径（低频小字段写入，与 cliphistWinW/H 同风险等级）。
/// 失败仅记日志——统计永不影响主流程
pub fn record(key: &str) {
    let mut doc = crate::config::load_settings_doc().unwrap_or_else(|| json!({}));
    let enabled = doc
        .get("toolStatsEnabled")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let keep = doc
        .get("toolStatsKeepDays")
        .and_then(Value::as_i64)
        .unwrap_or(KEEP_DAYS_DEFAULT);
    if !bump(&mut doc, key, enabled, keep, now_ms(), &today_str()) {
        return;
    }
    if let Err(e) = crate::config::write_settings_doc(&doc) {
        log::warn!("工具统计写入失败：{e}");
    }
}

/// 清空统计数据（统计页「清空」钮）：从文档移除 toolStats 字段后原子落盘；
/// 档内本无该字段 = 幂等成功
pub fn reset() -> Result<(), String> {
    let mut doc = crate::config::load_settings_doc().unwrap_or_else(|| json!({}));
    if let Some(m) = doc.as_object_mut() {
        m.remove(FIELD);
    }
    crate::config::write_settings_doc(&doc)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bump_creates_and_accumulates() {
        let mut doc = json!({});
        assert!(bump(&mut doc, "pdfMerge", true, 180, 1000, "2026-12-03"));
        assert!(bump(&mut doc, "pdfMerge", true, 180, 2000, "2026-12-03"));
        assert!(bump(&mut doc, "imgCompress", true, 180, 3000, "2026-12-03"));
        let ts = doc.get(FIELD).unwrap();
        assert_eq!(ts["byTool"]["pdfMerge"], 2);
        assert_eq!(ts["byTool"]["imgCompress"], 1);
        assert_eq!(ts["daily"]["2026-12-03"], 3);
        assert_eq!(ts["lastUsed"]["pdfMerge"], 2000);
        // firstDay 只补首次
        assert_eq!(ts["firstDay"], "2026-12-03");
    }

    #[test]
    fn bump_first_day_survives_existing() {
        let mut doc = json!({"toolStats": {"v": 1, "firstDay": "2026-01-01", "byTool": {}, "lastUsed": {}, "daily": {}}});
        bump(&mut doc, "zip", true, 180, 1, "2026-12-03");
        assert_eq!(doc[FIELD]["firstDay"], "2026-01-01");
    }

    #[test]
    fn bump_disabled_or_empty_key_writes_nothing() {
        let mut doc = json!({});
        assert!(!bump(&mut doc, "pdfMerge", false, 180, 1, "2026-12-03"));
        assert!(!bump(&mut doc, "", true, 180, 1, "2026-12-03"));
        assert!(doc.get(FIELD).is_none());
    }

    #[test]
    fn bump_repairs_broken_doc() {
        let mut doc = json!({"toolStats": "garbage"});
        bump(&mut doc, "zip", true, 180, 1, "2026-12-03");
        assert_eq!(doc[FIELD]["byTool"]["zip"], 1);
        let mut doc2 = json!("not even an object");
        bump(&mut doc2, "zip", true, 180, 1, "2026-12-03");
        assert_eq!(doc2[FIELD]["byTool"]["zip"], 1);
    }

    #[test]
    fn prune_keeps_boundary_day_and_drops_older() {
        let mut doc = json!({"toolStats": {"daily": {
            "2026-02-25": 1, "2026-02-27": 2, "2026-02-28": 3, "2026-03-01": 4
        }}});
        // 2026 非闰年：keep 1 → 边界 = 2026-02-28（保留），更早全删
        prune(&mut doc, 1, "2026-03-01");
        let d = doc[FIELD]["daily"].as_object().unwrap();
        assert!(!d.contains_key("2026-02-25"));
        assert!(!d.contains_key("2026-02-27"));
        assert!(d.contains_key("2026-02-28"));
        assert!(d.contains_key("2026-03-01"));
    }

    #[test]
    fn prune_zero_or_negative_keeps_forever() {
        let mut doc = json!({"toolStats": {"daily": {"2020-01-01": 1}}});
        prune(&mut doc, 0, "2026-12-03");
        assert_eq!(doc[FIELD]["daily"]["2020-01-01"], 1);
        prune(&mut doc, -5, "2026-12-03");
        assert_eq!(doc[FIELD]["daily"]["2020-01-01"], 1);
    }

    #[test]
    fn snapshot_fills_missing_fields_without_write() {
        let doc = json!({});
        let s = snapshot(&doc, "2026-12-03");
        assert_eq!(s["firstDay"], "2026-12-03");
        assert!(s["byTool"].is_object());
        assert!(s["daily"].is_object());
    }

    #[test]
    fn today_str_shape_and_shift_day() {
        let t = today_str();
        assert_eq!(t.len(), 10);
        assert_eq!(&t[4..5], "-");
        assert_eq!(shift_day("2026-12-03", -180), "2026-06-06");
        assert_eq!(shift_day("2026-03-01", -1), "2026-02-28");
        assert_eq!(shift_day("2027-03-01", -1), "2027-02-28");
    }
}
