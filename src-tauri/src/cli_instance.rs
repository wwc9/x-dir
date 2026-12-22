//! CLI 实例层（docs/cli-interface.md §5/§8.2/§8.3）：自实现单实例「命名互斥量 +
//! 命名管道」，打开类转发已运行实例、查询类经管道拉取实例状态后 stdout 回传。
//! 管道/互斥量名按配置根哈希隔离——多份 --config 配置互为独立单实例域，转发
//! 天然路由到对应实例（§3.5 多配置口径）。全部走阻塞 IO + 独立线程，不引新依赖
//! （windows crate 现有树内，仅启用 Win32_System_Pipes feature）。

use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

use crate::cli::{OpenInstruction, QueryRequest};
use crate::config::config_root;
use windows::Win32::Security::{SECURITY_ATTRIBUTES, SECURITY_DESCRIPTOR};

// ── stdout/stderr（§8.3 GUI 子系统）：先看继承句柄（Git Bash 等管道场景可用），
// 无效再 AttachConsole 挂父控制台（cmd/PowerShell/Windows Terminal）；完全脱离
// 控制台启动（双击/开机自启）写入静默失败，语义由退出码承载。
// 控制台句柄走 WriteConsoleW（宽字符，宿主按 Unicode 渲染，与输出代码页无关——
// GBK 控制台下中文提示/中文路径不再乱码）；管道/重定向文件走 WriteFile（UTF-8
// 原始字节，消费方按 UTF-8 解码）。不改父控制台代码页（退出后 shell 环境不被污染）──

fn ensure_console() {
    use windows::Win32::Foundation::{HANDLE, INVALID_HANDLE_VALUE};
    use windows::Win32::System::Console::{
        ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_OUTPUT_HANDLE,
    };
    unsafe {
        let ok = matches!(
            GetStdHandle(STD_OUTPUT_HANDLE),
            Ok(h) if h != HANDLE::default() && h != INVALID_HANDLE_VALUE
        );
        if !ok {
            let _ = AttachConsole(ATTACH_PARENT_PROCESS);
        }
    }
}

/// 单路写出（best-effort，失败静默）：控制台 → WriteConsoleW；管道/文件 → UTF-8 字节
fn write_stream(out: bool, s: &str) {
    use windows::Win32::Foundation::{HANDLE, INVALID_HANDLE_VALUE};
    use windows::Win32::Storage::FileSystem::WriteFile;
    use windows::Win32::System::Console::{
        CONSOLE_MODE, GetConsoleMode, GetStdHandle, STD_ERROR_HANDLE, STD_OUTPUT_HANDLE,
        WriteConsoleW,
    };
    let which = if out {
        STD_OUTPUT_HANDLE
    } else {
        STD_ERROR_HANDLE
    };
    unsafe {
        let valid = |h: HANDLE| h != HANDLE::default() && h != INVALID_HANDLE_VALUE;
        let mut h = GetStdHandle(which).unwrap_or_default();
        if !valid(h) {
            ensure_console();
            h = GetStdHandle(which).unwrap_or_default();
            if !valid(h) {
                return;
            }
        }
        // 控制台判定：GetConsoleMode 仅对控制台句柄成功
        let mut mode = CONSOLE_MODE::default();
        if GetConsoleMode(h, &mut mode).is_ok() {
            let w: Vec<u16> = s.encode_utf16().collect();
            let _ = WriteConsoleW(h, &w, None, None);
        } else {
            let mut rest = s.as_bytes();
            while !rest.is_empty() {
                let mut written = 0u32;
                match WriteFile(h, Some(rest), Some(&mut written), None) {
                    Ok(()) if written > 0 => rest = &rest[written as usize..],
                    _ => return,
                }
            }
        }
    }
}

pub fn print_out(s: &str) {
    write_stream(true, s);
}

pub fn print_err_ln(s: &str) {
    write_stream(false, &format!("{s}\n"));
}

// ── 稳定哈希（FNV-1a）：管道/互斥量名派生，跨版本不能漂移，不用 std 默认哈希 ──

fn fnv1a64(data: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in data {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn pipe_base_name() -> String {
    format!(
        r"\\.\pipe\x-dir-{:016x}",
        fnv1a64(config_root().to_string_lossy().as_bytes())
    )
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// ── 端点档案：实例把自己监听的管道名写进配置根，客户端（转发/查询）按文件发现 ──

#[derive(Serialize, serde::Deserialize)]
struct Endpoint {
    v: u8,
    pid: u32,
    pipe: String,
}

fn endpoint_path() -> std::path::PathBuf {
    config_root().join("cli-endpoint.json")
}

fn read_endpoint() -> Option<Endpoint> {
    let text = std::fs::read_to_string(endpoint_path()).ok()?;
    let ep: Endpoint = serde_json::from_str(&text).ok()?;
    (ep.v == 1 && !ep.pipe.is_empty()).then_some(ep)
}

/// 端点管道名形态校验：必须为本配置域 base 名或其 `-n<pid>` 后缀变体（`--new` /
/// 建管降级同构命名）——配置根落在多用户可写目录（便携装公共区等）时，防他用户
/// 改写端点把转发/查询引导到任意管道截收路径数据（pid 存活探测只要求指个活 pid，
/// 挡不住）。不符按「未在运行」处理，由互斥量 Busy 直连 base 路径自愈
fn endpoint_matches_base(ep: &Endpoint, base: &str) -> bool {
    if ep.pipe == base {
        return true;
    }
    let suffix = format!("{base}-n");
    let Some(pid) = ep.pipe.strip_prefix(&suffix) else {
        return false;
    };
    // `-n` 后必须是纯数字 pid 段（--new / 降级命名同构），拒收任意同名前缀
    !pid.is_empty() && pid.chars().all(|c| c.is_ascii_digit())
}

fn write_endpoint(pipe: &str, pid: u32) {
    let ep = Endpoint {
        v: 1,
        pid,
        pipe: pipe.to_string(),
    };
    if let Ok(text) = serde_json::to_string(&ep) {
        // temp + rename 原子落盘：并发读者（转发/查询客户端）不会读到半截 JSON
        let path = endpoint_path();
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, text).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

/// 端点 pid 存活探测（best-effort）：pid 0（未知/旧档案）与探测失败（含权限不足、
/// 短命 pid 复用误判）一律视为存活——宁可试连不空转，也不误报「未在运行」；
/// 仅退出码确认 STILL_ACTIVE 之外的终值才判定死亡（crash 后 stale 端点场景）
fn pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return true;
    }
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    // winnt.h STILL_ACTIVE（宏常量，crate 未导出）
    const STILL_ACTIVE: u32 = 259;
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return true;
        };
        let mut code = 0u32;
        let alive = GetExitCodeProcess(h, &mut code).is_ok() && code == STILL_ACTIVE;
        let _ = CloseHandle(h);
        alive
    }
}

