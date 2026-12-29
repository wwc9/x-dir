//! 诊断日志（2026-12-29 用户需求「在工具里面增加一个日志功能，记录一下用户
//! 出现出错的一些问题，方便用户把这些问题或者异常的记录返回给我分析」）。
//!
//! 背景：用户反馈「点进/退出文件夹几次之后，或者没有任何操作，显示内容分块
//! 卡顿、界面开始自动刷新、刷新后就没有文件状态了」（OneDrive 云状态），多轮
//! 靶向修复后用户侧仍复现——而既有 tauri-plugin-log 主日志对刷新链路
//! （watcher → dir-changed → 软刷新重拉 → 云状态补全 → 状态列渲染）零记录，
//! 根因只会在用户机器上现形（客户端版本 / 同步根注册 / 占位符属性时机），
//! 开发机上只能靠推测。本模块 = **常开的结构化诊断事件日志**：
//! - 进程内环形缓冲（诊断页实时查看）+ 后台线程落盘（logs/diag/YYYY-MM-DD.log
//!   按天分文件，每日 2MB × 3 段封顶；按天数保留，默认 7 天，用户可选更长，
//!   总占用另有保险上限），调用方只付一次短锁 + 一次通道发送，**热路径永不做文件 IO**
//! - 双端共写一条时间线：Rust 事件直写；前端事件经 `diag_log` 命令批量送达
//!   （前端自带毫秒时间戳，按发生时刻而非到达时刻落位）
//! - 导出 = 环形缓冲 + 用户标记 + 环境 + 主日志尾部拼成单份文本报告（可遮蔽
//!   路径中的系统用户名），用户经 设置 → 诊断日志 一键导出发回开发者
//!
//! 级别：Debug（「详细模式」开启才记，默认关——翻页 / 图标批等高频噪声）/
//! Info / Warn / Error / Mark（用户在诊断页按下的「标记问题位置」）。

use serde::Serialize;
use serde_json::Value;
use std::cell::Cell;
use std::collections::{BTreeMap, VecDeque};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// 环形缓冲条数上限（典型浏览会话 1–2 小时量级；超出丢最旧并计数）
const RING_LINES: usize = 4000;
/// 环形缓冲字节上限（单行异常长时提前淘汰）
const RING_BYTES: usize = 1_000_000;
/// 单段日志文件上限；超出滚动
pub const FILE_MAX_BYTES: u64 = 2_000_000;
/// 每日分段上限：`YYYY-MM-DD.log` → `.1.log` → `.2.log`（最旧删除）——
/// 单日封顶 FILE_MAX_BYTES × SEG_MAX
pub const SEG_MAX: u32 = 3;
/// 日志根目录下的诊断子目录（按天分文件）
const DIAG_SUBDIR: &str = "diag";
/// 首版落盘文件名（logs/diag.log 2MB × 3 按大小滚动，无时间保留）：启动时
/// 迁移清理，防旧文件永久残留
const LEGACY_NAMES: [&str; 3] = ["diag.log", "diag.1.log", "diag.2.log"];
/// 默认保留天数（2026-12-29 用户定案「默认保存 7 天内……避免日志文件太大」；
/// settings.json `diagKeepDays`）
pub const KEEP_DAYS_DEFAULT: u32 = 7;
/// 保留天数上限（设置脏档钳制）
pub const KEEP_DAYS_MAX: u32 = 365;
/// 保留文件总占用保险：超出先清最早的日期——每日 ≤ 6MB × 90 天的极端
/// 用量 540MB 封顶到 128MB，日志目录永远不失控
const KEEP_TOTAL_MAX: u64 = 128 * 1024 * 1024;
/// tauri-plugin-log 主日志文件名（lib.rs 日志插件 target 配置同值）
const MAIN_LOG_NAME: &str = "x-dir.log";
/// 落盘批次上限：写线程一次 drain 最多攒这么多行
const BATCH_LINES: usize = 256;
/// 导出报告附带的主日志尾部上限（256KB）
const MAIN_LOG_TAIL_BYTES: u64 = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    Debug,
    Info,
    Warn,
    Error,
    Mark,
}

impl Level {
    /// 单行文本标记（文件内与前端批量行共用）
    pub fn tag(self) -> &'static str {
        match self {
            Level::Debug => "D",
            Level::Info => "I",
            Level::Warn => "W",
            Level::Error => "E",
            Level::Mark => "M",
        }
    }

    /// IPC 下发的级别名（前端筛选 / 着色键）
    pub fn name(self) -> &'static str {
        match self {
            Level::Debug => "debug",
            Level::Info => "info",
            Level::Warn => "warn",
            Level::Error => "error",
            Level::Mark => "mark",
        }
    }

    fn parse_tag(c: char) -> Option<Level> {
        match c {
            'D' => Some(Level::Debug),
            'I' => Some(Level::Info),
            'W' => Some(Level::Warn),
            'E' => Some(Level::Error),
            'M' => Some(Level::Mark),
            _ => None,
        }
    }
}

/// 环形缓冲条目（结构化：诊断页按级别 / 类别筛选与着色无需解析文本）
#[derive(Clone, Debug)]
pub struct Rec {
    pub seq: u64,
    /// 发生时刻（Unix ms；前端行取前端时间戳）
    pub ms: u64,
    pub level: Level,
    /// 来源："be" = Rust / "fe" = 前端
    pub src: &'static str,
    pub cat: String,
    pub msg: String,
    /// 字节权重（文件行长度 + 换行），环形字节上限的记账单位
    w: usize,
}

// ── 纯函数（配 cargo test）────────────────────────────────────────────

/// 单行文本格式：`   12 12-29 10:20:30.123 I be list list_dir ...`
pub fn format_line(seq: u64, stamp: &str, level: Level, src: &str, cat: &str, msg: &str) -> String {
    format!("{seq:>6} {stamp} {} {src} {cat} {msg}", level.tag())
}

/// 本地时间戳「MM-dd HH:mm:ss.SSS」（分量：年 月 日 时 分 秒 毫秒，SYSTEMTIME
/// 字段即 u16）
fn format_stamp(p: (u16, u16, u16, u16, u16, u16, u16)) -> String {
    format!(
        "{:02}-{:02} {:02}:{:02}:{:02}.{:03}",
        p.1, p.2, p.3, p.4, p.5, p.6
    )
}

