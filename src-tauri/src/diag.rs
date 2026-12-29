//! 诊断日志（2026-12-29 用户需求「在工具里面增加一个日志功能，记录一下用户
//! 出现出错的一些问题，方便用户把这些问题或者异常的记录返回给我分析」）。
//!
//! 背景：用户反馈「点进/退出文件夹几次之后，或者没有任何操作，显示内容分块
//! 卡顿、界面开始自动刷新、刷新后就没有文件状态了」（OneDrive 云状态），多轮
//! 靶向修复后用户侧仍复现——而既有 tauri-plugin-log 主日志对刷新链路
//! （watcher → dir-changed → 软刷新重拉 → 云状态补全 → 状态列渲染）零记录，
//! 根因只会在用户机器上现形（客户端版本 / 同步根注册 / 占位符属性时机），
//! 开发机上只能靠推测。本模块 = **常开的结构化诊断事件日志**：
//! - 进程内环形缓冲（诊断页实时查看）+ 后台线程落盘滚动（logs/diag.log，
//!   2MB × 3），调用方只付一次短锁 + 一次通道发送，**热路径永不做文件 IO**
//! - 双端共写一条时间线：Rust 事件直写；前端事件经 `diag_log` 命令批量送达
//!   （前端自带毫秒时间戳，按发生时刻而非到达时刻落位）
//! - 导出 = 环形缓冲 + 用户标记 + 环境 + 主日志尾部拼成单份文本报告（可遮蔽
//!   路径中的系统用户名），用户经 设置 → 诊断日志 一键导出发回开发者
//!
//! 级别：Debug（「详细模式」开启才记，默认关——翻页 / 图标批等高频噪声）/
//! Info / Warn / Error / Mark（用户在诊断页按下的「标记问题位置」）。

use std::cell::Cell;
use std::collections::VecDeque;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// 环形缓冲条数上限（典型浏览会话 1–2 小时量级；超出丢最旧并计数）
const RING_LINES: usize = 4000;
/// 环形缓冲字节上限（单行异常长时提前淘汰）
const RING_BYTES: usize = 1_000_000;
/// 单份日志文件上限；超出滚动
pub const FILE_MAX_BYTES: u64 = 2_000_000;
/// 滚动保留的旧文件份数（diag.1.log … diag.N.log）
const FILE_KEEP: u32 = 2;
const FILE_NAME: &str = "diag.log";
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

fn rotated_path(dir: &Path, slot: u32) -> PathBuf {
    if slot == 0 {
        dir.join(FILE_NAME)
    } else {
        dir.join(format!("diag.{slot}.log"))
    }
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
    Line(String),
    /// 清空：截断当前文件 + 删除滚动旧份
    Reset,
}

struct Diag {
    ring: Mutex<Ring>,
    /// 落盘通道；None = 未 init（cargo test / CLI 即时退出路径）→ 只进环形缓冲
    tx: Mutex<Option<Sender<Msg>>>,
    verbose: AtomicBool,
    dir: OnceLock<PathBuf>,
    /// 系统用户名（USERNAME 环境变量；导出脱敏用）
    user: OnceLock<String>,
}