// ── 实例声明：互斥量（--new 绕行）+ 冷启动指令暂存 ──

static CLI_OPEN: OnceLock<OpenInstruction> = OnceLock::new();
static CLI_OPEN_TAKEN: AtomicBool = AtomicBool::new(false);
/// 本实例监听的管道名（服务线程可在 base 建管持续失败时改写为 pid 后缀唯一名）
static PIPE_NAME: LazyLock<Mutex<String>> = LazyLock::new(|| Mutex::new(String::new()));
/// 互斥量原始句柄（HANDLE 非 Send/Sync，存 isize 持有至进程退出，防释放）
static INSTANCE_MUTEX: OnceLock<isize> = OnceLock::new();
static SERVER_STARTED: AtomicBool = AtomicBool::new(false);

/// 热转发暂存：服务端已应答 ok 但前端 cli-open 监听未就绪（启动窗口期，冷加载
/// 0.5–3s+）时事件丢失——暂存后由前端就绪的 cli_take_open 拉取兜底。载荷带自增
/// fid，与 cli-open 事件同源，前端按 fid 去重、事件路径应用后经 cli_open_ack 清除
static FORWARDED_OPEN: LazyLock<Mutex<Option<(u64, Value)>>> = LazyLock::new(|| Mutex::new(None));
static FORWARD_SEQ: AtomicU64 = AtomicU64::new(1);

/// 命名互斥量获取结果：Acquired = 本进程是该配置根的实例；Busy = 已有实例持有
/// （调用方应直连 base 管道转发，见 become_instance）；Failed = CreateMutexW 失败。
/// 前任实例崩溃留下的互斥量以 WAIT_ABANDONED 归还所有权，照常接管
enum MutexAcquire {
    Acquired,
    Busy,
    Failed,
}

fn try_acquire_mutex(name: &str) -> MutexAcquire {
    use windows::Win32::Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{CreateMutexW, WaitForSingleObject};
    let w = wide(name);
    let handle = unsafe { CreateMutexW(None, false, windows::core::PCWSTR(w.as_ptr())) };
    let Ok(h) = handle else {
        return MutexAcquire::Failed;
    };
    let _ = INSTANCE_MUTEX.set(h.0 as isize); // 持有至进程退出，释放语义由进程终止兜底
    // 短等待只为吸收「并发首启竞态中前任恰在退出」的窄窗口；Busy 分支由直连
    // 转发兜底（持有者存活期间 WAIT_TIMEOUT 立等可判，长等只会拖延降级）
    let wait = unsafe { WaitForSingleObject(h, 300) };
    if wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED {
        MutexAcquire::Acquired
    } else {
        // WAIT_TIMEOUT（已有实例持有）与 WAIT_FAILED（保守按忙处理，防复制）
        MutexAcquire::Busy
    }
}

