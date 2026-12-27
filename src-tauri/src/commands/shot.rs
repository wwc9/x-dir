// 截图与贴图（§3.6，2026-10-27 性能重构）：常驻覆盖窗 + 快路径会话。
// 覆盖窗（label "shot"）在应用启动后 2.5s 预热建好并常驻隐藏（页面 idle 待命，
// 监听 shot-session 事件），热键按下只做「DXGI 捕获 → BMP 落盘 → 事件下发 →
// 前端贴图回执 shot_ready → show」，砍掉旧方案每次建窗 + webview 冷启动的
// ~600ms；捕获换 DXGI Desktop Duplication（shot_dxgi，失败回落 xcap），
// 感知延迟从 ~1.2s 降到 ~300ms 内（log::info「截图感知延迟」实测）。
// 贴图（label "pin-*"）置顶窗 / 滚动浮条 / 结果窗仍按需建窗，但统一加载
// 轻量入口 shot.html（不再加载完整文件管理器 bundle）。
//
// 会话定格帧走内存直传：捕获后留在 SESSION_FRAME，前端经 shot_frame 命令
// 以 IPC 二进制（tauri::ipc::Response）拿 RGBA 原始字节 putImageData 直绘，
// 不经 BMP 落盘/asset 协议/浏览器解码（2026-10-27 感知延迟二期）。捕获+
// 编码在后台线程（SESSION_STARTING 门闸拦连按），主线程只做定位与事件下发。
// 会话收场 = 停靠常驻窗到屏幕外（不销毁、不隐藏），热键重按 = 就地重拍
// （先撤蒙层再捕获，PixPin 惯例）；失焦自动收场（保存对话框期间豁免）；
// 启动时清理上次会话残留。
//
// 防闪核心（PixPin/snow-shot 口径「内容先于窗口可见」）：常驻覆盖窗**从不
// SW_HIDE**——隐藏窗口期间 WebView2 的 DirectComposition 提交不进 DWM 场景，
// show 瞬间只能呈现旧白面（闪一帧白，2026-10-27 复检确认）。收场改为停靠在
// 虚拟桌面外（Win32 可见、rAF 全速、合成器不离场），会话内容（定格图+蒙层）
// 在屏幕外呈现完毕后 set_position 一次原子上屏，DWM 直接拿到最终 surface，
// 零空白帧。
//
// 坐标系约定：全链路物理像素（虚拟桌面坐标，左上显示器可为负）；前端把
// CSS 像素 × scale 还原为物理坐标后再回传，与定格截图逐像素对齐。

use base64::Engine as _;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
};

/// 会话/贴图临时文件目录（%TEMP%/xdir_shot）
pub(crate) fn shot_dir() -> std::path::PathBuf {
    std::env::temp_dir().join("xdir_shot")
}

/// 运行时建窗必须与 tauri.conf.json 主窗口的 additionalBrowserArgs 完全一致：
/// WebView2 每进程每 user-data-folder 只允许一个 Environment，第二个环境
/// 参数不同即失败（0x8007139F「组或资源的状态不正确」）——截图/贴图/滚动
/// 各窗曾因此全部无法创建。改 conf 时必须同步此处。
pub(crate) const WEBVIEW_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion";

/// 启动清理：删掉上次会话/贴图残留的临时 PNG
pub fn cleanup_stale() {
    let _ = std::fs::remove_dir_all(shot_dir());
}

pub(crate) fn millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// 前端 canvas.toDataURL 的 PNG dataURL → 原始 PNG 字节
fn decode_data_url(data_url: &str) -> Result<Vec<u8>, String> {
    let b64 = data_url
        .split_once("base64,")
        .map(|(_, b)| b)
        .unwrap_or(data_url);
    base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| format!("PNG 数据解码失败：{e}"))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShotWindow {
    /// 本显示器相对物理坐标（原点 = 显示器左上角）
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotCapture {
    /// 显示器原点（虚拟桌面物理坐标）与物理尺寸
    pub mx: i32,
    pub my: i32,
    pub mw: u32,
    pub mh: u32,
    /// DPI 缩放（前端 CSS 像素 ↔ 物理像素换算）
    pub scale: f64,
    /// 会话序号（millis；前端常驻覆盖窗以此为 key 重挂 ShotOverlay）
    pub seq: u64,
    /// 定格时光标位置（显示器相对物理像素；前端默认预选光标下窗口）
    pub cx: i32,
    pub cy: i32,
    /// 可截窗口矩形（智能窗口识别，本显示器相对物理坐标）
    pub windows: Vec<ShotWindow>,
    /// 屏幕捕获段耗时 ms（2026-12-24 分段打点：感知延迟一行账用）
    pub cap_ms: u64,
}

// ── Win32 窗口枚举（可截目标判定）───────────────────────────────────────────

/// 枚举候选窗口（z 序 = 前→后，EnumWindows 天然顺序）：可见、未最小化、非
/// cloaked、非工具窗、根窗口、碎片窗过滤，且只收与目标显示器相交的（其他
/// 显示器上的窗口对本次会话无意义）。是否真正露出屏幕（遮挡剔除）由
/// `visible_shot_targets` 的纯函数判定。
fn enum_windows_abs(mon: (i32, i32, i32, i32)) -> Vec<(i32, i32, i32, i32)> {
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GA_ROOT, GWL_EXSTYLE, GetAncestor, GetWindowLongPtrW, GetWindowRect, IsIconic,
        IsWindowVisible, WS_EX_TOOLWINDOW,
    };
    use windows::core::BOOL;
    struct Ctx {
        mon: (i32, i32, i32, i32),
        out: Vec<(i32, i32, i32, i32)>,
    }
    unsafe extern "system" fn proc_impl(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = unsafe { &mut *(lparam.0 as *mut Ctx) };
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return BOOL(1);
            }
            // UWP 挂起/虚拟桌面隐藏的窗口在 DWM 层被 cloaked，截不到也点不到
            let mut cloaked: u32 = 0;
            if DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            )
            .is_ok()
                && cloaked != 0
            {
                return BOOL(1);
            }
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            if ex & WS_EX_TOOLWINDOW.0 != 0 {
                return BOOL(1);
            }
            if GetAncestor(hwnd, GA_ROOT) != hwnd {
                return BOOL(1);
            }
            let mut r = RECT::default();
            if GetWindowRect(hwnd, &mut r).is_err() {
                return BOOL(1);
            }
            // 只收与目标显示器相交的（其他显示器的窗口对本次会话无意义）；
            // 覆盖窗自身带 WS_EX_TOOLWINDOW 不会入列，主窗/贴图窗不排除
            let (mx, my, mw, mh) = ctx.mon;
            if r.right <= mx || r.left >= mx + mw || r.bottom <= my || r.top >= my + mh {
                return BOOL(1);
            }
            let w = r.right - r.left;
            let h = r.bottom - r.top;
            // 过滤细微碎片窗（1px 占位/阴影窗等）
            if w < 24 || h < 24 {
                return BOOL(1);
            }
            ctx.out.push((r.left, r.top, w, h));
        }
        BOOL(1)
    }
    let mut ctx = Ctx {
        mon,
        out: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(proc_impl), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    ctx.out
}

/// 可截目标判定（PixPin 口径）：只认「最前面可见层」——按 z 序从最前往后
/// 逐个做可见区域减法（矩形集合），只有真正露出屏幕的部分达标（存在 ≥8×8
/// 的可见块）的窗口才入列，被完全盖住的后层窗口不再出现；候选末尾追加整
/// 个显示器矩形（桌面兜底 = 最大区域）。任务栏本身是可见的顶层窗口，随减
/// 法自然入列。z_windows 必须按 z 序（前→后）排列（EnumWindows 天然顺序），
/// 坐标为虚拟桌面绝对物理像素；返回按 z 序排列、显示器相对坐标，末行为桌
/// 面兜底（前端 hitWindow 顺序命中时桌面自然最后）。
fn visible_shot_targets(
    z_windows: &[(i32, i32, i32, i32)],
    mon: (i32, i32, i32, i32),
) -> Vec<ShotWindow> {
    let (mx, my, mw, mh) = mon;
    // 未被任何更前层窗口盖住的桌面可见区域（互不重叠的矩形集合），初始 =
    // 整个显示器
    let mut region: Vec<(i32, i32, i32, i32)> = vec![(mx, my, mw, mh)];
    let mut out = Vec::new();
    for &(wx, wy, ww, wh) in z_windows {
        // 裁剪到本显示器（跨屏窗口的域外部分不参与遮挡运算）
        let l = wx.max(mx);
        let t = wy.max(my);
        let r = (wx + ww).min(mx + mw);
        let b = (wy + wh).min(my + mh);
        if r - l < 8 || b - t < 8 {
            continue;
        }
        // 可见块 = 窗口矩形 ∩ 剩余区域；存在 ≥8×8 的块即入列
        let mut visible_enough = false;
        for &(rx, ry, rw, rh) in &region {
            let vl = l.max(rx);
            let vt = t.max(ry);
            let vr = r.min(rx + rw);
            let vb = b.min(ry + rh);
            if vr - vl >= 8 && vb - vt >= 8 {
                visible_enough = true;
                break;
            }
        }
        if visible_enough {
            out.push(ShotWindow {
                x: wx - mx,
                y: wy - my,
                w: ww,
                h: wh,
            });
        }
        // 该窗口盖住的区域从剩余集合里扣除（受影响块拆成上下左右四条）
        let mut next = Vec::with_capacity(region.len() + 4);
        for &(rx, ry, rw, rh) in &region {
            let rr = rx + rw;
            let rb = ry + rh;
            if r <= rx || l >= rr || b <= ry || t >= rb {
                next.push((rx, ry, rw, rh));
                continue;
            }
            let mid_t = t.max(ry);
            let mid_b = b.min(rb);
            if ry < t {
                next.push((rx, ry, rw, t - ry));
            }
            if rb > b {
                next.push((rx, b, rw, rb - b));
            }
            if rx < l && mid_b > mid_t {
                next.push((rx, mid_t, l - rx, mid_b - mid_t));
            }
            if rr > r && mid_b > mid_t {
                next.push((r, mid_t, rr - r, mid_b - mid_t));
            }
        }
        region = next.into_iter().filter(|p| p.2 > 0 && p.3 > 0).collect();
        if region.is_empty() {
            break;
        }
    }
    // 桌面兜底：整个显示器（最大区域；hitWindow 顺序命中时自然最后）
    out.push(ShotWindow {
        x: 0,
        y: 0,
        w: mw,
        h: mh,
    });
    out
}

/// 光标点所在显示器物理参数（找不到 = None，由调用方回落）
#[derive(Clone, Copy)]
pub(crate) struct MonRect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub scale: f32,
}

pub(crate) fn monitor_at(x: i32, y: i32) -> Option<MonRect> {
    for m in xcap::Monitor::all().ok()? {
        let (mx, my) = (m.x().ok()?, m.y().ok()?);
        let (mw, mh) = (m.width().ok()?, m.height().ok()?);
        if x >= mx && x < mx + mw as i32 && y >= my && y < my + mh as i32 {
            return Some(MonRect {
                x: mx,
                y: my,
                w: mw,
                h: mh,
                scale: m.scale_factor().unwrap_or(1.0),
            });
        }
    }
    None
}

// ── 截图会话 ────────────────────────────────────────────────────────────────

