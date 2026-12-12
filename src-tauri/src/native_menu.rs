//! V3 双轨右键菜单（§3.3）：默认仍是自绘菜单（视觉一致），Shift+右键 /
//! “显示更多选项”弹出系统原生 IContextMenu——包含“打开方式”、第三方扩展
//! （7-Zip / Git / 杀毒等）全部动词。多选要求同目录（Shell 数组绑定的惯例限制）。
//!
//! 呼出提速（2026-11-25 用户需求「优化打开更多系统选项的速度」）：绑定与查询
//! 走**常驻 STA 工作线程**——① 线程一次性 CoInitializeEx 且永不反初始化，
//! 第三方 shell 扩展进程内服务器（DLL）随首次调用常驻，免去每次 CoInit/CoUninit
//! 的卸载重载抖动；② QueryContextMenu（全量枚举扩展动词，重型扩展可达秒级）
//! 离开主线程，枚举期间 UI 不再冻结；③ 启动空闲预热（`warm`）把 DLL 首载成本
//! 移出用户第一次右键的关键路径。
//!
//! ⚠ 显示必须在 owner 窗口线程（2026-11-26 修复「更多系统选项没有反应」）：
//! TrackPopupMenu 的菜单模态循环绑死调用线程与 owner 窗口的输入队列——
//! 在工作线程上跨线程跟踪 owner=主窗时**立即返回 cmd=0 且静默成功**（实测
//! 复现：SetForegroundWindow 成功、QueryContextMenu 正常，TrackPopupMenu
//! 秒回，无菜单无报错，前端 await 收到 Ok）。故流程 = 工作线程枚举 →
//! `run_on_main_thread` 主线程 SetForeground + TrackPopupMenu → 回传命令号 →
//! 工作线程 InvokeCommand（IContextMenu 所在 STA，跨套间直调有死锁风险）。
//! 菜单弹出的模态时长内主线程停驻在 TrackPopupMenu，与历史同步命令版行为一致。
//!
//! ⚠ IContextMenu2/3 消息转发（2026-12-12 修复「二级菜单无法展开」）：WinRAR /
//! 坚果云（LogicNP EZNamespaceExtensions 系）等扩展的弹层项依赖宿主在菜单
//! 跟踪期间把 WM_INITMENUPOPUP / WM_DRAWITEM / WM_MEASUREITEM / WM_MENUCHAR
//! 转发给 IContextMenu2/3::HandleMenuMsg(2)——Explorer 同款义务。不转发则
//! INITMENUPOPUP 动态补项不发生、自绘项（图标）零宽/空白 = 「子菜单展不开」。
//! shell 聚合（CDefaultContextMenu）按「子菜单首项命令号 → 所属处理器」映射
//! 转发（ReactOS CDefaultContextMenu::HandleMenuMsg2 同构），本进程实测：子菜单
//! 为空时聚合直接 E_FAIL 拒转，故处理器均以静态/占位项保底、收到转发再刷新。
//! 跨线程义务落地 = 工作线程把 QI 到的 IC3（退化 IC2）经
//! CoMarshalInterThreadInterfaceInStream 交给主线程，主线程 SetWindowSubclass
//! 转发（代理跨套间调用回到 IC 所在 STA），期间工作线程等待改为消息泵
//! （STA 代理调用以窗口消息送达，不泵则转发呼叫永久悬空）。同套间直调
//! HandleMenuMsg 会踩处理器 DLL 的线程仿射状态（EZ 系框架按 STA 存 TLS），
//! marshal 代理是唯一 COM 正确通道。

use std::sync::OnceLock;
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};