/// base 管道名 → Local\ 命名空间互斥量名（会话局部，默认 token DACL 已限当前用户）
fn local_mutex_name(base: &str) -> String {
    format!(r"Local\{}", base.trim_start_matches(r"\\.\pipe\"))
}

/// 锁定管道名 + 暂存冷启动指令。端点档案由服务线程在**首个管道句柄创建成功**
/// （监听就绪）时落盘——端点先于监听存在，客户端会连上未就绪/被抢注的管道名
fn become_instance_with(name: String, inst: OpenInstruction) {
    if let Ok(mut g) = PIPE_NAME.lock() {
        *g = name;
    }
    let _ = CLI_OPEN.set(inst);
}

/// 本进程成为实例（lib.rs 打开类分支转发失败后调用）。`--new` 绕行互斥量并用唯一
/// 管道名，成为后续转发目标（§5 最新实例口径）；无竞争（首启 / 前任崩溃
/// WAIT_ABANDONED）→ base 管道名；互斥量忙 = 基础实例活但端点不可达（端点被
/// `--new` 实例覆盖后其进程退出 / 端点文件被删 / 启动竞态转发早于端点落盘）：
/// 直连 base 管道重试转发，成功即返回 false 让调用方退出（端点由应答 pid 自愈
/// 回写），base 确实无响应才降级为 pid 后缀管道名照常建实例——base 在响应就绝不
/// 另起第二实例。返回 true = 本进程成为实例；false = 已转发基础实例，调用方应
/// exit(0)
pub fn become_instance(inst: OpenInstruction) -> bool {
    let base = pipe_base_name();
    if inst.new_instance {
        let name = format!(
            "{base}-n{}{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.subsec_millis())
                .unwrap_or(0)
        );
        become_instance_with(name, inst);
        return true;
    }
    match try_acquire_mutex(&local_mutex_name(&base)) {
        MutexAcquire::Acquired => {
            become_instance_with(base, inst);
            true
        }
        MutexAcquire::Busy => {
            // 4s 总预算（Tauri 冷启动 1–3s 内服务端就绪，含并发首启竞态窗口）；
            // attempts 与 deadline 双重封顶，单次往返读超时不再叠出 14s 尾巴
            if send_open(
                &base,
                &inst,
                10,
                400,
                Instant::now() + Duration::from_secs(4),
            ) {
                return false;
            }
            become_instance_with(format!("{base}-n{}", std::process::id()), inst);
            true
        }
        MutexAcquire::Failed => {
            become_instance_with(format!("{base}-n{}", std::process::id()), inst);
            true
        }
    }
}

pub fn launch_minimized() -> bool {
    CLI_OPEN.get().is_some_and(|i| i.minimized)
}

/// 前端 cli_take_open：冷启动打开指令（消费即清除，防 dev StrictMode 双挂载重复
/// 应用）→ 热转发暂存（Mutex take 同为消费语义）。载荷与 cli-open 事件同形：
/// 热转发多带自增 `fid`，前端按 fid 与事件路去重
pub fn take_open_forward() -> Option<Value> {
    if !CLI_OPEN_TAKEN.swap(true, Ordering::SeqCst)
        && let Some(i) = CLI_OPEN.get()
    {
        return Some(json!({
            "goto": i.goto,
            "locate": i.locate,
            "select": i.select,
            "setSelection": i.set_selection,
            "paths": i.paths,
        }));
    }
    let Ok(mut m) = FORWARDED_OPEN.lock() else {
        return None;
    };
    m.take().map(|(_, v)| v)
}

/// 前端确认已应用 cli-open 事件载荷：按 fid 清除暂存，防就绪后的 cli_take_open
/// 拉取把同一指令再应用一遍（两路以 fid 去重的清除端）；QUICKER_ACK_WAITERS 有
/// 等待者（--quicker-fm call 的 openWait 通路）时同步放行，服务端据此回 opened/
/// selected
pub fn ack_open_forward(fid: u64) -> bool {
    let cleared = {
        let Ok(mut m) = FORWARDED_OPEN.lock() else {
            return false;
        };
        match m.as_ref() {
            Some((stashed, _)) if *stashed == fid => {
                *m = None;
                true
            }
            _ => false,
        }
    };
    if let Ok(mut m) = QUICKER_ACK_WAITERS.lock()
        && let Some(tx) = m.remove(&fid)
    {
        let _ = tx.send(());
    }
    cleared
}

/// openWait 应答等待表：fid → 前端确认信号（ack_open_forward 投递）
static QUICKER_ACK_WAITERS: LazyLock<Mutex<HashMap<u64, Sender<()>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 主窗口 HWND 十进制串（start_server 时机缓存：主窗销毁 = 整进程退出，无重建
/// 语义；--quicker-fm context 的目标归属校验用）
static OWN_WINDOW_HWND: OnceLock<String> = OnceLock::new();

// ── 管道 IO（阻塞句柄 + Peek 轮询超时；字节模式 + '\n' 分帧 JSON 行协议）──

/// 行帧上限 1 MiB：服务端防任意本地进程灌无限数据 OOM，客户端防假管道无限投喂
const PIPE_MAX_LINE: usize = 1024 * 1024;

enum PipeErr {
    /// 读侧超时（deadline 到仍未得到完整行）
    Timeout,
    /// 连接/协议层失败
    Other(String),
}

impl PipeErr {
    fn message(&self) -> String {
        match self {
            PipeErr::Timeout => "实例无响应（超时）".into(),
            PipeErr::Other(e) => e.clone(),
        }
    }
}

fn open_pipe(name: &str) -> Result<windows::Win32::Foundation::HANDLE, String> {
    use windows::Win32::Foundation::{
        ERROR_PIPE_BUSY, GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE,
    };
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_MODE, OPEN_EXISTING,
    };
    let w = wide(name);
    for _ in 0..4 {
        let h = unsafe {
            CreateFileW(
                windows::core::PCWSTR(w.as_ptr()),
                GENERIC_READ.0 | GENERIC_WRITE.0,
                FILE_SHARE_MODE(0),
                None,
                OPEN_EXISTING,
                FILE_FLAGS_AND_ATTRIBUTES(0),
                None,
            )
        };
        match h {
            Ok(hh) => {
                if hh == INVALID_HANDLE_VALUE {
                    return Err("CreateFileW 返回无效句柄".into());
                }
                return Ok(hh);
            }
            Err(e) if e.code() == windows::core::HRESULT(ERROR_PIPE_BUSY.0 as i32) => unsafe {
                let _ = windows::Win32::System::Pipes::WaitNamedPipeW(
                    windows::core::PCWSTR(w.as_ptr()),
                    500,
                );
            },
            Err(e) => return Err(format!("连接实例失败（{e}）")),
        }
    }
    Err("实例管道忙".into())
}

fn pipe_write(h: windows::Win32::Foundation::HANDLE, mut bytes: &[u8]) -> Result<(), String> {
    use windows::Win32::Storage::FileSystem::WriteFile;
    while !bytes.is_empty() {
        let mut written = 0u32;
        unsafe {
            WriteFile(h, Some(bytes), Some(&mut written), None)
                .map_err(|e| format!("管道写入失败（{e}）"))?;
        }
        if written == 0 {
            return Err("管道写入零字节".into());
        }
        bytes = &bytes[written as usize..];
    }
    Ok(())
}

/// 阻塞管道无 overlapped 句柄，读侧超时/上限只能轮询：PeekNamedPipe 探可用字节 →
/// 有则 ReadFile 立即返回；deadline 兜底防假管道挂死（§3.4「2 秒超时退出 2」契约）
fn pipe_read_line_deadline(
    h: windows::Win32::Foundation::HANDLE,
    deadline: Instant,
) -> Result<String, PipeErr> {
    use windows::Win32::Storage::FileSystem::ReadFile;
    use windows::Win32::System::Pipes::PeekNamedPipe;
    let mut buf = [0u8; 4096];
    let mut acc: Vec<u8> = Vec::new();
    loop {
        loop {
            if Instant::now() >= deadline {
                return Err(PipeErr::Timeout);
            }
            let mut avail = 0u32;
            match unsafe { PeekNamedPipe(h, None, 0, None, Some(&mut avail), None) } {
                Ok(()) if avail > 0 => break,
                Ok(()) => std::thread::sleep(Duration::from_millis(15)),
                Err(e) => return Err(PipeErr::Other(format!("管道读取失败（{e}）"))),
            }
        }
        let mut n = 0u32;
        unsafe {
            ReadFile(h, Some(&mut buf), Some(&mut n), None)
                .map_err(|e| PipeErr::Other(format!("管道读取失败（{e}）")))?;
        }
        if n == 0 {
            break;
        }
        acc.extend_from_slice(&buf[..n as usize]);
        if acc.len() > PIPE_MAX_LINE {
            return Err(PipeErr::Other("行数据超上限（1 MiB）".into()));
        }
        if let Some(pos) = acc.iter().position(|&b| b == b'\n') {
            let _ = acc.split_off(pos + 1);
            return String::from_utf8(acc)
                .map_err(|e| PipeErr::Other(format!("应答非 UTF-8（{e}）")));
        }
    }
    String::from_utf8(acc).map_err(|e| PipeErr::Other(format!("应答非 UTF-8（{e}）")))
}

fn roundtrip_deadline(pipe: &str, request: &Value, deadline: Instant) -> Result<Value, PipeErr> {
    let h = open_pipe(pipe).map_err(PipeErr::Other)?;
    let mut line = serde_json::to_string(request).map_err(|e| PipeErr::Other(e.to_string()))?;
    line.push('\n');
    if let Err(e) = pipe_write(h, line.as_bytes()) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(h);
        }
        return Err(PipeErr::Other(e));
    }
    let reply = pipe_read_line_deadline(h, deadline);
    unsafe {
        let _ = windows::Win32::Foundation::CloseHandle(h);
    }
    let text = reply?;
    serde_json::from_str(text.trim())
        .map_err(|e| PipeErr::Other(format!("实例应答解析失败（{e}）")))
}

// ── 客户端角色：打开类转发 / 查询回传 ──