/// 捕获+下发进行中标记：拦截连按（begin_session 只在主线程跑，load/store 无竞争）
static SESSION_STARTING: AtomicBool = AtomicBool::new(false);
/// 会话进行中（覆盖窗显示着选区）：热键重按 = 就地重拍；收场即复位
static SESSION_ACTIVE: AtomicBool = AtomicBool::new(false);
/// 覆盖窗内容首帧已上屏（前端 shot_ready 回执）：失焦自毁仅在此之后生效
static SHOT_VISIBLE: AtomicBool = AtomicBool::new(false);
/// 原生保存对话框打开中：对话框会抢走系统焦点，此时豁免覆盖窗的失焦自毁
static SAVE_DIALOG_OPEN: AtomicBool = AtomicBool::new(false);
/// 常驻覆盖窗页面就绪（前端 shot_page_ready 回执，事件监听已注册）：
/// 会话事件在此之前下发会丢，capture 线程等此标记再下发
static SHOT_PAGE_READY: AtomicBool = AtomicBool::new(false);
/// 本次会话起始时刻（millis）：shot_ready 时算感知延迟（log::info 实测口径）；
/// 同时是「捕获进行中」的计时起点（capture_start_is_stale）
static SESSION_T0: AtomicU64 = AtomicU64::new(0);
/// 捕获代次：每场会话 +1。捕获线程迟到返回时若代次已变 = 本场已被更新的
/// 会话取代（上一拍被判卡死后重开），结果丢弃、不碰门闸
static CAPTURE_GEN: AtomicU64 = AtomicU64::new(0);
/// 最近一次下发的会话序号（ShotCapture.seq）：收场事件与 5s 看门狗各带「自己那
/// 一场」的 seq——前端只卸载不比它新的会话，看门狗只判定仍是当前的那一场
/// （2026-12-27 私包验收：就地重拍被迟到的收场事件杀掉 → 连锁误销毁覆盖窗）
static SESSION_SEQ: AtomicU64 = AtomicU64::new(0);

/// `shot-session-end` 事件载荷：seq = 要收的那一场
#[derive(Serialize, Clone)]
struct ShotSessionEnd {
    seq: u64,
}
/// 捕获线程卡死判定阈值（ms）：捕获链路全程有界——DXGI ≤ 4 轮 × 60ms + Map、
/// GDI 回落百毫秒级、等常驻页就绪 ≤ 3s——正常远低于此；超过 = 线程卡在系统
/// 调用里（DWM / 显卡驱动无响应），不会再自己返回
const CAPTURE_STALE_MS: u64 = 5000;

/// 捕获线程是否卡死（纯函数供 test）：「捕获进行中」持续超过 CAPTURE_STALE_MS
/// 即判卡死。旧口径门闸（SESSION_STARTING）只在捕获线程返回时复位——线程卡在
/// 系统调用里就永不复位，之后每次热键都当「连按」忽略，截图从此打不开直到
/// 重启（2026-10-28「热键永久打不开截图」同一形态）。判定卡死 = 复位门闸
/// 重开一场，由代次守卫丢弃迟到的旧结果
pub(crate) fn capture_start_is_stale(now_ms: u64, start_ms: u64) -> bool {
    now_ms.saturating_sub(start_ms) > CAPTURE_STALE_MS
}
/// 最近一次会话的屏幕捕获段耗时 ms（2026-12-24 分段打点：感知延迟一行账）
static LAST_CAP_MS: AtomicU64 = AtomicU64::new(0);
/// 前端压平分段打点（随 shot_ready 上报；相对会话事件到达的毫秒数）
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotFrontMarks {
    /// 会话事件到达 → 定格帧二进制到手（IPC 传输段）
    pub frame_ms: u64,
    /// 帧到手 → 双画布压平完成（putImageData + 首绘段）
    pub flat_ms: u64,
}
/// 5s 看门狗连续未就绪次数：≥2 = 常驻窗页面僵死（WebView2 建窗 0x8007139F
/// 前科机器实证），销毁常驻窗待下按热键冷重建自愈
static READY_FAIL_STREAK: AtomicU32 = AtomicU32::new(0);
/// 当前会话定格帧（RGBA 原始字节，显示器整幅）：shot_frame 经 IPC 二进制
/// 直传前端（putImageData 直绘，无落盘/读回/解码三跳）；收场释放；滚动
/// 截图从内存裁首帧（不再读临时文件）。Arc 包裹（2026-12-24）：shot_frame
/// clone Arc（纳秒）出锁后再拷贝 IPC，全局锁不再被 ~10ms memcpy 占住
static SESSION_FRAME: Mutex<Option<Arc<SessionFrame>>> = Mutex::new(None);
/// 会话定格帧（显示器整幅 RGBA）
pub(crate) struct SessionFrame {
    pub mw: u32,
    pub mh: u32,
    pub rgba: Vec<u8>,
}

/// 滚动截图取第一帧用：从内存定格帧裁出滚动区域（坐标相对显示器；
/// 无会话 = None）
pub(crate) fn session_frame_crop(x: i32, y: i32, w: u32, h: u32) -> Option<image::RgbaImage> {
    let g = SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner());
    let f = g.as_ref()?;
    crop_rgba_rows(f.mw, f.mh, &f.rgba, x, y, w as i32, h as i32)
        .map(|c| image::RgbaImage::from_raw(c.mw, c.mh, c.rgba).expect("裁剪尺寸与数据一致"))
}

/// 从整幅 RGBA 帧按行拷贝裁剪出子帧（免整帧 clone，矩形钳到帧内，裁出
/// 至少 1×1；w/h ≤ 0 或载荷长度不符 = None）。快存/贴图零 IPC 路与滚动
/// 截图首帧共用。独立纯函数供 test。
pub(crate) fn crop_rgba_rows(
    mw: u32,
    mh: u32,
    rgba: &[u8],
    x: i32,
    y: i32,
    w: i32,
    h: i32,
) -> Option<SessionFrame> {
    if mw == 0 || mh == 0 || w <= 0 || h <= 0 || rgba.len() != mw as usize * mh as usize * 4 {
        return None;
    }
    let x0 = x.clamp(0, mw as i32 - 1) as usize;
    let y0 = y.clamp(0, mh as i32 - 1) as usize;
    let cw = (w as u32).min(mw - x0 as u32) as usize;
    let ch = (h as u32).min(mh - y0 as u32) as usize;
    let stride = mw as usize * 4;
    let mut out = Vec::with_capacity(cw * ch * 4);
    for row in y0..y0 + ch {
        let start = row * stride + x0 * 4;
        out.extend_from_slice(&rgba[start..start + cw * 4]);
    }
    Some(SessionFrame {
        mw: cw as u32,
        mh: ch as u32,
        rgba: out,
    })
}

/// 常驻覆盖窗的停靠坐标（虚拟桌面外，任何显示器都够不到）。Windows 把窗口
/// 坐标钳制在 ±32768 内（E2E 实证 -40000 被钳到 -32768），取 -32700：不触
/// 钳制、远离最小化惯例的 -32000，即使 8K 窗宽右缘也仍在屏外
pub(crate) fn park_position() -> PhysicalPosition<i32> {
    PhysicalPosition::new(-32700, -32700)
}

/// DWM Cloak（Windows 8+ 原子隐匿，PowerToys 防闪同款）：窗口对 DWM 保持
/// 完整合成（WebView2 合成器不离场、surface 持续提交），只是不呈现到屏幕
/// ——移动/缩放/换装全部可以在罩内完成，上屏 = 一次「去罩」原子呈现，不
/// 存在任何窗口系统调用瞬间。对比两代旧方案：park 长距离移动（呈现瞬间 =
/// 移动中的窗口，低配 DWM / RDP 会话有单帧黑隙，2026-11-21 用户远程实测
/// 仍在）与 hide/show（SW_HIDE 令合成器离场，show 呈现旧白面）均退役；
/// Cloak 对 RDP/物理屏语义一致，且不依赖 WebView2 透明（透明在部分远程
/// 会话渲染为黑）
#[cfg(windows)]
pub(crate) fn set_cloak(window: &tauri::WebviewWindow, cloak: bool) {
    use windows::Win32::Graphics::Dwm::{DWMWA_CLOAK, DwmSetWindowAttribute};
    if let Ok(hwnd) = window.hwnd() {
        let v: i32 = if cloak { 1 } else { 0 };
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_CLOAK,
                &v as *const i32 as *const core::ffi::c_void,
                std::mem::size_of::<i32>() as u32,
            );
        }
    }
}

/// 非 Windows 回落：移动到屏外（等价旧 park 语义；本项目实运维 Windows）
#[cfg(not(windows))]
pub(crate) fn set_cloak(window: &tauri::WebviewWindow, cloak: bool) {
    if cloak {
        let _ = window.set_position(park_position());
    }
}

/// Cloak 状态查询（Windows DWMWA_CLOAKED）：launch 停靠确认用——Cloak 时代
/// end_session 原位罩住不再位移，旧「outer_position ≤ -32000」检查永远不
/// 成立，滚动/GIF launch 轮询每次白等 500ms 超时才续行（2026-11-21 启动
/// 提速实绩根因）。罩住即摘离合成输出，与「蒙层已离屏」同语义
#[cfg(windows)]
pub(crate) fn is_cloaked(window: &tauri::WebviewWindow) -> bool {
    use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
    if let Ok(hwnd) = window.hwnd() {
        let mut v: i32 = 0;
        unsafe {
            let _ = DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut v as *mut i32 as *mut core::ffi::c_void,
                std::mem::size_of::<i32>() as u32,
            );
        }
        v != 0
    } else {
        false
    }
}

/// 非 Windows 回落：park 位移语义下查坐标（本项目实运维 Windows）
#[cfg(not(windows))]
pub(crate) fn is_cloaked(window: &tauri::WebviewWindow) -> bool {
    window
        .outer_position()
        .map(|p| p.x <= -32000 && p.y <= -32000)
        .unwrap_or(true)
}

/// snow-shot 同款：禁用 DWM 对该窗的显示/隐藏过渡动画，上屏/停靠零渐隐
#[cfg(windows)]
pub(crate) fn disable_dwm_transitions(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::Graphics::Dwm::{DWMWA_TRANSITIONS_FORCEDISABLED, DwmSetWindowAttribute};
    let disable: i32 = 1;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &disable as *const i32 as *const std::ffi::c_void,
            std::mem::size_of::<i32>() as u32,
        );
    }
}