use tauri::AppHandle;
use windows::Win32::Foundation::{HWND, POINT, WAIT_TIMEOUT};
use windows::Win32::System::Com::Marshal::CoMarshalInterThreadInterfaceInStream;
use windows::Win32::System::Com::StructuredStorage::CoGetInterfaceAndReleaseStream;
use windows::Win32::System::Com::{
    COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize, IStream,
};
use windows::Win32::UI::Controls::{DRAWITEMSTRUCT, MEASUREITEMSTRUCT, ODT_MENU};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    BHID_SFUIObject, CMF_NORMAL, CMIC_MASK_PTINVOKE, CMINVOKECOMMANDINFO, CMINVOKECOMMANDINFOEX,
    DefSubclassProc, IContextMenu, IContextMenu2, IContextMenu3, RemoveWindowSubclass,
    SHCreateShellItemArrayFromIDLists, SHParseDisplayName, SetWindowSubclass,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreatePopupMenu, DestroyMenu, DispatchMessageW, GetCursorPos, HMENU, MSG, MWMO_INPUTAVAILABLE,
    MsgWaitForMultipleObjectsEx, PM_REMOVE, PeekMessageW, QS_ALLINPUT, SetForegroundWindow,
    TPM_LEFTALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON, TPM_TOPALIGN, TrackPopupMenuEx,
    TranslateMessage, WM_DRAWITEM, WM_INITMENUPOPUP, WM_MEASUREITEM, WM_MENUCHAR,
};
use windows::core::{Interface, PCSTR, PCWSTR};

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 主线程转发的消息集合（四消息之外的照常走 DefSubclassProc）
const FWD_MESSAGES: &[u32] = &[WM_INITMENUPOPUP, WM_DRAWITEM, WM_MEASUREITEM, WM_MENUCHAR];

/// 主线程 subclass 状态：解组出的转发接口（主线程持代理引用、菜单收场即释）
struct FwdMenuMsgs {
    ic3: Option<IContextMenu3>,
    ic2: Option<IContextMenu2>,
}

/// 工作线程任务：弹菜单（模态至用户收场，经 reply 回执）或空闲预热
enum Job {
    Show {
        paths: Vec<String>,
        owner: isize,
        /// 菜单锚点（屏幕物理坐标）= 前端自定义菜单的呼出点换算值；None 兜底
        /// 取 IPC 到达瞬间光标
        anchor: Option<(i32, i32)>,
        app: AppHandle,
        reply: Sender<Result<(), String>>,
    },
    Warm {
        path: String,
    },
}

/// 常驻 STA 工作线程的任务通道（懒创建，进程生命周期存活）
fn menu_sender() -> Sender<Job> {
    static TX: OnceLock<Sender<Job>> = OnceLock::new();
    TX.get_or_init(spawn_worker).clone()
}

fn spawn_worker() -> Sender<Job> {
    let (tx, rx) = channel::<Job>();
    let _ = std::thread::Builder::new()
        .name("shell-menu".into())
        .spawn(move || worker_loop(rx));
    tx
}

fn worker_loop(rx: Receiver<Job>) {
    // STA 一次性初始化、线程退出才反初始化：shell 扩展 DLL 自此常驻进程
    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    while let Ok(job) = rx.recv() {
        match job {
            Job::Show {
                paths,
                owner,
                anchor,
                app,
                reply,
            } => {
                let r = show(&paths, HWND(owner as *mut _), anchor, &app);
                let _ = reply.send(r);
            }
            Job::Warm { path } => {
                let _ = warm_query(&path);
            }
        }
    }
    if hr.is_ok() {
        unsafe { CoUninitialize() };
    }
}

/// 命令入口（async）：任务交给工作线程并等待回执。前端 await 语义不变
/// （菜单关闭后才 resolve；失败文案走既有 catch → 灵动岛回执）
pub async fn show_async(
    paths: Vec<String>,
    owner: isize,
    anchor: Option<(i32, i32)>,
    app: AppHandle,
) -> Result<(), String> {
    let (reply_tx, reply_rx) = channel();
    menu_sender()
        .send(Job::Show {
            paths,
            owner,
            anchor,
            app,
            reply: reply_tx,
        })
        .map_err(|_| "菜单线程不可用".to_string())?;
    // 菜单可持续任意久，阻塞等待挪到 blocking 池，不占 async worker
    tauri::async_runtime::spawn_blocking(move || {
        reply_rx
            .recv()
            .unwrap_or_else(|_| Err("菜单线程已退出".into()))
    })
    .await
    .map_err(|e| format!("等待菜单回执失败：{e}"))?
}