/// Unix ms → 本地时间分量。Win32 SystemTimeToTzSpecificLocalTime 换算
/// （index/daemon.rs 守护日志同款，按时刻正确处理 DST）；失败 None
fn unix_to_local(ms: u64) -> Option<(u16, u16, u16, u16, u16, u16, u16)> {
    let ticks = ms
        .checked_mul(10_000)?
        .checked_add(116_444_736_000_000_000)?;
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{FILETIME, SYSTEMTIME};
        use windows::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToTzSpecificLocalTime};
        let ft = FILETIME {
            dwLowDateTime: ticks as u32,
            dwHighDateTime: (ticks >> 32) as u32,
        };
        let mut utc = SYSTEMTIME::default();
        let mut loc = SYSTEMTIME::default();
        unsafe {
            if FileTimeToSystemTime(&ft, &mut utc).is_ok()
                && SystemTimeToTzSpecificLocalTime(None, &utc, &mut loc).is_ok()
            {
                return Some((
                    loc.wYear,
                    loc.wMonth,
                    loc.wDay,
                    loc.wHour,
                    loc.wMinute,
                    loc.wSecond,
                    loc.wMilliseconds,
                ));
            }
        }
        None
    }
    #[cfg(not(windows))]
    {
        let _ = ticks;
        None
    }
}

/// 时刻戳文本（文件内列）：本地时间；不可得回落 `<ms>`
pub fn stamp(ms: u64) -> String {
    match unix_to_local(ms) {
        Some(p) => format_stamp(p),
        None => format!("<{ms}ms>"),
    }
}

/// 消息归一为单行：换行 → ` ⏎ `，其余控制字符剔除——多行错误栈在文件里仍占
/// 一行，时间线按行可 grep
pub fn one_line(msg: &str) -> String {
    let mut out = String::with_capacity(msg.len());
    for ch in msg.chars() {
        match ch {
            '\r' => {}
            '\n' => out.push_str(" ⏎ "),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// 前端批量行解析：`<unix_ms> <L> <cat> <msg…>`（L ∈ D/I/W/E/M）。格式不符 =
/// None（调用方按原样记一条，不丢信息）
pub fn parse_fe_line(line: &str) -> Option<(u64, Level, String, String)> {
    let mut it = line.splitn(4, ' ');
    let ms = it.next()?.parse::<u64>().ok()?;
    let level = Level::parse_tag(it.next()?.chars().next()?)?;
    let cat = it.next()?.to_string();
    let msg = it.next().unwrap_or("").to_string();
    Some((ms, level, cat, msg))
}

/// ASCII 大小写折叠子串查找（字节偏移）。非 ASCII 字节逐字比较——用户名含
/// 非 ASCII 时折叠不改长度，偏移恒为合法边界
fn find_ci(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() || from > hay.len() - needle.len() {
        return None;
    }
    (from..=hay.len() - needle.len()).find(|&i| {
        hay[i..i + needle.len()]
            .iter()
            .zip(needle)
            .all(|(h, n)| h.eq_ignore_ascii_case(n))
    })
}

/// 遮蔽路径中的系统用户名：`\Users\<user>\` 与 `/Users/<user>/`（大小写不敏感）
/// → `\Users\<user>\`。user 为空 = 原样。导出报告默认开启（隐私）：开发者
/// 分析只需知道「在用户目录下的 OneDrive」，不需要真实用户名
pub fn mask_user(text: &str, user: &str) -> String {
    if user.is_empty() {
        return text.to_string();
    }
    let pats: [(Vec<u8>, &str); 2] = [
        (
            format!("\\users\\{user}\\").into_bytes(),
            "\\Users\\<user>\\",
        ),
        (format!("/users/{user}/").into_bytes(), "/Users/<user>/"),
    ];
    let hay = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < hay.len() {
        let mut hit: Option<(usize, usize)> = None;
        for (pi, (p, _)) in pats.iter().enumerate() {
            if let Some(at) = find_ci(hay, p, i)
                && hit.is_none_or(|(h, _)| at < h)
            {
                hit = Some((at, pi));
            }
        }
        match hit {
            Some((at, pi)) => {
                out.push_str(&text[i..at]);
                out.push_str(pats[pi].1);
                i = at + pats[pi].0.len();
            }
            None => {
                out.push_str(&text[i..]);
                break;
            }
        }
    }
    out
}

/// Unix ms → 本地日期「YYYY-MM-DD」（按天分文件的文件名）；本地时间不可得
/// 回落 UTC 公历日期
pub fn local_ymd(ms: u64) -> String {
    match unix_to_local(ms) {
        Some(p) => format!("{:04}-{:02}-{:02}", p.0, p.1, p.2),
        None => {
            let (y, m, d) = civil_from_days((ms / 86_400_000) as i64);
            format!("{y:04}-{m:02}-{d:02}")
        }
    }
}

/// 公历 → 自 1970-01-01 的天数（Howard Hinnant days_from_civil，纯算术）：
/// 保留天数按**日历天**计（12-01 与 12-29 的两份日志，7 天保留只留后者）
fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y } as i64;
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// days_from_civil 的逆运算
fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y } as i32, m, d)
}

/// 「YYYY-MM-DD」→ (年, 月, 日)；格式不符 = None
fn parse_ymd(s: &str) -> Option<(i32, u32, u32)> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y = s[0..4].parse().ok()?;
    let m = s[5..7].parse().ok()?;
    let d = s[8..10].parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((y, m, d))
}

/// 某日第 seg 段的文件名：seg 0 = `YYYY-MM-DD.log`（最新段），`.N.log` 为
/// 更早的滚动段
fn day_file_name(ymd: &str, seg: u32) -> String {
    if seg == 0 {
        format!("{ymd}.log")
    } else {
        format!("{ymd}.{seg}.log")
    }
}

/// 日志文件名 → (日期, 段)；非按天命名的日志文件 = None
fn parse_day_file(name: &str) -> Option<(String, u32)> {
    let stem = name.strip_suffix(".log")?;
    let (date, seg) = match stem.split_once('.') {
        None => (stem, 0u32),
        Some((d, n)) => (d, n.parse().ok()?),
    };
    parse_ymd(date)?;
    Some((date.to_string(), seg))
}

/// 清理计划（纯函数配测试）：entries = 目录内日志文件 (日期, 字节)，today =
/// 今日「YYYY-MM-DD」。①按日历天保留最近 keep_days 天（含今日），更早的
/// 日期整日删除；②剩余总量超 total_max 时从最早的日期起整日删除直到达标
/// （今日永不被②删除）。返回待删除日期（升序）
fn prune_plan(
    entries: &[(String, u64)],
    today: &str,
    keep_days: u32,
    total_max: u64,
) -> Vec<String> {
    let mut per_day: BTreeMap<&str, u64> = BTreeMap::new();
    for (ymd, bytes) in entries {
        *per_day.entry(ymd.as_str()).or_insert(0) += bytes;
    }
    // 今日基准非法 = 无法判定任何文件的年龄：宁可不删
    let Some(today_days) = parse_ymd(today).map(|(y, m, d)| days_from_civil(y, m, d)) else {
        return Vec::new();
    };
    let mut del = Vec::new();
    let mut kept: Vec<(&str, u64)> = Vec::new();
    for (ymd, bytes) in &per_day {
        let age = parse_ymd(ymd)
            .map(|(y, m, d)| today_days - days_from_civil(y, m, d))
            // 非法日期名：无法判定年龄，一律视为过期
            .unwrap_or(i64::MAX);
        if age >= keep_days as i64 {
            del.push((*ymd).to_string());
        } else {
            kept.push((ymd, *bytes));
        }
    }
    let mut total: u64 = kept.iter().map(|(_, b)| b).sum();
    for (ymd, bytes) in kept {
        if total <= total_max || ymd == today {
            break;
        }
        del.push(ymd.to_string());
        total = total.saturating_sub(bytes);
    }
    del.sort();
    del
}