/// 热键/菜单入口：开始一次截图会话。
/// 捕获在后台线程（在 WndProc 里内联跑捕获会冻结整个应用，且 build() 泵消息
/// 期间排队的 WM_HOTKEY 会重入），主线程只做窗口定位与事件下发。
/// begin_session 必须在主线程调用（热键 WndProc / shot_begin 派发均满足）。
/// （全局热键注册已收拢到 commands/hotkeys.rs 的 hotkeys_sync，2026-10-30）
pub(crate) fn begin_session(app: &AppHandle) {
    // 捕获/下发进行中：连按忽略。「进行中」超过 CAPTURE_STALE_MS 不可能是正常
    // 态（捕获链路全程有界）= 捕获线程卡在系统调用里，门闸永不自行复位——
    // 判定卡死即复位重开（2026-12-27 v0.10.0 私包验收加固）
    if SESSION_STARTING.load(Ordering::SeqCst) {
        let t0 = SESSION_T0.load(Ordering::SeqCst);
        if !capture_start_is_stale(millis() as u64, t0) {
            log::debug!("截图热键触发：上一拍仍在进行，忽略");
            return;
        }
        log::warn!(
            "截图捕获线程 {}ms 未返回，判定卡死，复位门闸重开",
            millis().saturating_sub(u128::from(t0))
        );
    }
    // 滚动截图进行中忽略热键（2026-10-29 实测事故：滚动会话上叠加新截图
    // 会话，钩子/定格帧/窗口状态互踩）：预览窗上有「完成/取消」，Esc 同效
    if super::shot_scroll::scroll_active() {
        log::debug!("截图热键触发：滚动截图进行中，忽略");
        return;
    }
    log::debug!("截图热键触发");
    // 常驻覆盖窗缺失（预热未跑完/异常销毁）：现场补建（冷路径），门闸复位
    if app.get_webview_window("shot").is_none() {
        SESSION_ACTIVE.store(false, Ordering::SeqCst);
        SHOT_VISIBLE.store(false, Ordering::SeqCst);
        if let Err(e) = ensure_shot_window(app) {
            log::error!("截图启动失败：{e}");
            return;
        }
    }
    // 会话进行中 = 就地重拍（PixPin 惯例）：先撤蒙层再捕获，否则定格的是
    // 蒙层自己；蒙层经 DWM Cloak 原位摘离合成输出（原子生效，不依赖合成器
    // 追赶位移），捕获侧只留极短余量
    let reentry = SESSION_ACTIVE.load(Ordering::SeqCst);
    if reentry {
        end_session(app);
    }
    SESSION_STARTING.store(true, Ordering::SeqCst);
    SESSION_T0.store(millis() as u64, Ordering::SeqCst);
    let cap_gen = CAPTURE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("shot-capture".into())
        .spawn(move || match capture_session(&app, reentry) {
            Ok(cap) => {
                let app2 = app.clone();
                let dispatch = app.run_on_main_thread(move || {
                    // 被判卡死的旧捕获线程迟到返回：本场已被更新的会话取代，
                    // 结果丢弃。必须先于一切状态写入（含末尾的门闸复位——新一场
                    // 可能仍在捕获中，旧线程不得替它复位）
                    if cap_gen != CAPTURE_GEN.load(Ordering::SeqCst) {
                        log::info!("迟到的截图捕获结果已丢弃（会话已被取代）");
                        return;
                    }
                    if let Some(w) = app2.get_webview_window("shot") {
                        // 移动/缩放前置到透明空壳期（2026-11-21 低配黑屏修复）：
                        // 窗口此刻是上一场收尾后的透明空壳（会话 UI 已卸载，
                        // 页面逐位透明），先把尺寸+目标位置在不可见期调整到位、
                        // 并开整窗穿透（防空壳期拦截用户点击），随后前端画好
                        // 定格帧经 shot_ready 恢复穿透+焦点——上屏路径里不再有
                        // 「长距离移动」，低配 DWM 的呈现间隙无从触发
                        set_cloak(&w, true);
                        let _ = w.set_ignore_cursor_events(true);
                        // 尺寸/位置未变则跳过 set_size/set_position（同屏重拍
                        // 高频路径）：整窗 resize 触发 WebView2 全页重组，弱
                        // 核显上可感（2026-12-24 激活提速）；停靠位 → 位置
                        // 每次必变，只省尺寸
                        if w.outer_size().ok().map(|s| (s.width, s.height))
                            != Some((cap.mw, cap.mh))
                        {
                            let _ = w.set_size(PhysicalSize::new(cap.mw, cap.mh));
                        }
                        if w.outer_position().ok().map(|p| (p.x, p.y)) != Some((cap.mx, cap.my)) {
                            let _ = w.set_position(PhysicalPosition::new(cap.mx, cap.my));
                        }
                        SESSION_ACTIVE.store(true, Ordering::SeqCst);
                        SESSION_SEQ.store(cap.seq, Ordering::SeqCst);
                        if let Err(e) = app2.emit_to("shot", "shot-session", &cap) {
                            log::error!("截图会话下发失败：{e}");
                        }
                        // 5s 看门狗：前端迟迟不回执（页面挂死/事件丢失）就收场
                        // 重置门闸，热键可再按；不强制 show 空白窗（白屏闪屏）。
                        // 连续两次未就绪 = 页面僵死（非偶发丢事件），销毁常驻窗
                        // 让下次热键走冷重建路径自愈（滚动会话 WebView 僵死事故
                        // 2026-10-28：热键从此永久打不开截图，只能重启应用）。
                        // 只管自己这一场（2026-12-27）：5s 后当前会话已换场 = 本场
                        // 已被取代，未就绪与否由新场自己的看门狗判定——否则会把
                        // 刚下发、尚未就绪的新场误判未就绪而收掉，连续两次即误
                        // 销毁覆盖窗
                        let my_seq = cap.seq;
                        let app3 = app2.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(Duration::from_secs(5));
                            if SESSION_SEQ.load(Ordering::SeqCst) != my_seq {
                                return;
                            }
                            if SESSION_ACTIVE.load(Ordering::SeqCst)
                                && !SHOT_VISIBLE.load(Ordering::SeqCst)
                            {
                                let n = READY_FAIL_STREAK.fetch_add(1, Ordering::SeqCst) + 1;
                                log::warn!("截图覆盖窗 5s 未就绪，收场重置（连续第 {n} 次）");
                                end_session(&app3);
                                if n >= 2 {
                                    READY_FAIL_STREAK.store(0, Ordering::SeqCst);
                                    if let Some(w) = app3.get_webview_window("shot") {
                                        log::info!("截图覆盖窗页面连续未就绪，销毁待冷重建自愈");
                                        let _ = w.destroy();
                                    }
                                }
                            }
                        });
                    } else {
                        log::error!("截图会话下发失败：覆盖窗已不存在");
                    }
                    SESSION_STARTING.store(false, Ordering::SeqCst);
                });
                if let Err(e) = dispatch {
                    log::error!("截图任务派发失败：{e}");
                    SESSION_STARTING.store(false, Ordering::SeqCst);
                }
            }
            // 迟到的失败（本场已被取代）同样不碰门闸
            Err(e) if cap_gen != CAPTURE_GEN.load(Ordering::SeqCst) => {
                log::info!("迟到的截图捕获失败已忽略（会话已被取代）：{e}");
            }
            Err(e) => {
                log::error!("截图启动失败：{e}");
                SESSION_STARTING.store(false, Ordering::SeqCst);
            }
        });
    if let Err(e) = spawned {
        SESSION_STARTING.store(false, Ordering::SeqCst);
        log::error!("截图启动失败：捕获线程启动失败：{e}");
    }
}

/// 后台线程：定格光标所在显示器 + 写会话图 + 枚举可截窗口
fn capture_session(app: &AppHandle, reentry: bool) -> Result<ShotCapture, String> {
    if reentry {
        // Cloak 时代余量（2026-11-21）：end_session 原位罩住即从合成输出摘除，
        // 捕获不会定格旧蒙版——30ms 仅为 DWM 属性生效余量（旧 140ms 是位移
        // 停靠时代的合成器追赶余量，纯叠加在重拍感知延迟上，已无必要）
        std::thread::sleep(Duration::from_millis(30));
    }
    let cur = app
        .cursor_position()
        .map_err(|e| format!("无法获取光标位置：{e}"))?;
    let (cx, cy) = (cur.x.round() as i32, cur.y.round() as i32);
    let mon = monitor_at(cx, cy).ok_or("未找到光标所在显示器")?;
    let t0 = std::time::Instant::now();

    // 可截窗口枚举与屏幕捕获并行（互不依赖，2026-10-30 响应速度优化）：
    // 枚举含逐窗口 DWM 调用（窗口多时 5-50ms），藏在 DXGI 捕获（4K
    // ~60-100ms）里整段消隐——两者都坐在热键→定格上屏的关键路径上
    let mon_key = (mon.x, mon.y, mon.w as i32, mon.h as i32);
    let enum_thread =
        std::thread::spawn(move || visible_shot_targets(&enum_windows_abs(mon_key), mon_key));

    // DXGI Desktop Duplication 优先（4K ~60-100ms，会话保活零初始化），任何
    // 不满足回落 xcap/GDI
    let img = crate::commands::shot_dxgi::capture(&mon)
        .or_else(|| xcap_capture(&mon))
        .ok_or("屏幕捕获失败（DXGI 与 GDI 均不可用）")?;
    let cap_ms = u64::from(t0.elapsed().as_millis() as u32);
    LAST_CAP_MS.store(cap_ms, Ordering::Relaxed);
    log::debug!("截图计时：捕获 {cap_ms}ms");

    // 定格帧留在内存：shot_frame 经 IPC 二进制直传前端 putImageData 直绘，
    // 滚动截图从内存裁剪——不再有 BMP 落盘/asset 读回/解码三跳（各 ~100ms 级）
    let seq = millis();
    let (fw, fh) = (img.width(), img.height());
    *SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner()) = Some(Arc::new(SessionFrame {
        mw: fw,
        mh: fh,
        rgba: img.into_raw(),
    }));

    // 等常驻页就绪（事件监听注册完成）再下发，会话事件不丢；超 3s 照发
    // （看门狗兜底）——只发生在启动后头几秒预热未完成的极端时序
    let t_wait = std::time::Instant::now();
    while !SHOT_PAGE_READY.load(Ordering::SeqCst) {
        if t_wait.elapsed() >= Duration::from_secs(3) {
            log::warn!("截图覆盖窗页面 3s 未就绪，照发会话（可能丢失）");
            break;
        }
        std::thread::sleep(Duration::from_millis(8));
    }

    // 枚举线程早于捕获启动，此刻通常早已完成（join 即取）；极小概率线程
    // panic 则现场补枚举一次兜底
    let windows = match enum_thread.join() {
        Ok(w) => w,
        Err(_) => visible_shot_targets(&enum_windows_abs(mon_key), mon_key),
    };

    Ok(ShotCapture {
        mx: mon.x,
        my: mon.y,
        mw: mon.w,
        mh: mon.h,
        scale: mon.scale as f64,
        seq: seq as u64,
        cx: (cx - mon.x).clamp(0, mon.w as i32 - 1),
        cy: (cy - mon.y).clamp(0, mon.h as i32 - 1),
        windows,
        cap_ms,
    })
}

/// xcap（GDI）回落捕获：DXGI 不可用（HDR/旋转/独占全屏/安全桌面等）时兜底
fn xcap_capture(mon: &MonRect) -> Option<image::RgbaImage> {
    xcap::Monitor::all()
        .ok()?
        .into_iter()
        .find(|m| m.x().ok() == Some(mon.x) && m.y().ok() == Some(mon.y))?
        .capture_image()
        .ok()
}

/// 确保常驻覆盖窗存在（启动预热与热键冷路径共用）。idle 态仅挂 ShotHost
/// 空壳监听会话事件；建窗一次，之后所有会话复用，不再销毁。建好即停靠屏幕
/// 外并保持「可见」：合成器持续在场，会话上屏只是一次原子移动（防闪白）
pub(crate) fn ensure_shot_window(app: &AppHandle) -> Result<(), String> {
    if app.get_webview_window("shot").is_some() {
        return Ok(());
    }
    let boot = serde_json::json!({ "window": "shot-idle" });
    let win = WebviewWindowBuilder::new(app, "shot", WebviewUrl::App("shot.html".into()))
        .additional_browser_args(crate::commands::shot::WEBVIEW_BROWSER_ARGS)
        .title("X-Dir 截图")
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .shadow(false)
        // 透明窗兜底：即便极端时序下有陈旧帧先上屏，也是透出真实桌面而非
        // 白屏（shot.html 的 html/body 已是 transparent）；会话 UI 本身有
        // 定格图铺底，透明不影响观感
        .transparent(true)
        // 不可见窗口默认 focused(true) 在部分 WebView2 上聚焦异常（wry#1798）；
        // show() 后再 set_focus()，保险起见显式关闭
        .focused(false)
        .visible(false)
        .initialization_script(format!("window.__BOOT__ = {boot};"))
        .build()
        .map_err(|e| format!("创建截图覆盖窗失败：{e}"))?;
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        disable_dwm_transitions(hwnd);
    }
    // 先停靠屏幕外再放行可见：页面在屏外加载呈现（rAF 全速、合成器不离场），
    // 热键首按即有「已渲染完毕」的窗体可原子上屏
    let _ = win.set_position(park_position());
    set_cloak(&win, true);
    let _ = win.show();
    // 失焦自动收会话（QQ 惯例）：全屏置顶蒙层失焦后 Esc/Enter 全部失效，
    // 留在屏上形同卡死。仅在内容首帧上屏（SHOT_VISIBLE）后生效；保存对话框
    // 抢焦点时豁免；滚动截图会话期豁免（begin 装钩/建窗期间焦点可能短暂
    // 抖动，此时收场会清掉刚裁好的定格帧 →「无进行中的截图会话」静默失败，
    // 2026-10-29「点击滚动截图没反应」事故链在案）。常驻窗不销毁，销毁只发
    // 生在应用退出/异常（门闸复位即可，会话文件由下次启动 cleanup_stale 兜底）
    let app2 = app.clone();
    win.on_window_event(move |e| match e {
        tauri::WindowEvent::Focused(false)
            if SHOT_VISIBLE.load(Ordering::SeqCst)
                && !SAVE_DIALOG_OPEN.load(Ordering::SeqCst)
                && !super::shot_scroll::scroll_active() =>
        {
            end_session(&app2);
        }
        tauri::WindowEvent::Destroyed => {
            SESSION_ACTIVE.store(false, Ordering::SeqCst);
            SHOT_VISIBLE.store(false, Ordering::SeqCst);
            SHOT_PAGE_READY.store(false, Ordering::SeqCst);
        }
        _ => {}
    });
    Ok(())
}