/// 启动空闲预热：对已知存在的真实文件跑一次 QueryContextMenu 即弃——只为把
/// 第三方 shell 扩展 DLL 装进常驻线程，后续任意路径的首次右键不再承担 DLL
/// 首载。fire-and-forget，一切失败静默（预热不影响正式路径）
pub fn warm(path: &str) {
    let _ = menu_sender().send(Job::Warm {
        path: path.to_string(),
    });
}

/// 解析 PIDL → Shell 项数组 → IContextMenu（show 与预热共用；错误路径
/// 显式释放 PIDL——右键是高频操作，泄漏会长期累积）
fn bind_context_menu(paths: &[String]) -> Result<IContextMenu, String> {
    unsafe {
        let pidls = parse_pidls(paths)?;
        let const_pidls: Vec<*const ITEMIDLIST> = pidls.iter().map(|p| *p as *const _).collect();
        let array = match SHCreateShellItemArrayFromIDLists(&const_pidls) {
            Ok(a) => a,
            Err(e) => {
                free_pidls(&pidls);
                return Err(format!("创建 Shell 项数组失败：{e}"));
            }
        };
        // 数组持有的是副本，原 PIDL 仍归本函数
        for pidl in &pidls {
            windows::Win32::UI::Shell::ILFree(Some(*pidl));
        }
        array
            .BindToHandler(None, &BHID_SFUIObject)
            .map_err(|e| format!("绑定 IContextMenu 失败：{e}"))
    }
}

