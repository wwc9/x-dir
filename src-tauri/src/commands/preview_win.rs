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
// 默认位置 = 主窗客户区中心（用户定案「默认出现在主界面的中间」，按实测
// 外框尺寸对位 ±0px 并钳进所在显示器屏内）；记忆档 pvWindowGeom 优先（Rust
// 独有读写权、物理 px，恢复屏内钳制，基本出屏回落居中）。pv-changed 事件广
// 播 0/1 存活（主窗 Esc 一铳关全判定）。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::fs::entry::FileEntry;

/// 预览界面单例窗 label（save_settings 广播 settings-changed 也定点此 label）
pub(crate) const PV_LABEL: &str = "pv-main";

/// 无几何记忆时的默认窗尺寸（2026-12-19 用户需求「预览界面的尺寸大小根据
/// 预览窗格的数量来智能确定」+ 同日「激活默认尺寸跟主窗口的长宽比例保持一
/// 致」）：格数档先定**面积量级**（少格小窗不空旷、多格大窗不挤，与原固定
/// 档同值），再按主窗外框长宽比**面积守恒**展开（w=√(area·r)、h=√(area/r)
/// ——比例恒随主窗，量级随格数）；主窗外框不可得/比例非法时回落原固定档。
/// 有记忆档时记忆优先（用户手动调过的尺寸不被覆盖），本函数只服务默认路径
fn pv_window_size_for(panes: usize, main_ratio: Option<f64>) -> (f64, f64) {
    let (w0, h0) = match panes.clamp(1, 9) {
        1 => (760.0, 540.0),
        2 => (980.0, 600.0),
        3 => (1100.0, 640.0),
        4 => (1180.0, 720.0),
        5..=6 => (1320.0, 780.0),
        _ => (1440.0, 840.0),
    };
    let r = match main_ratio {
        Some(r) if r.is_finite() && r > 0.0 => r,
        _ => return (w0, h0),
    };
    let area = w0 * h0;
    ((area * r).sqrt().round(), (area / r).sqrt().round())
}

/// 持久化几何档（settings.pvWindowGeom，预览窗经 pv_save_geometry 直写，
/// Rust 独有读写权）：**物理 px**，x/y = 窗口外框左上角，w/h = 客户区尺寸。
/// 历史 v1 档（前端 toLogical 混合口径）容忍读取：w/h 偏小一次由钳制兜住、
/// 首次保存即自愈为物理口径
#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct PvGeom {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// pv_open 入参：循环队列快照 + 选中命中集（窗格填充由前端 previewLayout
/// 纯函数分配）。几何记忆由 Rust 直读 settings.pvWindowGeom，不经前端透传
///（防 store 陈旧副本经 save_settings 竞态顶掉磁盘新值）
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

/// 记忆档恢复的最低可见度（物理 px）：恢复位与所在显示器交叠任一轴低于此值
/// 即视为「基本在屏外」，回落默认居中
const PV_MIN_VISIBLE: f64 = 160.0;

/// 几何档解析（纯函数，配 cargo test）：四字段齐且全有限才成立，尺寸钳进
/// 合法域（历史 v1 档 w/h 口径偏小由钳制兜住、首次保存自愈）
fn pv_geom_from_value(v: &Value) -> Option<PvGeom> {
    let g = v.as_object()?;
    let n = |k: &str| g.get(k)?.as_f64().filter(|f| f.is_finite());
    Some(PvGeom {
        x: n("x")?,
        y: n("y")?,
        w: n("w")?.clamp(420.0, 8000.0),
        h: n("h")?.clamp(320.0, 6000.0),
    })
}

/// 读几何记忆档（settings.pvWindowGeom 顶层键）：脏档 None（回落默认居中）。
/// Rust 独有读权，不经前端透传
fn load_pv_geom() -> Option<PvGeom> {
    let doc = crate::config::load_settings_doc()?;
    pv_geom_from_value(doc.get("pvWindowGeom")?)
}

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

