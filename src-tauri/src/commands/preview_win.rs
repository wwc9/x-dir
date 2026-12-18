// 多窗格预览界面窗口（2026-12-18 用户需求「预览窗口做成像主界面一样的多
// 窗格模式：预设布局快速切换、窗格拖动交换位置，所有预览窗格都在一个独立
// 的预览界面里，默认出现在主界面中间，可拖到主界面外，每个窗格有独立顶栏
// 按钮」）：散开的逐文件多窗模型归档（曾实现逐文件 pv-* 窗 + 级联/去重/
// 平铺层叠，同日被本需求整体取代）——现模型 = 单例「预览界面」窗（label
// 固定 pv-main）承载布局树网格，窗格填充/交换/预设由前端 layoutTree 纯函
// 数驱动，Rust 只管窗口开关/几何/持久化。
//
// 建窗协议（同截图族/剪贴板浮窗「隐藏建窗 → 前端就绪回执 → 上屏」防闪白
// 口径）：pv_open 存载荷并隐藏建窗 → 窗口 boot 经 pv_take_init 取走载荷
// → 双 rAF 后 pv_ready 按预置落位原子上屏。
//
// 默认位置 = 主窗客户区中心（用户定案「默认出现在主界面的中间」）；记忆档
// pvWindowGeom 优先。pv-changed 事件广播 0/1 存活（主窗 Esc 一铳关全判定）。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::fs::entry::FileEntry;

const PV_LABEL: &str = "pv-main";
const PV_DEFAULT_W: f64 = 1180.0;
const PV_DEFAULT_H: f64 = 760.0;

/// 持久化几何档（settings.pvWindowGeom，前端主窗计算后传入）：逻辑坐标
///（CSS px），x/y = 窗口外框左上角；缺省 = 主窗客户区中心
#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct PvGeom {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// pv_open 入参：循环队列快照 + 选中命中集（窗格填充由前端 previewLayout
/// 纯函数分配）+ 可选几何档（记忆位；None = 主窗客户区中心）
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PvOpenSpec {
    pub queue: Vec<FileEntry>,
    pub selected: Vec<String>,
    pub geometry: Option<PvGeom>,
}

/// pv_take_init 回传载荷
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PvInitPayload {
    pub queue: Vec<FileEntry>,
    pub selected: Vec<String>,
}

#[derive(Default)]
struct PvRegistry {
    /// label → 待取载荷（窗口 boot 取走即删）
    init: HashMap<String, PvOpenSpec>,
    /// label → 落位（物理坐标，建窗时读回；pv_ready 据此把停靠屏外的窗
    /// 原子移上屏）。取走即删
    place: HashMap<String, (i32, i32)>,
}

fn registry() -> &'static Mutex<PvRegistry> {
    static PV_REGISTRY: OnceLock<Mutex<PvRegistry>> = OnceLock::new();
    PV_REGISTRY.get_or_init(|| Mutex::new(PvRegistry::default()))
}

/// 主窗同步预览界面存活数（"pv-changed" 事件，keyboard.ts Esc 分支同步判定
/// 用）：单例窗模型下恒 0/1
fn emit_pv_changed(app: &AppHandle) {
    let alive = app.get_webview_window(PV_LABEL).is_some() as u32;
    let _ = app.emit_to("main", "pv-changed", alive);
}

/// 预览界面窗默认尺寸下的落位：记忆档优先；无记忆 = 主窗客户区中心（用户
/// 定案「默认出现在主界面的中间」）。返回物理坐标（外框左上角）
fn open_position(app: &AppHandle, geom: Option<PvGeom>, w: f64, h: f64) -> Option<(i32, i32)> {
    if let Some(g) = geom {
        return Some((g.x as i32, g.y as i32));
    }
    let main = app.get_webview_window("main")?;
    let pos = main.outer_position().ok()?;
    let size = main.outer_size().ok()?;
    let sf = main.scale_factor().unwrap_or(1.0);
    // 主窗外框中心 − 半窗宽高（逻辑 → 物理）；DPI 混合屏粗算无碍观感
    let cx = pos.x as f64 + size.width as f64 / 2.0;
    let cy = pos.y as f64 + size.height as f64 / 2.0;
    let w_phys = w * sf;
    let h_phys = h * sf;
    Some(((cx - w_phys / 2.0) as i32, (cy - h_phys / 2.0) as i32))
}

#[tauri::command]
pub async fn pv_open(app: AppHandle, spec: PvOpenSpec) -> Result<String, String> {
    // ⚠ 必须 async + spawn_blocking（2141fe3 铁律：同步命令在事件循环线程上
    // 执行，建窗派发会阻塞死事件循环）
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || open_pv_window(app2, spec))
        .await
        .map_err(|e| format!("建窗线程失败：{e}"))?
}