/// 在 STA 工作线程上完成枚举，把显示挪到主线程（owner 窗口线程）模态跟踪，
/// 用户收场后回工作线程执行动词。工作线程阻塞至菜单关闭是预期行为，枚举期
/// 间主线程全程空闲。锚点 = 前端自定义菜单呼出点换算的屏幕物理坐标（Explorer
/// 「显示更多选项」同惯例：二级菜单出现在最初右键位置）；None 兜底取 IPC 到达
/// 瞬间的光标（仍须先行于慢枚举——重型扩展枚举可长达数秒，枚举后取点会钉在
/// 移开后的光标处）。
fn show(
    paths: &[String],
    owner: HWND,
    anchor: Option<(i32, i32)>,
    app: &AppHandle,
) -> Result<(), String> {
    unsafe {
        let _co = crate::native_ops::CoGuard::new().ok_or("COM 初始化失败")?;
        // 菜单落点与 InvokeCommand 的 ptInvoke 同点共用
        let pt = match anchor {
            Some((x, y)) => POINT { x, y },
            None => {
                let mut p = POINT::default();
                if GetCursorPos(&mut p).is_err() {
                    return Err("GetCursorPos".into());
                }
                p
            }
        };
        let cm = bind_context_menu(paths)?;
        let menu = match CreatePopupMenu() {
            Ok(m) => m,
            Err(e) => return Err(format!("CreatePopupMenu：{e}")),
        };
        // 重活在常驻线程：枚举期间主线程事件循环不受影响（2026-11-25 提速的
        // 核心目标；此前同步命令跑主线程，重型扩展秒级枚举会整体冻结 UI）
        if let Err(e) = cm.QueryContextMenu(menu, 0, 1, 0x7FFF, CMF_NORMAL).ok() {
            let _ = DestroyMenu(menu);
            return Err(format!("QueryContextMenu：{e}"));
        }

        // 探测转发接口并 marshal 给主线程（2026-12-12 二级菜单展开修复）：
        // IC3 优先（多 WM_MENUCHAR 支持），退 IC2；marshal 失败 = 退化回旧
        // 行为（静态项可用，动态/自绘项缺失），不阻断菜单
        let mut marshaled = (0usize, false);
        if let Ok(c3) = cm.cast::<IContextMenu3>()
            && let Ok(s) = CoMarshalInterThreadInterfaceInStream(&IContextMenu3::IID, &c3)
        {
            marshaled = (s.into_raw() as usize, true);
        } else if let Ok(c2) = cm.cast::<IContextMenu2>()
            && let Ok(s) = CoMarshalInterThreadInterfaceInStream(&IContextMenu2::IID, &c2)
        {
            marshaled = (s.into_raw() as usize, false);
        }

        // 显示挪回 owner 窗口线程：跨线程 TrackPopupMenu 立即返回 cmd=0 且
        // 静默成功（模块头注释——2026-11-26「更多系统选项没有反应」病灶）
        // 句柄以 isize 交接（HWND/HMENU 含裸指针不可 Send；句柄值全局有效，
        // 独占所有权随闭包移动，主线程收场即销毁菜单）；marshal 流指针同理
        // 以 usize 交接（IStream 接口对象含裸指针不可 Send）
        let (track_tx, track_rx) = channel();
        let menu_h = menu.0 as isize;
        let owner_h = owner.0 as isize;
        let (stream_raw, is_ic3) = marshaled;
        let app2 = app.clone();
        let dispatched = app2.run_on_main_thread(move || {
            let cmd = track_menu(menu_h, owner_h, pt, stream_raw, is_ic3);
            let _ = track_tx.send(cmd);
        });
        if dispatched.is_err() {
            release_stream_raw(stream_raw);
            let _ = DestroyMenu(menu);
            return Err("主线程不可调度（应用正在退出）".into());
        }
        // 泵式等待（替代裸 recv）：菜单模态期间主线程的转发走 IC 所在本 STA
        // 的跨套间代理调用，以窗口消息抵达本线程——不泵则每条转发呼叫悬空，
        // INITMENUPOPUP 补项/自绘全部落空（2026-12-12 修复的另一半）
        let cmd = recv_pump(&track_rx).ok_or("菜单回执通道已断")?;
        if cmd == 0 {
            return Ok(()); // 用户取消
        }

        // MAKEINTRESOURCE：低 16 位为动词序号（指针值 < 0x10000 即按整数解读）
        let verb = PCWSTR(cmd as usize as *const u16);
        // CMIC_MASK_UNICODE = 0x40000；windows-rs 0.62 未导出，按 SDK 值并入 fMask
        let ici = CMINVOKECOMMANDINFOEX {
            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
            fMask: CMIC_MASK_PTINVOKE | 0x40000,
            lpVerb: PCSTR(cmd as usize as *const u8),
            lpVerbW: verb,
            ptInvoke: pt,
            nShow: 5, // SW_SHOW
            ..Default::default()
        };
        cm.InvokeCommand(&ici as *const CMINVOKECOMMANDINFOEX as *const CMINVOKECOMMANDINFO)
            .map_err(|e| format!("InvokeCommand：{e}"))
    }
}