/// 按预算送达 open 指令：单次往返读侧 1s 超时（防假管道挂死），应答 ok 即成功，
/// 并把服务端回执 pid 写回端点档案（自愈被 `--new` 覆盖 / pid 过期的端点）。
/// attempts 与 deadline 双封顶——attempts 次慢往返的叠加不超过总预算
fn send_open(
    pipe: &str,
    inst: &OpenInstruction,
    attempts: usize,
    delay_ms: u64,
    deadline: Instant,
) -> bool {
    let req = json!({
        "op": "open",
        "goto": inst.goto,
        "locate": inst.locate,
        "select": inst.select,
        "setSelection": inst.set_selection,
        "paths": inst.paths,
    });
    for _ in 0..attempts {
        if Instant::now() >= deadline {
            return false;
        }
        match roundtrip_deadline(
            pipe,
            &req,
            (Instant::now() + Duration::from_secs(1)).min(deadline),
        ) {
            Ok(v) if v.get("ok").and_then(Value::as_bool) == Some(true) => {
                if let Some(p) = v.get("pid").and_then(Value::as_u64) {
                    write_endpoint(pipe, p as u32);
                }
                return true;
            }
            _ => {
                if Instant::now() >= deadline {
                    return false;
                }
                std::thread::sleep(Duration::from_millis(delay_ms));
            }
        }
    }
    false
}

/// 打开类转发（§5）：读取端点档案 → 管道送达 → 应答 ok 即成功。端点不存在（首个
/// 实例）、pid 已死（crash 残留）或管道名不符本配置域命名规则（档案被改写）直接
/// false 不空转；实例可能在启动初始化中（端点已落盘、服务端未就绪），快速重试
/// 3 次 × 400ms，总预算 4s 封顶
pub fn forward_open(inst: &OpenInstruction) -> bool {
    let base = pipe_base_name();
    let Some(ep) = read_endpoint() else {
        return false;
    };
    if !endpoint_matches_base(&ep, &base) || !pid_alive(ep.pid) {
        return false;
    }
    send_open(
        &ep.pipe,
        inst,
        3,
        400,
        Instant::now() + Duration::from_secs(4),
    )
}

/// 查询客户端（§3.4）：无实例退出码 2 不拉起；总预算 2s（连接类失败在预算内快
/// 重试，读超时吃满预算即报——假管道无法挂死进程）
pub fn run_query_client(q: &QueryRequest) -> i32 {
    let base = pipe_base_name();
    let Some(ep) = read_endpoint() else {
        print_err_ln("X-Dir 未在运行（查询不自动拉起实例）");
        return 2;
    };
    if !endpoint_matches_base(&ep, &base) || !pid_alive(ep.pid) {
        print_err_ln("X-Dir 未在运行（查询不自动拉起实例）");
        return 2;
    }
    let req = json!({
        "op": "query",
        "selection": q.selection,
        "cwd": q.cwd,
        "recentFiles": q.recent_files,
        "recentFolders": q.recent_folders,
        "openDirs": q.open_dirs,
        "json": q.json,
    });
    let budget = Instant::now() + Duration::from_secs(2);
    // 连接类失败在预算内快重试，读超时吃满预算即报——假管道无法挂死进程
    let reply: Result<Value, String> = loop {
        match roundtrip_deadline(&ep.pipe, &req, budget) {
            Ok(v) => break Ok(v),
            // 读超时（实例内前端应答慢 / 假管道）：报超时不再重试
            Err(PipeErr::Timeout) => break Err(PipeErr::Timeout.message()),
            // 连接类失败：预算耗尽才放弃
            Err(e) if Instant::now() + Duration::from_millis(400) >= budget => {
                break Err(e.message());
            }
            Err(_) => std::thread::sleep(Duration::from_millis(400)),
        }
    };
    match reply {
        Ok(v) if v.get("ok").and_then(Value::as_bool) == Some(true) => {
            let data = v.get("data").cloned().unwrap_or(Value::Null);
            if q.json {
                match serde_json::to_string_pretty(&data) {
                    Ok(s) => print_out(&format!("{s}\n")),
                    Err(_) => return 2,
                }
            } else {
                if q.selection
                    && let Some(arr) = data.get("selection").and_then(Value::as_array)
                {
                    for p in arr {
                        print_out(&format!("{}\n", p.as_str().unwrap_or_default()));
                    }
                }
                if q.cwd {
                    print_out(&format!(
                        "{}\n",
                        data.get("cwd").and_then(Value::as_str).unwrap_or_default()
                    ));
                }
                // 最近文件/文件夹、全部窗格目录：数组逐行输出（§3.1）
                for (requested, key) in [
                    (q.recent_files.is_some(), "recentFiles"),
                    (q.recent_folders.is_some(), "recentFolders"),
                    (q.open_dirs, "openDirs"),
                ] {
                    if requested && let Some(arr) = data.get(key).and_then(Value::as_array) {
                        for p in arr {
                            print_out(&format!("{}\n", p.as_str().unwrap_or_default()));
                        }
                    }
                }
            }
            0
        }
        Ok(_) => {
            print_err_ln("实例应答失败");
            2
        }
        Err(e) => {
            print_err_ln(&e);
            2
        }
    }
}

// ── Quicker 接入协议通路（cli_quicker.rs 调用，协议 quicker.fileManager v1）──

/// context 读取错误：NotRunning = 实例不在（端点缺失/pid 已死）；TargetGone =
/// 目标窗口不属于本实例；Internal = 实例内读取失败/超时
pub enum QuickerErr {
    NotRunning,
    TargetGone,
    Internal(String),
}

/// 端点检查 + 档案（命名域校验 + pid 存活探测），不通过 = 实例不在
fn read_live_endpoint() -> Option<Endpoint> {
    let base = pipe_base_name();
    let ep = read_endpoint()?;
    (endpoint_matches_base(&ep, &base) && pid_alive(ep.pid)).then_some(ep)
}

/// --quicker-fm 只读查询共用通路（context / views）：端点检查 + 总预算 2s（与
/// 常规查询同口径）+ 应答映射
fn quicker_query(req: Value) -> Result<Value, QuickerErr> {
    let ep = read_live_endpoint().ok_or(QuickerErr::NotRunning)?;
    #[derive(Debug)]
    enum QueryFail {
        /// 读侧超时：实例在但前端应答慢/假管道
        Timeout,
        /// 连接类失败：端点档案残留（pid 存活探测宽松放行）而管道已不存在等
        Unreachable,
    }
    let budget = Instant::now() + Duration::from_secs(2);
    let reply: Result<Value, QueryFail> = loop {
        match roundtrip_deadline(&ep.pipe, &req, budget) {
            Ok(v) => break Ok(v),
            Err(PipeErr::Timeout) => break Err(QueryFail::Timeout),
            Err(_) if Instant::now() + Duration::from_millis(400) >= budget => {
                break Err(QueryFail::Unreachable);
            }
            Err(_) => std::thread::sleep(Duration::from_millis(400)),
        }
    };
    match reply {
        Ok(v) if v.get("ok").and_then(Value::as_bool) == Some(true) => {
            Ok(v.get("data").cloned().unwrap_or(Value::Null))
        }
        Ok(v) if v.get("code").and_then(Value::as_str) == Some("targetGone") => {
            Err(QuickerErr::TargetGone)
        }
        Ok(v) => Err(QuickerErr::Internal(
            v.get("error")
                .and_then(Value::as_str)
                .unwrap_or("实例应答失败")
                .to_string(),
        )),
        Err(QueryFail::Timeout) => Err(QuickerErr::Internal("实例内查询超时".into())),
        // 管道不可达 = 调用方视角实例不在（协议 §3 notRunning），不回 internalError
        Err(QueryFail::Unreachable) => Err(QuickerErr::NotRunning),
    }
}