/// 伴生会话窗启动预热（lib.rs setup 与 ensure_shot_window 同址调用）：
/// 遮罩窗（shot-frame）/控制条（shot-bar）/长图预览窗（shot-scroll）首场
/// 前预建并停靠屏外保持可见——WebView2 冷建 300ms+ 的首场直显空窗与 hide/
/// show 循环闪白（2026-11-21 用户报告 GIF/长截图/低配三入口黑屏闪烁）从
/// 根上消除；预热 boot 用占位几何，会话开场经换装事件重绘 + shot_ready
/// 原子上屏。冷建回退分支（各 show_* 内）同口径：停靠+可见+就绪门控
pub fn ensure_session_windows(app: &AppHandle) {
    // 遮罩窗：整屏透明 + 整窗穿透（滚动/GIF 共用，ScrollFrame 组件）
    if app.get_webview_window("shot-frame").is_none() {
        let boot = serde_json::json!({
            "window": "frame", "x": 0, "y": 0, "w": 96, "h": 80, "scale": 1.0,
        });
        if let Ok(w) =
            WebviewWindowBuilder::new(app, "shot-frame", WebviewUrl::App("shot.html".into()))
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .title("X-Dir 截图")
                .decorations(false)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .shadow(false)
                .transparent(true)
                .focused(false)
                .visible(false)
                .initialization_script(format!("window.__BOOT__ = {boot};"))
                .build()
        {
            let _ = w.set_ignore_cursor_events(true);
            #[cfg(windows)]
            if let Ok(hwnd) = w.hwnd() {
                disable_dwm_transitions(hwnd);
            }
            set_cloak(&w, true);
            // 停靠屏外兜底：预热窗 Builder 未设位置会落在 Windows 默认级联
            // 位（主屏左上角），Cloak 万一失效即现形桌面（2026-11-21 实绩）
            let _ = w.set_position(park_position());
            let _ = w.set_size(PhysicalSize::new(800, 600));
            let _ = w.show();
        }
    }
    // 控制条：滚动条/GIF 浮条共用（ScrollBar/GifBar 组件按 boot.window 换装）
    if app.get_webview_window("shot-bar").is_none() {
        let boot = serde_json::json!({
            "window": "gifbar", "fps": 12, "barOn": true, "barSteps": 40,
            "cursorOn": true, "staticKeep": 2, "colors": 256, "lossy": 0, "scale": 100,
        });
        if let Ok(w) =
            WebviewWindowBuilder::new(app, "shot-bar", WebviewUrl::App("shot.html".into()))
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .title("X-Dir 截图")
                .decorations(false)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .shadow(false)
                // 窗体透明（贴图窗同先例）：卡片四周环留（CSS margin 顶4/侧16/
                // 底28）要透出桌面承载阴影——缺此旗 WebView2 表面本体白色，
                // 页面透明也透不出去（2026-11-22 用户反馈「工具栏底部白色区域」）
                .transparent(true)
                .focused(false)
                .visible(false)
                .initialization_script(format!("window.__BOOT__ = {boot};"))
                .build()
        {
            #[cfg(windows)]
            if let Ok(hwnd) = w.hwnd() {
                disable_dwm_transitions(hwnd);
            }
            set_cloak(&w, true);
            let _ = w.set_position(park_position());
            // 占位尺寸 = GIF 全宽 840 × (行面 44 + 环留 32)，实际尺寸由各
            // 会话 show_* 按显示器 scale 重设（停靠屏外不可见，近似无妨）
            let _ = w.set_size(PhysicalSize::new(840, 76));
            let _ = w.show();
        }
    }
    // 长图预览窗（ScrollPreview 组件）
    if app.get_webview_window("shot-scroll").is_none() {
        let boot = serde_json::json!({ "window": "scroll-preview", "w": 170, "h": 300 });
        if let Ok(w) =
            WebviewWindowBuilder::new(app, "shot-scroll", WebviewUrl::App("shot.html".into()))
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .title("X-Dir 截图")
                .decorations(false)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .shadow(false)
                .transparent(true) // 同 shot-bar：圆角卡 + 余量区透出桌面
                .focused(false)
                .visible(false)
                .initialization_script(format!("window.__BOOT__ = {boot};"))
                .build()
        {
            #[cfg(windows)]
            if let Ok(hwnd) = w.hwnd() {
                disable_dwm_transitions(hwnd);
            }
            set_cloak(&w, true);
            let _ = w.set_position(park_position());
            let _ = w.set_size(PhysicalSize::new(200, 320));
            let _ = w.show();
        }
    }
}

/// 收场：停靠常驻覆盖窗到屏幕外回到 idle（不销毁、不 SW_HIDE），清会话状态
/// 与定格帧（33MB 内存即还），并通知前端卸载会话 UI（释放画布内存）
pub(crate) fn end_session(app: &AppHandle) {
    SESSION_ACTIVE.store(false, Ordering::SeqCst);
    SHOT_VISIBLE.store(false, Ordering::SeqCst);
    *SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner()) = None;
    if let Some(w) = app.get_webview_window("shot") {
        // 原位罩住（不移动）：下一场开场在罩内完成尺寸/位置调整
        set_cloak(&w, true);
        // 停靠是投给事件循环的异步消息，而 emit 直达 webview——若立即通知
        // 前端卸载会话 UI，可能在窗口真正离屏前触发一帧多余重绘。延迟一拍
        // 等停靠呈现后再卸载（此后重绘全部发生在屏幕外，不可见）。
        // 载荷带「要收的这一场」的 seq（2026-12-27）：就地重拍会紧跟着下发新
        // 会话，静屏快路径下新会话事件 ~45ms 即达前端，早于这 80ms 的延迟收场
        // ——无条件卸载会把刚重拍的新会话杀掉（覆盖层闪没，随后 5s 看门狗记
        // 「未就绪」，连锁误销毁覆盖窗）。前端只卸载不比该 seq 新的会话
        let end = ShotSessionEnd {
            seq: SESSION_SEQ.load(Ordering::SeqCst),
        };
        let app2 = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            let _ = app2.emit_to("shot", "shot-session-end", end);
        });
    }
}

/// 伴生会话窗（shot-frame 遮罩 / shot-bar 控制条 / shot-scroll 预览）就绪
/// 待落位目标：(x, y, 预置窗宽)。show_* 只设尺寸 + 换装事件，不上屏；前端
/// 首帧绘出调 shot_ready 后才原子上屏。窗口全程「停靠屏外且可见」（合成器
/// 不离场，同主覆盖窗口径，2026-11-21 低配闪屏修复），上屏 = 一次原子移动。
/// 预置窗宽仅浮条 >0（2026-11-22 居中修复）：浮条在 ready 前已按内容实宽
/// 自适应缩窗（IPC 顺序保证缩窗命令先于 ready 执行），预置 x 按 launch 全宽
/// （840/310·scale）计算——ready 时按「预置宽 - 当前实宽」的一半右移，条心
/// 回到选区中轴；缩窗与落位两步全程罩内完成，无可见跳动
static SESSION_WINDOW_POS: Mutex<[Option<(i32, i32, i32)>; 3]> = Mutex::new([None, None, None]);

/// 预置伴生窗落位目标（launch 线程在换装事件发出**之前**调用——消除「前端
/// 先画完回执、pending 未设」竞态）；label = shot-frame / shot-bar / shot-scroll，
/// w = 预置窗宽物理像素（浮条 >0，其余 0 = 落位不做宽度补偿）
pub(crate) fn set_session_window_pos(label: &str, pos: (i32, i32, i32)) {
    let idx = match label {
        "shot-frame" => 0,
        "shot-bar" => 1,
        "shot-scroll" => 2,
        _ => return,
    };
    SESSION_WINDOW_POS.lock().unwrap_or_else(|p| p.into_inner())[idx] = Some(pos);
}

