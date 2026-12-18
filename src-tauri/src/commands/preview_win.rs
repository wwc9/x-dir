// 快速预览独立窗口（2026-12-18 用户需求「改造为独立窗口，不区分窗格同时
// 展示多个预览，按空格一直新增独立预览窗口，窗口可拖动/调整大小/置顶，Esc
// 逐个关闭」）：pvMode = "window" 时每次预览按需建一个独立 OS 窗口
//（preview.html 轻量入口，自绘标题栏拖动 + 边缘缩放），主窗不受浮层约束、
// 可同时开多个预览窗互不影响。本模式 2026-12-12 曾建成（cbd3e6a），同日经
// 三次修复（56b3625 rAF 节流 / 2141fe3 阻塞事件循环 / 861254d 级联错开）后
// 按当时用户决定撤除（5652c32）；本次用户驱动复活并增强——置顶钮（前端
// setAlwaysOnTop，每窗独立不记忆）+ 主窗 Esc 逐关（pv_close_topmost 按创建
// 序 LIFO）；同文件再按空格 = 聚焦既有窗不重复建（用户定案 Quick Look 直觉）。
//
// 建窗协议（同截图族/剪贴板浮窗的「隐藏建窗 → 前端就绪回执 → 上屏」防闪白
// 口径）：pv_open 存队列载荷并隐藏建窗 → 窗口 boot 经 pv_take_init 取走载荷
// 渲染首帧 → 双 rAF 后 pv_ready 按预置落位原子移上屏 + focus。
//
// 窗口上限 8 个，超出关最旧（created 毫秒序）；每窗 = 独立 WebView2 渲染
// 进程，上限即进程数上限（内存代价口径，见 features.md §5.2）。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::fs::entry::FileEntry;

/// 主窗同步存活预览窗数（"pv-changed" 事件，keyboard.ts Esc 分支同步判定
/// 用）：异步事件最终一致，极端时序偏差只影响一次 Esc 的归属（落回原阶梯
/// 或空探测一次），无累积效应。计数走注册表 created 键 × 存活校验——销毁
/// 回调先摘条目再广播，不受 webview_windows() 快照可能仍含将死窗口影响
fn emit_pv_changed(app: &AppHandle) {
    let n = registry()
        .lock()
        .map(|reg| {
            reg.created
                .keys()
                .filter(|l| app.get_webview_window(l.as_str()).is_some())
                .count()
        })
        .unwrap_or(0);
    let _ = app.emit_to("main", "pv-changed", n as u32);
}

/// 持久化几何档（settings.pvWindowGeom，前端主窗计算后传入）：逻辑坐标
///（CSS px），x/y = 窗口外框左上角；缺省 = 880×560 居中
#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct PvGeom {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// pv_open 入参：预览队列快照 + 起始下标 + 标题（文件名）+ 可选几何档
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PvOpenSpec {
    pub queue: Vec<FileEntry>,
    pub index: usize,
    pub title: String,
    pub geometry: Option<PvGeom>,
}

/// pv_take_init 回传载荷
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PvInitPayload {
    pub queue: Vec<FileEntry>,
    pub index: usize,
}

#[derive(Default)]
struct PvRegistry {
    /// label → 待取载荷（窗口 boot 取走即删）
    init: HashMap<String, PvOpenSpec>,
    /// 小写路径 → label（同路径去重聚焦）
    by_path: HashMap<String, String>,
    /// label → 建窗毫秒（超限关最旧 / Esc 逐关取最新）
    created: HashMap<String, u128>,
    /// label → 落位（物理坐标，建窗时 builder 已 center/position 后读回；
    /// pv_ready 据此把停靠屏外的窗原子移上屏）。取走即删
    place: HashMap<String, (i32, i32)>,
}

fn registry() -> &'static Mutex<PvRegistry> {
    static PV_REGISTRY: OnceLock<Mutex<PvRegistry>> = OnceLock::new();
    PV_REGISTRY.get_or_init(|| Mutex::new(PvRegistry::default()))
}

const PV_MAX_WINDOWS: usize = 8;
const PV_DEFAULT_W: f64 = 880.0;
const PV_DEFAULT_H: f64 = 560.0;

/// 注册表清理（窗口销毁/超限关闭后调用）：四类映射同步摘除
fn registry_remove(label: &str) {
    if let Ok(mut reg) = registry().lock() {
        reg.init.remove(label);
        reg.by_path.retain(|_, v| v != label);
        reg.created.remove(label);
        reg.place.remove(label);
    }
}

