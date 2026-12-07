//! CLI 实例层（docs/cli-interface.md §5/§8.2/§8.3）：自实现单实例「命名互斥量 +
//! 命名管道」，打开类转发已运行实例、查询类经管道拉取实例状态后 stdout 回传。
//! 管道/互斥量名按配置根哈希隔离——多份 --config 配置互为独立单实例域，转发
//! 天然路由到对应实例（§3.5 多配置口径）。全部走阻塞 IO + 独立线程，不引新依赖
//! （windows crate 现有树内，仅启用 Win32_System_Pipes feature）。

use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::Write;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

use crate::cli::{OpenInstruction, QueryRequest};
use crate::config::config_root;

// ── stdout/stderr（§8.3 GUI 子系统）：先看继承句柄（Git Bash 等管道场景可用），
// 无效再 AttachConsole 挂父控制台（cmd/PowerShell/Windows Terminal）；完全脱离
// 控制台启动（双击/开机自启）写入静默失败，语义由退出码承载 ──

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

pub fn print_out(s: &str) {
    ensure_console();
    let mut out = std::io::stdout();
    let _ = out.write_all(s.as_bytes());
    let _ = out.flush();
}

pub fn print_err_ln(s: &str) {
    ensure_console();
    let mut err = std::io::stderr();
    let _ = writeln!(err, "{s}");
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

fn write_endpoint(pipe: &str) {
    let ep = Endpoint {
        v: 1,
        pid: std::process::id(),
        pipe: pipe.to_string(),
    };
    if let Ok(text) = serde_json::to_string(&ep) {
        let _ = std::fs::write(endpoint_path(), text);
    }
}

// ── 实例声明：互斥量（--new 绕行）+ 端点写入 + 冷启动指令暂存 ──

static CLI_OPEN: OnceLock<OpenInstruction> = OnceLock::new();
static PIPE_NAME: OnceLock<String> = OnceLock::new();
/// 互斥量原始句柄（HANDLE 非 Send/Sync，存 isize 持有至进程退出，防释放）
static INSTANCE_MUTEX: OnceLock<isize> = OnceLock::new();
static SERVER_STARTED: AtomicBool = AtomicBool::new(false);

/// 命名互斥量：拿到所有权 = 本进程是该配置根的实例；WAIT_TIMEOUT = 已有实例
/// （调用方此时应已先试过转发）。前任实例崩溃留下的互斥量以 WAIT_ABANDONED
/// 归还所有权，照常接管
fn acquire_mutex(name: &str) -> bool {
    use windows::Win32::Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{CreateMutexW, WaitForSingleObject};
    let w = wide(name);
    let handle = unsafe { CreateMutexW(None, false, windows::core::PCWSTR(w.as_ptr())) };
    let Ok(h) = handle else { return false };
    let _ = INSTANCE_MUTEX.set(h.0 as isize); // 持有至进程退出，释放语义由进程终止兜底
    let wait = unsafe { WaitForSingleObject(h, 1500) };
    wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED
}

/// 本进程成为实例（lib.rs 打开类分支转发失败后调用）：`--new` 绕行互斥量并用
/// 独立管道名，成为后续转发的目标（§5）；互斥量抢锁超时（并发启动竞态）降级
/// 为带 pid 后缀的管道名照常建实例
pub fn become_instance(inst: OpenInstruction) {
    let base = pipe_base_name();
    let name = if inst.new_instance {
        format!(
            "{base}-n{}{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.subsec_millis())
                .unwrap_or(0)
        )
    } else if acquire_mutex(&format!(r"Local\{}", base.trim_start_matches(r"\\.\pipe\"))) {
        base
    } else {
        format!("{base}-n{}", std::process::id())
    };
    let _ = PIPE_NAME.set(name.clone());
    write_endpoint(&name);
    let _ = CLI_OPEN.set(inst);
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

// ── 管道 IO（阻塞；字节模式 + '\n' 分帧 JSON 行协议）──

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

fn pipe_read_line(h: windows::Win32::Foundation::HANDLE) -> Result<String, String> {
    use windows::Win32::Storage::FileSystem::ReadFile;
    let mut buf = [0u8; 4096];
    let mut acc: Vec<u8> = Vec::new();
    loop {
        let mut n = 0u32;
        unsafe {
            ReadFile(h, Some(&mut buf), Some(&mut n), None)
                .map_err(|e| format!("管道读取失败（{e}）"))?;
        }
        if n == 0 {
            break;
        }
        acc.extend_from_slice(&buf[..n as usize]);
        if let Some(pos) = acc.iter().position(|&b| b == b'\n') {
            let rest = acc.split_off(pos + 1);
            let _ = rest;
            return String::from_utf8(acc).map_err(|e| format!("应答非 UTF-8（{e}）"));
        }
    }
    String::from_utf8(acc).map_err(|e| format!("应答非 UTF-8（{e}）"))
}

fn roundtrip(pipe: &str, request: &Value) -> Result<Value, String> {
    let h = open_pipe(pipe)?;
    let mut line = serde_json::to_string(request).map_err(|e| e.to_string())?;
    line.push('\n');
    let send = pipe_write(h, line.as_bytes());
    if let Err(e) = send {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(h);
        }
        return Err(e);
    }
    let reply = pipe_read_line(h);
    unsafe {
        let _ = windows::Win32::Foundation::CloseHandle(h);
    }
    let text = reply?;
    serde_json::from_str(text.trim()).map_err(|e| format!("实例应答解析失败（{e}）"))
}

// ── 客户端角色：打开类转发 / 查询回传 ──

/// 打开类转发（§5）：读取端点档案 → 管道送达 → 应答 ok 即成功。实例可能在
/// 启动初始化中，快速重试 3 次 × 400ms；端点文件不存在（首个实例）直接 false
pub fn forward_open(inst: &OpenInstruction) -> bool {
    let Some(ep) = read_endpoint() else {
        return false;
    };
    let req = json!({
        "op": "open",
        "goto": inst.goto,
        "locate": inst.locate,
        "select": inst.select,
        "setSelection": inst.set_selection,
        "paths": inst.paths,
    });
    for _ in 0..3 {
        match roundtrip(&ep.pipe, &req) {
            Ok(v) if v.get("ok").and_then(Value::as_bool) == Some(true) => return true,
            _ => std::thread::sleep(Duration::from_millis(400)),
        }
    }
    false
}

/// 查询客户端（§3.4）：无实例退出码 2 不拉起；实例应答超时同 2
pub fn run_query_client(q: &QueryRequest) -> i32 {
    let Some(ep) = read_endpoint() else {
        print_err_ln("X-Dir 未在运行（查询不自动拉起实例）");
        return 2;
    };
    let req = json!({
        "op": "query",
        "selection": q.selection,
        "cwd": q.cwd,
        "recentFiles": q.recent_files,
        "recentFolders": q.recent_folders,
        "openDirs": q.open_dirs,
        "json": q.json,
    });
    let mut reply: Option<Result<Value, String>> = None;
    for _ in 0..2 {
        match roundtrip(&ep.pipe, &req) {
            Ok(v) => {
                reply = Some(Ok(v));
                break;
            }
            Err(e) => reply = Some(Err(e)),
        }
        std::thread::sleep(Duration::from_millis(400));
    }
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

fn handle_client(pipe: PipeHandle, app: tauri::AppHandle) {
    // 闭包按最小字段捕获会把裸 HANDLE 捕进去（非 Send），故以包装体入参在此解包
    let pipe = pipe.0;
    let line = match pipe_read_line(pipe) {
        Ok(l) => l,
        Err(_) => {
            finish_pipe(pipe);
            return;
        }
    };
    let reply = match serde_json::from_str::<Value>(line.trim()) {
        Ok(v) => match v.get("op").and_then(Value::as_str) {
            // 打开类：激活主窗（§5「仅激活」与「前置 + 打开」统一入口）后下发前端
            Some("open") => {
                activate_main_window(&app);
                let payload = json!({
                    "goto": v.get("goto"),
                    "locate": v.get("locate"),
                    "select": v.get("select"),
                    "setSelection": v.get("setSelection"),
                    "paths": v.get("paths"),
                });
                let _ = app.emit_to("main", "cli-open", payload);
                json!({"ok": true})
            }
            // 查询类：登记 mpsc → 事件下发前端 → 前端 cli_query_reply 回传 → 2s 超时兜底
            Some("query") => {
                let id = format!(
                    "q{}-{}",
                    SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0),
                    std::process::id()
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

fn pipe_server_loop(app: tauri::AppHandle) {
    use windows::Win32::Foundation::{ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE};
    use windows::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
    use windows::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE,
        PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
    };
    let name = wide(&PIPE_NAME.get().cloned().unwrap_or_default());
    loop {
        // 返回 HANDLE 本体（非 Result），INVALID_HANDLE_VALUE = 失败
        let h = unsafe {
            CreateNamedPipeW(
                windows::core::PCWSTR(name.as_ptr()),
                PIPE_ACCESS_DUPLEX,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                PIPE_UNLIMITED_INSTANCES,
                4096,
                4096,
                0,
                None,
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