/// 覆盖窗/贴图窗/结果窗/伴生窗内容首帧就绪后由前端调用：此刻才真正可见。
/// 主覆盖窗的移动已前置到会话开场透明空壳期（2026-11-21 低配黑屏修复：
/// 「画好后再长距离移动」在低配 DWM 上有呈现间隙）——这里只恢复指针接收
/// （开场为防拦截用户操作已开穿透）；伴生窗 = 停靠位原子移动上屏；
/// show 仅作异常兜底（窗口若处于真隐藏态）
///
/// `marks`（2026-12-24 分段打点）：前端 ShotOverlay 的四节点耗时
/// （事件到达→帧到手→压平完成，相对事件到达的 ms），与 Rust 侧采集段
/// 拼成感知延迟一行账，低配机器定向优化给数据
#[tauri::command]
pub fn shot_ready(
    window: tauri::WebviewWindow,
    marks: Option<ShotFrontMarks>,
) -> Result<(), String> {
    let label = window.label();
    if label == "shot" || label == "shot-result" || label.starts_with("pin-") {
        if label == "shot" {
            let _ = window.set_ignore_cursor_events(false);
            set_cloak(&window, false);
        }
        window.show().map_err(|e| e.to_string())?;
        if label == "shot" {
            SHOT_VISIBLE.store(true, Ordering::SeqCst);
            READY_FAIL_STREAK.store(0, Ordering::SeqCst);
            let t0 = SESSION_T0.load(Ordering::SeqCst);
            if t0 > 0 {
                let total = millis().saturating_sub(u128::from(t0));
                let cap = LAST_CAP_MS.load(Ordering::Relaxed);
                if let Some(m) = marks.as_ref().filter(|_| cap > 0) {
                    log::info!(
                        "截图感知延迟 {total}ms（采集 {cap}ms · 事件→帧 {}ms · 帧压平 {}ms）",
                        m.frame_ms,
                        m.flat_ms
                    );
                } else {
                    log::info!("截图感知延迟 {total}ms");
                }
            }
            window.set_focus().map_err(|e| e.to_string())?;
        }
    } else if label == "shot-frame" || label == "shot-bar" || label == "shot-scroll" {
        let idx = match label {
            "shot-frame" => 0,
            "shot-bar" => 1,
            _ => 2,
        };
        let moved = SESSION_WINDOW_POS.lock().unwrap_or_else(|p| p.into_inner())[idx].take();
        // 只有真实会话（launch 线程已预置落位目标）才去罩上屏；预热期首绘
        // 回执（moved=None）必须原位罩内待命——伴生窗预热停靠在默认级联位
        // 置（非屏外），无条件去罩会把三个窗直接亮在桌面左上角（2026-11-21
        // 用户报告「桌面左上角出现灰色区域」实绩）
        if let Some((mut x, y, preset_w)) = moved {
            // 浮条宽度补偿（2026-11-22 居中修复）：前端缩窗先于本命令执行
            // （同 webview IPC 顺序 + 主线程串行），当前实宽已是内容自适应宽
            // ——预置 x 按全宽计算，右移「预置宽 - 实宽」的一半让条心对准
            // 选区中轴。若缩窗尚未落地（cur_w = 预置宽），差值 0 = 原样落位，
            // 随后的缩窗自带居中重定位，两种顺序殊途同归
            let mut cur_w_log = -1;
            let x0 = x;
            if preset_w > 0
                && let Ok(size) = window.outer_size()
            {
                cur_w_log = i32::try_from(size.width).unwrap_or(-1);
                x += (preset_w - cur_w_log) / 2;
            }
            log::info!(
                "伴生窗落位 {label}：预置 x={x0} y={y} 预置宽 {preset_w} 实宽 {cur_w_log} → 落位 x={x}"
            );
            let _ = window.set_position(PhysicalPosition::new(x, y));
            set_cloak(&window, false);
            window.show().map_err(|e| e.to_string())?;
            // 控制条要接键盘（Enter/Esc）
            if label == "shot-bar" {
                window.set_focus().map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// 常驻覆盖窗页面就绪回执（事件监听已注册）：Rust 侧放行会话事件下发
#[tauri::command]
pub fn shot_page_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "shot" {
        SHOT_PAGE_READY.store(true, Ordering::SeqCst);
    }
    Ok(())
}

/// 会话定格帧二进制直传（snow-shot 同款 ipc::Response 路线）：前端收到
/// shot-session 后 invoke 本命令拿 RGBA 原始字节，putImageData 直绘——
/// 替代「BMP 落盘 → asset 协议读回 → 浏览器解码」三跳（各 ~100ms 级）。
/// 空响应 = 无进行中的会话（前端展示加载失败兜底）
#[tauri::command]
pub fn shot_frame() -> tauri::ipc::Response {
    // clone Arc（纳秒）先出锁，~33MB memcpy 在锁外做（InvokeResponseBody 需
    // owned Vec，这一次拷贝不可免）——全局锁不再被 4K 拷贝占住，滚动首帧
    // session_frame_crop 等并发读者不受阻塞（2026-12-24 激活提速）
    let f = {
        let g = SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner());
        g.as_ref().map(Arc::clone)
    };
    match f {
        Some(f) => tauri::ipc::Response::new(f.rgba.clone()),
        None => tauri::ipc::Response::new(Vec::new()),
    }
}

/// 热键/菜单入口：开始一次截图会话（异步派发，立即返回）
#[tauri::command]
pub async fn shot_begin(app: AppHandle) -> Result<(), String> {
    // begin_session 依赖主线程串行（SESSION_STARTING 的 load/store 无锁假设）
    let app2 = app.clone();
    app.run_on_main_thread(move || begin_session(&app2))
        .map_err(|e| format!("截图任务派发失败：{e}"))
}

/// 关闭覆盖窗会话（完成/取消后的收尾）：隐藏常驻窗回到 idle
#[tauri::command]
pub fn shot_close(app: AppHandle) -> Result<(), String> {
    end_session(&app);
    Ok(())
}

/// 截图准星键盘微调（WASD/方向键，物理像素相对位移）：GetCursorPos 后
/// SetCursorPos 移动真实光标——移动本身生成 WM_MOUSEMOVE，覆盖窗的
/// pointermove 正常驱动十字线/放大镜/预选窗口跟随，前端无需手动重绘；
/// Shift 加速由前端换算成大步长再传入。仅截图会话内有意义，无会话
/// 状态可查（命令无副作用安全性），直接执行。
#[tauri::command]
pub fn shot_nudge_cursor(dx: i32, dy: i32) -> Result<(), String> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, SetCursorPos};
    let mut pt = POINT::default();
    unsafe {
        GetCursorPos(&mut pt).map_err(|e| format!("GetCursorPos 失败：{e}"))?;
        SetCursorPos(pt.x + dx, pt.y + dy).map_err(|e| format!("SetCursorPos 失败：{e}"))?;
    }
    Ok(())
}

// ── 三个完成动作：复制 / 贴图 / 保存 ────────────────────────────────────────

/// 复制 PNG dataURL 到剪贴板（回落路径）：base64 解码 + PNG 解码 + 写剪贴板
/// 全部在 blocking 线程（同步命令在主线程跑，4K dataURL 解码 ~百 ms 会卡住
/// 全部窗口的窗口管理操作，2026-10-30 响应速度优化）
#[tauri::command]
pub async fn shot_copy(app: AppHandle, data_url: String) -> Result<(), String> {
    log::debug!("剪贴板走 dataURL 回落路径（{} 字节）", data_url.len());
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode_data_url(&data_url)?;
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("PNG 解码失败：{e}"))?
            .to_rgba8();
        let (w, h) = img.dimensions();
        write_clipboard_image(&app, w, h, &img.into_raw())
    })
    .await
    .map_err(|e| format!("复制线程失败：{e}"))?
}

/// 帧头解析：前 16 字节 = [width u32 LE][height u32 LE][x i32 LE][y i32 LE]
/// + RGBA 载荷（copy/stage/pin 原始直传共用；x/y 仅贴图落位使用，其余填 0）。
///
/// 独立成纯函数供 test。
fn parse_frame_header(bytes: &[u8]) -> Option<(u32, u32, i32, i32, &[u8])> {
    if bytes.len() < 16 {
        return None;
    }
    let w = u32::from_le_bytes(bytes[0..4].try_into().ok()?);
    let h = u32::from_le_bytes(bytes[4..8].try_into().ok()?);
    let x = i32::from_le_bytes(bytes[8..12].try_into().ok()?);
    let y = i32::from_le_bytes(bytes[12..16].try_into().ok()?);
    if w == 0 || h == 0 {
        return None;
    }
    Some((w, h, x, y, &bytes[16..]))
}

/// PNG 快速编码（CompressionType::Fast = fdeflate 后端，4K 约百 ms 级，
/// 对话框打开期间在后台线程并行执行）
fn encode_png_fast(mw: u32, mh: u32, rgba: Vec<u8>) -> Result<Vec<u8>, String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    let mut buf = std::io::Cursor::new(Vec::new());
    image::RgbaImage::from_raw(mw, mh, rgba)
        .ok_or("帧尺寸与数据不符")?
        .write_with_encoder(PngEncoder::new_with_quality(
            &mut buf,
            CompressionType::Fast,
            FilterType::Adaptive,
        ))
        .map_err(|e| format!("PNG 编码失败：{e}"))?;
    Ok(buf.into_inner())
}

/// 暂存的选区帧（保存/贴图的 RGBA 原始字节，前端合成结果）
static STAGED_FRAME: Mutex<Option<SessionFrame>> = Mutex::new(None);

/// 复制选区到剪贴板（感知优先路径）：前端把选区合成结果以 RGBA 原始字节
/// 经 ipc 二进制（fetch POST octet-stream）直传——免「canvas PNG 编码 /
/// base64 膨胀传输 / JSON 解析 / PNG 解码」四道工序（4K 整屏省 ~0.5-2s）。
/// 请求体 = [w u32 LE][h u32 LE][RGBA...]；前端失败时回落 shot_copy dataURL
/// 路径，两条路并存。帧头解析在主线程（微秒级），写剪贴板（4K CF_DIB
/// ~百 ms）在 blocking 线程——主线程零卡顿，返回时序不变（写完才回）
#[tauri::command]
pub async fn shot_copy_raw(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let (w, h, rgba): (u32, u32, Vec<u8>) = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => {
            let Some((w, h, _, _, _)) = parse_frame_header(b) else {
                return Err("帧头不合法".into());
            };
            (w, h, b[16..].to_vec())
        }
        _ => return Err("需要二进制请求体".into()),
    };
    if rgba.len() != w as usize * h as usize * 4 {
        return Err(format!(
            "RGBA 尺寸不符：{} 字节 ≠ {}×{}×4",
            rgba.len(),
            w,
            h
        ));
    }
    let t0 = std::time::Instant::now();
    let kb = rgba.len() / 1024;
    let r = tauri::async_runtime::spawn_blocking(move || write_clipboard_image(&app, w, h, &rgba))
        .await
        .map_err(|e| format!("复制线程失败：{e}"))?;
    log::debug!(
        "剪贴板直传：{}×{} {}KB，写剪贴板 {}ms（后台线程）",
        w,
        h,
        kb,
        t0.elapsed().as_millis()
    );
    r
}

/// 写入位图到剪贴板：Windows 走原生 CF_DIB（clip.rs 行式转换，4K 全屏
/// ~百 ms 级——剪贴板插件的逐像素路径 debug 下 4K 要 2.3s，滚动长图复用
/// 此路）；其他平台走 tauri 剪贴板插件。纯 Win32 调用，任意线程可用
pub(crate) fn write_clipboard_image(
    _app: &AppHandle,
    w: u32,
    h: u32,
    rgba: &[u8],
) -> Result<(), String> {
    #[cfg(windows)]
    return crate::clip::set_image(w, h, rgba);
    #[cfg(not(windows))]
    {
        use tauri_plugin_clipboard_manager::ClipboardExt;
        _app.clipboard()
            .write_image(&tauri::image::Image::new(rgba, w, h))
            .map_err(|e| format!("写入剪贴板失败：{e}"))
    }
}

/// 复制零 IPC 快路：无标注时合成结果像素与会话定格帧一致，前端只传选区
/// 整数矩形，Rust 进程内从 SESSION_FRAME 裁剪后直写剪贴板——免前端
/// getImageData（GPU→CPU 同步回读）与整幅选区 RGBA 跨进程拷贝；写完才返回
/// 供前端收场（点击→剪贴板就绪 ~50ms，且消除「先收场、贴上时还没写完」的
/// 竞态）。裁剪在主线程（行拷贝毫秒级），写剪贴板（4K CF_DIB ~百 ms）在
/// blocking 线程——同步命令留在主线程会卡住所有窗口的窗口管理操作
/// （2026-10-30 响应速度优化）。有标注或失败时前端回落 shot_copy_raw /
/// dataURL 路径
#[tauri::command]
pub async fn shot_copy_crop(app: AppHandle, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    let cropped = {
        let g = SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner());
        let Some(f) = g.as_ref() else {
            log::warn!("复制快存失败：无会话定格帧");
            return Err("无会话定格帧".into());
        };
        match crop_rgba_rows(f.mw, f.mh, &f.rgba, x, y, w, h) {
            Some(c) => c,
            None => {
                log::warn!(
                    "复制快存失败：裁剪矩形不合法（帧 {}×{}，请求 {},{} {}×{}）",
                    f.mw,
                    f.mh,
                    x,
                    y,
                    w,
                    h
                );
                return Err("复制裁剪矩形不合法".into());
            }
        }
    };
    let t0 = std::time::Instant::now();
    let (cw, ch, rgba) = (cropped.mw, cropped.mh, cropped.rgba);
    tauri::async_runtime::spawn_blocking(move || write_clipboard_image(&app, cw, ch, &rgba))
        .await
        .map_err(|e| {
            log::warn!("复制快存写剪贴板失败：{e}");
            format!("复制线程失败：{e}")
        })??;
    log::debug!(
        "复制快存：定格帧裁剪 {}×{}（零 IPC 路），写剪贴板 {}ms（后台线程）",
        cw,
        ch,
        t0.elapsed().as_millis()
    );
    Ok(())
}

/// 选区 OCR 文字识别：Rust 进程内从 SESSION_FRAME 裁剪选区（与 shot_copy_crop
/// 同一套物理像素整数矩形口径），PNG 快速编码后交 Windows.Media.Ocr 纯识别
///（cliphist::ocr_png_text，不写剪贴板——结果面板由用户编辑后自行复制）。
/// 裁剪在主线程（行拷贝毫秒级），OCR（秒级重活）在 blocking 线程——
/// 同步命令留在主线程会卡住所有窗口的窗口管理操作（本仓库既定约定）
#[tauri::command]
pub async fn shot_ocr(x: i32, y: i32, w: i32, h: i32) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let _ = (x, y, w, h);
        return Err("OCR 仅 Windows 支持".into());
    }
    #[cfg(windows)]
    {
        let png = {
            let g = SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner());
            let Some(f) = g.as_ref() else {
                return Err("无会话定格帧".into());
            };
            let cropped = match crop_rgba_rows(f.mw, f.mh, &f.rgba, x, y, w, h) {
                Some(c) => c,
                None => {
                    log::warn!(
                        "OCR 失败：裁剪矩形不合法（帧 {}×{}，请求 {},{} {}×{}）",
                        f.mw,
                        f.mh,
                        x,
                        y,
                        w,
                        h
                    );
                    return Err("OCR 裁剪矩形不合法".into());
                }
            };
            encode_png_fast(cropped.mw, cropped.mh, cropped.rgba)?
        };
        tauri::async_runtime::spawn_blocking(move || crate::cliphist::ocr_png_text(&png))
            .await
            .map_err(|e| format!("OCR 线程失败：{e}"))?
    }
}

