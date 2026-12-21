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
// 默认位置 = 主窗外框中心（2026-12-19 用户需求「同心圆环：中心一致，长宽
// 比例一致」——尺寸按主窗比例面积守恒展开并等比缩进主窗外框内，几何记忆
// retired：旧记忆档曾把手拖形状带回来破坏同心比例；pv-changed 事件广播 0/1
// 存活〔主窗 Esc 一铳关全判定〕）。独立任务栏入口（2026-12-19 用户需求「展
// 示在任务栏，和 xdir 任务栏窗口一起」）：同进程同应用组并列展示，标题「预
// 览界面」，可点击切换 / Alt+Tab。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::fs::entry::FileEntry;

/// 预览界面单例窗 label（save_settings 广播 settings-changed 也定点此 label）
pub(crate) const PV_LABEL: &str = "pv-main";

/// 默认窗尺寸（2026-12-19 用户需求「预览界面的尺寸大小根据预览窗格的数量
/// 来智能确定」+ 同日两度追加「激活默认尺寸跟主窗口的长宽比例保持一致」
/// 「类似一个同心圆环的效果，中心一致，长宽比例一致」——几何记忆覆盖 retired，
/// **每次建窗恒走本函数**）：格数档先定**面积量级**（少格小窗不空旷、多格大
/// 窗不挤，与原固定档同值），再按主窗外框长宽比**面积守恒**展开（w=
/// √(area·r)、h=√(area/r)——比例恒随主窗），最后**等比缩进主窗外框内**（同
/// 心内环不越出外环，等比缩比例不变）；主窗外框不可得时回落原固定档
fn pv_window_size_for(panes: usize, main_outer: Option<(f64, f64)>) -> (f64, f64) {
    let (w0, h0) = match panes.clamp(1, 9) {
        1 => (760.0, 540.0),
        2 => (980.0, 600.0),
        3 => (1100.0, 640.0),
        4 => (1180.0, 720.0),
        5..=6 => (1320.0, 780.0),
        _ => (1440.0, 840.0),
    };
    let Some((mw, mh)) =
        main_outer.filter(|(mw, mh)| *mw > 0.0 && *mh > 0.0 && mw.is_finite() && mh.is_finite())
    else {
        return (w0, h0);
    };
    let r = mw / mh;
    let area = w0 * h0;
    let mut w = (area * r).sqrt();
    let mut h = (area / r).sqrt();
    // 同心内环：越出主窗外框时整体等比缩（先缩后取整，比例不受取整侵蚀）
    let scale = (mw / w).min(mh / h).min(1.0);
    if scale < 1.0 {
        w *= scale;
        h *= scale;
    }
    (w.round(), h.round())
}