/// 建窗定型后的最终落位（物理 px 外框左上角）：记忆档 x/y 优先（按所在显示
/// 器钳进屏内，基本出屏回落居中）；无记忆 = 主窗客户区中心（用户定案「默认
/// 出现在主界面的中间」）
fn final_position(
    app: &AppHandle,
    remembered: Option<(f64, f64)>,
    outer: (f64, f64),
) -> Option<(i32, i32)> {
    let monitors = monitors_phys(app);
    if let Some((x, y)) = remembered
        && let Some(mon) = monitors.get(monitor_index_for(&monitors, x, y, outer.0, outer.1))
        && let Some((rx, ry, _, _)) = clamp_geom_visible((x, y, outer.0, outer.1), *mon)
    {
        return Some((rx.round() as i32, ry.round() as i32));
    }
    centered_position(app, outer, &monitors)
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
    if let Some(w) = app.get_webview_window(PV_LABEL) {
        let _ = w.set_focus();
        return Ok("focused".into());
    }

    // 几何记忆：Rust 直读档（物理 px），不经前端透传；无记忆时窗尺寸按命
    // 中窗格数智能确定（2026-12-19）+ 长宽比跟随主窗外框（同日用户需求），
    // 有记忆沿用用户上次的物理尺寸
    let remembered = load_pv_geom();
    let pane_count = spec.selected.len();
    let main_ratio = app.get_webview_window("main").and_then(|m| {
        let s = m.outer_size().ok()?;
        if s.width == 0 || s.height == 0 {
            return None;
        }
        Some(s.width as f64 / s.height as f64)
    });
    {
        let mut reg = registry().lock().map_err(|e| e.to_string())?;
        reg.init.insert(PV_LABEL.to_string(), spec);
    }

    // 记忆档尺寸是物理 px，builder.inner_size 收逻辑 px——用主窗 scale factor 换算
    let sf_approx = app
        .get_webview_window("main")
        .and_then(|m| m.scale_factor().ok())
        .unwrap_or(1.0);
    let (w, h) = match &remembered {
        Some(g) => (g.w / sf_approx, g.h / sf_approx),
        None => pv_window_size_for(pane_count, main_ratio),
    };
    let builder = WebviewWindowBuilder::new(&app, PV_LABEL, WebviewUrl::App("preview.html".into()))
        .additional_browser_args(crate::commands::shot::WEBVIEW_BROWSER_ARGS)
        .title("预览")
        .inner_size(w, h)
        .decorations(false)
        .resizable(true)
        .min_inner_size(420.0, 320.0)
        .minimizable(false)
        .skip_taskbar(true)
        .shadow(true)
        .visible(false)
        .center();
    let win = builder
        .build()
        .map_err(|e| format!("创建预览界面失败：{e}"))?;

    // ── 精定位（物理 px，DPI 无关）：隐藏建窗后先定型（记忆尺寸否则默认），
    //    再按实测外框尺寸对主窗客户区中心 / 记忆位钳进所在显示器——builder
    //    的 position()/center() 收逻辑坐标，混用物理坐标会在 DPI≠100% 的屏
    //    上整倍漂移，故一律走 set_position(PhysicalPosition) ──
    if let Some(g) = &remembered {
        let _ = win.set_size(tauri::PhysicalSize::new(
            g.w.round().clamp(420.0, 8000.0) as u32,
            g.h.round().clamp(320.0, 6000.0) as u32,
        ));
    }
    let ow = win.outer_size().map(|s| s.width as f64).unwrap_or(w);
    let oh = win.outer_size().map(|s| s.height as f64).unwrap_or(h);
    if let Some((x, y)) = final_position(&app, remembered.map(|g| (g.x, g.y)), (ow, oh)) {
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    }

    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        crate::commands::shot::disable_dwm_transitions(hwnd);
    }
    crate::commands::native::apply_rounded_corners(&app);
    // 默认置顶（2026-12-19 用户需求；同日改定案：置顶态随 settings.pvAlways
    // OnTop 跨会话记忆——预览窗钉钮切换写回该键，建窗读此键定初始置顶）
    let aot_saved = crate::config::load_settings_doc()
        .and_then(|d| d.get("pvAlwaysOnTop").and_then(|v| v.as_bool()))
        .unwrap_or(true);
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

    // 销毁即摘注册表条目 + 主窗计数广播；移动/缩放（含 pv_ready 上屏、用户
    // 拖拽、八向缩放热区）防抖落盘几何（2026-12-19 Rust 事件钩子直写——JS
    // 侧 onMoved 在 pv 窗实测不送达〔tauri://move 不达页〕，前端防抖保存只
    // 剩 resize 路径、拖动记忆全失效，故整链收归 Rust）
    {
        let win2 = win.clone();
        let ver = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
        win.on_window_event(move |e| {
            match e {
                tauri::WindowEvent::Destroyed => {
                    if let Ok(mut reg) = registry().lock() {
                        reg.init.remove(PV_LABEL);
                        reg.place.remove(PV_LABEL);
                    }
                    emit_pv_changed(&app);
                }
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                    // 版本号防抖：600ms 内的连发只让最后一次落盘
                    let v = ver.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                    let win3 = win2.clone();
                    let ver2 = ver.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(600));
                        if ver2.load(std::sync::atomic::Ordering::SeqCst) != v {
                            return;
                        }
                        let (Ok(p), Ok(s)) = (win3.outer_position(), win3.inner_size()) else {
                            return;
                        };
                        // 最大化态尺寸不落盘（2026-12-19 双击顶栏最大化）：记忆
                        // 档存用户常规尺寸，整屏尺寸落盘会让下次开窗直接全屏
                        if win3.is_maximized().unwrap_or(false) {
                            return;
                        }
                        // 建窗期 -32700 屏外停靠位不落盘
                        if p.x < -30000 || p.y < -30000 {
                            return;
                        }
                        // 尺寸健在性守卫：0×0 外框等畸形态下客户区宽高为负数，
                        // u32 回绕成天文数字（2026-12-19 实测 16px 客户区读出
                        // 4.29e9），域外一律不落盘
                        if !(200..=10000).contains(&s.width) || !(150..=8000).contains(&s.height) {
                            return;
                        }
                        let _ = persist_pv_geometry(PvGeom {
                            x: p.x as f64,
                            y: p.y as f64,
                            w: s.width as f64,
                            h: s.height as f64,
                        });
                    });
                }
                _ => {}
            }
        });
    }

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