/// 暂存选区帧（保存/贴图第一步）：RGBA 原始字节进内存，随后 shot_save_raw
/// 开对话框 / shot_pin_raw 建贴图窗——把「PNG 编码 + base64 传输」从点击到
/// 对话框的关键路径上整体移除
#[tauri::command]
pub fn shot_stage_raw(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b,
        _ => return Err("需要二进制请求体".into()),
    };
    let Some((w, h, _, _, rgba)) = parse_frame_header(bytes) else {
        return Err("帧头不合法".into());
    };
    if rgba.len() != w as usize * h as usize * 4 {
        return Err(format!(
            "RGBA 尺寸不符：{} 字节 ≠ {}×{}×4",
            rgba.len(),
            w,
            h
        ));
    }
    *STAGED_FRAME.lock().unwrap_or_else(|p| p.into_inner()) = Some(SessionFrame {
        mw: w,
        mh: h,
        rgba: rgba.to_vec(),
    });
    Ok(())
}

/// 零 IPC 快存暂存：无标注时合成结果像素与会话定格帧一致，前端只传选区
/// 整数矩形，Rust 进程内从 SESSION_FRAME 按行裁剪进 STAGED_FRAME——免前端
/// getImageData（JS 同步读全选区像素）与整幅选区 RGBA 跨进程拷贝；有标注
/// 或本命令失败时前端仍走 shot_stage_raw 合成直传
#[tauri::command]
pub fn shot_stage_crop(x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    let cropped = {
        let g = SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner());
        let f = g.as_ref().ok_or("无会话定格帧")?;
        crop_rgba_rows(f.mw, f.mh, &f.rgba, x, y, w, h).ok_or("裁剪矩形不合法")?
    };
    log::debug!(
        "快存暂存：定格帧裁剪 {}×{}（零 IPC 路）",
        cropped.mw,
        cropped.mh
    );
    *STAGED_FRAME.lock().unwrap_or_else(|p| p.into_inner()) = Some(cropped);
    Ok(())
}

/// 保存暂存帧：对话框立即打开（帧已在内存），PNG 编码（Fast 档）在对话框
/// 打开期间于后台线程并行执行，选完路径即刻写盘
#[tauri::command]
pub async fn shot_save_raw(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let frame = STAGED_FRAME
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
        .ok_or("无暂存帧")?;
    SAVE_DIALOG_OPEN.store(true, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        // 编码线程与对话框并行：用户选路径的同时 PNG 已在编码
        let (tx, rx) = std::sync::mpsc::channel::<Result<Vec<u8>, String>>();
        let enc = std::thread::spawn(move || {
            let _ = tx.send(encode_png_fast(frame.mw, frame.mh, frame.rgba));
        });
        let name = format!("截图_{}.png", local_stamp());
        let picked = app
            .dialog()
            .file()
            .add_filter("PNG 图片", &["png"])
            .set_file_name(&name)
            .set_parent(&window)
            .blocking_save_file();
        SAVE_DIALOG_OPEN.store(false, Ordering::SeqCst);
        let _ = enc.join();
        let encoded = rx.recv().map_err(|e| format!("编码线程失败：{e}"))??;
        match picked {
            None => Ok(None),
            Some(p) => {
                let path = p.into_path().map_err(|e| format!("路径解析失败：{e}"))?;
                std::fs::write(&path, encoded).map_err(|e| format!("保存失败：{e}"))?;
                Ok(Some(path.to_string_lossy().into_owned()))
            }
        }
    })
    .await
    .map_err(|e| {
        SAVE_DIALOG_OPEN.store(false, Ordering::SeqCst);
        format!("保存线程失败：{e}")
    })?
}

#[tauri::command]
pub fn shot_pin(
    app: AppHandle,
    data_url: String,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
) -> Result<(), String> {
    log::debug!(
        "贴图 dataURL 入口：{} 字符，落位=({x},{y})，{w}×{h}",
        data_url.len()
    );
    if w < 8 || h < 8 || w > 20000 || h > 20000 {
        log::warn!("贴图 dataURL 拒绝：尺寸非法 {w}×{h}");
        return Err("贴图尺寸非法".into());
    }
    // base64 解码 + 落盘在建窗线程（2026-10-30 响应速度优化：同步命令在主
    // 线程跑，4K dataURL 解码 ~百 ms 会卡住全部窗口的窗口管理操作）
    spawn_pin_zoomed(
        &app,
        PinSpawn {
            source: PinSource::PngDataUrl(data_url),
            x,
            y,
            w,
            h,
            zoom: 1.0,
            dw: w,
            dh: h,
        },
    )
}

/// 贴图内容来源：建窗线程内落成临时文件后再建窗（三类共用一条线程路径）
pub(crate) enum PinSource {
    /// 源文件的专属副本（滚动长图贴图：源临时 PNG 随结果窗销毁清理）
    CopyFile(std::path::PathBuf),
    /// RGBA 帧直接落盘 BMP（编码 memcpy 级，浏览器原生显示）
    Frame(SessionFrame),
    /// PNG dataURL（前端回落路径）：base64 解码后落盘
    PngDataUrl(String),
}

/// 贴图窗落位参数（图像区 = 显示矩形；boot.w/h = 原始像素）
pub(crate) struct PinSpawn {
    pub(crate) source: PinSource,
    /// 图像区显示矩形左上（虚拟桌面物理坐标）
    pub(crate) x: i32,
    pub(crate) y: i32,
    /// 图像原始物理尺寸
    pub(crate) w: i32,
    pub(crate) h: i32,
    /// 初始缩放（滚轮缩放延续）
    pub(crate) zoom: f64,
    /// 图像区显示尺寸（= w/h × zoom 取整）
    pub(crate) dw: i32,
    pub(crate) dh: i32,
}

/// 贴图窗阴影余量（CSS 像素口径 ×scale 转物理）：窗口四周外扩的透明阴影
/// 渲染区（2026-10-30 定案「贴图四周默认透明阴影」）。36css 承载参考图二次
/// 定案的双层柔和大阴影（0 12px 40px 扩散 ≈ 52px，36 处尾段 alpha<0.01
/// 裁掉不可见）；图像区仍按传入矩形精确落位，窗口位置左/上移 pad、尺寸
/// 加 2×pad
fn pin_shadow_pad(scale: f64) -> i32 {
    (36.0 * scale).round() as i32
}

/// 建贴图窗共用核心（截图贴图与滚动长图贴图共用）：图像区按 (x,y,dw,dh)
/// 显示矩形落位；boot.w/h = 原始像素、zoom = 初始缩放（滚轮缩放延续）。
/// 建窗在专用线程执行（2026-10-30 死锁链修复）：无论命令内联（同步命令
/// 本身在主线程）还是 run_on_main_thread 投递，build() 的内部等待都在
/// 主循环自己的执行路径上——WebView2 建窗握手与事件循环互相等待即挂死
/// （贴图直传入口后 build 永不返回，带/不带调试端口均实证；WebView 已建
/// 到 about:blank 后握手卡死），后续覆盖窗页面失联（下一会话 5s 看门狗
/// 连挂）、看门狗 destroy 后进程全挂（Responding:False）。专用线程让
/// build 的内部派发落到空闲主循环上完成（与启动期 ensure_shot_window
/// 同效）。2026-10-30 响应速度优化：内容就绪（BMP 编码 / dataURL 解码 /
/// 副本拷贝）与显示器探测也全部移入本线程——同步命令留在主线程会卡住
/// 全部窗口的窗口管理操作（贴图拖动的 set_position 同样被拖累）。
/// 蒙层在场不参与该死锁链（2026-10-30 闪动修复 E2E 复验）；窗口 show 后
/// 发 pin-shown，前端据此收蒙层（贴图原地顶替选区的时序）——蒙层盖住
/// 编码+建窗全程，贴图出现总时序不变
pub(crate) fn spawn_pin_zoomed(app: &AppHandle, p: PinSpawn) -> Result<(), String> {
    let app2 = app.clone();
    std::thread::Builder::new()
        .name("pin-window".into())
        .spawn(move || {
            let Some(file) = materialize_pin_file(p.source) else {
                return;
            };
            let scale = monitor_at(p.x + p.dw / 2, p.y + p.dh / 2)
                .map(|m| m.scale as f64)
                .unwrap_or(1.0);
            let pad = pin_shadow_pad(scale);
            let boot = serde_json::json!({
                "window": "pin",
                "file": file.to_string_lossy(),
                "w": p.w,
                "h": p.h,
                "scale": scale,
                "zoom": p.zoom,
                "pad": pad,
            });
            let spec = PinWindowSpec {
                label: format!("pin-{}", millis()),
                boot,
                file,
                x: p.x,
                y: p.y,
                w: p.dw,
                h: p.dh,
                pad,
            };
            if let Err(e) = build_pin_window(&app2, spec) {
                log::error!("贴图窗创建失败：{e}");
            }
        })
        .map_err(|e| format!("贴图建窗线程启动失败：{e}"))?;
    Ok(())
}

/// 贴图内容落成临时文件（建窗线程内执行；失败返回 None 只记日志——蒙层
/// 由前端 2.5s 兜底收场，本线程无法把错误送回前端）
fn materialize_pin_file(source: PinSource) -> Option<std::path::PathBuf> {
    let dir = shot_dir();
    if let Err(e) = std::fs::create_dir_all(&dir) {
        log::error!("贴图：创建临时目录失败：{e}");
        return None;
    }
    match source {
        PinSource::CopyFile(src) => {
            let dst = dir.join(format!("pin_{}.png", millis()));
            match std::fs::copy(&src, &dst) {
                Ok(_) => Some(dst),
                Err(e) => {
                    log::error!("贴图副本创建失败：{e}");
                    None
                }
            }
        }
        PinSource::Frame(frame) => {
            let dst = dir.join(format!("pin_{}.bmp", millis()));
            let img = match image::RgbaImage::from_raw(frame.mw, frame.mh, frame.rgba) {
                Some(i) => i,
                None => {
                    log::error!("贴图：帧尺寸与数据不符");
                    return None;
                }
            };
            match img.save_with_format(&dst, image::ImageFormat::Bmp) {
                Ok(()) => Some(dst),
                Err(e) => {
                    log::error!("贴图写盘失败：{e}");
                    None
                }
            }
        }
        PinSource::PngDataUrl(data_url) => {
            let bytes = match decode_data_url(&data_url) {
                Ok(b) => b,
                Err(e) => {
                    log::error!("贴图：{e}");
                    return None;
                }
            };
            let dst = dir.join(format!("pin_{}.png", millis()));
            match std::fs::write(&dst, &bytes) {
                Ok(()) => Some(dst),
                Err(e) => {
                    log::error!("贴图写盘失败：{e}");
                    None
                }
            }
        }
    }
}

/// 贴图窗创建参数（建窗线程打包，过 clippy 参数上限）
struct PinWindowSpec {
    label: String,
    boot: serde_json::Value,
    file: std::path::PathBuf,
    /// 图像区显示矩形（物理像素；窗口 = 显示矩形外扩 pad）
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    /// 阴影余量（物理像素）
    pad: i32,
}

