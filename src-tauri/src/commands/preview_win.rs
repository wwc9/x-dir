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

    // 返回 (label, 级联基准 = 最新存活窗的实时位置与所在显示器——摞卡片式
    // 连开沿眼前窗串延伸)
    let (label, cascade_base);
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
        // 级联基准窗 = 存活窗中创建序最新者（cap 驱逐关最旧，不影响基准；
        // 读实时外框位置 + 所在显示器供折返钳制）
        cascade_base = live
            .iter()
            .filter(|(l, _)| app.get_webview_window(l).is_some())
            .max_by_key(|(_, c)| *c)
            .and_then(|(l, _)| app.get_webview_window(l))
            .and_then(|w| {
                let mon = w.current_monitor().ok().flatten();
                w.outer_position().ok().map(|p| (p.x, p.y, mon))
            });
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

    // 级联落位（2026-12-18 用户定案「摞卡片式」方案 A）：基准 = 最新存活窗
    // 的实时位置（连开沿眼前窗串延伸，不再回「记忆档旧位置」），无存活窗回
    // 落 builder 落好的位（记忆位/居中）；步进恒定 36 逻辑 px × DPI 单步——
    // 基准已随最新窗移动，链式自然逐格延伸（按存活序数累乘会使窗间距越排
    // 越散，真机实测 36→72→108 已踩）；废除 %4 硬回卷（第 5 扇曾与第 1 扇
    // 完全重叠），越出显示器镜像折返（fold_offset）贴边堆叠不推屏外
    let (base, base_mon) = match cascade_base {
        Some((x, y, mon)) => ((x, y), mon),
        None => (
            win.outer_position().map(|p| (p.x, p.y)).unwrap_or((0, 0)),
            win.current_monitor().ok().flatten(),
        ),
    };
    // 36 逻辑 px/扇 × DPI 缩放（200% 屏 36 物理px 仅 18 视觉像素，太细微）
    let sf = win.scale_factor().unwrap_or(1.0);
    let step = (36.0 * sf) as i32;
    let mut px = base.0 + step;
    let mut py = base.1 + step;
    let mon = base_mon.or_else(|| win.current_monitor().ok().flatten());
    if let Some(m) = mon {
        let mp = m.position();
        let ms = m.size();
        let hi_x = (mp.x + ms.width as i32 - 120).max(mp.x);
        let hi_y = (mp.y + ms.height as i32 - 80).max(mp.y);
        px = fold_offset(px, mp.x, hi_x);
        py = fold_offset(py, mp.y, hi_y);
    }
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

// ═══ 批量排列（2026-12-18 优化建议落地：多窗对比场景一键层叠/平铺/全关，
//     入口 = 主窗右下角计数胶囊 PvBadge）═══

/// 平铺最小格宽（**逻辑 px** 基准，运行时乘目标屏 DPI）：列数超出「工作区
/// 宽 / 此值」会把格子压得比窗下限（min_inner_size 360 逻辑 px）还窄——
/// 2026-12-18 截图验证发现原 480 物理px 常量在 200% 屏只合 240 逻辑，
/// 平铺排出比下限还窄的窗（标题栏挤压/内容不可用），改为逻辑基准乘 sf
const PV_TILE_MIN_W: f64 = 480.0;

/// 平铺网格列数（纯函数，配 cargo test）：目标正方网格 cols = ceil(√n)，
/// 但不超出「工作区宽 / 最小格宽」的列数上限；rows = ceil(n / cols)
fn tile_grid_cols(n: usize, work_w: u32, min_cell_w: u32) -> usize {
    if n == 0 {
        return 1;
    }
    let cols = (n as f64).sqrt().ceil() as usize;
    let max_cols = usize::max(1, (work_w / min_cell_w.max(1)) as usize);
    cols.clamp(1, usize::max(1, max_cols.min(n)))
}

/// 级联越界镜像折返（纯函数，配 cargo test）：摞卡片排到屏幕边后往回叠——
/// v 超出 [lo, hi] 时按越界边界镜像折回；折回仍越界（区间比保底可见宽还窄）
/// 时钳边兜底（镜像一次足够覆盖 36px 步进 × 8 窗上限的所有实际情形）
fn fold_offset(v: i32, lo: i32, hi: i32) -> i32 {
    let v = if v > hi {
        hi - (v - hi)
    } else if v < lo {
        lo + (lo - v)
    } else {
        v
    };
    v.clamp(lo.min(hi), hi.max(lo))
}