/// settings.json 的 `diagKeepDays`（设置页「保存期限」写入；启动清理必须用
/// 用户选定的期限——不能等前端告知，否则启动瞬间会按默认值误删）。缺省 /
/// 非数值 = 默认 7；越界钳到 1..=KEEP_DAYS_MAX
fn keep_days_from_doc(v: Option<&Value>) -> u32 {
    v.and_then(|v| v.get("diagKeepDays"))
        .and_then(Value::as_u64)
        .map(|n| n.clamp(1, KEEP_DAYS_MAX as u64) as u32)
        .unwrap_or(KEEP_DAYS_DEFAULT)
}

/// 取文本尾部（字节上限，落在字符边界上）；导出附带主日志尾部用
pub fn tail_bytes(text: &str, max: u64) -> &str {
    let max = max as usize;
    if text.len() <= max {
        return text;
    }
    let mut start = text.len() - max;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

// ── 环形缓冲 ──────────────────────────────────────────────────────────

struct Ring {
    recs: VecDeque<Rec>,
    bytes: usize,
    seq: u64,
    dropped: u64,
}

impl Ring {
    const fn new() -> Self {
        Self {
            recs: VecDeque::new(),
            bytes: 0,
            seq: 0,
            dropped: 0,
        }
    }

    fn push(&mut self, mut rec: Rec) -> u64 {
        self.seq += 1;
        rec.seq = self.seq;
        rec.w = line_of(&rec).len() + 1;
        self.bytes += rec.w;
        self.recs.push_back(rec);
        while self.recs.len() > RING_LINES || (self.bytes > RING_BYTES && self.recs.len() > 1) {
            if let Some(old) = self.recs.pop_front() {
                self.bytes = self.bytes.saturating_sub(old.w);
                self.dropped += 1;
            }
        }
        self.seq
    }

    /// seq > since 的条目（升序），至多 limit 条（多出的丢头部 = 保留最新）
    fn since(&self, since: u64, limit: usize) -> Vec<Rec> {
        let mut out: Vec<Rec> = self
            .recs
            .iter()
            .filter(|r| r.seq > since)
            .cloned()
            .collect();
        if out.len() > limit {
            out.drain(..out.len() - limit);
        }
        out
    }
}

/// 条目的单行文本（文件行与报告行同格式）
pub fn line_of(rec: &Rec) -> String {
    format_line(
        rec.seq,
        &stamp(rec.ms),
        rec.level,
        rec.src,
        &rec.cat,
        &rec.msg,
    )
}

// ── 进程级状态 ────────────────────────────────────────────────────────

enum Msg {
    /// (发生时刻 ms, 已格式化的行)：写线程按 ms 的本地日期归档到当日文件
    Line(u64, String),
    /// 清空：截断当前文件 + 删除目录内其余全部日志文件
    Reset,
    /// 保存期限变更：写线程更新跨天清理用的天数（即时清理由命令线程同步完成）
    KeepDays(u32),
}

struct Diag {
    ring: Mutex<Ring>,
    /// 落盘通道；None = 未 init（cargo test / CLI 即时退出路径）→ 只进环形缓冲
    tx: Mutex<Option<Sender<Msg>>>,
    verbose: AtomicBool,
    /// 日志根目录（logs/；按天文件在其 diag/ 子目录）
    dir: OnceLock<PathBuf>,
    /// 系统用户名（USERNAME 环境变量；导出脱敏用）
    user: OnceLock<String>,
    /// 当前保存期限（天）：设置页展示 / 报告头
    keep_days: AtomicU32,
}

static DIAG: Diag = Diag {
    ring: Mutex::new(Ring::new()),
    tx: Mutex::new(None),
    verbose: AtomicBool::new(false),
    dir: OnceLock::new(),
    user: OnceLock::new(),
    keep_days: AtomicU32::new(KEEP_DAYS_DEFAULT),
};

thread_local! {
    /// 重入守卫：panic hook 内记日志，若日志自身 panic 不得再入（否则递归到栈溢出）
    static IN_LOG: Cell<bool> = const { Cell::new(false) };
}

struct Reentry;

impl Reentry {
    fn enter() -> Option<Self> {
        if IN_LOG.with(|c| c.replace(true)) {
            None
        } else {
            Some(Self)
        }
    }
}

impl Drop for Reentry {
    fn drop(&mut self) {
        IN_LOG.with(|c| c.set(false));
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 初始化（幂等）：建目录 + 清理首版旧文件 + 起写线程。须早于一切 config_root()
/// 读取之后、任何可能记日志的组件之前调用（lib.rs run()）；目录不可建只影响
/// 落盘不影响缓冲。保存期限由 Rust 自读 settings.json（启动时按用户选定天数
/// 清理过期文件；写线程启动即执行）
pub fn init(dir: PathBuf) {
    if DIAG.dir.set(dir.clone()).is_err() {
        return;
    }
    let _ = DIAG.user.set(std::env::var("USERNAME").unwrap_or_default());
    let keep_days = keep_days_from_doc(crate::config::load_settings_doc().as_ref());
    DIAG.keep_days.store(keep_days, Ordering::Relaxed);
    if let Err(e) = std::fs::create_dir_all(dir.join(DIAG_SUBDIR)) {
        log::warn!("诊断日志目录创建失败：{e}");
    }
    for n in LEGACY_NAMES {
        let _ = std::fs::remove_file(dir.join(n));
    }
    let (tx, rx) = channel::<Msg>();
    if let Err(e) = std::thread::Builder::new()
        .name("diag-writer".into())
        .spawn(move || writer(dir, rx, keep_days))
    {
        log::warn!("诊断日志写线程启动失败：{e}");
        return;
    }
    *DIAG.tx.lock().unwrap_or_else(|p| p.into_inner()) = Some(tx);
}

/// 日志根目录（未 init = None）
pub fn dir() -> Option<&'static Path> {
    DIAG.dir.get().map(PathBuf::as_path)
}

/// 按天日志目录（logs/diag；未 init = None）
pub fn diag_dir() -> Option<PathBuf> {
    DIAG.dir.get().map(|d| d.join(DIAG_SUBDIR))
}

/// 当前保存期限（天）
pub fn keep_days() -> u32 {
    DIAG.keep_days.load(Ordering::Relaxed)
}

/// 保存期限变更（设置页「保存期限」）：更新写线程的跨天清理天数，并**同步**
/// 按新期限清理一次（调用方随即读到的占用统计已是清理后的）。非法值 Err
pub fn set_keep_days(days: u32) -> Result<(), String> {
    if days == 0 || days > KEEP_DAYS_MAX {
        return Err(format!("保存期限非法：{days} 天"));
    }
    DIAG.keep_days.store(days, Ordering::Relaxed);
    send_writer(Msg::KeepDays(days));
    if let Some(d) = diag_dir() {
        prune_dir(&d, &local_ymd(now_ms()), days);
    }
    Ok(())
}

/// 日志目录占用统计（设置页展示）
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Storage {
    pub bytes: u64,
    pub files: u32,
    /// 最早一份日志的日期（目录为空 = None）
    pub oldest: Option<String>,
    pub keep_days: u32,
}

pub fn storage() -> Storage {
    let mut bytes = 0;
    let mut files = 0;
    let mut oldest: Option<String> = None;
    if let Some(d) = diag_dir()
        && let Ok(rd) = std::fs::read_dir(&d)
    {
        for e in rd.flatten() {
            let Some((ymd, _)) = file_name_of(&e.path()).and_then(|n| parse_day_file(&n)) else {
                continue;
            };
            files += 1;
            bytes += e.metadata().map(|m| m.len()).unwrap_or(0);
            if oldest.as_deref().is_none_or(|o| ymd.as_str() < o) {
                oldest = Some(ymd);
            }
        }
    }
    Storage {
        bytes,
        files,
        oldest,
        keep_days: keep_days(),
    }
}

/// 系统用户名（导出报告标注用；未取得 = 空串）
pub fn user() -> &'static str {
    DIAG.user.get().map(String::as_str).unwrap_or("")
}

pub fn verbose() -> bool {
    DIAG.verbose.load(Ordering::Relaxed)
}

/// 详细模式开关（诊断页）：开启后 Debug 级事件才入缓冲；切换本身记一条标记
pub fn set_verbose(on: bool) {
    DIAG.verbose.store(on, Ordering::Relaxed);
    log(
        Level::Mark,
        "be",
        "mark",
        format!("verbose {}", if on { "on" } else { "off" }),
    );
}

pub fn enabled(level: Level) -> bool {
    level != Level::Debug || DIAG.verbose.load(Ordering::Relaxed)
}

/// 核心写入口：环形缓冲 + 落盘通道（无锁嵌套：ring 锁释放后才取 tx 锁）
pub fn log(level: Level, src: &'static str, cat: &str, msg: String) {
    if !enabled(level) {
        return;
    }
    let Some(_guard) = Reentry::enter() else {
        return;
    };
    push_and_send(Rec {
        seq: 0,
        ms: now_ms(),
        level,
        src,
        cat: cat.to_string(),
        msg: one_line(&msg),
        w: 0,
    });
}

pub fn info(cat: &str, msg: impl AsRef<str>) {
    log(Level::Info, "be", cat, msg.as_ref().to_string());
}

pub fn warn(cat: &str, msg: impl AsRef<str>) {
    log(Level::Warn, "be", cat, msg.as_ref().to_string());
}

pub fn error(cat: &str, msg: impl AsRef<str>) {
    log(Level::Error, "be", cat, msg.as_ref().to_string());
}

/// Debug 级：惰性求值——详细模式关闭时零格式化开销
pub fn debug(cat: &str, msg: impl FnOnce() -> String) {
    if enabled(Level::Debug) {
        log(Level::Debug, "be", cat, msg());
    }
}

/// 用户标记（诊断页「标记问题位置」）：返回标记行 seq
pub fn mark(note: &str) -> u64 {
    let note = one_line(note.trim());
    let msg = if note.is_empty() {
        "=== USER MARK ===".to_string()
    } else {
        format!("=== USER MARK: {note} ===")
    };
    let Some(_guard) = Reentry::enter() else {
        return 0;
    };
    push_and_send(Rec {
        seq: 0,
        ms: now_ms(),
        level: Level::Mark,
        src: "be",
        cat: "mark".into(),
        msg,
        w: 0,
    })
}

/// 读取：seq > since 的条目（since = None 取全部），至多 limit 条；返回
/// (条目, 最新 seq, 累计淘汰条数)
pub fn read(since: Option<u64>, limit: usize) -> (Vec<Rec>, u64, u64) {
    let ring = DIAG.ring.lock().unwrap_or_else(|p| p.into_inner());
    (
        ring.since(since.unwrap_or(0), limit),
        ring.seq,
        ring.dropped,
    )
}

/// 送一条消息给写线程。**tx 锁的作用域限定在本函数内**——调用方随后记日志
/// 时绝不能仍持有该锁：std Mutex 不可重入，clear() 首版在持锁状态下调 log()
/// 自锁主线程（实机验证 2026-12-29 抓出，此后全部 IPC 挂起）
fn send_writer(msg: Msg) {
    let tx = DIAG.tx.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(tx) = tx.as_ref() {
        let _ = tx.send(msg);
    }
}

/// 清空：环形缓冲 + 落盘目录内全部日志文件（含往日与滚动旧段）。清空动作
/// 本身留一条标记
pub fn clear() {
    {
        let mut ring = DIAG.ring.lock().unwrap_or_else(|p| p.into_inner());
        ring.recs.clear();
        ring.bytes = 0;
    }
    send_writer(Msg::Reset);
    log(Level::Mark, "be", "mark", "=== LOG CLEARED ===".into());
}

/// 前端批量行入口：解析成功的按前端时间戳入环；格式不符的降级为一条 Error
/// （原文截断）。返回接受条数
pub fn log_fe(lines: Vec<String>) -> usize {
    let mut ok = 0;
    for line in lines {
        match parse_fe_line(&line) {
            Some((ms, level, cat, msg)) => {
                if !enabled(level) {
                    continue;
                }
                let rec = Rec {
                    seq: 0,
                    ms,
                    level,
                    src: "fe",
                    cat,
                    msg: one_line(&msg),
                    w: 0,
                };
                push_and_send(rec);
                ok += 1;
            }
            None => error(
                "fe",
                format!(
                    "unparsed line: {}",
                    line.chars().take(200).collect::<String>()
                ),
            ),
        }
    }
    ok
}

/// 入环 + 送写线程（log / log_fe 共用；调用方已做级别过滤）
fn push_and_send(rec: Rec) -> u64 {
    let mut ring = DIAG.ring.lock().unwrap_or_else(|p| p.into_inner());
    let seq = ring.push(rec);
    let sent = ring
        .recs
        .back()
        .filter(|r| r.seq == seq)
        .map(|r| (r.ms, line_of(r)));
    drop(ring);
    if let Some((ms, line)) = sent {
        send_writer(Msg::Line(ms, line));
    }
    seq
}

/// 主日志（tauri-plugin-log）尾部：导出报告附带，跨模块异常（更新 / 备份 /
/// 剪贴板 / panic 落盘）一并带回
pub fn main_log_tail() -> String {
    let Some(dir) = DIAG.dir.get() else {
        return String::new();
    };
    let p = dir.join(MAIN_LOG_NAME);
    let Ok(mut f) = std::fs::File::open(&p) else {
        return String::new();
    };
    let Ok(len) = f.metadata().map(|m| m.len()) else {
        return String::new();
    };
    let start = len.saturating_sub(MAIN_LOG_TAIL_BYTES);
    if f.seek(SeekFrom::Start(start)).is_err() {
        return String::new();
    }
    let mut bytes = Vec::new();
    if f.read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    // 起点可能切在行中：丢掉首个残行
    match (start > 0, text.find('\n')) {
        (true, Some(i)) => text[i + 1..].to_string(),
        _ => text,
    }
}

// ── 落盘写线程 ────────────────────────────────────────────────────────

fn open_append(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
}

fn open_trunc(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)
}