/// --quicker-fm context：目标归属校验在服务端（窗口在那里），字段数据由前端
/// 组装回传
pub fn quicker_context(hwnd: &str, pid: u64, fields: &[String]) -> Result<Value, QuickerErr> {
    quicker_query(json!({
        "op": "quickerContext",
        "hwnd": hwnd,
        "pid": pid,
        "fields": fields,
    }))
}

/// --quicker-fm views（协议 §5 扩展）：枚举全部窗口×窗格。target 缺省 = 不限窗口；
/// 给定则服务端先做归属校验（不符 targetGone）。返回 data = {"items":[...]}
/// （服务端已给每项回填 hwnd/pid）
pub fn quicker_views(target: Option<(&str, u64)>) -> Result<Value, QuickerErr> {
    quicker_query(json!({
        "op": "quickerViews",
        "target": match target {
            Some((h, p)) => json!({ "hwnd": h, "pid": p }),
            None => Value::Null,
        },
    }))
}

/// --quicker-fm openFolder/reveal 转发（openWait：服务端等前端应用确认后应答）。
/// 返回值：Some(true) = 前端已应用（调用方回 opened/selected）；Some(false) =
/// 已送达但未确认（回 requested）；None = 实例不可达（未送达，调用方冷启动）。
/// 单次尝试不重发——重发有重复导航风险，回执丢失按 requested/未确认处理
pub fn quicker_open(inst: &OpenInstruction) -> Option<bool> {
    let ep = read_live_endpoint()?;
    let req = json!({
        "op": "openWait",
        "goto": inst.goto,
        "locate": inst.locate,
        "select": inst.select,
        "setSelection": inst.set_selection,
        "paths": inst.paths,
    });
    let h = open_pipe(&ep.pipe).ok()?;
    let mut line = serde_json::to_string(&req).ok()?;
    line.push('\n');
    // 写失败 = 指令大概率未送达（字节管道部分写入极罕见，残行会被服务端解析
    // 失败丢弃不动作），返回 None 走冷启动；写成功后的读失败 = 已送达未确认
    if pipe_write(h, line.as_bytes()).is_err() {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(h);
        }
        return None;
    }
    let read = pipe_read_line_deadline(h, Instant::now() + Duration::from_secs(3));
    unsafe {
        let _ = windows::Win32::Foundation::CloseHandle(h);
    }
    match read {
        Ok(text) => serde_json::from_str::<Value>(text.trim())
            .ok()
            .filter(|v| v.get("ok").and_then(Value::as_bool) == Some(true))
            .map(|v| v.get("acked").and_then(Value::as_bool) == Some(true))
            .or(Some(false)),
        Err(_) => Some(false),
    }
}

// ── 服务端角色：常驻管道监听（setup 内启动，独立线程阻塞 accept）──

/// 查询应答登记：管道线程挂 mpsc 等前端回传，命令 cli_query_reply 投递
static QUERY_WAITERS: LazyLock<Mutex<HashMap<String, Sender<Value>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 查询 id 序号：毫秒 + pid 在并发查询下可碰撞（HashMap 覆盖 sender → 应答串户），
/// 追加进程内原子序号保证唯一
static QUERY_SEQ: AtomicU64 = AtomicU64::new(0);

/// tauri 命令（commands/cli_cmds.rs 转发）：前端按 cli-query 事件的 id 回传结果
pub fn deliver_query_reply(id: &str, payload: Value) -> bool {
    let sender = QUERY_WAITERS.lock().ok().and_then(|mut m| m.remove(id));
    match sender {
        Some(tx) => tx.send(payload).is_ok(),
        None => false,
    }
}

fn activate_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// HANDLE 非 Send：跨线程交给客户端处理线程时用新包装声明可发送（管道句柄
/// 只在本模块创建/关闭，跨线程移动安全）
struct PipeHandle(windows::Win32::Foundation::HANDLE);
unsafe impl Send for PipeHandle {}

/// 服务端单客户端读空闲上限：连入却不发完整请求（连接囤积）时断开，防线程被
/// 无限占用（配合实例并发上限封顶资源消耗）
const SERVER_READ_DEADLINE: Duration = Duration::from_secs(5);

/// open 指令是否伴随导航/激活语义（§5 矩阵）：goto/locate/select/paths 任一非空
/// = 前置 + 打开；裸启动无参数转发（指令面全空）= 仅激活主窗口（§5 第 1 行，
/// 启动器类集成的最高频路径）；纯 --set-selection（当前文件夹内选中，唯一例外）
/// 不激活——后台脚本场景不抢焦点（§3.3 不导航不滚动定位）
fn open_should_activate(v: &Value) -> bool {
    if v.get("goto").is_some_and(|x| x.is_object())
        || ["locate", "select", "paths"].iter().any(|k| {
            v.get(*k)
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty())
        })
    {
        return true;
    }
    let pure_selection = v
        .get("setSelection")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty());
    !pure_selection
}