/// 主线程执行：前台化 owner + 模态跟踪（直至用户收场）+ 销毁菜单。菜单落在
/// 呼出点 pt（右键时光标位置）。返回所选命令号（0 = 取消或失败）。模态期间
/// 主线程停驻，与历史同步命令版一致；枚举已提前在常驻线程完成，菜单即时弹出。
/// menu/owner 以 isize 交接（句柄含裸指针不可 Send；值本身全局有效）。
/// stream_raw = 工作线程 marshal 的 IContextMenu2/3 流（0 = 无转发），主线程
/// 解组出代理并 SetWindowSubclass 转发四消息；收场即摘除并释放。
fn track_menu(menu: isize, owner: isize, pt: POINT, stream_raw: usize, is_ic3: bool) -> u32 {
    let menu = HMENU(menu as *mut _);
    let owner = HWND(owner as *mut _);
    unsafe {
        ensure_main_com_sta();
        let fwd = unmarshal_fwd(stream_raw, is_ic3);
        let state = Box::into_raw(Box::new(fwd));
        // comctl32 subclass 叠在 tao 窗口过程之上，仅菜单模态期间在场：
        // WM_INITMENUPOPUP/WM_DRAWITEM/WM_MEASUREITEM/WM_MENUCHAR 直达处理器
        let _ = SetWindowSubclass(owner, Some(fwd_proc), FWD_SUBCLASS_ID, state as usize);
        // 原生菜单要求前台窗口，否则可能立即自动关闭（TrackPopupMenu 老坑）
        let _ = SetForegroundWindow(owner);
        let cmd = TrackPopupMenuEx(
            menu,
            (TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_LEFTALIGN | TPM_TOPALIGN).0,
            pt.x,
            pt.y,
            owner,
            None,
        )
        .0 as u32;
        let _ = RemoveWindowSubclass(owner, Some(fwd_proc), FWD_SUBCLASS_ID);
        drop(Box::from_raw(state));
        let _ = DestroyMenu(menu);
        cmd
    }
}

const FWD_SUBCLASS_ID: usize = 0x5844_4952; // "XDIR"

/// 主线程 COM STA（幂等，进程生命周期不反初始化——与工作线程同口径）。
/// WebView2 宿主主线程通常已 STA（S_FALSE），显式兜底防 tao 直初始化路径
fn ensure_main_com_sta() {
    static ONCE: OnceLock<()> = OnceLock::new();
    ONCE.get_or_init(|| unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    });
}

/// 解组工作线程交来的转发接口（主线程持代理引用；收场随 Box drop 释放）。
/// 解组失败静默置空 = 该次菜单退化为无转发（与历史行为一致）
fn unmarshal_fwd(stream_raw: usize, is_ic3: bool) -> FwdMenuMsgs {
    if stream_raw == 0 {
        return FwdMenuMsgs {
            ic3: None,
            ic2: None,
        };
    }
    unsafe {
        let stream = IStream::from_raw(stream_raw as *mut _);
        if is_ic3 {
            match CoGetInterfaceAndReleaseStream::<_, IContextMenu3>(&stream) {
                Ok(ic3) => FwdMenuMsgs {
                    ic3: Some(ic3),
                    ic2: None,
                },
                Err(_) => FwdMenuMsgs {
                    ic3: None,
                    ic2: None,
                },
            }
        } else {
            match CoGetInterfaceAndReleaseStream::<_, IContextMenu2>(&stream) {
                Ok(ic2) => FwdMenuMsgs {
                    ic3: None,
                    ic2: Some(ic2),
                },
                Err(_) => FwdMenuMsgs {
                    ic3: None,
                    ic2: None,
                },
            }
        }
    }
}

/// 主线程尚未调度即退出时的 marshal 流兜底释放（避免接口引用泄漏）
fn release_stream_raw(stream_raw: usize) {
    if stream_raw != 0 {
        let stream = unsafe { IStream::from_raw(stream_raw as *mut _) };
        drop(stream);
    }
}

