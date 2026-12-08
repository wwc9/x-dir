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

use serde_json::{Map, Value, json};
use tauri::Emitter;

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
    json!({"v": 2, "firstDay": today, "byTool": {}, "lastUsed": {}, "daily": {}, "dailyTool": {}})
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
        t.insert("v".into(), json!(2));
    }
    if t.get("firstDay").and_then(Value::as_str).is_none() {
        t.insert("firstDay".into(), json!(today));
    }
    for f in ["byTool", "lastUsed", "daily", "dailyTool"] {
        if !t.get(f).map(Value::is_object).unwrap_or(false) {
            t.insert(f.into(), json!({}));
        }
    }
}

/// 单工具条目归一（旧档 byTool 值为纯次数 number，v2 起为 {c,f,b} 对象）：
/// 返回 (次数, 文件数, 字节)，并在需要时原位升级为对象形态
fn entry_upsert(m: &mut Map<String, Value>, key: &str, count: i64, files: i64, bytes: i64) {
    let cur = m.get(key);
    let (c, f, b) = match cur {
        Some(Value::Number(n)) => (n.as_i64().unwrap_or(0), 0, 0), // 旧档 number → 升级
        Some(Value::Object(o)) => (
            o.get("c").and_then(Value::as_i64).unwrap_or(0),
            o.get("f").and_then(Value::as_i64).unwrap_or(0),
            o.get("b").and_then(Value::as_i64).unwrap_or(0),
        ),
        _ => (0, 0, 0),
    };
    m.insert(
        key.to_string(),
        json!({"c": c + count, "f": f + files, "b": b + bytes}),
    );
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

/// daily / dailyTool 滚动窗口裁剪（keep_days <= 0 = 永久保留）：键早于
/// 「今日往前 keep_days 天」即删除（边界日保留）；dailyTool 清空的日期壳一并移除
pub fn prune(doc: &mut Value, keep_days: i64, today: &str) {
    if keep_days <= 0 {
        return;
    }
    let cutoff = shift_day(today, -keep_days);
    let prune_map = |m: &mut Map<String, Value>| {
        let dead: Vec<String> = m
            .keys()
            .filter(|k| k.as_str() < cutoff.as_str())
            .cloned()
            .collect();
        for k in dead {
            m.remove(&k);
        }
    };
    if let Some(d) = doc
        .get_mut(FIELD)
        .and_then(|t| t.get_mut("daily"))
        .and_then(Value::as_object_mut)
    {
        prune_map(d);
    }
    if let Some(dt) = doc
        .get_mut(FIELD)
        .and_then(|t| t.get_mut("dailyTool"))
        .and_then(Value::as_object_mut)
    {
        prune_map(dt);
        let empty_days: Vec<String> = dt
            .iter()
            .filter(|(_, v)| !v.is_object() || v.as_object().is_none_or(|o| o.is_empty()))
            .map(|(k, _)| k.clone())
            .collect();
        for k in empty_days {
            dt.remove(&k);
        }
    }
}

/// 计一次：开关关闭或键为空 = 不写返回 false；否则累加 byTool/dailyTool/
/// daily（byTool 条目兼容旧档 number 形态自动升级为 {c,f,b}）、覆写 lastUsed，
/// 顺带懒裁剪 daily/dailyTool 超窗项，返回 true（调用方落盘）。
/// firstDay 只在缺失时补今日，绝不重置（保留「首次使用至今」口径）。
/// files/bytes = 本次处理的文件数与字节数（成果量指标；分析类工具传 0）
#[allow(clippy::too_many_arguments)] // 纯函数入参固定八项，打包结构体反而模糊
pub fn bump(
    doc: &mut Value,
    key: &str,
    enabled: bool,
    keep_days: i64,
    now_ms: i64,
    today: &str,
    files: i64,
    bytes: i64,
) -> bool {
    if !enabled || key.is_empty() {
        return false;
    }
    ensure_object(doc, today);
    let ts = doc.get_mut(FIELD).unwrap().as_object_mut().unwrap();
    if let Some(d) = ts.get_mut("byTool").and_then(Value::as_object_mut) {
        entry_upsert(d, key, 1, files, bytes);
    }
    if let Some(d) = ts.get_mut("lastUsed").and_then(Value::as_object_mut) {
        d.insert(key.to_string(), json!(now_ms));
    }
    if let Some(d) = ts.get_mut("daily").and_then(Value::as_object_mut) {
        let cur = d.get(today).and_then(Value::as_i64).unwrap_or(0);
        d.insert(today.to_string(), json!(cur + 1));
    }
    if let Some(d) = ts.get_mut("dailyTool").and_then(Value::as_object_mut) {
        let day = d.entry(today.to_string()).or_insert_with(|| json!({}));
        if let Some(inner) = day.as_object_mut() {
            entry_upsert(inner, key, 1, files, bytes);
        }
    }
    prune(doc, keep_days, today);
    true
}

/// 读取端归一化副本（stats_get 返回；不落盘）。剪贴板拾取为被动监听
/// 活动量、非文件处理产出：历史脏数据（旧版按 files=1 记账）在读取路径
/// 统一清零 f/b（只洗快照不动盘，随保留天数窗口自然淘汰），次数照常
/// 计入累计/趋势/Top 排行（2026-12-07 用户反馈「92 个文件 0 B」口径病）
fn sanitize_snapshot(copy: &mut Value) {
    let clean = |m: &mut Map<String, Value>| {
        if let Some(e) = m.get_mut("cliphist").and_then(Value::as_object_mut) {
            if let Some(f) = e.get_mut("f") {
                *f = json!(0);
            }
            if let Some(b) = e.get_mut("b") {
                *b = json!(0);
            }
        }
    };
    if let Some(ts) = copy.get_mut(FIELD).and_then(Value::as_object_mut) {
        if let Some(d) = ts.get_mut("byTool").and_then(Value::as_object_mut) {
            clean(d);
        }
        if let Some(dt) = ts.get_mut("dailyTool").and_then(Value::as_object_mut) {
            for (_day, tools) in dt.iter_mut() {
                if let Some(m) = tools.as_object_mut() {
                    clean(m);
                }
            }
        }
    }
}

/// 读取端归一化副本（stats_get 返回；不落盘）
pub fn snapshot(doc: &Value, today: &str) -> Value {
    let mut copy = doc.clone();
    ensure_object(&mut copy, today);
    sanitize_snapshot(&mut copy);
    copy.get(FIELD).cloned().unwrap_or_else(|| empty(today))
}

/// 同步记录一次（读档 → 判开关/保留天数 → bump → 原子落盘）。tauri 命令
/// （spawn_blocking 包裹）与剪贴板监听线程共用；RMW 与 save_settings 的并发
/// 窗口同既有补丁键口径（低频小字段写入，与 cliphistWinW/H 同风险等级）。
/// 失败仅记日志——统计永不影响主流程
pub fn record(key: &str, files: i64, bytes: i64) {
    let mut doc = crate::config::load_settings_doc().unwrap_or_else(|| json!({}));
    let enabled = doc
        .get("toolStatsEnabled")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let keep = doc
        .get("toolStatsKeepDays")
        .and_then(Value::as_i64)
        .unwrap_or(KEEP_DAYS_DEFAULT);
    if !bump(
        &mut doc,
        key,
        enabled,
        keep,
        now_ms(),
        &today_str(),
        files,
        bytes,
    ) {
        return;
    }
    if let Err(e) = crate::config::write_settings_doc(&doc) {
        log::warn!("工具统计写入失败：{e}");
    }
}

/// 统计更新广播事件名：页面挂载 listen，任何窗口/线程写入即推最新快照
pub const UPDATE_EVENT: &str = "stats-updated";

/// 广播当前快照（record 落盘后调用；无监听窗口时为低成本空操作）
pub fn notify(app: &tauri::AppHandle) {
    let snap = snapshot(
        &crate::config::load_settings_doc().unwrap_or_else(|| json!({})),
        &today_str(),
    );
    if let Err(e) = app.emit(UPDATE_EVENT, snap) {
        log::warn!("统计更新广播失败：{e}");
    }
}

/// 记录并广播（封装 record + notify，供有 AppHandle 的调用方一步到位）
pub fn record_and_notify(app: &tauri::AppHandle, key: &str, files: i64, bytes: i64) {
    record(key, files, bytes);
    notify(app);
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
        assert!(bump(
            &mut doc,
            "pdfMerge",
            true,
            180,
            1000,
            "2026-12-03",
            3,
            4096
        ));
        assert!(bump(
            &mut doc,
            "pdfMerge",
            true,
            180,
            2000,
            "2026-12-03",
            2,
            1024
        ));
        assert!(bump(
            &mut doc,
            "imgCompress",
            true,
            180,
            3000,
            "2026-12-03",
            0,
            0
        ));
        let ts = doc.get(FIELD).unwrap();
        assert_eq!(ts["byTool"]["pdfMerge"]["c"], 2);
        assert_eq!(ts["byTool"]["pdfMerge"]["f"], 5);
        assert_eq!(ts["byTool"]["pdfMerge"]["b"], 5120);
        assert_eq!(ts["byTool"]["imgCompress"]["c"], 1);
        assert_eq!(ts["daily"]["2026-12-03"], 3);
        assert_eq!(ts["dailyTool"]["2026-12-03"]["pdfMerge"]["c"], 2);
        assert_eq!(ts["dailyTool"]["2026-12-03"]["pdfMerge"]["f"], 5);
        assert_eq!(ts["lastUsed"]["pdfMerge"], 2000);
        // firstDay 只补首次
        assert_eq!(ts["firstDay"], "2026-12-03");
    }

    #[test]
    fn bump_upgrades_legacy_number_entries() {
        // 旧档 byTool 值为纯次数 number：首次 bump 自动升级为 {c,f,b} 并累加
        let mut doc = json!({"toolStats": {"v": 1, "firstDay": "2026-01-01",
            "byTool": {"pdfMerge": 7}, "lastUsed": {}, "daily": {}}});
        bump(&mut doc, "pdfMerge", true, 180, 1, "2026-12-03", 4, 2048);
        assert_eq!(doc[FIELD]["byTool"]["pdfMerge"]["c"], 8);
        assert_eq!(doc[FIELD]["byTool"]["pdfMerge"]["f"], 4);
        assert_eq!(doc[FIELD]["byTool"]["pdfMerge"]["b"], 2048);
    }

    #[test]
    fn bump_first_day_survives_existing() {
        let mut doc = json!({"toolStats": {"v": 1, "firstDay": "2026-01-01", "byTool": {}, "lastUsed": {}, "daily": {}, "dailyTool": {}}});
        bump(&mut doc, "zip", true, 180, 1, "2026-12-03", 0, 0);
        assert_eq!(doc[FIELD]["firstDay"], "2026-01-01");
    }

    #[test]
    fn bump_disabled_or_empty_key_writes_nothing() {
        let mut doc = json!({});
        assert!(!bump(
            &mut doc,
            "pdfMerge",
            false,
            180,
            1,
            "2026-12-03",
            0,
            0
        ));
        assert!(!bump(&mut doc, "", true, 180, 1, "2026-12-03", 0, 0));
        assert!(doc.get(FIELD).is_none());
    }

    #[test]
    fn bump_repairs_broken_doc() {
        let mut doc = json!({"toolStats": "garbage"});
        bump(&mut doc, "zip", true, 180, 1, "2026-12-03", 0, 0);
        assert_eq!(doc[FIELD]["byTool"]["zip"]["c"], 1);
        let mut doc2 = json!("not even an object");
        bump(&mut doc2, "zip", true, 180, 1, "2026-12-03", 0, 0);
        assert_eq!(doc2[FIELD]["byTool"]["zip"]["c"], 1);
    }

    #[test]
    fn prune_drops_empty_daily_tool_days() {
        let mut doc = json!({"toolStats": {"daily": {"2026-02-28": 1, "2026-03-01": 1},
            "dailyTool": {"2026-02-28": {"zip": {"c": 1, "f": 0, "b": 0}}, "2026-03-01": {}}}});
        prune(&mut doc, 1, "2026-03-01");
        let dt = doc[FIELD]["dailyTool"].as_object().unwrap();
        assert!(dt.contains_key("2026-02-28")); // 边界日有数据 → 保留
        assert!(!dt.contains_key("2026-03-01")); // 窗口内但空壳日期 → 删除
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
    fn snapshot_zeroes_legacy_cliphist_files_bytes() {
        // 剪贴板拾取历史脏档（旧版按 files=1 记账）读取时清零 f/b，
        // 次数保留、其余工具不受影响（2026-12-07 用户反馈口径病）
        let mut doc = json!({});
        assert!(bump(
            &mut doc,
            "cliphist",
            true,
            180,
            1000,
            "2026-12-07",
            92,
            0
        ));
        assert!(bump(
            &mut doc,
            "zip",
            true,
            180,
            2000,
            "2026-12-07",
            3,
            4096
        ));
        let s = snapshot(&doc, "2026-12-07");
        assert_eq!(s["byTool"]["cliphist"]["c"], 1);
        assert_eq!(s["byTool"]["cliphist"]["f"], 0);
        assert_eq!(s["byTool"]["cliphist"]["b"], 0);
        assert_eq!(s["dailyTool"]["2026-12-07"]["cliphist"]["f"], 0);
        assert_eq!(s["dailyTool"]["2026-12-07"]["cliphist"]["b"], 0);
        assert_eq!(s["byTool"]["zip"]["f"], 3);
        assert_eq!(s["byTool"]["zip"]["b"], 4096);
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