/// 预览窗几何落盘（settings.pvWindowGeom 顶层键单键 RMW，与 save_settings/
/// pv_save_layout 互斥防并发丢写）：**物理 px**（外框 x/y + 客户区 w/h），
/// 由建窗时的窗口事件钩子防抖调用（所有权归 Rust：无对应前端命令，该键不
/// 在任何 settings payload 里，store 陈旧副本无法顶掉磁盘新值）
fn persist_pv_geometry(geom: PvGeom) -> Result<(), String> {
    let _g = crate::config::settings_rmw_lock()
        .lock()
        .map_err(|e| e.to_string())?;
    let mut v = crate::config::load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or("settings.json 结构异常")?;
    obj.insert(
        "pvWindowGeom".into(),
        serde_json::json!({
            "x": geom.x.round(),
            "y": geom.y.round(),
            "w": geom.w.round().clamp(420.0, 8000.0),
            "h": geom.h.round().clamp(320.0, 6000.0),
        }),
    );
    crate::config::write_settings_doc(&v)
}

/// 预览界面布局形状落盘（settings.pvWindowLayout 顶层键单键 RMW，与几何档
/// 同一把 RMW 锁防并发丢写）：布局树序列化（前端已剥离文件路径，只存形状/
/// sizes）；重启后预览界面按此形状复原（窗格空态，文件为浏览现场不持久化）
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
        // 主窗 16:9：格数档面积守恒展开到同比例（含浮点取整余差）
        let (w, h) = pv_window_size_for(1, Some(16.0 / 9.0));
        assert!(((w / h) - 16.0 / 9.0).abs() < 0.03);
        let (w9, h9) = pv_window_size_for(9, Some(16.0 / 9.0));
        assert!(((w9 / h9) - 16.0 / 9.0).abs() < 0.03);
        // 量级随格数不减（面积守恒下等价于两维均不减）
        assert!(w < w9 && h < h9);
        // 竖屏主窗（1:2）同样成立
        let (wv, hv) = pv_window_size_for(4, Some(0.5));
        assert!(((wv / hv) - 0.5).abs() < 0.03);
        // 主窗外框不可得（None）：回落原固定档
        assert_eq!(pv_window_size_for(1, None), (760.0, 540.0));
        assert_eq!(pv_window_size_for(9, None), (1440.0, 840.0));
        // 非法比例（0/负/NaN）同回落
        assert_eq!(pv_window_size_for(1, Some(0.0)), (760.0, 540.0));
        assert_eq!(pv_window_size_for(1, Some(-2.0)), (760.0, 540.0));
        assert_eq!(pv_window_size_for(1, Some(f64::NAN)), (760.0, 540.0));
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

    #[test]
    fn pv_geom_parse_guards_dirty_values() {
        use serde_json::json;
        // 脏档守卫：缺字段/非对象/非有限数一律 None（回落默认居中）
        for bad in [
            json!(null),
            json!({}),
            json!({"x": 1.0, "y": 2.0}),
            json!({"x": 1.0, "y": 2.0, "w": 900.0}),
            json!({"x": "a", "y": 2.0, "w": 900.0, "h": 600.0}),
            json!({"x": 1.0, "y": 2.0, "w": 900.0, "h": f64::NAN}),
        ] {
            assert!(
                pv_geom_from_value(&bad).is_none(),
                "case {bad} should reject"
            );
        }
        // 合法档照读 + 尺寸域外钳制
        let g =
            pv_geom_from_value(&json!({"x": -3070.0, "y": 20.0, "w": 944.0, "h": 608.0})).unwrap();
        assert_eq!((g.x, g.y, g.w, g.h), (-3070.0, 20.0, 944.0, 608.0));
        let g = pv_geom_from_value(&json!({"x": 0.0, "y": 0.0, "w": 1.0, "h": 99999.0})).unwrap();
        assert_eq!((g.w, g.h), (420.0, 6000.0));
    }
}