fn handle_client(pipe: PipeHandle, app: tauri::AppHandle, weak_acl: bool) {
    // 闭包按最小字段捕获会把裸 HANDLE 捕进去（非 Send），故以包装体入参在此解包
    let pipe = pipe.0;
    let line = match pipe_read_line_deadline(pipe, Instant::now() + SERVER_READ_DEADLINE) {
        Ok(l) => l,
        Err(_) => {
            finish_pipe(pipe);
            return;
        }
    };
    let reply = match serde_json::from_str::<Value>(line.trim()) {
        Ok(v) => match v.get("op").and_then(Value::as_str) {
            // 打开类：§5「仅激活」与「前置 + 打开」统一入口（open_should_activate）；
            // 先暂存后下发——前端监听未就绪时事件丢失，由 cli_take_open 拉取兜底，
            // 两路以 fid 去重（事件路径应用后 cli_open_ack 清除暂存）
            Some("open") => {
                stash_and_emit_open(&app, &v);
                json!({"ok": true, "pid": std::process::id()})
            }
            // Quicker openWait（--quicker-fm call 的 openFolder/reveal）：同一打开
            // 通路，额外等前端应用确认（cli_open_ack 放行，2s 超时兜底）——确认 =
            // acked:true（回执 opened/selected），超时/未确认 = acked:false（requested）
            Some("openWait") => {
                let fid = stash_and_emit_open(&app, &v);
                let (tx, rx): (Sender<()>, Receiver<()>) = std::sync::mpsc::channel();
                if let Ok(mut m) = QUICKER_ACK_WAITERS.lock() {
                    m.insert(fid, tx);
                }
                let acked = match rx.recv_timeout(Duration::from_secs(2)) {
                    Ok(()) => true,
                    Err(_) => {
                        // 超时清账：前端失联时残留的等待者不随调用次数累积
                        if let Ok(mut m) = QUICKER_ACK_WAITERS.lock() {
                            m.remove(&fid);
                        }
                        false
                    }
                };
                json!({"ok": true, "acked": acked, "pid": std::process::id()})
            }
            // 查询类：登记 mpsc → 事件下发前端 → 前端 cli_query_reply 回传 → 2s 超时兜底。
            // DACL 构建失败（weak_acl）= 默认 SD 向 Everyone/Anonymous 开放读，
            // 查询结果（选中项/目录/最近记录）不跨用户暴露——一律拒绝，打开类不受影响
            Some("query") | Some("quickerContext") | Some("quickerViews") if weak_acl => {
                json!({"ok": false, "error": "实例管道安全属性构建失败，查询被拒绝"})
            }
            Some("query") => {
                let id = new_query_id();
                wait_frontend(
                    &app,
                    &id,
                    json!({
                        "id": id,
                        "selection": v.get("selection").and_then(Value::as_bool).unwrap_or(false),
                        "cwd": v.get("cwd").and_then(Value::as_bool).unwrap_or(false),
                        "recentFiles": v.get("recentFiles"),
                        "recentFolders": v.get("recentFolders"),
                        "openDirs": v.get("openDirs").and_then(Value::as_bool).unwrap_or(false),
                        "json": v.get("json").and_then(Value::as_bool).unwrap_or(false),
                    }),
                )
            }
            // Quicker context（--quicker-fm call）：目标归属校验在实例侧——hwnd
            // 必须等于本进程主窗、pid 必须等于本进程（协议 §3；禁止改查其他窗口，
            // 不符即 targetGone 不回退到别的窗口），通过后同查询通路取焦点窗格
            // 活动标签的位置/选中项
            Some("quickerContext") => {
                let hwnd_in = v.get("hwnd").and_then(Value::as_str).unwrap_or("");
                let pid_in = v.get("pid").and_then(Value::as_u64).unwrap_or(0);
                let own = OWN_WINDOW_HWND.get().map(String::as_str).unwrap_or("");
                let pid_ok = pid_in > 0 && pid_in == std::process::id() as u64;
                if own.is_empty() || hwnd_in.is_empty() || hwnd_in != own || !pid_ok {
                    json!({"ok": false, "code": "targetGone"})
                } else {
                    let id = new_query_id();
                    wait_frontend(
                        &app,
                        &id,
                        json!({
                            "id": id,
                            "kind": "quicker-context",
                            "fields": v.get("fields").cloned().unwrap_or_else(|| json!([])),
                        }),
                    )
                }
            }
            // Quicker views（协议 §5 扩展）：枚举全部窗口×窗格。target 缺省 = 不限
            // 窗口；给定则同 context 口径做归属校验。每项 hwnd/pid 由实例侧统一
            // 回填（前端只出窗格级数据，窗口归属盖章不交给前端）
            Some("quickerViews") => {
                let own = OWN_WINDOW_HWND.get().map(String::as_str).unwrap_or("");
                let mismatch = match v.get("target").and_then(Value::as_object) {
                    Some(t) => {
                        let hwnd_in = t.get("hwnd").and_then(Value::as_str).unwrap_or("");
                        let pid_in = t.get("pid").and_then(Value::as_u64).unwrap_or(0);
                        let pid_ok = pid_in > 0 && pid_in == std::process::id() as u64;
                        own.is_empty() || hwnd_in.is_empty() || hwnd_in != own || !pid_ok
                    }
                    None => false,
                };
                if mismatch {
                    json!({"ok": false, "code": "targetGone"})
                } else if own.is_empty() {
                    // 主窗句柄缺失（销毁即整进程退出，理论不可达）：按「无窗口」回空数组
                    json!({"ok": true, "data": { "items": [] }})
                } else {
                    let id = new_query_id();
                    let mut reply =
                        wait_frontend(&app, &id, json!({ "id": id, "kind": "quicker-views" }));
                    if reply.get("ok").and_then(Value::as_bool) == Some(true)
                        && let Some(items) = reply
                            .get_mut("data")
                            .and_then(|d| d.get_mut("items"))
                            .and_then(Value::as_array_mut)
                    {
                        for it in items {
                            if let Some(obj) = it.as_object_mut() {
                                obj.insert("hwnd".into(), json!(own));
                                obj.insert("pid".into(), json!(std::process::id()));
                            }
                        }
                    }
                    reply
                }
            }
            _ => json!({"ok": false, "error": "未知操作"}),
        },
        Err(e) => json!({"ok": false, "error": format!("请求解析失败（{e}）")}),
    };
    let mut text = serde_json::to_string(&reply).unwrap_or_else(|_| r#"{"ok":false}"#.into());
    text.push('\n');
    let _ = pipe_write(pipe, text.as_bytes());
    finish_pipe(pipe);
}

/// 查询类共用：登记等待表 → cli-query 事件下发前端 → 2s 超时兜底（超时清账）
fn wait_frontend(app: &tauri::AppHandle, id: &str, payload: Value) -> Value {
    let (tx, rx): (Sender<Value>, Receiver<Value>) = std::sync::mpsc::channel();
    QUERY_WAITERS
        .lock()
        .ok()
        .and_then(|mut m| m.insert(id.to_string(), tx));
    let _ = app.emit_to("main", "cli-query", payload);
    match rx.recv_timeout(Duration::from_secs(2)) {
        Ok(data) => json!({ "ok": true, "data": data }),
        Err(_) => {
            // 超时清账：前端失联时残留的 sender 不随查询次数累积
            if let Ok(mut m) = QUERY_WAITERS.lock() {
                m.remove(id);
            }
            json!({ "ok": false, "error": "实例内查询超时" })
        }
    }
}

/// 打开指令暂存 + cli-open 事件下发（open / openWait 共用）：返回自增 fid。
/// open 原直通回执不带 fid（历史载荷形态不变），openWait 的应答靠等待表关联
fn stash_and_emit_open(app: &tauri::AppHandle, v: &Value) -> u64 {
    if open_should_activate(v) {
        activate_main_window(app);
    }
    let fid = FORWARD_SEQ.fetch_add(1, Ordering::Relaxed);
    let payload = json!({
        "fid": fid,
        "goto": v.get("goto"),
        "locate": v.get("locate"),
        "select": v.get("select"),
        "setSelection": v.get("setSelection"),
        "paths": v.get("paths"),
    });
    if let Ok(mut m) = FORWARDED_OPEN.lock() {
        *m = Some((fid, payload.clone()));
    }
    let _ = app.emit_to("main", "cli-open", payload);
    fid
}

/// 查询 id：毫秒 + pid + 进程内原子序号（并发查询防 HashMap 覆盖串户）
fn new_query_id() -> String {
    format!(
        "q{}-{}-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0),
        std::process::id(),
        QUERY_SEQ.fetch_add(1, Ordering::Relaxed),
    )
}

fn finish_pipe(pipe: windows::Win32::Foundation::HANDLE) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::FileSystem::FlushFileBuffers;
    use windows::Win32::System::Pipes::DisconnectNamedPipe;
    unsafe {
        let _ = FlushFileBuffers(pipe);
        let _ = DisconnectNamedPipe(pipe);
        let _ = CloseHandle(pipe);
    }
}