/// 建窗线程内执行：建窗 + 落位（图像区精确、窗口含阴影余量）+ 临时文件清理钩子
fn build_pin_window(app: &AppHandle, spec: PinWindowSpec) -> Result<(), String> {
    let (label, x, y, w, h, pad) = (&spec.label, spec.x, spec.y, spec.w, spec.h, spec.pad);
    let win = WebviewWindowBuilder::new(app, label.as_str(), WebviewUrl::App("shot.html".into()))
        .additional_browser_args(crate::commands::shot::WEBVIEW_BROWSER_ARGS)
        .title("X-Dir 贴图")
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .shadow(false)
        // 透明兜底：img onLoad 回执后 show，仍可能有陈旧帧先上屏——透出桌面
        // 好过白闪（与覆盖窗同族处理）；四周余量区透出桌面承载阴影
        .transparent(true)
        .focused(false)
        .visible(false)
        .initialization_script(format!("window.__BOOT__ = {};", spec.boot))
        .build()
        .map_err(|e| format!("创建贴图窗口失败：{e}"))?;
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        disable_dwm_transitions(hwnd);
    }
    log::debug!("贴图窗 build 返回：label={label}");
    win.set_position(PhysicalPosition::new(x - pad, y - pad))
        .map_err(|e| {
            log::warn!("贴图 set_position 失败：{e}");
            e.to_string()
        })?;
    win.set_size(PhysicalSize::new(
        (w + pad * 2).max(1) as u32,
        (h + pad * 2).max(1) as u32,
    ))
    .map_err(|e| {
        log::warn!("贴图 set_size 失败：{e}");
        e.to_string()
    })?;
    let pin_file = spec.file;
    win.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Destroyed) {
            let _ = std::fs::remove_file(&pin_file);
        }
    });
    // 贴图不抢焦点（Snipaste 惯例）：贴完继续手头工作
    win.show().map_err(|e| e.to_string())?;
    // 上屏回执（2026-10-30 闪动修复）：覆盖层据此收蒙层——先 show 后收，
    // 贴图原地顶替选区、遮罩随后退场；滚动结果窗无监听者，事件静默无害
    let _ = app.emit("pin-shown", label);
    log::debug!("贴图窗已建并 show：label={label} 图像区=({x},{y},{w},{h}) pad={pad}");
    Ok(())
}

/// 保存为文件：原生保存对话框（阻塞版跑在 blocking 线程）→ 写盘，返回路径
/// （用户取消 = null）。对话框以调用窗为 parent——覆盖窗全屏置顶，无主的
/// 对话框会被压在其后，看起来「没弹出来」
#[tauri::command]
pub async fn shot_save_data(
    app: AppHandle,
    window: tauri::WebviewWindow,
    data_url: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let bytes = decode_data_url(&data_url)?;
    SAVE_DIALOG_OPEN.store(true, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        let name = format!("截图_{}.png", local_stamp());
        let picked = app
            .dialog()
            .file()
            .add_filter("PNG 图片", &["png"])
            .set_file_name(&name)
            .set_parent(&window)
            .blocking_save_file();
        // 对话框已收场，解除覆盖窗失焦豁免
        SAVE_DIALOG_OPEN.store(false, Ordering::SeqCst);
        match picked {
            None => Ok(None),
            Some(p) => {
                let path = p.into_path().map_err(|e| format!("路径解析失败：{e}"))?;
                std::fs::write(&path, &bytes).map_err(|e| format!("保存失败：{e}"))?;
                Ok(Some(path.to_string_lossy().into_owned()))
            }
        }
    })
    .await
    .map_err(|e| {
        SAVE_DIALOG_OPEN.store(false, Ordering::SeqCst);
        format!("保存线程失败：{e}")
    })?
}

/// 贴图窗拖动会话（2026-10-30「卡顿→闪动→抖动」三轮手感修复的终案）：
/// JS 侧逐 pointermove 发 setPosition 无论怎么合帧/串行，都要经过
/// 「页面事件 → IPC → SetWindowPos」链路，坐标快照过期与到达时序不匀
/// 不可避免地产生抖动。改为 Rust 线程内 6ms 轮询 GetCursorPos 直接驱动
/// set_position（125Hz、读的是 OS 权威光标、与 WebView 事件投递完全解耦）；
/// 抓取偏移 = 按下时光标 - 窗口位。左键松开（GetAsyncKeyState 轮询）自动
/// 结束，JS 的 stop 命令仅作冗余兜底。
static PIN_DRAG_ACTIVE: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn shot_pin_drag_start(window: tauri::WebviewWindow) -> Result<(), String> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    if PIN_DRAG_ACTIVE.swap(true, Ordering::SeqCst) {
        return Ok(()); // 已有拖动会话
    }
    let mut cur = POINT::default();
    unsafe {
        GetCursorPos(&mut cur).map_err(|e| format!("GetCursorPos 失败：{e}"))?;
    }
    let pos = window
        .outer_position()
        .map_err(|e| format!("outer_position 失败：{e}"))?;
    let (ox, oy) = (cur.x - pos.x, cur.y - pos.y);
    std::thread::Builder::new()
        .name("pin-drag".into())
        .spawn(move || {
            let mut last = (i32::MIN, i32::MIN);
            let mut steps = 0u32;
            let mut errs = 0u32;
            while PIN_DRAG_ACTIVE.load(Ordering::SeqCst) {
                // 左键已松开 → 收场（高位为 1 = 按下）
                let pressed = unsafe {
                    (windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(i32::from(
                        windows::Win32::UI::Input::KeyboardAndMouse::VK_LBUTTON.0,
                    )) as u16)
                        & 0x8000
                        != 0
                };
                if !pressed {
                    break;
                }
                let mut p = POINT::default();
                if unsafe { GetCursorPos(&mut p).is_ok() } && (p.x, p.y) != last {
                    last = (p.x, p.y);
                    if let Err(e) = window.set_position(PhysicalPosition::new(p.x - ox, p.y - oy)) {
                        errs += 1;
                        if errs <= 3 {
                            log::warn!("贴图拖动 set_position 失败：{e}");
                        }
                    } else {
                        steps += 1;
                    }
                }
                std::thread::sleep(Duration::from_millis(6));
            }
            log::debug!("贴图拖动会话收场：{steps} 步成功 / {errs} 步失败");
            PIN_DRAG_ACTIVE.store(false, Ordering::SeqCst);
        })
        .map_err(|e| format!("贴图拖动线程启动失败：{e}"))?;
    Ok(())
}

/// 冗余兜底：正常由 GetAsyncKeyState 检测松键收场
#[tauri::command]
pub fn shot_pin_drag_stop() {
    PIN_DRAG_ACTIVE.store(false, Ordering::SeqCst);
}

/// 贴图（感知优先路径）：RGBA 原始字节直传，落盘为 BMP（编码 memcpy 级，
/// 浏览器原生显示）——免 PNG 编码/解码；前端失败回落 shot_pin dataURL 路径
#[tauri::command]
pub fn shot_pin_raw(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => {
            log::debug!("贴图直传入口：{} 字节", b.len());
            b
        }
        _ => return Err("需要二进制请求体".into()),
    };
    let Some((w, h, x, y, rgba)) = parse_frame_header(bytes) else {
        log::warn!("贴图直传拒绝：帧头不合法");
        return Err("帧头不合法".into());
    };
    let (w, h) = (w as i32, h as i32);
    if w < 8 || h < 8 || w > 20000 || h > 20000 {
        return Err("贴图尺寸非法".into());
    }
    if rgba.len() != w as usize * h as usize * 4 {
        return Err(format!(
            "RGBA 尺寸不符：{} 字节 ≠ {}×{}×4",
            rgba.len(),
            w,
            h
        ));
    }
    pin_from_frame(
        &app,
        SessionFrame {
            mw: w as u32,
            mh: h as u32,
            rgba: rgba.to_vec(),
        },
        x,
        y,
    )
}

/// 贴图零 IPC 快路：无标注时前端只传选区整数矩形与屏幕落位，Rust 进程内
/// 从会话定格帧裁剪——免前端 getImageData 与整幅选区 RGBA 跨进程拷贝；
/// 失败时前端回落 shot_pin_raw / shot_pin dataURL 路径
#[tauri::command]
pub fn shot_pin_crop(
    app: AppHandle,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    sx: i32,
    sy: i32,
) -> Result<(), String> {
    log::debug!("贴图快路入口：rect=({x},{y},{w},{h}) 落位=({sx},{sy})");
    if w < 8 || h < 8 || w > 20000 || h > 20000 {
        log::warn!("贴图快路拒绝：尺寸非法 {w}×{h}");
        return Err("贴图尺寸非法".into());
    }
    let cropped = {
        let g = SESSION_FRAME.lock().unwrap_or_else(|p| p.into_inner());
        let f = g.as_ref().ok_or("无会话定格帧")?;
        crop_rgba_rows(f.mw, f.mh, &f.rgba, x, y, w, h).ok_or("贴图裁剪矩形不合法")?
    };
    log::debug!(
        "贴图快存：定格帧裁剪 {}×{}（零 IPC 路）",
        cropped.mw,
        cropped.mh
    );
    pin_from_frame(&app, cropped, sx, sy)
}

/// RGBA 帧建贴图窗（shot_pin_raw 直传与 shot_pin_crop 快存共用）：BMP 编码
/// 落盘在建窗线程（编码 memcpy 级，浏览器原生显示；主线程零阻塞）
fn pin_from_frame(app: &AppHandle, frame: SessionFrame, x: i32, y: i32) -> Result<(), String> {
    let (w, h) = (frame.mw as i32, frame.mh as i32);
    spawn_pin_zoomed(
        app,
        PinSpawn {
            source: PinSource::Frame(frame),
            x,
            y,
            w,
            h,
            zoom: 1.0,
            dw: w,
            dh: h,
        },
    )
}

/// 本地时间戳 yyyymmdd_hhmmss（GetLocalTime，免 chrono；同 fs 模块口径）
pub(crate) fn local_stamp() -> String {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::SYSTEMTIME;
        use windows::Win32::System::SystemInformation::GetLocalTime;
        let st: SYSTEMTIME = unsafe { GetLocalTime() };
        format!(
            "{:04}{:02}{:02}_{:02}{:02}{:02}",
            st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond
        )
    }
    #[cfg(not(windows))]
    {
        millis().to_string()
    }
}

// ── 全局热键 ────────────────────────────────────────────────────────────────
// 截图热键的注册已收拢到 commands/hotkeys.rs 的 hotkeys_sync（§3.7，
// 2026-10-30）：多热键并存需单点全量重建，shot_register_hotkey 退役。

#[cfg(test)]
mod tests {
    use super::visible_shot_targets;

    const MON: (i32, i32, i32, i32) = (0, 0, 1920, 1080);

    fn rects(v: &[super::ShotWindow]) -> Vec<(i32, i32, i32, i32)> {
        v.iter().map(|w| (w.x, w.y, w.w, w.h)).collect()
    }

    #[test]
    fn 完全被盖住的后层窗口不出现() {
        // 前：全屏窗；后：完全被前窗盖住的窗口
        let z = [(0, 0, 1920, 940), (200, 200, 800, 600)];
        let v = visible_shot_targets(&z, MON);
        assert_eq!(
            rects(&v),
            vec![(0, 0, 1920, 940), (0, 0, 1920, 1080)],
            "只剩前层窗口 + 桌面兜底"
        );
    }

    #[test]
    fn 部分露出的后层窗口保留且按z序在前() {
        // 前：左半屏；后：右侧大窗（右半露出）
        let z = [(0, 0, 1000, 1080), (500, 0, 1420, 1080)];
        let v = visible_shot_targets(&z, MON);
        assert_eq!(
            rects(&v),
            vec![(0, 0, 1000, 1080), (500, 0, 1420, 1080), (0, 0, 1920, 1080)]
        );
    }

    #[test]
    fn 露出宽度不足8像素的后层窗口不出现() {
        // 后窗只剩 4px 露出（碎边），视为噪声
        let z = [(0, 0, 1920, 1076), (0, 0, 1920, 1080)];
        let v = visible_shot_targets(&z, MON);
        assert_eq!(rects(&v), vec![(0, 0, 1920, 1076), (0, 0, 1920, 1080)]);
    }