static DIAG: Diag = Diag {
    ring: Mutex::new(Ring::new()),
    tx: Mutex::new(None),
    verbose: AtomicBool::new(false),
    dir: OnceLock::new(),
    user: OnceLock::new(),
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

/// 初始化（幂等）：建目录 + 起写线程。须早于一切 config_root() 读取之后、任何
/// 可能记日志的组件之前调用（lib.rs run()）；目录不可建只影响落盘不影响缓冲
pub fn init(dir: PathBuf) {
    if DIAG.dir.set(dir.clone()).is_err() {
        return;
    }
    let _ = DIAG.user.set(std::env::var("USERNAME").unwrap_or_default());
    if let Err(e) = std::fs::create_dir_all(&dir) {
        log::warn!("诊断日志目录创建失败：{e}");
    }
    let (tx, rx) = channel::<Msg>();
    if let Err(e) = std::thread::Builder::new()
        .name("diag-writer".into())
        .spawn(move || writer(dir, rx))
    {
        log::warn!("诊断日志写线程启动失败：{e}");
        return;
    }
    *DIAG.tx.lock().unwrap_or_else(|p| p.into_inner()) = Some(tx);
}

/// 日志目录（未 init = None）
pub fn dir() -> Option<&'static Path> {
    DIAG.dir.get().map(PathBuf::as_path)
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

/// 清空：环形缓冲 + 落盘文件（含滚动旧份）。清空动作本身留一条标记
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
    let line = ring
        .recs
        .back()
        .filter(|r| r.seq == seq)
        .map(line_of)
        .unwrap_or_default();
    drop(ring);
    send_writer(Msg::Line(line));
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

/// 落盘汇：当前文件句柄 + 已写字节 + 批缓冲；滚动 / 清空 / 重开都在这
struct Sink {
    dir: PathBuf,
    max_bytes: u64,
    file: std::fs::File,
    len: u64,
    buf: String,
    n: usize,
}

impl Sink {
    fn open(dir: &Path, max_bytes: u64) -> std::io::Result<Self> {
        let cur = rotated_path(dir, 0);
        let file = open_append(&cur)?;
        let len = std::fs::metadata(&cur).map(|m| m.len()).unwrap_or(0);
        Ok(Self {
            dir: dir.to_path_buf(),
            max_bytes,
            file,
            len,
            buf: String::new(),
            n: 0,
        })
    }

    fn push(&mut self, line: String) {
        self.buf.push_str(&line);
        self.buf.push('\n');
        self.n += 1;
        if self.n >= BATCH_LINES {
            self.flush();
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
                match open_append(&rotated_path(&self.dir, 0)) {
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

    /// 滚动：diag.log → diag.1.log → diag.2.log（最旧删除），当前文件换新句柄
    fn rotate(&mut self) {
        rotate_files(&self.dir);
        match open_trunc(&rotated_path(&self.dir, 0)) {
            Ok(f) => {
                self.file = f;
                self.len = 0;
            }
            Err(e) => report_io(&e),
        }
    }

    /// 清空：截断当前文件 + 删除滚动旧份。当前文件只截断不删除——Windows
    /// 经典删除语义下旧句柄未关时同名重建会撞 ACCESS_DENIED，截断无此问题
    /// （赋值即换句柄，旧句柄随之关闭）
    fn reset(&mut self) {
        self.flush();
        for slot in 1..=FILE_KEEP {
            let _ = std::fs::remove_file(rotated_path(&self.dir, slot));
        }
        match open_trunc(&rotated_path(&self.dir, 0)) {
            Ok(f) => {
                self.file = f;
                self.len = 0;
            }
            Err(e) => report_io(&e),
        }
    }
}

fn should_rotate_at(len: u64, incoming: usize, max: u64) -> bool {
    len > 0 && len.saturating_add(incoming as u64) > max
}

/// 滚动改名（diag.log → diag.1.log → …，超出保留份数的最旧一份删除）
fn rotate_files(dir: &Path) {
    for slot in (1..=FILE_KEEP).rev() {
        let src = rotated_path(dir, slot - 1);
        if !src.exists() {
            continue;
        }
        let dst = rotated_path(dir, slot);
        let _ = std::fs::remove_file(&dst);
        let _ = std::fs::rename(&src, &dst);
    }
}

fn writer(dir: PathBuf, rx: Receiver<Msg>) {
    let mut sink = match Sink::open(&dir, FILE_MAX_BYTES) {
        Ok(s) => s,
        Err(e) => {
            report_io(&e);
            return;
        }
    };
    while let Ok(first) = rx.recv() {
        fn handle(sink: &mut Sink, m: Msg) {
            match m {
                Msg::Line(l) => sink.push(l),
                Msg::Reset => sink.reset(),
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
    fn rotated_names() {
        let d = Path::new(r"D:\logs");
        assert_eq!(rotated_path(d, 0), d.join("diag.log"));
        assert_eq!(rotated_path(d, 2), d.join("diag.2.log"));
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
    fn rotate_files_shifts_and_caps() {
        let d = tmp("rot");
        std::fs::write(rotated_path(&d, 0), "cur").unwrap();
        std::fs::write(rotated_path(&d, 1), "one").unwrap();
        std::fs::write(rotated_path(&d, 2), "two").unwrap();
        rotate_files(&d);
        // cur→1、one→2、two（超保留份数）被顶掉
        assert!(!rotated_path(&d, 0).exists());
        assert_eq!(std::fs::read_to_string(rotated_path(&d, 1)).unwrap(), "cur");
        assert_eq!(std::fs::read_to_string(rotated_path(&d, 2)).unwrap(), "one");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn sink_writes_batches_and_rotates() {
        let d = tmp("sink");
        // 单行 ~38 字节、上限 200：每行落一次 → 第 6 行起每行触发一次滚动
        let mut s = Sink::open(&d, 200).unwrap();
        for i in 0..20 {
            s.push(format!("line-{i}-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"));
            s.flush();
        }
        assert!(
            std::fs::read_to_string(rotated_path(&d, 0))
                .unwrap()
                .contains("line-19-")
        );
        assert!(rotated_path(&d, 1).exists(), "超限应滚动出 diag.1.log");
        assert!(rotated_path(&d, 2).exists(), "多次超限应滚动到 diag.2.log");
        assert!(s.len > 0 && s.len <= 200);
        // 每份文件都不超上限；最早几行已被顶出保留份数
        for slot in 0..=FILE_KEEP {
            assert!(std::fs::metadata(rotated_path(&d, slot)).unwrap().len() <= 200);
        }
        assert!(
            !std::fs::read_to_string(rotated_path(&d, 1))
                .unwrap()
                .contains("line-0-")
        );
        // 清空：当前文件截断、滚动旧份删除、之后仍可继续写
        s.push("after-reset".into());
        s.reset();
        assert_eq!(std::fs::read_to_string(rotated_path(&d, 0)).unwrap(), "");
        assert!(!rotated_path(&d, 1).exists());
        s.push("again".into());
        s.flush();
        assert_eq!(
            std::fs::read_to_string(rotated_path(&d, 0)).unwrap(),
            "again\n"
        );
        std::fs::remove_dir_all(&d).unwrap();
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