/// 实例并发上限：每客户端一线程，封顶连接囤积的资源消耗（CLI 场景远用不满）
const PIPE_MAX_INSTANCES: u32 = 64;

/// 管道安全属性：DACL 仅授当前用户 GENERIC_ALL（§8.2「管道 ACL 限定当前用户」
/// 落地）——NULL 安全描述符的默认 DACL 向 Everyone/Anonymous 开放读写（微软文档
/// 口径），跨用户可读取查询结果、驱动 GUI、抢注管道名。Box 承载 SD/ACL/SID 保证
/// 地址稳定（sa.lpSecurityDescriptor 与 SD 内 DACL 指针指向 Box 内容，结构体移动
/// 不失效）。构建失败回落 None：查询类一律拒绝（弱 ACL 不服务数据查询），打开类
/// 照常——单实例功能由互斥量兜底
#[allow(dead_code)] // sd/acl_buf/sid_buf 仅作指针锚保活，地址被 SD/SA 内部引用
struct PipeSecurity {
    sa: SECURITY_ATTRIBUTES,
    sd: Box<SECURITY_DESCRIPTOR>,
    acl_buf: Box<[u32]>,
    sid_buf: Box<[u32]>,
}

fn user_only_pipe_security() -> Option<PipeSecurity> {
    use windows::Win32::Foundation::{CloseHandle, GENERIC_ALL, HANDLE};
    use windows::Win32::Security::{
        ACCESS_ALLOWED_ACE, ACL, ACL_REVISION, AddAccessAllowedAce, CopySid, GetLengthSid,
        GetTokenInformation, InitializeAcl, InitializeSecurityDescriptor, PSECURITY_DESCRIPTOR,
        PSID, SECURITY_ATTRIBUTES, SECURITY_DESCRIPTOR, SetSecurityDescriptorDacl, TOKEN_QUERY,
        TOKEN_USER, TokenUser,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    // winnt.h 宏常量（crate 未导出）
    const SECURITY_DESCRIPTOR_REVISION: u32 = 1;
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return None;
        }
        // 一次探长度（预期 ERROR_INSUFFICIENT_BUFFER），二次取 TokenUser
        let mut needed = 0u32;
        let _ = GetTokenInformation(token, TokenUser, None, 0, &mut needed);
        let mut token_buf = vec![0u8; needed.max(1) as usize];
        let ok = GetTokenInformation(
            token,
            TokenUser,
            Some(token_buf.as_mut_ptr().cast()),
            needed,
            &mut needed,
        )
        .is_ok();
        let _ = CloseHandle(token);
        if !ok {
            return None;
        }
        let user = &*(token_buf.as_ptr() as *const TOKEN_USER);
        let sid_len = GetLengthSid(user.User.Sid) as usize;
        if sid_len == 0 {
            return None;
        }
        // u32 缓冲保证 SID/ACL 结构所需 4 字节对齐
        let mut sid_buf: Box<[u32]> = vec![0u32; sid_len.div_ceil(4) + 4].into_boxed_slice();
        if CopySid(
            sid_len as u32,
            PSID(sid_buf.as_mut_ptr().cast()),
            user.User.Sid,
        )
        .is_err()
        {
            return None;
        }
        // ACL = 头 + 单条 ACCESS_ALLOWED_ACE（SidStart 占位 4 字节从 SID 长度中扣回）
        let ace_size = std::mem::size_of::<ACCESS_ALLOWED_ACE>() + sid_len - 4;
        let acl_size = std::mem::size_of::<ACL>() + ace_size;
        let mut acl_buf: Box<[u32]> = vec![0u32; acl_size.div_ceil(4) + 4].into_boxed_slice();
        let acl = acl_buf.as_mut_ptr().cast::<ACL>();
        if InitializeAcl(acl, acl_size as u32, ACL_REVISION).is_err()
            || AddAccessAllowedAce(
                acl,
                ACL_REVISION,
                GENERIC_ALL.0,
                PSID(sid_buf.as_mut_ptr().cast()),
            )
            .is_err()
        {
            return None;
        }
        let mut sd = Box::new(SECURITY_DESCRIPTOR::default());
        let sd_ptr =
            PSECURITY_DESCRIPTOR(sd.as_mut() as *mut SECURITY_DESCRIPTOR as *mut core::ffi::c_void);
        if InitializeSecurityDescriptor(sd_ptr, SECURITY_DESCRIPTOR_REVISION).is_err()
            || SetSecurityDescriptorDacl(sd_ptr, true, Some(acl), false).is_err()
        {
            return None;
        }
        Some(PipeSecurity {
            sa: SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: sd.as_mut() as *mut SECURITY_DESCRIPTOR
                    as *mut core::ffi::c_void,
                bInheritHandle: false.into(),
            },
            sd,
            acl_buf,
            sid_buf,
        })
    }
}