#[tauri::command]
pub async fn pv_open(app: AppHandle, spec: PvOpenSpec) -> Result<String, String> {
    // ⚠ 必须是 async 命令 + spawn_blocking（2026-12-12 CDP 驱动真机定位）：
    // 同步命令在事件循环线程上执行——thread::spawn + rx.recv() 会把事件循环
    // 阻塞死（IsHungAppWindow 实证主窗假死），worker 内一切 tauri 窗口派发
    // （outer_position/park/show 的回执、WebView2 控制器完成回调→初始导航）
    // 全部送不到事件循环：窗口停在原地不可见、webview 永驻 about:blank。
    // async 化后主循环不被阻塞，spawn_blocking = 贴图窗「建窗线程」同款。
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || build_pv_window(app2, spec))
        .await
        .map_err(|e| format!("建窗线程失败：{e}"))?
}

/// 建窗全流程（跑在 blocking 线程，绝不碰事件循环）：注册表簿记（同路径
/// 去重聚焦 / 上限关最旧）→ builder 落好目标位（center/记忆位）→ build →
/// 读回落位存注册表 → 原子挪屏外停靠 → show（窗口可见但无感知，webview
/// 正常渲染 rAF 正常跑）→ 前端首帧就绪 pv_ready 按预置位上屏 + 焦点
fn build_pv_window(app: AppHandle, spec: PvOpenSpec) -> Result<String, String> {
    let index = if spec.queue.is_empty() {
        return Err("预览队列为空".into());
    } else {
        spec.index.min(spec.queue.len() - 1)
    };
    let target_key = spec.queue[index].path.to_lowercase();

    // 返回 (label, 级联序数 = 本次建窗前存活 pv-* 窗数)
    let (label, cascade);
    {
        let mut reg = registry().lock().map_err(|e| e.to_string())?;
        // 同路径去重：既有存活窗直接聚焦（map 顺带修剪死条目）
        reg.by_path
            .retain(|_, v| app.get_webview_window(v).is_some());
        if let Some(w) = reg
            .by_path
            .get(&target_key)
            .and_then(|existing| app.get_webview_window(existing))
        {
            let _ = w.set_focus();
            return Ok(reg.by_path[&target_key].clone());
        }
        // 上限：存活 pv-* 窗 ≥ 8 时关最旧（创建序 = created 毫秒）
        let mut live: Vec<(String, u128)> = app
            .webview_windows()
            .keys()
            .filter(|l| l.starts_with("pv-"))
            .map(|l| {
                let created = reg.created.get(l).copied().unwrap_or(0);
                (l.clone(), created)
            })
            .collect();
        if live.len() >= PV_MAX_WINDOWS {
            live.sort_by_key(|(_, c)| *c);
            if let Some((oldest, _)) = live.first() {
                if let Some(w) = app.get_webview_window(oldest) {
                    let _ = w.close();
                }
                registry_remove(oldest);
            }
        }

        label = format!("pv-{}", crate::commands::shot::millis());
        reg.init.insert(label.clone(), spec.clone());
        reg.by_path.insert(target_key, label.clone());
        reg.created
            .insert(label.clone(), crate::commands::shot::millis());
        // 级联序数：新窗按存活数错开 36 逻辑 px/扇——全部窗落同一记忆位会
        // 完美叠成一扇（2026-12-12 用户反馈「多开窗口还有问题」观感根因：
        // 多开其实成功，只是看不见）
        cascade = live.len() as f64;
    }

    let geom = spec.geometry.unwrap_or(PvGeom {
        x: 0.0,
        y: 0.0,
        w: PV_DEFAULT_W,
        h: PV_DEFAULT_H,
    });
    let w = geom.w.max(360.0);
    let h = geom.h.max(280.0);
    let has_pos = spec.geometry.is_some();

    let mut builder =
        WebviewWindowBuilder::new(&app, label.as_str(), WebviewUrl::App("preview.html".into()))
            .additional_browser_args(crate::commands::shot::WEBVIEW_BROWSER_ARGS)
            .title(&spec.title)
            .inner_size(w, h)
            .decorations(false)
            .resizable(true)
            .min_inner_size(360.0, 280.0)
            .maximizable(false)
            .minimizable(false)
            .skip_taskbar(true)
            .shadow(true)
            .visible(false);
    builder = if has_pos {
        builder.position(geom.x, geom.y)
    } else {
        builder.center()
    };
    let win = builder
        .build()
        .map_err(|e| format!("创建预览窗口失败：{e}"))?;

    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        crate::commands::shot::disable_dwm_transitions(hwnd);
    }
    crate::commands::native::apply_rounded_corners(&app);

    // 级联错开：36px/扇（物理 px 粗算，混合 DPI 下略有偏差无碍观感），
    // 第 5 扇起回卷到起点附近（(cascade%4)*36），避免一路错出屏
    let base = win.outer_position().map(|p| (p.x, p.y)).unwrap_or((0, 0));
    // 36 逻辑 px/扇 × DPI 缩放（200% 屏 36 物理px 仅 18 视觉像素，太细微）
    let sf = win.scale_factor().unwrap_or(1.0);
    let step = (36.0 * sf * (cascade % 4.0)) as i32;
    let px = base.0 + step;
    let py = base.1 + step;
    let _ = win.set_position(tauri::PhysicalPosition::new(px, py));
    let place = (px, py);
    if let Ok(mut reg) = registry().lock() {
        reg.place.insert(label.clone(), place);
    }
    let _ = win.set_position(tauri::PhysicalPosition::new(-32700, -32700));
    let _ = win.show();
    emit_pv_changed(&app);

    // 销毁即摘注册表条目（防 map 泄漏累积）+ 主窗计数广播
    let label_for_close = label.clone();
    let app_for_close = app.clone();
    win.on_window_event(move |e| {
        if let tauri::WindowEvent::Destroyed = e {
            registry_remove(&label_for_close);
            emit_pv_changed(&app_for_close);
        }
    });

    Ok(label)
}