/// 存活 pv-* 窗按创建序收集（created asc——层叠旧窗先落位新窗压前，平铺
/// 序 = 开窗序；顺带修剪死条目）
fn collect_pv_windows(app: &AppHandle) -> Vec<(String, tauri::WebviewWindow, u128)> {
    let Ok(reg) = registry().lock() else {
        return Vec::new();
    };
    let mut pairs: Vec<(String, u128)> = reg
        .created
        .iter()
        .filter(|(l, _)| app.get_webview_window(l.as_str()).is_some())
        .map(|(l, c)| (l.clone(), *c))
        .collect();
    drop(reg);
    pairs.sort_by_key(|(_, c)| *c);
    pairs
        .into_iter()
        .filter_map(|(l, c)| app.get_webview_window(l.as_str()).map(|w| (l, w, c)))
        .collect()
}

/// 窗口所在显示器工作区（物理 px，rcWork 不含任务栏）；非 Windows / 读不到
/// 回落 None（平铺退化为显示器全尺寸）
#[cfg(windows)]
fn work_area_of_win(win: &tauri::WebviewWindow) -> Option<(i32, i32, u32, u32)> {
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow,
    };
    let Ok(hwnd) = win.hwnd() else {
        return None;
    };
    let hmon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    let mut mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(hmon, &mut mi) }.as_bool() {
        return None;
    }
    let r = mi.rcWork;
    Some((
        r.left,
        r.top,
        (r.right - r.left) as u32,
        (r.bottom - r.top) as u32,
    ))
}

#[cfg(not(windows))]
fn work_area_of_win(_win: &tauri::WebviewWindow) -> Option<(i32, i32, u32, u32)> {
    None
}

/// 全部预览窗层叠（级联 36 逻辑 px/扇错开，钳入各自显示器防推 出屏外），
/// 返回排列窗数
fn pv_cascade_sync(app: AppHandle) -> Result<usize, String> {
    let wins = collect_pv_windows(&app);
    if wins.is_empty() {
        return Ok(0);
    }
    let base = wins[0]
        .1
        .outer_position()
        .map_err(|e| format!("读窗位失败：{e}"))?;
    let mut placed = 0usize;
    for (i, (_, win, _)) in wins.iter().enumerate() {
        let sf = win.scale_factor().unwrap_or(1.0);
        let step = (36.0 * sf * i as f64) as i32;
        let mut px = base.x + step;
        let mut py = base.y + step;
        // 钳入本窗所在显示器：层叠只折返不推屏（保底 120×80 可见；上界
        // max() 防「显示器比保底还小」时 clamp(min>max) panic）
        if let Ok(Some(mon)) = win.current_monitor() {
            let mp = mon.position();
            let ms = mon.size();
            let max_x = (mp.x + ms.width as i32 - 120).max(mp.x);
            let max_y = (mp.y + ms.height as i32 - 80).max(mp.y);
            px = px.clamp(mp.x, max_x);
            py = py.clamp(mp.y, max_y);
        }
        let _ = win.set_position(tauri::PhysicalPosition::new(px, py));
        placed += 1;
    }
    Ok(placed)
}

/// 全部预览窗平铺（最旧窗所在显示器工作区网格），返回排列窗数
fn pv_tile_sync(app: AppHandle) -> Result<usize, String> {
    let wins = collect_pv_windows(&app);
    let n = wins.len();
    if n == 0 {
        return Ok(0);
    }
    let first = &wins[0].1;
    let (wx, wy, ww, wh) = work_area_of_win(first)
        .or_else(|| {
            // 非 Windows / rcWork 读不到：退化为整屏
            first.current_monitor().ok().flatten().map(|mon| {
                let p = mon.position();
                let s = mon.size();
                (p.x, p.y, s.width, s.height)
            })
        })
        .ok_or("无法取得目标显示器工作区")?;
    let cols = tile_grid_cols(
        n,
        ww,
        (PV_TILE_MIN_W * first.scale_factor().unwrap_or(1.0)) as u32,
    );
    let rows = n.div_ceil(cols);
    let cell_w = ww / cols as u32;
    let cell_h = wh / rows as u32;
    for (i, (_, win, _)) in wins.iter().enumerate() {
        let cx = (i % cols) as u32;
        let cy = (i / cols) as u32;
        let _ = win.set_position(tauri::PhysicalPosition::new(
            wx + (cx * cell_w) as i32,
            wy + (cy * cell_h) as i32,
        ));
        let _ = win.set_size(tauri::PhysicalSize::new(cell_w, cell_h));
    }
    Ok(n)
}