fn pipe_server_loop(app: tauri::AppHandle) {
    use windows::Win32::Foundation::{
        ERROR_INVALID_PARAMETER, ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE,
    };
    use windows::Win32::Security::SECURITY_ATTRIBUTES;
    use windows::Win32::Storage::FileSystem::{FILE_FLAGS_AND_ATTRIBUTES, PIPE_ACCESS_DUPLEX};
    use windows::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS,
        PIPE_TYPE_BYTE, PIPE_WAIT,
    };
    let security = user_only_pipe_security();
    let weak_acl = security.is_none();
    let base = PIPE_NAME.lock().ok().map(|g| g.clone()).unwrap_or_default();
    let mut name = base.clone();
    // PIPE_REJECT_REMOTE_CLIENTS 实际属于 dwOpenMode（windows-rs 类型口径归
    // NAMED_PIPE_MODE），拒绝远程主机的管道连接
    // 2026-12-09 实机排查（用户 v0.6.0 装⟶查询恒报「未在运行」）：个别机器上凡带
    // 此标志的 CreateNamedPipeW 恒报 ERROR_INVALID_PARAMETER（过滤驱动对建管参数
    // 校验过严，0xB 失败 0x3 正常；独立进程树复现，非代码缺陷）→ 端点永不落盘。
    // 首次因本标志失败即一次性去标志重试：远程拒绝由用户 DACL 兜底（远程会话
    // 拿不到本用户 SID），打开/查询功能恢复
    let mut reject_remote = true;
    // 端点档案落盘时机 = 首个管道句柄创建成功（监听就绪）：客户端按端点/预期名
    // 发现实例，永不会连上未就绪的管道名
    let mut listening = false;
    // base 建管连续失败（同会话进程预占可预测的 base 名等）：永久改 pid 后缀唯一
    // 名——客户端按端点发现最终名，绝不到达 base 上的陌生管道
    let mut base_failures = 0u32;
    loop {
        let open_mode = if reject_remote {
            FILE_FLAGS_AND_ATTRIBUTES(PIPE_ACCESS_DUPLEX.0 | PIPE_REJECT_REMOTE_CLIENTS.0)
        } else {
            FILE_FLAGS_AND_ATTRIBUTES(PIPE_ACCESS_DUPLEX.0)
        };
        // 返回 HANDLE 本体（非 Result），INVALID_HANDLE_VALUE = 失败
        let h = unsafe {
            CreateNamedPipeW(
                windows::core::PCWSTR(wide(&name).as_ptr()),
                open_mode,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                PIPE_MAX_INSTANCES,
                4096,
                4096,
                0,
                security
                    .as_ref()
                    .map(|s| &s.sa as *const SECURITY_ATTRIBUTES),
            )
        };
        if h == INVALID_HANDLE_VALUE {
            // 标志被机器拦截：一次性降级，不计入建名失败（降级后走原有建名路径）
            if reject_remote
                && std::io::Error::last_os_error().raw_os_error()
                    == Some(ERROR_INVALID_PARAMETER.0 as i32)
            {
                reject_remote = false;
                log::warn!(
                    "CLI 管道：PIPE_REJECT_REMOTE_CLIENTS 被本机拦截（err 87），已去标志重建（远程拒绝由用户 DACL 兜底）"
                );
                continue;
            }
            if !listening && name == base && base_failures < 2 {
                base_failures += 1;
                std::thread::sleep(Duration::from_millis(800));
                continue;
            }
            if !listening && name == base {
                name = format!(
                    "{base}-n{}{}",
                    std::process::id(),
                    SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.subsec_millis())
                        .unwrap_or(0)
                );
                if let Ok(mut g) = PIPE_NAME.lock() {
                    *g = name.clone();
                }
                continue;
            }
            // 已在监听（accept 循环补位句柄失败）或唯一名失败：退避重试
            std::thread::sleep(Duration::from_secs(2));
            continue;
        }
        if !listening {
            listening = true;
            write_endpoint(&name, std::process::id());
        }
        // 客户端在 Create 与 Connect 窗口期已连入时 Connect 报 ERROR_PIPE_CONNECTED，视为已连
        if let Err(e) = unsafe { ConnectNamedPipe(h, None) }
            && e.code() != windows::core::HRESULT(ERROR_PIPE_CONNECTED.0 as i32)
        {
            finish_pipe(h);
            continue;
        }
        let worker = app.clone();
        let weak = weak_acl;
        let pipe = PipeHandle(h);
        std::thread::spawn(move || handle_client(pipe, worker, weak));
    }
}

/// setup 内启动（每进程一次）：实例常驻监听，承载转发与查询（§8.2）。
/// 顺手缓存主窗 HWND 十进制串（--quicker-fm context 目标归属校验用；winstate
/// 先行 show，此刻窗口必已存在）
pub fn start_server(app: tauri::AppHandle) {
    if SERVER_STARTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    if let Some(w) = app.get_webview_window("main")
        && let Ok(h) = w.hwnd()
    {
        let _ = OWN_WINDOW_HWND.set(format!("{}", h.0 as usize));
    }
    std::thread::spawn(move || pipe_server_loop(app));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fnv1a64_is_stable() {
        // FNV-1a 公开测试向量："foobar" = 0x85944171f73967e8
        assert_eq!(fnv1a64(b"foobar"), 0x8594_4171_f739_67e8);
        // 不同配置根 → 不同管道名（多配置域隔离前提）
        let a = format!(r"\\.\pipe\x-dir-{:016x}", fnv1a64(b"C:\\cfg-a"));
        let b = format!(r"\\.\pipe\x-dir-{:016x}", fnv1a64(b"C:\\cfg-b"));
        assert_ne!(a, b);
    }

    #[test]
    fn pipe_name_derives_from_config_root() {
        assert!(pipe_base_name().starts_with(r"\\.\pipe\x-dir-"));
    }

    #[test]
    fn activation_matrix_matches_doc_s5() {
        // 裸启动转发（指令面全空）= 仅激活主窗口（§5 矩阵第 1 行）
        let bare = json!({"op":"open","goto":null,"locate":null,"select":null,"setSelection":null,"paths":[]});
        assert!(open_should_activate(&bare));
        // 各导航指令面 → 前置 + 打开
        let with_goto = json!({"op":"open","goto":{"path":"C:\\a","isDir":true,"missing":false}});
        assert!(open_should_activate(&with_goto));
        let with_paths =
            json!({"op":"open","paths":[{"path":"C:\\a","isDir":true,"missing":false}]});
        assert!(open_should_activate(&with_paths));
        let with_locate =
            json!({"op":"open","locate":[{"path":"C:\\a","isDir":false,"missing":false}]});
        assert!(open_should_activate(&with_locate));
        // 纯 --set-selection（非空）不激活（§3.3 后台脚本不抢焦点）
        let pure_sel =
            json!({"op":"open","setSelection":[{"path":"a.jpg","isDir":false,"missing":false}]});
        assert!(!open_should_activate(&pure_sel));
        // 空 setSelection（无任何指令）仍按裸启动激活
        let empty_sel = json!({"op":"open","setSelection":[]});
        assert!(open_should_activate(&empty_sel));
    }

    #[test]
    fn endpoint_name_must_match_domain_naming() {
        let base = r"\\.\pipe\x-dir-0123456789abcdef";
        let ok = |pipe: &str| {
            endpoint_matches_base(
                &Endpoint {
                    v: 1,
                    pid: 1,
                    pipe: pipe.to_string(),
                },
                base,
            )
        };
        assert!(ok(base));
        assert!(ok(&format!("{base}-n4242")));
        // 陌生管道名（他用户改写端点引导转发/查询）一律不认
        assert!(!ok(r"\\.\pipe\evil"));
        assert!(!ok(&format!("{base}-nx"))); // -n 后无 pid 数字段，非本域命名
        assert!(!ok(&format!("{base}-other")));
    }
}
