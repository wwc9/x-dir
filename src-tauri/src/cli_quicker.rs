//! Quicker 第三方文件管理器接入协议 v1（quicker.fileManager，评审稿 2026-12）。
//! `--quicker-fm describe` 输出能力声明；`--quicker-fm call --request-file <文件>`
//! 读取请求 JSON → 校验 → 转发运行实例（管道）/ 分离派生冷启动 → stdout 单行
//! JSON 回执。本模块 = 协议纯逻辑（信封解析/路径门禁/回执组装，cargo 单测锁定），
//! 管道转发与窗口状态读取在 cli_instance.rs。
//!
//! 声明能力 = L1（openFolder/reveal）+ L2（context）：协议允许按实际能力声明
//! 操作，L3（navigate/setSelection）待 Quicker 端通用接入正式落地后再评估。
//! 单条消息上限 256 KiB；describe/call 合法协议回执一律退出码 0（含业务错误），
//! 握手失败（无法解析/无法回显 requestId）非零退出。

use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::path::Path;

use crate::cli::{CliTarget, OpenInstruction};
use crate::cli_instance;

/// 协议标识与版本（describe."protocol" / 请求."version"）
const PROTOCOL: &str = "quicker.fileManager";
const SUPPORTED_VERSION: i64 = 1;
/// 单条消息上限（请求文件与 stdout 回执同口径，协议 §2）
const MAX_MSG: usize = 256 * 1024;
/// 超限请求的安全读取上限：只为尽力提取 requestId 回 tooLarge，超过即按通信失败
const MAX_PROBE: usize = 4 * 1024 * 1024;
/// 软件标识（tauri.conf.json identifier 同源，describe."id" 要求稳定）
const APP_ID: &str = "com.xdir.app";

// ── describe ──

/// 能力声明（§1）：windowExecutables = 实际拥有文件窗口的程序（本 exe）；
/// unc/longPaths 缺省 = 未声明支持（路径门禁对 UNC 直接回 unsupported）
pub fn describe_json() -> Value {
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    json!({
        "protocol": PROTOCOL,
        "versions": [1],
        "id": APP_ID,
        "name": "X-Dir",
        "windowExecutables": [exe],
        "v1": { "operations": ["openFolder", "reveal", "context", "views"] },
    })
}

/// `--quicker-fm describe`：输出声明，退出码 0
pub fn run_describe() -> i32 {
    match serde_json::to_string(&describe_json()) {
        Ok(s) => {
            cli_instance::print_out(&format!("{s}\n"));
            0
        }
        Err(_) => 1,
    }
}

// ── 信封解析（纯函数）──

/// 解析结局：Ready = 交给执行面；Reply = 合法协议回执（打印后退出码 0）；
/// Fatal = 握手失败（stderr 诊断后非零退出）
#[derive(Debug)]
pub(crate) enum Parsed {
    Ready(CallReq),
    Reply(Value),
    Fatal(String),
}

#[derive(Debug)]
pub(crate) struct CallReq {
    pub request_id: String,
    pub action: CallAction,
}

#[derive(Debug)]
pub(crate) enum CallAction {
    OpenFolder {
        path: String,
    },
    Reveal {
        path: String,
    },
    /// raw_hwnd/raw_pid = 原样回显值（协议要求结果回显实际窗口的 hwnd/pid）
    Context {
        hwnd: String,
        pid: u64,
        fields: Vec<String>,
        raw_hwnd: String,
        raw_pid: u64,
    },
    /// target 缺省 = 枚举全部窗口；给定 = 限定窗口（归属校验在实例侧）
    Views {
        target: Option<(String, u64)>,
    },
}

fn err_response(id: &str, code: &str, message: &str) -> Value {
    json!({
        "version": SUPPORTED_VERSION,
        "requestId": id,
        "status": "error",
        "error": { "code": code, "message": message },
    })
}

fn ok_response(id: &str, result: Value) -> Value {
    json!({
        "version": SUPPORTED_VERSION,
        "requestId": id,
        "status": "ok",
        "result": result,
    })
}

/// 未知请求参数检查（协议 §2「未知请求参数返回 invalidArgument」）
fn check_keys(obj: &Map<String, Value>, allowed: &[&str]) -> Option<String> {
    obj.keys()
        .find(|k| !allowed.contains(&k.as_str()))
        .map(|k| format!("未知请求参数：{k}。"))
}