/// 全部预览窗关闭（PvBadge 菜单「全部关闭」），返回关闭数
fn pv_close_all_sync(app: AppHandle) -> Result<usize, String> {
    let wins = collect_pv_windows(&app);
    let n = wins.len();
    for (label, win, _) in &wins {
        let _ = win.close();
        registry_remove(label);
    }
    if n > 0 {
        emit_pv_changed(&app);
    }
    Ok(n)
}

/// 批量排列三命令共用 async 包装（同 pv_open 铁律：同步命令在事件循环线程
/// 上执行，窗口派发必须让出——spawn_blocking = 贴图窗「建窗线程」同款）
macro_rules! pv_batch_cmd {
    ($name:ident, $sync:ident) => {
        #[tauri::command]
        pub async fn $name(app: AppHandle) -> Result<usize, String> {
            let app2 = app.clone();
            tauri::async_runtime::spawn_blocking(move || $sync(app2))
                .await
                .map_err(|e| format!("排列线程失败：{e}"))?
        }
    };
}

pv_batch_cmd!(pv_cascade, pv_cascade_sync);
pv_batch_cmd!(pv_tile, pv_tile_sync);
pv_batch_cmd!(pv_close_all, pv_close_all_sync);

#[cfg(test)]
mod tests {
    use super::{fold_offset, tile_grid_cols};

    #[test]
    fn tile_grid_basic_shapes() {
        // 1 窗单格；2/4 窗正方网格
        assert_eq!(tile_grid_cols(1, 1920, 480), 1);
        assert_eq!(tile_grid_cols(2, 1920, 480), 2);
        assert_eq!(tile_grid_cols(4, 1920, 480), 2);
        // 5/8 窗：ceil(√n) 列，行数补齐
        assert_eq!(tile_grid_cols(5, 1920, 480), 3);
        assert_eq!(tile_grid_cols(8, 1920, 480), 3);
    }

    #[test]
    fn tile_grid_min_cell_capped_by_work_width() {
        // 800px 工作区 / 480 最小格宽 → 最多 1 列（正方网格列数被钳到 1）
        assert_eq!(tile_grid_cols(4, 800, 480), 1);
        // 1024 工作区 → 最多 2 列
        assert_eq!(tile_grid_cols(8, 1024, 480), 2);
    }

    #[test]
    fn tile_grid_zero_and_degenerate() {
        // n=0 兜底 1 列；工作区宽 0 不除零（max(1) 兜底）
        assert_eq!(tile_grid_cols(0, 1920, 480), 1);
        assert_eq!(tile_grid_cols(3, 0, 480), 1);
    }

    #[test]
    fn fold_offset_in_range_passthrough() {
        // 区间内原样透传（级联正常延伸不动）
        assert_eq!(fold_offset(100, 0, 1000), 100);
        assert_eq!(fold_offset(0, 0, 1000), 0);
        assert_eq!(fold_offset(1000, 0, 1000), 1000);
    }

    #[test]
    fn fold_offset_mirrors_back_over_high() {
        // 越上界镜像折回：摞卡片排到屏幕右/下缘后往回叠
        assert_eq!(fold_offset(1500, 0, 1000), 500);
        assert_eq!(fold_offset(1050, 0, 1000), 950);
        // 折回仍越界（远超一屏）→ 钳边兜底
        assert_eq!(fold_offset(2500, 0, 1000), 0);
    }

    #[test]
    fn fold_offset_mirrors_back_below_low() {
        // 越下界镜像折回（对称；显示器起点为负坐标的多屏场景）
        assert_eq!(fold_offset(-100, 0, 1000), 100);
        assert_eq!(fold_offset(-1920, -1920, 0), -1920);
    }

    #[test]
    fn fold_offset_degenerate_range() {
        // lo > hi（异常档）与 lo == hi（极窄区间）不 panic；镜像后钳边兜底
        assert_eq!(fold_offset(50, 10, 10), 10);
        assert_eq!(fold_offset(50, 100, 10), 10);
    }
}
