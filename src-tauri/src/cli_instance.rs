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

fn write_endpoint(pipe: &str, pid: u32) {
    let ep = Endpoint {
        v: 1,
        pid,
        pipe: pipe.to_string(),
    };
    if let Ok(text) = serde_json::to_string(&ep) {
        let _ = std::fs::write(endpoint_path(), text);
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

// ── 实例声明：互斥量（--new 绕行）+ 端点写入 + 冷启动指令暂存 ──

static CLI_OPEN: OnceLock<OpenInstruction> = OnceLock::new();
static PIPE_NAME: OnceLock<String> = OnceLock::new();
/// 互斥量原始句柄（HANDLE 非 Send/Sync，存 isize 持有至进程退出，防释放）
static INSTANCE_MUTEX: OnceLock<isize> = OnceLock::new();
static SERVER_STARTED: AtomicBool = AtomicBool::new(false);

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

/// 锁定管道名并就位：写端点档案 + 暂存冷启动指令
fn become_instance_with(name: String, inst: OpenInstruction) {
    let _ = PIPE_NAME.set(name.clone());
    write_endpoint(&name, std::process::id());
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
            // 4s 预算（Tauri 冷启动 1–3s 内服务端就绪，含并发首启竞态窗口）
            if send_open(&base, &inst, 10, 400) {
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

/// 前端 cli_take_open：冷启动打开指令（实例本进程带参启动时暂存于此）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenForward {
    pub goto: Option<crate::cli::CliTarget>,
    pub locate: Option<Vec<crate::cli::CliTarget>>,
    pub select: Option<Vec<crate::cli::CliTarget>>,
    pub set_selection: Option<Vec<crate::cli::CliTarget>>,
    pub paths: Vec<crate::cli::CliTarget>,
}

pub fn take_open_forward() -> Option<OpenForward> {
    CLI_OPEN.get().map(|i| OpenForward {
        goto: i.goto.clone(),
        locate: i.locate.clone(),
        select: i.select.clone(),
        set_selection: i.set_selection.clone(),
        paths: i.paths.clone(),
    })
}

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
/// 并把服务端回执 pid 写回端点档案（自愈被 `--new` 覆盖 / pid 过期的端点）
fn send_open(pipe: &str, inst: &OpenInstruction, attempts: usize, delay_ms: u64) -> bool {
    let req = json!({
        "op": "open",
        "goto": inst.goto,
        "locate": inst.locate,
        "select": inst.select,
        "setSelection": inst.set_selection,
        "paths": inst.paths,
    });
    for _ in 0..attempts {
        match roundtrip_deadline(pipe, &req, Instant::now() + Duration::from_secs(1)) {
            Ok(v) if v.get("ok").and_then(Value::as_bool) == Some(true) => {
                if let Some(p) = v.get("pid").and_then(Value::as_u64) {
                    write_endpoint(pipe, p as u32);
                }
                return true;
            }
            _ => std::thread::sleep(Duration::from_millis(delay_ms)),
        }
    }
    false
}

/// 打开类转发（§5）：读取端点档案 → 管道送达 → 应答 ok 即成功。端点不存在（首个
/// 实例）或端点 pid 已死（crash 残留档案）直接 false 不空转；实例可能在启动初始
/// 化中（端点已落盘、服务端未就绪），快速重试 3 次 × 400ms
pub fn forward_open(inst: &OpenInstruction) -> bool {
    let Some(ep) = read_endpoint() else {
        return false;
    };
    if !pid_alive(ep.pid) {
        return false;
    }
    send_open(&ep.pipe, inst, 3, 400)
}

/// 查询客户端（§3.4）：无实例退出码 2 不拉起；总预算 2s（连接类失败在预算内快
/// 重试，读超时吃满预算即报——假管道无法挂死进程）
pub fn run_query_client(q: &QueryRequest) -> i32 {
    let Some(ep) = read_endpoint() else {
        print_err_ln("X-Dir 未在运行（查询不自动拉起实例）");
        return 2;
    };
    if !pid_alive(ep.pid) {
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
    let reply: Option<Result<Value, String>> = loop {
        match roundtrip_deadline(&ep.pipe, &req, budget) {
            Ok(v) => break Some(Ok(v)),
            // 读超时（实例内前端应答慢 / 假管道）：报超时不再重试
            Err(PipeErr::Timeout) => break Some(Err(PipeErr::Timeout.message())),
            // 连接类失败：预算耗尽才放弃
            Err(e) if Instant::now() + Duration::from_millis(400) >= budget => {
                break Some(Err(e.message()));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(400)),
        }
    };
    match reply {
        Some(Ok(v)) if v.get("ok").and_then(Value::as_bool) == Some(true) => {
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
        Some(Ok(_)) => {
            print_err_ln("实例应答失败");
            2
        }
        Some(Err(e)) => {
            print_err_ln(&e);
            2
        }
        None => {
            print_err_ln("实例无响应（超时）");
            2
        }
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

fn handle_client(pipe: PipeHandle, app: tauri::AppHandle) {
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
            // 打开类：会改变窗口内容的指令先激活主窗（§5「仅激活」与「前置 + 打开」
            // 统一入口）；纯 --set-selection（当前文件夹内选中）不激活——后台脚本
            // 场景不抢焦点（§3.3 不导航不滚动定位）
            Some("open") => {
                let navigates = v.get("goto").is_some_and(|x| x.is_object())
                    || ["locate", "select", "paths"].iter().any(|k| {
                        v.get(*k)
                            .and_then(Value::as_array)
                            .is_some_and(|a| !a.is_empty())
                    });
                if navigates {
                    activate_main_window(&app);
                }
                let payload = json!({
                    "goto": v.get("goto"),
                    "locate": v.get("locate"),
                    "select": v.get("select"),
                    "setSelection": v.get("setSelection"),
                    "paths": v.get("paths"),
                });
                let _ = app.emit_to("main", "cli-open", payload);
                json!({"ok": true, "pid": std::process::id()})
            }
            // 查询类：登记 mpsc → 事件下发前端 → 前端 cli_query_reply 回传 → 2s 超时兜底
            Some("query") => {
                let id = format!(
                    "q{}-{}-{}",
                    SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0),
                    std::process::id(),
                    QUERY_SEQ.fetch_add(1, Ordering::Relaxed),
                );
                let (tx, rx): (Sender<Value>, Receiver<Value>) = std::sync::mpsc::channel();
                QUERY_WAITERS
                    .lock()
                    .ok()
                    .and_then(|mut m| m.insert(id.clone(), tx));
                let _ = app.emit_to(
                    "main",
                    "cli-query",
                    json!({
                        "id": id,
                        "selection": v.get("selection").and_then(Value::as_bool).unwrap_or(false),
                        "cwd": v.get("cwd").and_then(Value::as_bool).unwrap_or(false),
                        "recentFiles": v.get("recentFiles"),
                        "recentFolders": v.get("recentFolders"),
                        "openDirs": v.get("openDirs").and_then(Value::as_bool).unwrap_or(false),
                        "json": v.get("json").and_then(Value::as_bool).unwrap_or(false),
                    }),
                );
                match rx.recv_timeout(Duration::from_secs(2)) {
                    Ok(data) => json!({"ok": true, "data": data}),
                    Err(_) => json!({"ok": false, "error": "实例内查询超时"}),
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
/// 不失效）。构建失败回落 None（默认 SD，不阻断单实例功能）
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
    use windows::Win32::Foundation::{ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE};
    use windows::Win32::Security::SECURITY_ATTRIBUTES;
    use windows::Win32::Storage::FileSystem::{FILE_FLAGS_AND_ATTRIBUTES, PIPE_ACCESS_DUPLEX};
    use windows::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS,
        PIPE_TYPE_BYTE, PIPE_WAIT,
    };
    let name = wide(&PIPE_NAME.get().cloned().unwrap_or_default());
    let security = user_only_pipe_security();
    // PIPE_REJECT_REMOTE_CLIENTS 实际属于 dwOpenMode（windows-rs 类型口径归
    // NAMED_PIPE_MODE），拒绝远程主机的管道连接
    let open_mode = FILE_FLAGS_AND_ATTRIBUTES(PIPE_ACCESS_DUPLEX.0 | PIPE_REJECT_REMOTE_CLIENTS.0);
    loop {
        // 返回 HANDLE 本体（非 Result），INVALID_HANDLE_VALUE = 失败
        let h = unsafe {
            CreateNamedPipeW(
                windows::core::PCWSTR(name.as_ptr()),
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
            // 建实例失败（极少）：退避重试，保住后续客户端可发现实例
            std::thread::sleep(Duration::from_secs(2));
            continue;
        }
        // 客户端在 Create 与 Connect 窗口期已连入时 Connect 报 ERROR_PIPE_CONNECTED，视为已连
        if let Err(e) = unsafe { ConnectNamedPipe(h, None) }
            && e.code() != windows::core::HRESULT(ERROR_PIPE_CONNECTED.0 as i32)
        {
            finish_pipe(h);
            continue;
        }
        let worker = app.clone();
        let pipe = PipeHandle(h);
        std::thread::spawn(move || handle_client(pipe, worker));
    }
}

/// setup 内启动（每进程一次）：实例常驻监听，承载转发与查询（§8.2）
pub fn start_server(app: tauri::AppHandle) {
    if SERVER_STARTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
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
}