/// 解析一个请求（已 UTF-8 解码、去 BOM 的文本）为协议动作
pub(crate) fn parse_request(text: &str) -> Parsed {
    let Ok(root) = serde_json::from_str::<Value>(text) else {
        return Parsed::Fatal("请求不是合法 JSON".into());
    };
    let Some(obj) = root.as_object() else {
        return Parsed::Fatal("请求不是 JSON 对象".into());
    };
    // requestId 先行：非空字符串才能回执，否则按握手失败处理
    let Some(id) = obj
        .get("requestId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    else {
        return Parsed::Fatal("requestId 缺失、非字符串或为空".into());
    };
    let id = id.to_string();
    // 版本协商：无共同版本回 unsupportedVersion（可读取 ID → 合法回执，退出码 0）
    if obj.get("version").and_then(Value::as_i64) != Some(SUPPORTED_VERSION) {
        return Parsed::Reply(err_response(
            &id,
            "unsupportedVersion",
            "不支持的协议版本：仅支持 version=1。",
        ));
    }
    let Some(op) = obj.get("op").and_then(Value::as_str) else {
        return Parsed::Reply(err_response(
            &id,
            "invalidArgument",
            "op 缺失或不是字符串。",
        ));
    };
    let args = obj.get("args").and_then(Value::as_object);
    let target = obj.get("target").and_then(Value::as_object);
    match op {
        "openFolder" => parse_open_folder(&id, args, target),
        "reveal" => parse_reveal(&id, args, target),
        "context" => parse_context(&id, args, target),
        "views" => parse_views(&id, args, target),
        _ => Parsed::Reply(err_response(
            &id,
            "unsupported",
            &format!("未知操作：{op}。"),
        )),
    }
}

fn parse_open_folder(
    id: &str,
    args: Option<&Map<String, Value>>,
    target: Option<&Map<String, Value>>,
) -> Parsed {
    let Some(args) = args else {
        return Parsed::Reply(err_response(id, "invalidArgument", "args 缺失或不是对象。"));
    };
    // 打开/定位省略 target（§1）；带 target 即未知用法
    if target.is_some() {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "openFolder 不接受 target。",
        ));
    }
    if let Some(m) = check_keys(args, &["path"]) {
        return Parsed::Reply(err_response(id, "invalidArgument", &m));
    }
    let Some(raw) = args
        .get("path")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    else {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "path 缺失或不是字符串。",
        ));
    };
    match norm_path(raw) {
        Err(PathErr::Unsupported) => Parsed::Reply(err_response(
            id,
            "unsupported",
            "暂不支持 UNC / 设备路径（describe 未声明 unc）。",
        )),
        Err(PathErr::Invalid) => Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "path 不是可用的绝对路径。",
        )),
        Ok(np) => Parsed::Ready(CallReq {
            request_id: id.to_string(),
            action: CallAction::OpenFolder { path: np.text },
        }),
    }
}

fn parse_reveal(
    id: &str,
    args: Option<&Map<String, Value>>,
    target: Option<&Map<String, Value>>,
) -> Parsed {
    let Some(args) = args else {
        return Parsed::Reply(err_response(id, "invalidArgument", "args 缺失或不是对象。"));
    };
    if target.is_some() {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "reveal 不接受 target。",
        ));
    }
    if let Some(m) = check_keys(args, &["paths"]) {
        return Parsed::Reply(err_response(id, "invalidArgument", &m));
    }
    let paths = args.get("paths").and_then(Value::as_array);
    // reveal 仅接受含一个路径字符串的数组（批量定位属 multiReveal 扩展，未声明）
    if paths.map(|a| a.len()) != Some(1) {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "paths 须为仅含一个路径的数组（批量定位未声明支持）。",
        ));
    }
    let Some(raw) = paths.unwrap()[0].as_str().filter(|s| !s.is_empty()) else {
        return Parsed::Reply(err_response(id, "invalidArgument", "paths[0] 不是字符串。"));
    };
    match norm_path(raw) {
        Err(PathErr::Unsupported) => Parsed::Reply(err_response(
            id,
            "unsupported",
            "暂不支持 UNC / 设备路径（describe 未声明 unc）。",
        )),
        Err(PathErr::Invalid) => Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "paths[0] 不是可用的绝对路径。",
        )),
        Ok(np) if np.is_root => {
            // 定位根目录返回 invalidArgument（协议 §2）
            Parsed::Reply(err_response(
                id,
                "invalidArgument",
                "定位目标不能是根目录。",
            ))
        }
        Ok(np) => Parsed::Ready(CallReq {
            request_id: id.to_string(),
            action: CallAction::Reveal { path: np.text },
        }),
    }
}