/// 窗口 boot 取走初始化载荷（取走即删，不残留）
#[tauri::command]
pub fn pv_take_init(window: tauri::WebviewWindow) -> Option<PvInitPayload> {
    let label = window.label().to_string();
    registry()
        .lock()
        .ok()
        .and_then(|mut reg| reg.init.remove(&label))
        .map(|spec| PvInitPayload {
            queue: spec.queue,
            index: spec.index,
        })
}

/// 前端首帧就绪回执：按建窗时预置的落位（物理坐标）原子移上屏 + 焦点。
/// 窗口自 show 起就可见（停靠屏外），此处只做位置交换——落位缺失（极端
/// 时序已被人取走）仅聚焦兜底
#[tauri::command]
pub fn pv_ready(window: tauri::WebviewWindow) {
    let label = window.label().to_string();
    let place = registry()
        .lock()
        .ok()
        .and_then(|mut reg| reg.place.remove(&label));
    if let Some((x, y)) = place {
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = window.set_focus();
}

/// 主窗 Esc 逐关（2026-12-18 用户需求「按下 esc 可以逐个关闭预览窗口」）：
/// 关闭创建序最新的存活 pv-* 窗（LIFO——连续按 Esc 逆开窗顺序逐个收掉），
/// 无存活窗返回 false（调用方据此继续原 Esc 阶梯，零成本探测）
#[tauri::command]
pub fn pv_close_topmost(app: AppHandle) -> bool {
    let Some(mut reg) = registry().lock().ok() else {
        return false;
    };
    // 顺带修剪死条目再取创建序最新
    reg.created
        .retain(|l, _| app.get_webview_window(l).is_some());
    let newest = reg
        .created
        .iter()
        .max_by_key(|(_, c)| **c)
        .map(|(l, _)| l.clone());
    drop(reg);
    match newest {
        Some(label) => {
            if let Some(w) = app.get_webview_window(&label) {
                let _ = w.close();
            }
            registry_remove(&label);
            true
        }
        None => false,
    }
}

/// 预览窗几何落盘（settings.pvWindowGeom 顶层键单键 RMW）：预览窗移动/
/// 缩放防抖后调用。不经前端 settings store 整档写——预览窗 store 是开窗
/// 时刻的快照，整档写会顶掉主窗后续改动；与 cliphist_save_size 同口径
///（save_settings 经 PATCH_OWNED_KEYS 保留磁盘值，多窗写方安全）
#[tauri::command]
pub fn pv_save_geometry(geom: PvGeom) -> Result<(), String> {
    let mut v = crate::config::load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or("settings.json 结构异常")?;
    obj.insert(
        "pvWindowGeom".into(),
        serde_json::json!({
            "x": geom.x.round(),
            "y": geom.y.round(),
            "w": geom.w.round().clamp(360.0, 4000.0),
            "h": geom.h.round().clamp(280.0, 3000.0),
        }),
    );
    crate::config::write_settings_doc(&v)
}