/// pv_open 入参：循环队列快照 + 选中命中集（窗格填充由前端 previewLayout
/// 纯函数分配）。窗尺寸/落位恒为同心圆环默认（尺寸比例随主窗 + 主窗中心对
/// 中），无几何记忆档
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PvOpenSpec {
    pub queue: Vec<FileEntry>,
    pub selected: Vec<String>,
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

/// 记忆档恢复的最低可见度（物理 px）：居中位与所在显示器交叠任一轴低于此值
/// （主窗被拖到屏幕边缘外等）视为「基本在屏外」，落位钳制兜底
const PV_MIN_VISIBLE: f64 = 160.0;

/// 矩形钳进显示器可见域（纯函数，配 cargo test）：rect/mon 均 (x,y,w,h)
/// 物理 px。任一轴可见宽低于 PV_MIN_VISIBLE（含完全出屏）返回 None（调用方
/// 回落默认居中）；否则尺寸超屏先钳尺寸、位置钳进屏内。任务栏不参与钳制
///（显示器全界即可，居中锚点本就取主窗实际矩形、最大化时即工作区中心）
fn clamp_geom_visible(
    rect: (f64, f64, f64, f64),
    mon: (f64, f64, f64, f64),
) -> Option<(f64, f64, f64, f64)> {
    let (rx, ry, rw, rh) = rect;
    let (mx, my, mw, mh) = mon;
    let vis_w = (rx + rw).min(mx + mw) - rx.max(mx);
    let vis_h = (ry + rh).min(my + mh) - ry.max(my);
    if vis_w < PV_MIN_VISIBLE || vis_h < PV_MIN_VISIBLE {
        return None;
    }
    let w = rw.min(mw);
    let h = rh.min(mh);
    let x = rx.clamp(mx, (mx + mw - w).max(mx));
    let y = ry.clamp(my, (my + mh - h).max(my));
    Some((x, y, w, h))
}

/// 矩形所在显示器序号（纯函数，配 cargo test）：含矩形中心者优先；无命中
/// 取交叠面积最大者；全不交叠取首个（调用方再兜底）
fn monitor_index_for(monitors: &[(f64, f64, f64, f64)], x: f64, y: f64, w: f64, h: f64) -> usize {
    let (cx, cy) = (x + w / 2.0, y + h / 2.0);
    if let Some(i) = monitors
        .iter()
        .position(|m| cx >= m.0 && cx < m.0 + m.2 && cy >= m.1 && cy < m.1 + m.3)
    {
        return i;
    }
    // 交叠面积最大者（并列取更前者：max_by_key 对等值返回末位，手动比较）
    let mut best = 0usize;
    let mut best_area: i64 = -1;
    for (i, m) in monitors.iter().enumerate() {
        let iw = ((x + w).min(m.0 + m.2) - x.max(m.0)).max(0.0);
        let ih = ((y + h).min(m.1 + m.3) - y.max(m.1)).max(0.0);
        let area = (iw * ih) as i64;
        if area > best_area {
            best_area = area;
            best = i;
        }
    }
    best
}

/// 显示器清单（物理 px 元组）
fn monitors_phys(app: &AppHandle) -> Vec<(f64, f64, f64, f64)> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            (p.x as f64, p.y as f64, s.width as f64, s.height as f64)
        })
        .collect()
}