fn parse_context(
    id: &str,
    args: Option<&Map<String, Value>>,
    target: Option<&Map<String, Value>>,
) -> Parsed {
    let Some(target) = target else {
        return Parsed::Reply(err_response(id, "invalidArgument", "context 需要 target。"));
    };
    if let Some(m) = check_keys(target, &["hwnd", "pid"]) {
        return Parsed::Reply(err_response(id, "invalidArgument", &m));
    }
    let Some(hwnd) = target.get("hwnd").and_then(Value::as_str) else {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "target.hwnd 缺失或不是字符串。",
        ));
    };
    // hwnd = 无符号十进制字符串（协议 §3）
    if hwnd.is_empty() || !hwnd.chars().all(|c| c.is_ascii_digit()) {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "target.hwnd 须为无符号十进制数字符串。",
        ));
    }
    let Some(pid) = target
        .get("pid")
        .and_then(Value::as_u64)
        .filter(|p| *p > 0 && *p <= u32::MAX as u64)
    else {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "target.pid 缺失或不是正整数。",
        ));
    };
    let Some(args) = args else {
        return Parsed::Reply(err_response(id, "invalidArgument", "args 缺失或不是对象。"));
    };
    if let Some(m) = check_keys(args, &["fields"]) {
        return Parsed::Reply(err_response(id, "invalidArgument", &m));
    }
    let Some(fields) = args.get("fields").and_then(Value::as_array) else {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "fields 缺失或不是数组。",
        ));
    };
    if fields.is_empty() {
        return Parsed::Reply(err_response(
            id,
            "invalidArgument",
            "fields 须为 location/selection 的非空子集。",
        ));
    }
    let mut wanted: Vec<String> = Vec::with_capacity(fields.len());
    for f in fields {
        let Some(name) = f.as_str() else {
            return Parsed::Reply(err_response(id, "invalidArgument", "fields 含非字符串项。"));
        };
        if name != "location" && name != "selection" {
            return Parsed::Reply(err_response(
                id,
                "invalidArgument",
                &format!("未知字段：{name}（可选 location / selection）。"),
            ));
        }
        wanted.push(name.to_string());
    }
    if wanted.iter().collect::<HashSet<_>>().len() != wanted.len() {
        return Parsed::Reply(err_response(id, "invalidArgument", "fields 含重复项。"));
    }
    Parsed::Ready(CallReq {
        request_id: id.to_string(),
        action: CallAction::Context {
            hwnd: hwnd.to_string(),
            pid,
            fields: wanted,
            raw_hwnd: hwnd.to_string(),
            raw_pid: pid,
        },
    })
}

fn parse_views(
    id: &str,
    args: Option<&Map<String, Value>>,
    target: Option<&Map<String, Value>>,
) -> Parsed {
    // 协议 §5「args: {}」：views 不带任何参数键
    let Some(args) = args else {
        return Parsed::Reply(err_response(id, "invalidArgument", "args 缺失或不是对象。"));
    };
    if let Some(m) = check_keys(args, &[]) {
        return Parsed::Reply(err_response(id, "invalidArgument", &m));
    }
    // target 缺省 = 枚举全部窗口；给定则限定窗口（形态校验同 context，归属校验
    // 在实例侧——非本实例主窗回 targetGone）
    let target = match target {
        None => None,
        Some(t) => {
            if let Some(m) = check_keys(t, &["hwnd", "pid"]) {
                return Parsed::Reply(err_response(id, "invalidArgument", &m));
            }
            let hwnd = t.get("hwnd").and_then(Value::as_str).unwrap_or("");
            if hwnd.is_empty() || !hwnd.chars().all(|c| c.is_ascii_digit()) {
                return Parsed::Reply(err_response(
                    id,
                    "invalidArgument",
                    "target.hwnd 须为无符号十进制数字符串。",
                ));
            }
            match t
                .get("pid")
                .and_then(Value::as_u64)
                .filter(|p| *p > 0 && *p <= u32::MAX as u64)
            {
                Some(pid) => Some((hwnd.to_string(), pid)),
                None => {
                    return Parsed::Reply(err_response(
                        id,
                        "invalidArgument",
                        "target.pid 缺失或不是正整数。",
                    ));
                }
            }
        }
    };
    Parsed::Ready(CallReq {
        request_id: id.to_string(),
        action: CallAction::Views { target },
    })
}

// ── 路径门禁（§2 路径约定）──

pub(crate) enum PathErr {
    /// 相对路径 / 盘符相对路径 / 超长——invalidArgument
    Invalid,
    /// UNC / 设备路径（\\server、\\?\、\\.）——describe 未声明 unc/longPaths，
    /// 无法处理的路径类型回 unsupported
    Unsupported,
}

pub(crate) struct NormPath {
    pub text: String,
    pub is_root: bool,
}