    #[test]
    fn 任务栏形态的底层窄条保留() {
        // 前：占上部；后：底部 60px 任务栏完整露出
        let z = [(0, 0, 1920, 1020), (0, 1020, 1920, 60)];
        let v = visible_shot_targets(&z, MON);
        assert_eq!(
            rects(&v),
            vec![(0, 0, 1920, 1020), (0, 1020, 1920, 60), (0, 0, 1920, 1080)]
        );
    }

    #[test]
    fn 无候选时仅桌面兜底() {
        let v = visible_shot_targets(&[], MON);
        assert_eq!(rects(&v), vec![(0, 0, 1920, 1080)]);
    }

    #[test]
    fn ocr无会话帧时报错不panic() {
        // 测试进程不产生截图会话，SESSION_FRAME 恒空：命令应报「无会话定格帧」。
        // 裁剪数学由 crop_rows_tests 锁定、OCR 识别本体由 cliphist 真机测试锁定
        let err = tauri::async_runtime::block_on(super::shot_ocr(10, 10, 200, 100)).unwrap_err();
        assert_eq!(err, "无会话定格帧");
    }

    #[test]
    fn 其他显示器的窗口被忽略() {
        // 候选全部在右侧第二屏（MON 之外）
        let z = [(1920, 0, 1920, 1080), (2000, 100, 800, 600)];
        let v = visible_shot_targets(&z, MON);
        assert_eq!(rects(&v), vec![(0, 0, 1920, 1080)]);
    }

    #[test]
    fn 捕获进行中超时才判卡死() {
        use super::{CAPTURE_STALE_MS, capture_start_is_stale};
        // 正常态（捕获 ≤ 3.2s：DXGI/GDI + 等页面就绪上限）与刚起步的连按都不判
        assert!(!capture_start_is_stale(0, 0), "刚起步不是卡死");
        assert!(
            !capture_start_is_stale(3_200, 0),
            "启动期等页面就绪 ≤ 3s 仍属正常"
        );
        assert!(
            !capture_start_is_stale(CAPTURE_STALE_MS, 0),
            "恰好到阈值不判"
        );
        // 超过阈值 = 卡在系统调用里
        assert!(capture_start_is_stale(CAPTURE_STALE_MS + 1, 0));
        assert!(capture_start_is_stale(60_000, 10_000));
        // 时钟回拨（now < start）：saturating 得 0，不误判
        assert!(!capture_start_is_stale(5, 9_000));
    }

    #[test]
    fn 跨屏窗口按本屏内部分参与遮挡() {
        // 窗口 A 跨屏（本屏内 0..960），窗口 B 在其右侧露出，C 被重叠区盖住
        let z = [
            (0, 0, 960, 1080),    // A：本屏左半
            (900, 0, 1000, 1080), // B：901..1920 露出
            (950, 100, 400, 400), // C：完全落在 A∪B 已覆盖区
        ];
        let v = visible_shot_targets(&z, MON);
        let r = rects(&v);
        assert_eq!(r[0], (0, 0, 960, 1080));
        assert_eq!(r[1], (900, 0, 1000, 1080));
        assert!(!r.contains(&(950, 100, 400, 400)), "被覆盖的 C 不应入列");
        assert_eq!(*r.last().unwrap(), (0, 0, 1920, 1080));
    }
}

#[cfg(test)]
mod copy_header_tests {
    use super::parse_frame_header;

    #[test]
    fn 帧头解析宽高与载荷() {
        let mut b = vec![0u8; 16];
        b[0..4].copy_from_slice(&1920u32.to_le_bytes());
        b[4..8].copy_from_slice(&1080u32.to_le_bytes());
        b.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
        let (w, h, x, y, rgba) = parse_frame_header(&b).expect("应解析成功");
        assert_eq!((w, h, x, y), (1920, 1080, 0, 0));
        assert_eq!(rgba.len(), 8);
    }

    #[test]
    fn png快速编码可回读() {
        // 2×2 已知像素 → Fast 编码 → 内存解码回读校验
        let rgba = vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 9, 9, 255];
        let encoded = super::encode_png_fast(2, 2, rgba.clone()).expect("编码成功");
        let decoded = image::load_from_memory(&encoded)
            .expect("可解码")
            .to_rgba8();
        assert_eq!(decoded.dimensions(), (2, 2));
        assert_eq!(decoded.into_raw(), rgba);
    }

    #[test]
    fn png编码拒绝尺寸不符的数据() {
        assert!(super::encode_png_fast(2, 2, vec![0; 7]).is_err());
    }

    #[test]
    fn 帧头过短或零尺寸拒绝() {
        assert!(parse_frame_header(&[0u8; 8]).is_none());
        let mut b = vec![0u8; 16];
        assert!(parse_frame_header(&b).is_none(), "零尺寸拒绝");
        b[0..4].copy_from_slice(&10u32.to_le_bytes());
        b[4..8].copy_from_slice(&5u32.to_le_bytes());
        let (w, h, x, y, rgba) = parse_frame_header(&b).expect("非零尺寸应通过");
        assert_eq!((w, h, x, y), (10, 5, 0, 0));
        assert!(rgba.is_empty());
    }
}

#[cfg(test)]
mod crop_rows_tests {
    use super::crop_rgba_rows;

    /// 4×3 帧像素 = [y*40 + x*10 + c]（c = 通道序），便于逐字节断言
    fn frame() -> Vec<u8> {
        let mut v = Vec::with_capacity(4 * 3 * 4);
        for y in 0..3u8 {
            for x in 0..4u8 {
                v.extend_from_slice(&[x, y, x + y, 255]);
            }
        }
        v
    }

    #[test]
    fn 整幅裁剪等于原帧() {
        let c = crop_rgba_rows(4, 3, &frame(), 0, 0, 4, 3).expect("应成功");
        assert_eq!((c.mw, c.mh), (4, 3));
        assert_eq!(c.rgba, frame());
    }

    #[test]
    fn 偏移裁剪逐行拷贝正确() {
        // 裁 (1,1) 起 2×1：应取到帧内像素 (1,1) 与 (2,1)
        let c = crop_rgba_rows(4, 3, &frame(), 1, 1, 2, 1).expect("应成功");
        assert_eq!((c.mw, c.mh), (2, 1));
        assert_eq!(c.rgba, vec![1, 1, 2, 255, 2, 1, 3, 255]);
    }

    #[test]
    fn 越界矩形钳制到帧内() {
        // 负起点钳到 0；宽高超出右/下边界截断
        let c = crop_rgba_rows(4, 3, &frame(), -5, -7, 100, 100).expect("应成功");
        assert_eq!((c.mw, c.mh), (4, 3));
        assert_eq!(c.rgba, frame());
        let c = crop_rgba_rows(4, 3, &frame(), 2, 1, 100, 100).expect("应成功");
        assert_eq!((c.mw, c.mh), (2, 2));
        assert_eq!(
            c.rgba,
            vec![2, 1, 3, 255, 3, 1, 4, 255, 2, 2, 4, 255, 3, 2, 5, 255]
        );
    }

    #[test]
    fn 非法入参拒绝() {
        assert!(
            crop_rgba_rows(4, 3, &frame(), 0, 0, 0, 3).is_none(),
            "宽 0 拒绝"
        );
        assert!(
            crop_rgba_rows(4, 3, &frame(), 0, 0, 4, -1).is_none(),
            "负高拒绝"
        );
        assert!(crop_rgba_rows(0, 0, &[], 0, 0, 1, 1).is_none(), "空帧拒绝");
        assert!(
            crop_rgba_rows(4, 3, &[0u8; 47], 0, 0, 1, 1).is_none(),
            "载荷长度不符拒绝"
        );
    }
}

/// 屏闪探针（#[ignore] 手跑：`cargo test --lib flash_probe -- --ignored
/// --nocapture`，需真实桌面会话 + dev 版应用在运行）：高频连拍主屏中心区域
/// ~4.6s，800ms 时 SendInput 默认热键 Ctrl+Alt+A 触发一次真实截图会话，逐帧
/// 打印平均亮度时间线并把触发窗口内全部帧落盘 PNG（%TEMP%/xdir-flash-probe/），
/// 供逐帧人检「黑屏闪烁」是否存在/持续几帧。结束发送 Esc 收场。
#[cfg(test)]
mod flash_probe {
    #[test]
    #[ignore = "屏闪取证（连拍主屏 + 真实触发截图，需桌面会话）"]
    fn flash_probe() {
        use std::time::Instant;
        let mon = xcap::Monitor::all()
            .unwrap()
            .into_iter()
            .find(|m| m.x().ok() == Some(0) && m.y().ok() == Some(0))
            .expect("找不到主显示器");
        let (mw, mh) = (mon.width().unwrap_or(1920), mon.height().unwrap_or(1080));
        // 中心区域 1000×600：全屏级黑闪必然落入该区域
        let (rx, ry, rw, rh) = (
            (mw as i32 - 480).max(0) / 2,
            (mh as i32 - 300).max(0) / 2,
            480u32.min(mw),
            300u32.min(mh),
        );
        let dir = std::env::temp_dir().join("xdir-flash-probe");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let luma_of = |img: &image::RgbaImage| -> f32 {
            let (w, h) = img.dimensions();
            let px = img.as_raw();
            let (mut sum, mut n) = (0u64, 0u64);
            for y in (0..h as usize).step_by(6) {
                for x in (0..w as usize).step_by(6) {
                    let p = (y * w as usize + x) * 4;
                    sum += u64::from(px[p]) * 299
                        + u64::from(px[p + 1]) * 587
                        + u64::from(px[p + 2]) * 114;
                    n += 1;
                }
            }
            (sum / (n * 1000)) as f32
        };
        #[cfg(windows)]
        let send_combo = || {
            use windows::Win32::UI::Input::KeyboardAndMouse::{
                KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, keybd_event,
            };
            let seq: [u8; 3] = [0x11, 0x12, 0x41]; // Ctrl Alt A
            unsafe {
                for code in seq {
                    keybd_event(code, 0, KEYBD_EVENT_FLAGS(0), 0);
                }
                for code in seq.into_iter().rev() {
                    keybd_event(code, 0, KEYEVENTF_KEYUP, 0);
                }
            }
        };
        let send_esc = || {
            #[cfg(windows)]
            unsafe {
                use windows::Win32::UI::Input::KeyboardAndMouse::{
                    KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, keybd_event,
                };
                keybd_event(0x1B, 0, KEYBD_EVENT_FLAGS(0), 0);
                keybd_event(0x1B, 0, KEYEVENTF_KEYUP, 0);
            }
        };
        let t0 = Instant::now();
        let mut timeline: Vec<(u128, f32)> = Vec::new();
        let mut saved = 0usize;
        let mut triggered = false;
        let mut idx = 0usize;
        loop {
            let t = t0.elapsed().as_millis();
            if t > 12000 {
                break;
            }
            // 触发判定先于抓拍：拍下的是触发后的屏幕
            if !triggered && t >= 1500 {
                triggered = true;
                println!("── t={t}ms 触发 Ctrl+Alt+A ──");
                #[cfg(windows)]
                send_combo();
            }
            if let Ok(frame) = mon.capture_region(rx as u32, ry as u32, rw, rh) {
                let img = image::RgbaImage::from_raw(rw, rh, frame.into_raw()).unwrap();
                let luma = luma_of(&img);
                if (1200..11600).contains(&t) {
                    let name = dir.join(format!("f{idx:04}_t{t}ms_{luma:.0}.png"));
                    let _ = img.save(&name);
                    saved += 1;
                }
                timeline.push((t, luma));
            }
            idx += 1;
        }
        send_esc();
        println!("共 {idx} 帧，落盘 {saved} 张 → {}", dir.display());
        for (t, l) in &timeline {
            println!(
                "t={:>5}ms luma={:>6.1} {}",
                t,
                l,
                "#".repeat((*l / 8.0) as usize)
            );
        }
    }
}