/// 菜单跟踪期间的消息转发窗口过程：四消息直达 IContextMenu2/3（Explorer
/// 同款义务），其余照常下传。DRAW/MEASURE 只转发菜单自绘（CtlType == ODT_MENU），
/// 应用自身的自绘控件不受影响。WM_MENUCHAR 的记忆键匹配结果经 IC3 回传，
/// 其余转发后即认为已处理（返回 0，不再进默认过程——菜单系统不期望二次处理）
unsafe extern "system" fn fwd_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
    _uid: usize,
    dwrefdata: usize,
) -> windows::Win32::Foundation::LRESULT {
    unsafe {
        if FWD_MESSAGES.contains(&msg) && dwrefdata != 0 {
            let state = &*(dwrefdata as *const FwdMenuMsgs);
            let menu_owned = match msg {
                WM_DRAWITEM => {
                    let p = lparam.0 as *const DRAWITEMSTRUCT;
                    p.is_null() || (*p).CtlType == ODT_MENU
                }
                WM_MEASUREITEM => {
                    let p = lparam.0 as *const MEASUREITEMSTRUCT;
                    p.is_null() || (*p).CtlType == ODT_MENU
                }
                _ => true,
            };
            if menu_owned {
                if let Some(ic3) = state.ic3.as_ref() {
                    let mut result = windows::Win32::Foundation::LRESULT(0);
                    let _ = ic3.HandleMenuMsg2(msg, wparam, lparam, Some(&mut result));
                    if msg == WM_MENUCHAR {
                        return result;
                    }
                    return windows::Win32::Foundation::LRESULT(0);
                }
                if let Some(ic2) = state.ic2.as_ref() {
                    let _ = ic2.HandleMenuMsg(msg, wparam, lparam);
                    return windows::Win32::Foundation::LRESULT(0);
                }
            }
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }
}

/// 泵式等待通道回执：STA 代理调用以窗口消息抵达，等待期间必须持续
/// 抽干消息队列（MsgWait 醒来 → PeekMessage 全量 Dispatch）。50ms 兜底轮询
/// 仅在模态菜单存活期运行，µs 级成本可忽略
fn recv_pump<T>(rx: &Receiver<T>) -> Option<T> {
    loop {
        match rx.try_recv() {
            Ok(v) => return Some(v),
            Err(TryRecvError::Disconnected) => return None,
            Err(TryRecvError::Empty) => {}
        }
        unsafe {
            let wake = MsgWaitForMultipleObjectsEx(None, 50, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            if wake == WAIT_TIMEOUT {
                continue;
            }
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}

/// 预热查询：与正式路径同代码绑定 + QueryContextMenu，不弹菜单不执行动词
fn warm_query(path: &str) -> Result<(), String> {
    unsafe {
        let _co = crate::native_ops::CoGuard::new().ok_or("COM 初始化失败")?;
        let cm = bind_context_menu(std::slice::from_ref(&path.to_string()))?;
        let menu = CreatePopupMenu().map_err(|e| format!("CreatePopupMenu：{e}"))?;
        let r = cm.QueryContextMenu(menu, 0, 1, 0x7FFF, CMF_NORMAL).ok();
        let _ = DestroyMenu(menu);
        r.map_err(|e| format!("QueryContextMenu：{e}"))
    }
}

fn parse_pidls(paths: &[String]) -> Result<Vec<*mut ITEMIDLIST>, String> {
    unsafe {
        let mut pidls: Vec<*mut ITEMIDLIST> = Vec::new();
        for p in paths {
            let w = wide(p);
            let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            if let Err(e) =
                SHParseDisplayName(PCWSTR::from_raw(w.as_ptr()), None, &mut pidl, 0, None)
            {
                free_pidls(&pidls);
                return Err(format!("路径不可解析 {p}：{e}"));
            }
            pidls.push(pidl);
        }
        Ok(pidls)
    }
}

fn free_pidls(pidls: &[*mut ITEMIDLIST]) {
    unsafe {
        for pidl in pidls {
            windows::Win32::UI::Shell::ILFree(Some(*pidl));
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn verb_intresource_encoding() {
        // 动词序号经 usize→指针编码，值必须保持 < 0x10000（IS_INTRESOURCE 约定）
        for cmd in [1u32, 42, 0x7FFF] {
            let ptr = cmd as usize as *const u16;
            assert!((ptr as usize) < 0x1_0000);
            assert_eq!(ptr as usize, cmd as usize);
        }
    }
}