/// 规范化一条协议路径：分隔符归一反斜杠（实例侧全反斜杠口径），普通目录剥尾随
/// 反斜杠、盘符根保留（协议 §2）；中英文/空格/%/& 等字符按字面值保留。
/// 大小写不改写（字面值口径，比较由实例按文件系统规则处理）
pub(crate) fn norm_path(raw: &str) -> Result<NormPath, PathErr> {
    if raw.chars().count() > 32_760 {
        return Err(PathErr::Invalid);
    }
    // 正斜杠统一为反斜杠（网页/JSON 复制形态）；此后不再含 '/'
    let s = raw.replace('/', "\\");
    // UNC（\\server\share）与设备（\\?\、\\.\）形态未声明支持
    if s.starts_with("\\\\") {
        return Err(PathErr::Unsupported);
    }
    let mut cs = s.chars();
    let (Some(d), Some(':')) = (cs.next(), cs.next()) else {
        return Err(PathErr::Invalid);
    };
    if !d.is_ascii_alphabetic() {
        return Err(PathErr::Invalid);
    }
    let rest = &s[2..];
    // 盘符后必须有根分隔符："D:name"（盘符相对路径，含义随进程 cwd 漂移）不收
    if !rest.starts_with('\\') {
        return Err(PathErr::Invalid);
    }
    let trimmed = rest.trim_end_matches('\\');
    if trimmed.is_empty() {
        return Ok(NormPath {
            text: format!("{d}:\\"),
            is_root: true,
        });
    }
    Ok(NormPath {
        text: format!("{d}:{trimmed}"),
        is_root: false,
    })
}

// ── 执行面 ──