static IO_REPORTED: AtomicBool = AtomicBool::new(false);

/// 落盘失败只向主日志报一次（磁盘满 / 杀软锁文件时每个批次都失败，不刷屏）
fn report_io(e: &std::io::Error) {
    if !IO_REPORTED.swap(true, Ordering::Relaxed) {
        log::warn!("诊断日志落盘失败（本会话只报一次）：{e}");
    }
}

fn file_name_of(p: &Path) -> Option<String> {
    p.file_name().map(|n| n.to_string_lossy().into_owned())
}

/// 落盘汇：当前日期文件句柄 + 已写字节 + 批缓冲；跨天换文件 / 分段滚动 /
/// 清空 / 期限变更都在这
struct Sink {
    /// 按天日志目录（logs/diag）
    dir: PathBuf,
    max_bytes: u64,
    keep_days: u32,
    /// 当前写入文件的日期（本地「YYYY-MM-DD」）
    date: String,
    file: std::fs::File,
    len: u64,
    buf: String,
    n: usize,
}

impl Sink {
    /// 打开（logs 根）：建子目录 → 按今日与保存期限清理过期文件 → 续写今日
    /// 文件。date = 今日「YYYY-MM-DD」（调用方给定，测试注入固定日期）
    fn open(root: &Path, max_bytes: u64, keep_days: u32, date: &str) -> std::io::Result<Self> {
        let dir = root.join(DIAG_SUBDIR);
        std::fs::create_dir_all(&dir)?;
        prune_dir(&dir, date, keep_days);
        let p = dir.join(day_file_name(date, 0));
        let file = open_append(&p)?;
        let len = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        Ok(Self {
            dir,
            max_bytes,
            keep_days,
            date: date.to_string(),
            file,
            len,
            buf: String::new(),
            n: 0,
        })
    }