/// 主窗客户区中心对中的默认落位（物理 px，已按显示器钳制）：客户区中心 =
/// 外框左上 + 外框 / 2（客户区原点 = 外框左上 + (外框−客户)/2 边框偏移，与
/// 客户半宽相加后边框项恰好相消），预览窗外框中心对准该点——用实测外框尺
/// 寸对位，±8px 边框偏差不再出现
fn centered_position(
    app: &AppHandle,
    outer: (f64, f64),
    monitors: &[(f64, f64, f64, f64)],
) -> Option<(i32, i32)> {
    let main = app.get_webview_window("main")?;
    let op = main.outer_position().ok()?;
    let os = main.outer_size().ok()?;
    let cx = op.x as f64 + os.width as f64 / 2.0;
    let cy = op.y as f64 + os.height as f64 / 2.0;
    let x = cx - outer.0 / 2.0;
    let y = cy - outer.1 / 2.0;
    let mi = monitor_index_for(monitors, x, y, outer.0, outer.1);
    let mon = monitors.get(mi)?;
    let (rx, ry, _, _) = clamp_geom_visible((x, y, outer.0, outer.1), *mon)?;
    Some((rx.round() as i32, ry.round() as i32))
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

/// 收回后台（2026-12-19 用户需求「点击文件窗格内容或预览界面外部，预览界面
/// 收回后台；再次空格再弹出到前台」——弹出/收回节奏）：①清 topmost（置顶
/// 钮偏好仍记在 settings.pvAlwaysOnTop，下次空格弹出时重申）；②Z 序插到主
/// 窗之后（预览窗退到主窗背后，不再挡住最大化主窗的内容；仍高于更早的窗口）
#[cfg(windows)]
fn recede_below_main(window: &tauri::WebviewWindow, app: &AppHandle) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPos,
    };
    let _ = window.set_always_on_top(false);
    if let (Ok(pv), Some(m)) = (window.hwnd(), app.get_webview_window("main"))
        && let Ok(main) = m.hwnd()
    {
        unsafe {
            // hWndInsertAfter = 主窗 HWND：预览窗插到主窗之后（Z 序紧贴其下）
            let _ = SetWindowPos(
                HWND(pv.0),
                Some(HWND(main.0)),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

/// pv_recede：收回后台命令（主窗点击 / 预览窗失焦两路触发，幂等）。置顶态
/// 直接跳过（2026-12-21 用户实报「置顶按钮没有效果」：两路收回都会清
/// topmost 并把窗插到主窗背后，钉住的窗一点就被拽走 = 置顶形同虚设；置顶
/// 语义 = 恒浮最上，失焦不收回）。无预览窗返回 false（调用方可忽略）
#[tauri::command]
pub fn pv_recede(app: AppHandle) -> bool {
    match app.get_webview_window(PV_LABEL) {
        Some(w) => {
            if w.is_always_on_top().unwrap_or(false) {
                return true;
            }
            #[cfg(windows)]
            recede_below_main(&w, &app);
            true
        }
        None => false,
    }
}

/// 弹出到前台并激活（2026-12-19 用户定案「空格 → 预览界面弹出到前台」——取
/// 代早前「键盘留主窗」方案，激活模型下激活态 Esc/Ctrl+W 关全、Space 关聚焦
/// 窗格的交互才有前提）：按置顶偏好重申 topmost（收回时清过，每次弹出重
/// 申），激活预览窗（SetForegroundWindow 键盘就位），显式 HWND_TOP 顶到 Z
/// 序最上。
///
/// 注意：实测 SetForegroundWindow 在主窗仍压在预览窗上方时只切前台不改 Z
/// 序，必须再补一发提升才真正可见
#[cfg(windows)]
fn pv_raise_front(window: &tauri::WebviewWindow) {
    let pinned = crate::config::load_settings_doc()
        .and_then(|d| d.get("pvAlwaysOnTop").and_then(|v| v.as_bool()))
        .unwrap_or(false);
    let _ = window.set_always_on_top(pinned);
    let _ = window.set_focus();
    raise_no_activate(window);
}

/// 激活后补一发 HWND_TOP（无激活语义；此时预览窗已是活动窗，提升无条件生
/// 效——激活前调用会被前台窗压住不生效，见 pv_raise_front 注释）
#[cfg(windows)]
fn raise_no_activate(window: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPos,
    };
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = SetWindowPos(
                HWND(hwnd.0),
                Some(HWND(std::ptr::null_mut())), // HWND_TOP
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

/// pv_open 串行闸（2026-12-19 用户报告「预览界面同时开了多个」根治）：pv_open
/// 是 spawn_blocking 异步任务，两次快速空格的并发 open 在「查存活 → 建窗」
/// 之间互不互斥；而 Tauri attach_window 对同 label **不做查重**（HashMap 直
/// 接覆盖注册表映射），后建窗会把先建窗顶成孤儿——pv_close/主窗 Esc 永远只
/// 关得到映射上那一扇，孤儿窗只能靠自身按钮关。整函数持闸串行后，后到者在
/// 闸内复查到已存活窗即聚焦返回 "focused"，单例成为硬不变式
fn open_gate() -> &'static Mutex<()> {
    static GATE: OnceLock<Mutex<()>> = OnceLock::new();
    GATE.get_or_init(|| Mutex::new(()))
}

/// 单例开关：已存活 → 聚焦返回 "focused"（主窗据此补发 pv-fill）；未存活 →
/// 建窗返回 "open"（载荷经 pv_take_init 投递，无需补发）
fn open_pv_window(app: AppHandle, spec: PvOpenSpec) -> Result<String, String> {
    let _gate = open_gate().lock().map_err(|e| e.to_string())?;
    if app.get_webview_window(PV_LABEL).is_some() {
        // 不抢焦点（2026-12-19 连续空格工作流优化，用户选定方案 1）：预览窗
        // 置顶可见但键盘留在主窗——↑↓ 继续逛列表、Space 连续追加不断线；预
        // 览窗内键盘（查找/重命名/队列循环）由用户点击预览窗自然获得。已存
        // 活窗弹出前台（收回过则重新置顶+提升，用户需求「再次空格再弹出到前
        // 台」）
        #[cfg(windows)]
        if let Some(w) = app.get_webview_window(PV_LABEL) {
            pv_raise_front(&w);
        }
        return Ok("focused".into());
    }

    // 同心圆环默认尺寸（2026-12-19 用户需求「中心一致，长宽比例一致」）：格
    // 数档定面积量级 → 按主窗外框长宽比面积守恒展开 → 等比缩进主窗外框内；
    // 几何记忆覆盖 retired（旧记忆档曾把手动拖过的形状带回来破坏同心比例，
    // 实拍实锤）——每次建窗恒走默认模型。主窗逻辑尺寸 = 物理 / scale factor
    let pane_count = spec.selected.len();
    let main_logical = app.get_webview_window("main").and_then(|m| {
        let s = m.outer_size().ok()?;
        let sf = m.scale_factor().ok().unwrap_or(1.0);
        if s.width == 0 || s.height == 0 {
            return None;
        }
        Some((s.width as f64 / sf, s.height as f64 / sf))
    });
    {
        let mut reg = registry().lock().map_err(|e| e.to_string())?;
        reg.init.insert(PV_LABEL.to_string(), spec);
    }

    let (w, h) = pv_window_size_for(pane_count, main_logical);
    let builder = WebviewWindowBuilder::new(&app, PV_LABEL, WebviewUrl::App("preview.html".into()))
        .additional_browser_args(crate::commands::shot::WEBVIEW_BROWSER_ARGS)
        .title("预览界面")
        .inner_size(w, h)
        .decorations(false)
        .resizable(true)
        .min_inner_size(420.0, 320.0)
        .minimizable(false)
        // 无激活显示（2026-12-19 连续空格工作流方案 1 的根因补）：tao 仅在
        // focused(false) 标记下以 SW_SHOWNOACTIVATE 显示——否则 show() 本身
        // 会激活新窗抢走主窗前台（实测前台变预览界面）。预览窗内键盘由点击
        // 自然获得
        .focused(false)
        .shadow(true)
        .visible(false)
        .center();
    let win = builder
        .build()
        .map_err(|e| format!("创建预览界面失败：{e}"))?;

    // ── 精定位（物理 px，DPI 无关）：外框中心对齐主窗外框中心（同心圆环的
    //    「中心一致」），并按所在显示器钳进屏内——builder 的 position()/
    //    center() 收逻辑坐标，混用物理坐标会在 DPI≠100% 的屏上整倍漂移，故
    //    一律走 set_position(PhysicalPosition)；主窗不可得时 builder.center()
    //    工作区居中兜底 ──
    let ow = win.outer_size().map(|s| s.width as f64).unwrap_or(w);
    let oh = win.outer_size().map(|s| s.height as f64).unwrap_or(h);
    if let Some((x, y)) = centered_position(&app, (ow, oh), &monitors_phys(&app)) {
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    }

    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        crate::commands::shot::disable_dwm_transitions(hwnd);
    }
    crate::commands::native::apply_rounded_corners(&app);
    // 初始置顶读 settings.pvAlwaysOnTop 跨会话记忆（预览窗钉钮切换写回该键）；
    // 默认不置顶（2026-12-19 用户需求改定案，原「默认置顶」废止）
    let aot_saved = crate::config::load_settings_doc()
        .and_then(|d| d.get("pvAlwaysOnTop").and_then(|v| v.as_bool()))
        .unwrap_or(false);
    let _ = win.set_always_on_top(aot_saved);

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

    // 销毁即摘注册表条目 + 主窗计数广播（几何记忆已退役——同心圆环模型下
    // 移动/缩放不再落盘，Moved/Resized 持久化钩子随之拆除）
    win.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Destroyed) {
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

/// 前端首帧就绪回执：按建窗时预置的落位（物理坐标）原子移上屏。不抢焦点
/// （2026-12-19 连续空格工作流方案 1）：tao 对「隐藏建窗 → 后续 show」的窗
/// 建窗后即清 MARKER_DONT_FOCUS（tao window.rs !focused 分支），show() 走
/// SW_SHOW 激活把前台让给预览窗（builder.focused(false) 只管初始显示，实测
/// 救不了该时序）——上屏后把焦点还给主窗，键盘留在主窗；预览窗内键盘由用
/// 户点击自然获得
#[tauri::command]
pub fn pv_ready(window: tauri::WebviewWindow) {
    let place = registry()
        .lock()
        .ok()
        .and_then(|mut reg| reg.place.remove(PV_LABEL));
    if let Some((x, y)) = place {
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
    // 弹出到前台并激活（2026-12-19 用户定案「空格 → 预览界面弹出到前台」，
    // 取代早前「键盘留主窗」方案）：pv_raise_front = 置顶偏好重申 topmost +
    // SetForegroundWindow 激活 + HWND_TOP 顶到 Z 序最上——预览窗可见、键盘
    // 就位，激活态 Esc/Ctrl+W/Space 语义随即生效
    #[cfg(windows)]
    pv_raise_front(&window);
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

/// 预览界面布局形状落盘（settings.pvWindowLayout 顶层键单键 RMW，与
/// save_settings 互斥防并发丢写）：布局树序列化（前端已剥离文件路径，只存
/// 形状/sizes）；重启后预览界面按此形状复原（窗格空态，文件为浏览现场不持
/// 久化）
#[tauri::command]
pub fn pv_save_layout(tree: Value) -> Result<(), String> {
    let _g = crate::config::settings_rmw_lock()
        .lock()
        .map_err(|e| e.to_string())?;
    let mut v = crate::config::load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or("settings.json 结构异常")?;
    obj.insert("pvWindowLayout".into(), tree);
    crate::config::write_settings_doc(&v)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MON: (f64, f64, f64, f64) = (0.0, 0.0, 2772.0, 1272.0);

    #[test]
    fn pv_window_size_grows_with_pane_count() {
        // 单格小窗、九格大窗；同档内稳定、跨档单调不减（无主窗比例回落档）
        let (w1, h1) = pv_window_size_for(1, None);
        let (w4, h4) = pv_window_size_for(4, None);
        let (w9, h9) = pv_window_size_for(9, None);
        assert_eq!((w1, h1), (760.0, 540.0));
        assert!(w1 < w4 && h1 < h4);
        assert!(w4 <= w9 && h4 <= h9);
        assert_eq!(pv_window_size_for(6, None), pv_window_size_for(5, None));
        assert_eq!(pv_window_size_for(8, None), pv_window_size_for(9, None));
        // 域外钳制（0 或超 9 均有 sane 档）
        let (w0, _) = pv_window_size_for(0, None);
        let (w20, _) = pv_window_size_for(20, None);
        assert_eq!(w0, w1);
        assert_eq!(w20, w9);
    }

    #[test]
    fn pv_window_size_matches_main_ratio() {
        // 主窗 16:9（1920×1080）：格数档面积守恒展开到同比例（含取整余差），
        // 同心内环不越出主窗外框
        let (w, h) = pv_window_size_for(1, Some((1920.0, 1080.0)));
        assert!(((w / h) - 16.0 / 9.0).abs() < 0.03);
        assert!(w <= 1920.0 && h <= 1080.0);
        let (w9, h9) = pv_window_size_for(9, Some((1920.0, 1080.0)));
        assert!(((w9 / h9) - 16.0 / 9.0).abs() < 0.03);
        // 量级随格数不减（面积守恒下等价于两维均不减）
        assert!(w < w9 && h < h9);
        // 竖屏主窗（1:2）：展开越出外框 → 等比缩进（比例不变）
        let (wv, hv) = pv_window_size_for(4, Some((500.0, 1000.0)));
        assert!(wv <= 500.0 && hv <= 1000.0);
        assert!(((wv / hv) - 0.5).abs() < 0.03);
        // 同心内环钳制：小主窗（800×500）下 9 格档整体等比缩进、比例不变
        let (wc, hc) = pv_window_size_for(9, Some((800.0, 500.0)));
        assert!(wc <= 800.0 && hc <= 500.0);
        assert!(((wc / hc) - 800.0 / 500.0).abs() < 0.05);
        // 主窗外框不可得（None）：回落原固定档
        assert_eq!(pv_window_size_for(1, None), (760.0, 540.0));
        assert_eq!(pv_window_size_for(9, None), (1440.0, 840.0));
        // 非法外框（0 维/非有限）同回落
        assert_eq!(pv_window_size_for(1, Some((0.0, 1080.0))), (760.0, 540.0));
        assert_eq!(
            pv_window_size_for(1, Some((1920.0, f64::NAN))),
            (760.0, 540.0)
        );
    }

    #[test]
    fn clamp_keeps_inscreen_rect() {
        // 屏内矩形透传（含浮点原样）
        let r = clamp_geom_visible((760.0, 232.0, 1196.0, 769.0), MON).unwrap();
        assert_eq!(r, (760.0, 232.0, 1196.0, 769.0));
    }

    #[test]
    fn clamp_pulls_back_offscreen_edges() {
        // 右下越屏（2026-12-19 实测坏档场景）：位置钳回屏内
        let r = clamp_geom_visible((1824.0, 1004.0, 1196.0, 769.0), MON).unwrap();
        assert_eq!(r.0, 2772.0 - 1196.0);
        assert_eq!(r.1, 1272.0 - 769.0);
        // 左上负坐标同理钳回
        let r = clamp_geom_visible((-500.0, -300.0, 1196.0, 769.0), MON).unwrap();
        assert_eq!(r.0, 0.0);
        assert_eq!(r.1, 0.0);
    }

    #[test]
    fn clamp_shrinks_oversized_rect() {
        // 尺寸超屏：先钳尺寸再钳位置
        let r = clamp_geom_visible((-100.0, 0.0, 4000.0, 2000.0), MON).unwrap();
        assert_eq!((r.2, r.3), (2772.0, 1272.0));
        assert_eq!((r.0, r.1), (0.0, 0.0));
    }

    #[test]
    fn clamp_rejects_mostly_offscreen() {
        // 任一轴可见 < 160 即视为屏外（2026-12-19 实测仅露 268px 高度的角）
        assert!(clamp_geom_visible((1824.0, 1200.0, 1196.0, 769.0), MON).is_none());
        assert!(clamp_geom_visible((2700.0, 100.0, 1196.0, 769.0), MON).is_none());
        // 完全出屏
        assert!(clamp_geom_visible((-5000.0, 100.0, 1196.0, 769.0), MON).is_none());
    }

    #[test]
    fn clamp_negative_monitor_works() {
        // 左副屏（负坐标区）同样成立
        let mon = (-3840.0, 0.0, 3840.0, 2160.0);
        let r = clamp_geom_visible((-3000.0, 500.0, 1196.0, 769.0), mon).unwrap();
        assert_eq!(r, (-3000.0, 500.0, 1196.0, 769.0));
    }

    #[test]
    fn monitor_pick_center_hit_then_intersection() {
        let monitors = [MON, (-3840.0, 0.0, 3840.0, 2160.0)];
        // 中心在副屏 → 副屏
        assert_eq!(
            monitor_index_for(&monitors, -2000.0, 500.0, 1000.0, 700.0),
            1
        );
        // 中心在主屏 → 主屏
        assert_eq!(monitor_index_for(&monitors, 500.0, 500.0, 1000.0, 700.0), 0);
        // 中心不在任何屏（跨骑两屏）：交叠面积大者胜（与主屏交叠更多）
        assert_eq!(
            monitor_index_for(&monitors, -1000.0, 500.0, 3840.0, 700.0),
            0
        );
        // 全不交叠 → 首个兜底
        assert_eq!(
            monitor_index_for(&monitors, -9000.0, -9000.0, 100.0, 100.0),
            0
        );
    }
}