/// `--quicker-fm call`：读请求文件 → 解析 → 执行 → stdout 单行回执。
/// 退出码：0 = describe 式合法回执（含业务错误）；1 = 握手失败。
/// config_dir = `--config` 覆盖（冷启动派生 GUI 必须继承，否则实例域错位）
pub fn run_call(file: &Path, config_dir: Option<&Path>) -> i32 {
    let bytes = match std::fs::read(file) {
        Ok(b) => b,
        Err(e) => {
            cli_instance::print_err_ln(&format!("读取请求文件失败：{e}"));
            return 1;
        }
    };
    if bytes.len() > MAX_MSG {
        // 超限请求：能安全提取 requestId 才回 tooLarge，否则按通信失败处理
        if bytes.len() <= MAX_PROBE
            && let Ok(v) =
                serde_json::from_str::<Value>(&String::from_utf8_lossy(strip_bom(&bytes)))
            && let Some(id) = v
                .get("requestId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
        {
            print_reply(err_response(id, "tooLarge", "请求超过 256 KiB 上限。"));
            return 0;
        }
        cli_instance::print_err_ln("请求文件超过 256 KiB 且无法安全读取 requestId");
        return 1;
    }
    let text = String::from_utf8_lossy(strip_bom(&bytes)).into_owned();
    match parse_request(&text) {
        Parsed::Fatal(m) => {
            cli_instance::print_err_ln(&m);
            1
        }
        Parsed::Reply(v) => {
            print_reply(v);
            0
        }
        Parsed::Ready(req) => {
            print_reply(execute(req, config_dir));
            0
        }
    }
}

/// 回执打印：单行 JSON + 换行；组装结果超 256 KiB 时降级为 tooLarge 回执
fn print_reply(v: Value) {
    match serde_json::to_string(&v) {
        Ok(s) if s.len() <= MAX_MSG => cli_instance::print_out(&format!("{s}\n")),
        Ok(_) => {
            let id = v.get("requestId").and_then(Value::as_str).unwrap_or("");
            let t = serde_json::to_string(&err_response(id, "tooLarge", "响应超过 256 KiB 上限。"))
                .unwrap_or_else(|_| r#"{"version":1}"#.into());
            cli_instance::print_out(&format!("{t}\n"));
        }
        Err(_) => {}
    }
}

fn execute(req: CallReq, config_dir: Option<&Path>) -> Value {
    match req.action {
        CallAction::OpenFolder { path } => run_open(&req.request_id, &path, false, config_dir),
        CallAction::Reveal { path } => run_open(&req.request_id, &path, true, config_dir),
        CallAction::Context {
            hwnd,
            pid,
            fields,
            raw_hwnd,
            raw_pid,
        } => run_context(&req.request_id, &hwnd, pid, &fields, &raw_hwnd, raw_pid),
        CallAction::Views { target } => run_views(&req.request_id, target),
    }
}

/// views 执行（协议 §5 扩展）：实例侧枚举全部窗口×窗格并回填 hwnd/pid，
/// result.items 原样透传；target 不符 = targetGone，实例不在 = notRunning
fn run_views(id: &str, target: Option<(String, u64)>) -> Value {
    let t = target.as_ref().map(|(h, p)| (h.as_str(), *p));
    match cli_instance::quicker_views(t) {
        Err(cli_instance::QuickerErr::NotRunning) => {
            err_response(id, "notRunning", "X-Dir 未在运行。")
        }
        Err(cli_instance::QuickerErr::TargetGone) => err_response(
            id,
            "targetGone",
            "目标窗口不存在或不属于 X-Dir 的文件窗口。",
        ),
        Err(cli_instance::QuickerErr::Internal(e)) => {
            err_response(id, "internalError", &format!("枚举窗口失败：{e}"))
        }
        Ok(data) => {
            // data = 实例侧 {"items":[...]}；前端失联等异常形态按「无窗口」回空数组
            let items = if data.is_null() {
                json!({ "items": [] })
            } else {
                data
            };
            ok_response(id, items)
        }
    }
}

/// openFolder / reveal 执行：存在性探测（发送方探测口径与常规 CLI 一致）→
/// 运行实例管道转发（openWait 等前端应用确认）→ 无实例时分离派生 GUI 冷启动。
/// effect 口径：acked = opened/selected；未确认（超时/派发失败）= requested
fn run_open(id: &str, path: &str, reveal: bool, config_dir: Option<&Path>) -> Value {
    let md = std::fs::metadata(path);
    match md {
        Err(_) => {
            return err_response(id, "pathNotFound", &format!("路径不存在或无法访问：{path}"));
        }
        Ok(ref m) if !reveal && !m.is_dir() => {
            return err_response(
                id,
                "invalidArgument",
                &format!("openFolder 目标不是文件夹：{path}"),
            );
        }
        _ => {}
    }
    let tgt = CliTarget {
        path: path.to_string(),
        // 文件/目录判定随探测结果（reveal 的目录目标 = 打开所在目录并选中该目录）
        is_dir: md.as_ref().is_ok_and(|m| m.is_dir()),
        missing: false,
    };
    let inst = if reveal {
        OpenInstruction {
            goto: None,
            locate: None,
            select: Some(vec![tgt]),
            set_selection: None,
            paths: vec![],
            new_instance: false,
            minimized: false,
        }
    } else {
        OpenInstruction {
            goto: None,
            locate: None,
            select: None,
            set_selection: None,
            paths: vec![tgt],
            new_instance: false,
            minimized: false,
        }
    };
    let effect = match cli_instance::quicker_open(&inst) {
        Some(true) if reveal => "selected",
        Some(true) => "opened",
        // 已派发未确认（前端超时/回执丢失）与回执丢失：requested = 最终回执（§1）
        Some(false) => "requested",
        // 无可达实例（端点缺失/进程已死/管道连不上）：分离派生 GUI 冷启动
        //（--config 覆盖一并透传，派生 GUI 与本次调用同实例域）
        None => {
            let mut args: Vec<String> = if reveal {
                vec!["--select".into(), path.to_string()]
            } else {
                vec![path.to_string()]
            };
            if let Some(dir) = config_dir {
                args.push("--config".into());
                args.push(dir.to_string_lossy().into_owned());
            }
            return match spawn_detached(&args) {
                Ok(()) => ok_response(id, json!({ "effect": "requested" })),
                Err(e) => err_response(id, "internalError", &format!("无法启动 X-Dir（{e}）。")),
            };
        }
    };
    ok_response(id, json!({ "effect": effect }))
}

/// context 执行：目标归属校验与字段读取都在实例侧（窗口在那里）
fn run_context(
    id: &str,
    hwnd: &str,
    pid: u64,
    fields: &[String],
    raw_hwnd: &str,
    raw_pid: u64,
) -> Value {
    match cli_instance::quicker_context(hwnd, pid, fields) {
        Err(cli_instance::QuickerErr::NotRunning) => {
            err_response(id, "notRunning", "X-Dir 未在运行。")
        }
        Err(cli_instance::QuickerErr::TargetGone) => err_response(
            id,
            "targetGone",
            "目标窗口不存在或不属于 X-Dir 的文件窗口。",
        ),
        Err(cli_instance::QuickerErr::Internal(e)) => {
            err_response(id, "internalError", &format!("读取窗口状态失败：{e}"))
        }
        Ok(data) => {
            let mut result = json!({ "hwnd": raw_hwnd, "pid": raw_pid });
            let obj = result.as_object_mut().expect("json! 对象");
            if let Some(loc) = data.get("location") {
                obj.insert("location".into(), loc.clone());
            }
            if let Some(sel) = data.get("selection") {
                obj.insert("selection".into(), sel.clone());
            }
            ok_response(id, result)
        }
    }
}

/// 冷启动分离派生：请求交给全新 X-Dir.exe 进程（常规打开类参数面，实例/单实例
/// 逻辑全量复用）。GUI 子系统 + NUL stdio = 子进程拿到的标准句柄全为 NUL；
/// CREATE_BREAKAWAY_FROM_JOB = Quicker 结束进程树时不连坐 GUI（作业禁止逃逸时
/// 降级原样创建，尽力而为）。调用方要「本进程一退出即读到两路 EOF」还须先
/// `clear_std_inherit`（见其注释）
fn spawn_detached(args: &[String]) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    clear_std_inherit();
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let spawn = |flags: u32| {
        Command::new(&exe)
            .args(args.iter().map(|s| s.as_str()).collect::<Vec<_>>())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(flags)
            .spawn()
            .map(|_| ())
    };
    match spawn(CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP) {
        Ok(()) => Ok(()),
        Err(_) => spawn(CREATE_NEW_PROCESS_GROUP).map_err(|e| e.to_string()),
    }
}

/// 派生前清掉本进程三个标准句柄的可继承位。`Stdio::null()` 只决定子进程拿到
/// 什么标准句柄，拦不住 CreateProcess(bInheritHandles=TRUE) 把本进程全部可继承
/// 句柄一并复制给 GUI——调用方递给 CLI 的输出管道因此被 GUI 长期持有，等 EOF
/// 的调用方（.NET `WaitForExit()` / Node `spawnSync` / 管道捕获输出）要到 GUI
/// 退出才返回（2026-12-27 私包实测：CLI 213ms 回执并退出，管道 15s 无 EOF；清位
/// 后 16ms）。可继承位只影响子进程继承，本进程照常读写（回执在派生之后打印）
fn clear_std_inherit() {
    use windows::Win32::Foundation::{HANDLE_FLAG_INHERIT, HANDLE_FLAGS, SetHandleInformation};
    use windows::Win32::System::Console::{
        GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE,
    };
    for n in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        let Ok(h) = (unsafe { GetStdHandle(n) }) else {
            continue;
        };
        if !h.is_invalid() {
            unsafe {
                let _ = SetHandleInformation(h, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
            }
        }
    }
}

fn strip_bom(b: &[u8]) -> &[u8] {
    if b.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &b[3..]
    } else {
        b
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> Parsed {
        parse_request(text)
    }

    fn reply_of(p: Parsed) -> Value {
        match p {
            Parsed::Reply(v) => v,
            other => panic!("应为 Reply，实为 {other:?}"),
        }
    }

    fn err_code(v: &Value) -> &str {
        v.pointer("/error/code")
            .and_then(Value::as_str)
            .unwrap_or("?")
    }

    fn req_id(v: &Value) -> &str {
        v.get("requestId").and_then(Value::as_str).unwrap_or("?")
    }

    #[test]
    fn describe_has_required_fields() {
        let d = describe_json();
        assert_eq!(d["protocol"], "quicker.fileManager");
        assert_eq!(d["versions"][0], 1);
        assert_eq!(d["id"], "com.xdir.app");
        assert_eq!(d["name"], "X-Dir");
        assert_eq!(d["v1"]["operations"][0], "openFolder");
        // L2 声明：窗口程序列表顶层在场 + operations 含 context
        assert!(
            d["windowExecutables"]
                .as_array()
                .is_some_and(|a| !a.is_empty())
        );
        assert!(
            d["v1"]["operations"]
                .as_array()
                .is_some_and(|a| a.iter().any(|x| x == "context"))
        );
        // §5 views 扩展已声明
        assert!(
            d["v1"]["operations"]
                .as_array()
                .is_some_and(|a| a.iter().any(|x| x == "views"))
        );
    }

    #[test]
    fn envelope_roundtrip_and_version_negotiation() {
        // 正常请求 → Ready
        let p =
            parse(r#"{"version":1,"requestId":"a1","op":"openFolder","args":{"path":"D:\\项目"}}"#);
        let Parsed::Ready(r) = p else {
            panic!("应为 Ready");
        };
        assert_eq!(r.request_id, "a1");
        // 版本未知但可读 ID → unsupportedVersion 合法回执（version 回 1、ID 原样）
        let v = reply_of(parse(
            r#"{"version":2,"requestId":"z9","op":"openFolder","args":{}}"#,
        ));
        assert_eq!(req_id(&v), "z9");
        assert_eq!(err_code(&v), "unsupportedVersion");
        assert_eq!(v["version"], 1);
        // ID 不可读 → 握手失败
        assert!(matches!(
            parse(r#"{"version":2,"requestId":""}"#),
            Parsed::Fatal(_)
        ));
        assert!(matches!(parse(r#"{"version":9}"#), Parsed::Fatal(_)));
    }

    #[test]
    fn unknown_op_and_malformed_envelope() {
        let v = reply_of(parse(
            r#"{"version":1,"requestId":"a1","op":"explode","args":{}}"#,
        ));
        assert_eq!(err_code(&v), "unsupported");
        // op 缺失 → invalidArgument 回执
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a1","args":{}}"#
            ))),
            "invalidArgument"
        );
        // 非 JSON / 非对象 → Fatal
        assert!(matches!(parse("not json"), Parsed::Fatal(_)));
        assert!(matches!(parse("[1,2]"), Parsed::Fatal(_)));
        // 未知请求参数 → invalidArgument
        let v = reply_of(parse(
            r#"{"version":1,"requestId":"a1","op":"openFolder","args":{"path":"D:\\a","extra":1}}"#,
        ));
        assert_eq!(err_code(&v), "invalidArgument");
    }

    #[test]
    fn open_folder_validation() {
        let ok = |raw: &str| match parse(raw) {
            Parsed::Ready(r) => match r.action {
                CallAction::OpenFolder { path } => Some(path),
                _ => None,
            },
            _ => None,
        };
        // 中文字面值 + 剥尾随反斜杠 + 正斜杠归一
        assert_eq!(
            ok(r#"{"version":1,"requestId":"a","op":"openFolder","args":{"path":"D:\\项目\\"}}"#)
                .unwrap(),
            "D:\\项目"
        );
        assert_eq!(
            ok(r#"{"version":1,"requestId":"a","op":"openFolder","args":{"path":"D:/项目"}}"#)
                .unwrap(),
            "D:\\项目"
        );
        // 盘符根保留尾随反斜杠，允许打开根目录
        assert_eq!(
            ok(r#"{"version":1,"requestId":"a","op":"openFolder","args":{"path":"D:\\"}}"#)
                .unwrap(),
            "D:\\"
        );
        // 相对路径 / 盘符相对路径 → invalidArgument
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"openFolder","args":{"path":"rel\\dir"}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"openFolder","args":{"path":"D:name"}}"#
            ))),
            "invalidArgument"
        );
        // UNC / 设备路径 → unsupported
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"openFolder","args":{"path":"\\\\srv\\share"}}"#
            ))),
            "unsupported"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"openFolder","args":{"path":"\\\\?\\C:\\x"}}"#
            ))),
            "unsupported"
        );
        // target 不接受；path 缺失/空
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"openFolder","target":{"hwnd":"1","pid":2},"args":{"path":"D:\\a"}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"openFolder","args":{}}"#
            ))),
            "invalidArgument"
        );
    }

    #[test]
    fn reveal_validation() {
        let ok = |raw: &str| match parse(raw) {
            Parsed::Ready(r) => match r.action {
                CallAction::Reveal { path } => Some(path),
                _ => None,
            },
            _ => None,
        };
        // 文件/文件夹单路径
        assert_eq!(
            ok(r#"{"version":1,"requestId":"a","op":"reveal","args":{"paths":["D:\\项目"]}}"#)
                .unwrap(),
            "D:\\项目"
        );
        // 定位根目录 → invalidArgument（协议 §2）
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"reveal","args":{"paths":["D:\\"]}}"#
            ))),
            "invalidArgument"
        );
        // 非单元素数组 → invalidArgument（批量未声明）
        for raw in [
            r#"{"version":1,"requestId":"a","op":"reveal","args":{"paths":[]}}"#,
            r#"{"version":1,"requestId":"a","op":"reveal","args":{"paths":["D:\\a","D:\\b"]}}"#,
        ] {
            assert_eq!(
                err_code(&reply_of(parse(raw))),
                "invalidArgument",
                "raw={raw}"
            );
        }
        // UNC → unsupported
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"reveal","args":{"paths":["\\\\srv\\share\\f.txt"]}}"#
            ))),
            "unsupported"
        );
    }

    #[test]
    fn context_validation() {
        let ok = |raw: &str| match parse(raw) {
            Parsed::Ready(r) => match r.action {
                CallAction::Context {
                    hwnd,
                    pid,
                    fields,
                    raw_hwnd,
                    raw_pid,
                } => Some((hwnd, pid, fields, raw_hwnd, raw_pid)),
                _ => None,
            },
            _ => None,
        };
        let (hwnd, pid, fields, raw_hwnd, raw_pid) = ok(
            r#"{"version":1,"requestId":"r1","op":"context","target":{"hwnd":"132418","pid":4820},"args":{"fields":["location","selection"]}}"#,
        )
        .unwrap();
        assert_eq!(hwnd, "132418");
        assert_eq!(pid, 4820);
        assert_eq!(fields, vec!["location", "selection"]);
        assert_eq!(raw_hwnd, "132418");
        assert_eq!(raw_pid, 4820);
        // target 缺失 / hwnd 非数字 / pid 非正整数 → invalidArgument
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"context","args":{"fields":["location"]}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"context","target":{"hwnd":"0x1a","pid":1},"args":{"fields":["location"]}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"context","target":{"hwnd":"12","pid":0},"args":{"fields":["location"]}}"#
            ))),
            "invalidArgument"
        );
        // fields 空集 / 未知字段 / 重复 → invalidArgument；单字段子集合法
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"context","target":{"hwnd":"12","pid":1},"args":{"fields":[]}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"context","target":{"hwnd":"12","pid":1},"args":{"fields":["title"]}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"a","op":"context","target":{"hwnd":"12","pid":1},"args":{"fields":["location","location"]}}"#
            ))),
            "invalidArgument"
        );
        assert!(ok(r#"{"version":1,"requestId":"a","op":"context","target":{"hwnd":"12","pid":1},"args":{"fields":["selection"]}}"#).is_some());
    }

    #[test]
    fn views_validation() {
        let ok = |raw: &str| match parse(raw) {
            Parsed::Ready(r) => match r.action {
                CallAction::Views { target } => Some(target),
                _ => None,
            },
            _ => None,
        };
        // args = {} + 无 target = 枚举全部窗口
        assert_eq!(
            ok(r#"{"version":1,"requestId":"v1","op":"views","args":{}}"#),
            Some(None)
        );
        // args 缺失 = invalidArgument（协议 §2 请求必填 args）
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"v2","op":"views"}"#
            ))),
            "invalidArgument"
        );
        // 未知参数键 = invalidArgument
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"v3","op":"views","args":{"limit":5}}"#
            ))),
            "invalidArgument"
        );
        // target 合法形态 → 透传给实例侧归属校验
        let t = ok(
            r#"{"version":1,"requestId":"v4","op":"views","target":{"hwnd":"123","pid":42},"args":{}}"#,
        )
        .unwrap();
        assert_eq!(t, Some(("123".into(), 42)));
        // target hwnd 非数字 / pid 非正整数 / 未知键 = invalidArgument
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"v5","op":"views","target":{"hwnd":"abc","pid":1},"args":{}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"v6","op":"views","target":{"hwnd":"1","pid":0},"args":{}}"#
            ))),
            "invalidArgument"
        );
        assert_eq!(
            err_code(&reply_of(parse(
                r#"{"version":1,"requestId":"v7","op":"views","target":{"hwnd":"1","pid":1,"x":2},"args":{}}"#
            ))),
            "invalidArgument"
        );
    }

    #[test]
    fn norm_path_rules() {
        let np = |s: &str| norm_path(s).ok().map(|p| (p.text, p.is_root));
        assert_eq!(
            np("D:\\项目\\设计.md").map(|(t, _)| t),
            Some("D:\\项目\\设计.md".into())
        );
        assert_eq!(np("d:/x/y"), Some(("d:\\x\\y".into(), false)));
        assert_eq!(np("D:\\"), Some(("D:\\".into(), true)));
        assert_eq!(np("D:\\项目\\\\"), Some(("D:\\项目".into(), false)));
        assert!(matches!(norm_path("rel"), Err(PathErr::Invalid)));
        assert!(matches!(norm_path("D:relative"), Err(PathErr::Invalid)));
        assert!(matches!(
            norm_path("\\\\srv\\share"),
            Err(PathErr::Unsupported)
        ));
        assert!(matches!(
            norm_path("\\\\.\\pipe\\x"),
            Err(PathErr::Unsupported)
        ));
        // 字面值口径：% & 空格 中文原样保留；1: 开头的非字母盘符拒绝
        assert_eq!(
            np("E:\\a b\\%d &.txt").map(|(t, _)| t),
            Some("E:\\a b\\%d &.txt".into())
        );
        assert!(matches!(norm_path("1:\\x"), Err(PathErr::Invalid)));
    }

    #[test]
    fn response_builders_echo_contract() {
        let ok = ok_response("r1", json!({ "effect": "opened" }));
        assert_eq!(ok["version"], 1);
        assert_eq!(ok["requestId"], "r1");
        assert_eq!(ok["status"], "ok");
        assert_eq!(ok["result"]["effect"], "opened");
        let err = err_response("r2", "pathNotFound", "目标已经移走。");
        assert_eq!(err["status"], "error");
        assert_eq!(err["error"]["code"], "pathNotFound");
        assert_eq!(err["error"]["message"], "目标已经移走。");
    }

    #[test]
    fn clear_std_inherit_clears_inherit_flag() {
        use windows::Win32::Foundation::{GetHandleInformation, HANDLE_FLAG_INHERIT};
        use windows::Win32::System::Console::{
            GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE,
        };
        clear_std_inherit();
        let mut checked = 0;
        for n in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            let Ok(h) = (unsafe { GetStdHandle(n) }) else {
                continue;
            };
            if h.is_invalid() {
                continue;
            }
            let mut flags = 0u32;
            if unsafe { GetHandleInformation(h, &mut flags) }.is_err() {
                continue;
            }
            assert_eq!(flags & HANDLE_FLAG_INHERIT.0, 0);
            checked += 1;
        }
        // 测试进程的标准句柄经管道捕获，至少一个有效且原本可继承
        assert!(checked > 0);
    }
}