    /// 当前写入文件路径（当日最新段）
    fn path(&self) -> PathBuf {
        self.dir.join(day_file_name(&self.date, 0))
    }

    /// 以追加方式打开当前日期文件（同日重启续写，不截断）
    fn open_current(&mut self) -> std::io::Result<()> {
        let p = self.path();
        self.file = open_append(&p)?;
        self.len = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        Ok(())
    }

    fn push(&mut self, ms: u64, line: String) {
        // 跨天：按行的本地日期归档（首行触发换文件 + 按新日期清理过期文件）
        let ymd = local_ymd(ms);
        if ymd != self.date {
            self.roll_day(&ymd);
        }
        self.buf.push_str(&line);
        self.buf.push('\n');
        self.n += 1;
        if self.n >= BATCH_LINES {
            self.flush();
        }
    }

    /// 换到新日期的文件。打开失败则留在旧文件续写（句柄未动，下批再试），不丢行
    fn roll_day(&mut self, ymd: &str) {
        self.flush();
        prune_dir(&self.dir, ymd, self.keep_days);
        let prev = std::mem::replace(&mut self.date, ymd.to_string());
        if self.open_current().is_err() {
            self.date = prev;
        }
    }

    fn flush(&mut self) {
        if self.buf.is_empty() {
            return;
        }
        if should_rotate_at(self.len, self.buf.len(), self.max_bytes) {
            self.rotate();
        }
        let bytes = self.buf.as_bytes();
        match self.file.write_all(bytes).and_then(|()| self.file.flush()) {
            Ok(()) => {
                self.len += bytes.len() as u64;
            }
            Err(e) => {
                // 一次重开重试（杀软 / 编辑器瞬时占用）；再失败即丢弃本批
                match open_append(&self.path()) {
                    Ok(mut f) => {
                        if f.write_all(bytes).and_then(|()| f.flush()).is_ok() {
                            self.len += bytes.len() as u64;
                            self.file = f;
                        } else {
                            report_io(&e);
                        }
                    }
                    Err(_) => report_io(&e),
                }
            }
        }
        self.buf.clear();
        self.n = 0;
    }

    /// 分段滚动：`D.log` → `D.1.log` → `D.2.log`（最旧删除），当前段换新句柄
    fn rotate(&mut self) {
        rotate_segments(&self.dir, &self.date);
        match open_trunc(&self.path()) {
            Ok(f) => {
                self.file = f;
                self.len = 0;
            }
            Err(e) => report_io(&e),
        }
    }

    /// 清空：截断当前文件 + 删除目录内其余全部日志文件。当前文件只截断不
    /// 删除——Windows 经典删除语义下旧句柄未关时同名重建会撞 ACCESS_DENIED，
    /// 截断无此问题（赋值即换句柄，旧句柄随之关闭）
    fn reset(&mut self) {
        self.flush();
        let cur = self.path();
        if let Ok(rd) = std::fs::read_dir(&self.dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p != cur && file_name_of(&p).is_some_and(|n| parse_day_file(&n).is_some()) {
                    let _ = std::fs::remove_file(&p);
                }
            }
        }
        match open_trunc(&cur) {
            Ok(f) => {
                self.file = f;
                self.len = 0;
            }
            Err(e) => report_io(&e),
        }
    }

    /// 保存期限变更：更新跨天清理用的天数（即时清理由命令线程完成）
    fn set_keep_days(&mut self, days: u32) {
        self.keep_days = days;
    }
}

fn should_rotate_at(len: u64, incoming: usize, max: u64) -> bool {
    len > 0 && len.saturating_add(incoming as u64) > max
}