/// 单例开关：已存活 → 聚焦返回 "focused"（主窗据此补发 pv-fill）；未存活 →
/// 建窗返回 "open"（载荷经 pv_take_init 投递，无需补发）
fn open_pv_window(app: AppHandle, spec: PvOpenSpec) -> Result<String, String> {
    if let Some(w) = app.get_webview_window(PV_LABEL) {
        let _ = w.set_focus();
        return Ok("focused".into());
    }

    let (w, h) = (PV_DEFAULT_W, PV_DEFAULT_H);

    // 落位：记忆档（前端传入）优先，否则主窗客户区中心
    let place = open_position(&app, spec.geometry, w, h);

    {
        let mut reg = registry().lock().map_err(|e| e.to_string())?;
        reg.init.insert(PV_LABEL.to_string(), spec);
    }

    let mut builder =
        WebviewWindowBuilder::new(&app, PV_LABEL, WebviewUrl::App("preview.html".into()))
            .additional_browser_args(crate::commands::shot::WEBVIEW_BROWSER_ARGS)
            .title("预览")
            .inner_size(w, h)
            .decorations(false)
            .resizable(true)
            .min_inner_size(420.0, 320.0)
            .maximizable(false)
            .minimizable(false)
            .skip_taskbar(true)
            .shadow(true)
            .visible(false);
    builder = match place {
        Some((x, y)) => builder.position(x as f64, y as f64),
        None => builder.center(),
    };
    let win = builder
        .build()
        .map_err(|e| format!("创建预览界面失败：{e}"))?;

    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        crate::commands::shot::disable_dwm_transitions(hwnd);
    }
    crate::commands::native::apply_rounded_corners(&app);

    // 预置落位（物理坐标）存注册表 → 原子挪屏外停靠 → show（可见但停靠屏
    // 外，webview 正常渲染 rAF 正常跑，56b3625 协议）→ 前端就绪 pv_ready
    // 按预置位上屏 + 焦点
    let base = win.outer_position().map(|p| (p.x, p.y)).unwrap_or((0, 0));
    if let Ok(mut reg) = registry().lock() {
        reg.place.insert(PV_LABEL.to_string(), base);
    }
    let _ = win.set_position(tauri::PhysicalPosition::new(-32700, -32700));
    let _ = win.show();
    emit_pv_changed(&app);

    // 销毁即摘注册表条目 + 主窗计数广播
    win.on_window_event(move |e| {
        if let tauri::WindowEvent::Destroyed = e {
            if let Ok(mut reg) = registry().lock() {
                reg.init.remove(PV_LABEL);
                reg.place.remove(PV_LABEL);
            }
            emit_pv_changed(&app);
        }
    });

    Ok("open".into())
}

/// 窗口 boot 取走初始化载荷（取走即删，不残留）
#[tauri::command]
pub fn pv_take_init(window: tauri::WebviewWindow) -> Option<PvInitPayload> {
    if window.label() != PV_LABEL {
        return None;
    }
    registry()
        .lock()
        .ok()
        .and_then(|mut reg| reg.init.remove(PV_LABEL))
        .map(|spec| PvInitPayload {
            queue: spec.queue,
            selected: spec.selected,
        })
}

/// 前端首帧就绪回执：按建窗时预置的落位（物理坐标）原子移上屏 + 焦点
#[tauri::command]
pub fn pv_ready(window: tauri::WebviewWindow) {
    let place = registry()
        .lock()
        .ok()
        .and_then(|mut reg| reg.place.remove(PV_LABEL));
    if let Some((x, y)) = place {
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = window.set_focus();
}

/// 主窗 Esc 一铳关全（2026-12-18 用户定案）：关预览界面整窗（窗格与文件
/// 一并收），无窗返回 false
#[tauri::command]
pub fn pv_close(app: AppHandle) -> bool {
    match app.get_webview_window(PV_LABEL) {
        Some(w) => {
            let _ = w.close();
            true
        }
        None => false,
    }
}

/// 预览窗几何落盘（settings.pvWindowGeom 顶层键单键 RMW）：预览界面移动/
/// 缩放防抖后调用。不经前端 settings store 整档写——预览窗 store 是开窗
/// 时刻的快照，整档写会顶掉主窗后续改动（save_settings 经 PATCH_OWNED_KEYS
/// 保留磁盘值，多窗写方安全）
#[tauri::command]
pub fn pv_save_geometry(geom: PvGeom) -> Result<(), String> {
    let mut v = crate::config::load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or("settings.json 结构异常")?;
    obj.insert(
        "pvWindowGeom".into(),
        serde_json::json!({
            "x": geom.x.round(),
            "y": geom.y.round(),
            "w": geom.w.round().clamp(420.0, 4000.0),
            "h": geom.h.round().clamp(320.0, 3000.0),
        }),
    );
    crate::config::write_settings_doc(&v)
}

/// 预览界面布局形状落盘（settings.pvWindowLayout 顶层键单键 RMW）：布局树
/// 序列化（前端已剥离文件路径，只存形状/sizes）；重启后预览界面按此形状
/// 复原（窗格空态，文件为浏览现场不持久化）
#[tauri::command]
pub fn pv_save_layout(tree: Value) -> Result<(), String> {
    let mut v = crate::config::load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or("settings.json 结构异常")?;
    obj.insert("pvWindowLayout".into(), tree);
    crate::config::write_settings_doc(&v)
}