/// 某日分段滚动改名（`D.log` → `D.1.log` → …，超出分段上限的最旧一段删除）
fn rotate_segments(dir: &Path, date: &str) {
    for seg in (1..SEG_MAX).rev() {
        let src = dir.join(day_file_name(date, seg - 1));
        if !src.exists() {
            continue;
        }
        let dst = dir.join(day_file_name(date, seg));
        let _ = std::fs::remove_file(&dst);
        let _ = std::fs::rename(&src, &dst);
    }
}

/// 按保留策略清理目录（启动 / 跨天 / 期限变更时调用）：收集 (日期, 字节) →
/// prune_plan → 删除计划内日期的全部文件。返回删除的文件数
fn prune_dir(dir: &Path, today: &str, keep_days: u32) -> usize {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return 0;
    };
    let files: Vec<(PathBuf, String, u64)> = rd
        .flatten()
        .filter_map(|e| {
            let bytes = e.metadata().map(|m| m.len()).unwrap_or(0);
            let ymd = file_name_of(&e.path()).and_then(|n| parse_day_file(&n).map(|(d, _)| d))?;
            Some((e.path(), ymd, bytes))
        })
        .collect();
    let plan = prune_plan(
        &files
            .iter()
            .map(|(_, d, b)| (d.clone(), *b))
            .collect::<Vec<_>>(),
        today,
        keep_days,
        KEEP_TOTAL_MAX,
    );
    files
        .iter()
        .filter(|(_, ymd, _)| plan.contains(ymd))
        .filter(|(p, _, _)| std::fs::remove_file(p).is_ok())
        .count()
}

fn writer(dir: PathBuf, rx: Receiver<Msg>, keep_days: u32) {
    let mut sink = match Sink::open(&dir, FILE_MAX_BYTES, keep_days, &local_ymd(now_ms())) {
        Ok(s) => s,
        Err(e) => {
            report_io(&e);
            return;
        }
    };
    while let Ok(first) = rx.recv() {
        fn handle(sink: &mut Sink, m: Msg) {
            match m {
                Msg::Line(ms, l) => sink.push(ms, l),
                Msg::Reset => sink.reset(),
                Msg::KeepDays(d) => sink.set_keep_days(d),
            }
        }
        handle(&mut sink, first);
        // 攒批：本批收尾前把已到的事件一起写出（暂无或断连都收尾；断连时
        // 外层下一轮 recv 即退出）
        while let Ok(m) = rx.try_recv() {
            handle(&mut sink, m);
        }
        sink.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(cat: &str, msg: &str) -> Rec {
        Rec {
            seq: 0,
            ms: 1_700_000_000_000,
            level: Level::Info,
            src: "be",
            cat: cat.into(),
            msg: msg.into(),
            w: 0,
        }
    }

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("xdir_diag_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn format_line_shape() {
        let l = format_line(12, "12-29 10:20:30.123", Level::Warn, "be", "list", "a b");
        assert_eq!(l, "    12 12-29 10:20:30.123 W be list a b");
        assert_eq!(Level::Mark.tag(), "M");
        assert_eq!(Level::Error.name(), "error");
    }

    #[test]
    fn format_stamp_pads() {
        let s = format_stamp((2026, 12, 29, 9, 5, 3, 7));
        assert_eq!(s, "12-29 09:05:03.007");
    }

    #[test]
    fn one_line_collapses_newlines_and_controls() {
        assert_eq!(one_line("a\r\nb\u{1b}c"), "a ⏎ bc");
    }

    #[test]
    fn parse_fe_line_roundtrip_and_rejects() {
        let (ms, lv, cat, msg) = parse_fe_line("1700000000000 W ui refresh tick=3 a b").unwrap();
        assert_eq!(
            (ms, lv, cat.as_str(), msg.as_str()),
            (1700000000000, Level::Warn, "ui", "refresh tick=3 a b")
        );
        // 无消息体 = 空消息（合法）
        assert_eq!(parse_fe_line("1 I cat").unwrap().3, "");
        assert!(parse_fe_line("x I cat m").is_none());
        assert!(parse_fe_line("1 X cat m").is_none());
        assert!(parse_fe_line("").is_none());
    }

    #[test]
    fn mask_user_paths_case_insensitive_both_seps() {
        let t =
            r"C:\Users\Prime\OneDrive\a.txt | c:/users/PRIME/x | C:\Users\other\y | \Users\Prime";
        let m = mask_user(t, "prime");
        assert_eq!(
            m,
            r"C:\Users\<user>\OneDrive\a.txt | c:/Users/<user>/x | C:\Users\other\y | \Users\Prime"
        );
        assert_eq!(mask_user("abc", ""), "abc");
    }

    #[test]
    fn tail_bytes_respects_char_boundary() {
        let t = "abcdef";
        assert_eq!(tail_bytes(t, 10), t);
        assert_eq!(tail_bytes(t, 3), "def");
        // 多字节：a(1) 中(3) 文(3) b(1) 共 8 字节。max=4 → 起点 4 恰在「文」首；
        // max=5 → 起点 3 落在「中」中间，后移到 4
        let cjk = "a中文b";
        assert_eq!(tail_bytes(cjk, 4), "文b");
        assert_eq!(tail_bytes(cjk, 5), "文b");
        assert_eq!(tail_bytes(cjk, 8), cjk);
    }

    #[test]
    fn rotate_decision_edges() {
        assert!(!should_rotate_at(0, 10, 100));
        assert!(!should_rotate_at(95, 5, 100));
        assert!(should_rotate_at(95, 6, 100));
    }

    #[test]
    fn day_file_names() {
        let d = Path::new(r"D:\logs\diag");
        assert_eq!(
            d.join(day_file_name("2026-12-29", 0)),
            d.join("2026-12-29.log")
        );
        assert_eq!(
            d.join(day_file_name("2026-12-29", 2)),
            d.join("2026-12-29.2.log")
        );
        assert_eq!(
            parse_day_file("2026-12-29.log"),
            Some(("2026-12-29".into(), 0))
        );
        assert_eq!(
            parse_day_file("2026-12-29.1.log"),
            Some(("2026-12-29".into(), 1))
        );
        // 非按天命名 / 非法日期 / 非日志扩展名一律不认
        assert_eq!(parse_day_file("diag.log"), None);
        assert_eq!(parse_day_file("2026-13-01.log"), None);
        assert_eq!(parse_day_file("2026-12-29.txt"), None);
        assert_eq!(parse_day_file("2026-12-29.x.log"), None);
    }

    #[test]
    fn civil_day_math() {
        // 纪元 / 闰日 / 年界 / 往返
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(
            days_from_civil(2024, 2, 29) - days_from_civil(2024, 2, 28),
            1
        );
        assert_eq!(
            days_from_civil(2027, 1, 1) - days_from_civil(2026, 1, 1),
            365
        );
        assert_eq!(
            days_from_civil(2025, 1, 1) - days_from_civil(2024, 1, 1),
            366
        );
        for days in [-1_000_000i64, -1, 0, 1, 20_000, 2_932_896] {
            let (y, m, d) = civil_from_days(days);
            assert_eq!(days_from_civil(y, m, d), days);
        }
        assert_eq!(parse_ymd("2026-12-29"), Some((2026, 12, 29)));
        assert_eq!(parse_ymd("2026-1-29"), None);
        assert_eq!(parse_ymd("2026-12-32"), None);
        // 本地日期：任意时区下 UTC 正午都落在同一公历日（偏移 ∈ (−12h, +12h)）
        let ms = days_from_civil(2026, 12, 29) * 86_400_000 + 12 * 3_600_000;
        assert_eq!(local_ymd(ms as u64), "2026-12-29");
    }

    /// 测试用：本地日期 (y, m, d) 当天的一个时刻（UTC 正午，见上）
    fn ms_of(y: i32, m: u32, d: u32) -> u64 {
        (days_from_civil(y, m, d) * 86_400_000 + 12 * 3_600_000) as u64
    }

    #[test]
    fn prune_plan_keeps_calendar_days() {
        let e = |d: &str, b: u64| (d.to_string(), b);
        // 7 天保留（含今日 12-29）：12-23 起保留，12-22 及更早整日删除——
        // 12-01 与 12-29 之间虽只有两份文件，12-01 仍按日历天数过期
        let entries = vec![
            e("2026-12-01", 10),
            e("2026-12-22", 10),
            e("2026-12-23", 10),
            e("2026-12-29", 10),
        ];
        assert_eq!(
            prune_plan(&entries, "2026-12-29", 7, u64::MAX),
            vec!["2026-12-01", "2026-12-22"]
        );
        // 同一天多段按日聚合；段数不影响判定
        let entries = vec![e("2026-12-22", 5), e("2026-12-22", 5), e("2026-12-23", 1)];
        assert_eq!(
            prune_plan(&entries, "2026-12-29", 7, u64::MAX),
            vec!["2026-12-22"]
        );
        // keep=1 只留今日；跨月 / 跨年边界按日历天（keep=3 留 01-02/01-01/12-31）
        let entries = vec![
            e("2025-10-31", 1),
            e("2025-12-30", 1),
            e("2025-12-31", 1),
            e("2026-01-01", 1),
        ];
        assert_eq!(
            prune_plan(&entries, "2026-01-02", 1, u64::MAX),
            vec!["2025-10-31", "2025-12-30", "2025-12-31", "2026-01-01"]
        );
        assert_eq!(
            prune_plan(&entries, "2026-01-02", 3, u64::MAX),
            vec!["2025-10-31", "2025-12-30"]
        );
        // 未来日期（时钟回拨遗留）不过期，仅受总量保险约束
        let entries = vec![e("2027-01-05", 1)];
        assert!(prune_plan(&entries, "2026-12-29", 7, u64::MAX).is_empty());
        // 今日基准非法：宁可不删；非法日期名视为过期
        let entries = vec![e("2026-12-01", 1)];
        assert!(prune_plan(&entries, "bad", 7, u64::MAX).is_empty());
        assert_eq!(
            prune_plan(&[e("2026-99-01", 1)], "2026-12-29", 7, u64::MAX),
            vec!["2026-99-01"]
        );
    }

    #[test]
    fn prune_plan_total_cap_evicts_oldest_first() {
        let e = |d: &str, b: u64| (d.to_string(), b);
        // 总量 300 > 上限 250：从最早的日期起整日删除到 200 ≤ 250
        let entries = vec![
            e("2026-12-27", 100),
            e("2026-12-28", 100),
            e("2026-12-29", 100),
        ];
        assert_eq!(
            prune_plan(&entries, "2026-12-29", 7, 250),
            vec!["2026-12-27"]
        );
        // 上限 150：删到只剩今日（今日永不被总量保险删除，哪怕仍超限）
        assert_eq!(
            prune_plan(&entries, "2026-12-29", 7, 150),
            vec!["2026-12-27", "2026-12-28"]
        );
        // 未超限不动
        assert!(prune_plan(&entries, "2026-12-29", 7, 300).is_empty());
        // ①过期删除与②超限删除合并升序返回
        let entries = vec![
            e("2026-12-20", 100),
            e("2026-12-28", 100),
            e("2026-12-29", 100),
        ];
        assert_eq!(
            prune_plan(&entries, "2026-12-29", 7, 150),
            vec!["2026-12-20", "2026-12-28"]
        );
    }

    #[test]
    fn keep_days_from_settings_doc() {
        assert_eq!(keep_days_from_doc(None), KEEP_DAYS_DEFAULT);
        assert_eq!(keep_days_from_doc(Some(&serde_json::json!({}))), 7);
        assert_eq!(
            keep_days_from_doc(Some(&serde_json::json!({"diagKeepDays": 30}))),
            30
        );
        assert_eq!(
            keep_days_from_doc(Some(&serde_json::json!({"diagKeepDays": "30"}))),
            7
        );
        // 越界钳制：0 → 1；9999 → 上限
        assert_eq!(
            keep_days_from_doc(Some(&serde_json::json!({"diagKeepDays": 0}))),
            1
        );
        assert_eq!(
            keep_days_from_doc(Some(&serde_json::json!({"diagKeepDays": 9999}))),
            KEEP_DAYS_MAX
        );
    }

    #[test]
    fn ring_evicts_oldest_and_keeps_seq_monotonic() {
        let mut r = Ring::new();
        for i in 0..(RING_LINES as u64 + 10) {
            r.push(rec("t", &format!("m{i}")));
        }
        assert_eq!(r.recs.len(), RING_LINES);
        assert_eq!(r.dropped, 10);
        assert_eq!(r.recs.front().unwrap().seq, 11);
        assert_eq!(r.recs.back().unwrap().seq, RING_LINES as u64 + 10);
        // since 过滤 + limit 保留最新：seq>4000 共 10 条，limit 5 → 取 4006..4010
        let got = r.since(RING_LINES as u64, 5);
        assert_eq!(got.len(), 5);
        assert_eq!(got[0].seq, RING_LINES as u64 + 6);
        let lim = r.since(0, 3);
        assert_eq!(lim.len(), 3);
        assert_eq!(lim[0].seq, RING_LINES as u64 + 8);
    }

    #[test]
    fn rotate_segments_shifts_and_caps() {
        let d = tmp("rot");
        let f = |seg| d.join(day_file_name("2026-12-29", seg));
        std::fs::write(f(0), "cur").unwrap();
        std::fs::write(f(1), "one").unwrap();
        std::fs::write(f(2), "two").unwrap();
        // 他日文件不得被牵连
        std::fs::write(d.join(day_file_name("2026-12-28", 1)), "other-day").unwrap();
        rotate_segments(&d, "2026-12-29");
        // cur→1、one→2、two（超分段上限）被顶掉
        assert!(!f(0).exists());
        assert_eq!(std::fs::read_to_string(f(1)).unwrap(), "cur");
        assert_eq!(std::fs::read_to_string(f(2)).unwrap(), "one");
        assert_eq!(
            std::fs::read_to_string(d.join(day_file_name("2026-12-28", 1))).unwrap(),
            "other-day"
        );
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn sink_writes_batches_and_rotates() {
        let root = tmp("sink");
        let d = root.join(DIAG_SUBDIR);
        let f = |seg| d.join(day_file_name("2026-12-29", seg));
        // 单行 ~38 字节、上限 200：每行落一次 → 第 6 行起每行触发一次滚动
        let mut s = Sink::open(&root, 200, 7, "2026-12-29").unwrap();
        let ms = ms_of(2026, 12, 29);
        for i in 0..20 {
            s.push(ms, format!("line-{i}-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"));
            s.flush();
        }
        assert!(std::fs::read_to_string(f(0)).unwrap().contains("line-19-"));
        assert!(f(1).exists(), "超限应滚动出 .1.log");
        assert!(f(2).exists(), "多次超限应滚动到 .2.log");
        assert!(s.len > 0 && s.len <= 200);
        // 每段文件都不超上限；最早几行已被顶出保留段数
        for seg in 0..SEG_MAX {
            assert!(std::fs::metadata(f(seg)).unwrap().len() <= 200);
        }
        assert!(!std::fs::read_to_string(f(1)).unwrap().contains("line-0-"));
        // 清空：当前文件截断、其余段（含他日文件）删除、之后仍可继续写
        std::fs::write(d.join(day_file_name("2026-12-20", 0)), "old-day").unwrap();
        std::fs::write(d.join("notes.txt"), "keep").unwrap();
        s.push(ms, "after-reset".into());
        s.reset();
        assert_eq!(std::fs::read_to_string(f(0)).unwrap(), "");
        assert!(!f(1).exists());
        assert!(!d.join(day_file_name("2026-12-20", 0)).exists());
        assert!(d.join("notes.txt").exists(), "非日志文件不动");
        s.push(ms, "again".into());
        s.flush();
        assert_eq!(std::fs::read_to_string(f(0)).unwrap(), "again\n");
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// 启动清理 + 跨天：按保留天数删除过期日期的文件（含其滚动段），今日与
    /// 期限内的不动；跨天后写入落到新日期文件
    #[test]
    fn sink_prunes_on_open_and_rolls_day() {
        let root = tmp("prune");
        let d = root.join(DIAG_SUBDIR);
        std::fs::create_dir_all(&d).unwrap();
        let w = |day: &str, seg: u32, s: &str| {
            std::fs::write(d.join(day_file_name(day, seg)), s).unwrap()
        };
        // 保留 7 天（今日 12-29）：12-23 留、12-22 删（含滚动段）
        w("2026-12-22", 0, "old");
        w("2026-12-22", 1, "old-seg");
        w("2026-12-23", 0, "edge");
        let mut s = Sink::open(&root, FILE_MAX_BYTES, 7, "2026-12-29").unwrap();
        assert_eq!(s.date, "2026-12-29");
        assert!(!d.join(day_file_name("2026-12-22", 0)).exists());
        assert!(!d.join(day_file_name("2026-12-22", 1)).exists());
        assert!(d.join(day_file_name("2026-12-23", 0)).exists());
        // 同日重启续写：不截断
        s.push(ms_of(2026, 12, 29), "today-1".into());
        s.flush();
        drop(s);
        let mut s = Sink::open(&root, FILE_MAX_BYTES, 7, "2026-12-29").unwrap();
        assert!(s.len > 0, "续写应接在已有内容之后");
        s.push(ms_of(2026, 12, 29), "today-2".into());
        s.flush();
        assert_eq!(
            std::fs::read_to_string(d.join(day_file_name("2026-12-29", 0))).unwrap(),
            "today-1\ntoday-2\n"
        );
        // 跨天到 12-30：换文件；7 天窗口滑到 12-24..12-30，12-23 过期删除
        s.push(ms_of(2026, 12, 30), "next-day".into());
        s.flush();
        assert_eq!(s.date, "2026-12-30");
        assert_eq!(
            std::fs::read_to_string(d.join(day_file_name("2026-12-30", 0))).unwrap(),
            "next-day\n"
        );
        assert!(!d.join(day_file_name("2026-12-23", 0)).exists());
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 2);
        // 再跨到 01-05：窗口 12-30..01-05，12-29（恰好 7 天前）删除，剩 12-30 + 01-05
        s.push(ms_of(2027, 1, 5), "later".into());
        s.flush();
        assert!(!d.join(day_file_name("2026-12-29", 0)).exists());
        assert!(d.join(day_file_name("2026-12-30", 0)).exists());
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 2);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn clear_and_fe_lines_go_through_ring() {
        let _g = global_test_lock();
        // 未 init：只进环形缓冲（无写线程），读得到
        clear();
        log_fe(vec![
            "1700000000001 I ui refresh tick=1".into(),
            "bad line".into(),
        ]);
        let (recs, _, _) = read(None, usize::MAX);
        assert!(
            recs.iter()
                .any(|r| r.src == "fe" && r.msg == "refresh tick=1")
        );
        // 格式不符的行降级为一条 Error（不丢信息）
        let last = recs.last().unwrap();
        assert_eq!(
            (last.src, last.cat.as_str(), last.level),
            ("be", "fe", Level::Error)
        );
        assert!(last.msg.starts_with("unparsed line: bad line"));
        // 详细模式默认关：前端 Debug 行被拒
        let ok = log_fe(vec!["1700000000002 D list page p=3".into()]);
        assert_eq!(ok, 0);
    }

    /// 全局状态（DIAG 环形缓冲）只有一份：动它的测试串行执行，防互相清空
    fn global_test_lock() -> std::sync::MutexGuard<'static, ()> {
        static M: Mutex<()> = Mutex::new(());
        M.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// clear() 自锁回归（实机验证 2026-12-29 抓出）：首版在持 tx 锁期间调
    /// log() 再次取同一把锁——std Mutex 不可重入，主线程永久卡死、此后全部
    /// IPC 挂起。独立线程执行 + 限时等待：复现即测试失败，而不是挂死整套测试
    #[test]
    fn clear_completes_without_deadlock() {
        let _g = global_test_lock();
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        std::thread::spawn(move || {
            clear();
            let _ = tx.send(());
        });
        rx.recv_timeout(std::time::Duration::from_secs(3))
            .expect("clear() 必须返回：持 tx 锁期间再 log() 会自锁");
        let (recs, _, _) = read(None, usize::MAX);
        assert_eq!(recs.len(), 1);
        assert!(recs[0].msg.contains("LOG CLEARED"));
    }
}
