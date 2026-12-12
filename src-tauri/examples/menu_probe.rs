//! 临时探针（不入库）：枚举某路径的系统右键菜单结构，验证二级菜单展开问题根因。
//! 用法：cargo run --example menu_probe -- <路径>
//! 输出两轮对比：QueryContextMenu 后 vs 逐个弹层回调 WM_INITMENUPOPUP 后，
//! 若第二轮子菜单从空变满 = 扩展依赖 WM_INITMENUPOPUP 动态填充（缺消息转发即展不开）。

#![cfg(windows)]
#![allow(unsafe_op_in_unsafe_fn)]

use std::ptr::null_mut;

use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    BHID_SFUIObject, CMF_NORMAL, IContextMenu, IContextMenu2, IContextMenu3, ILFree,
    SHCreateShellItemArrayFromIDLists, SHParseDisplayName,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreatePopupMenu, DestroyMenu, GetMenuItemCount, GetMenuItemInfoW, HBMMENU_CALLBACK, HMENU,
    MENUITEMINFOW, MFS_DISABLED, MFT_BITMAP, MFT_OWNERDRAW, MFT_SEPARATOR, MIIM_BITMAP, MIIM_FTYPE,
    MIIM_ID, MIIM_STATE, MIIM_STRING, MIIM_SUBMENU,
};
use windows::core::{Interface, PCWSTR, PWSTR};

const WM_INITMENUPOPUP: u32 = 0x0117;
const CLSID_NUTSTORE_EXT: windows::core::GUID =
    windows::core::GUID::from_u128(0x5D652B62_B702_496A_92BC_92C308251FEA);

fn main() {
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        assert!(hr.is_ok(), "CoInitializeEx: {hr:?}");
        let path = std::env::args().nth(1).expect("usage: menu_probe <path>");
        if std::env::args().any(|a| a == "direct") {
            direct_nutstore(&path);
            return;
        }
        if std::env::args().any(|a| a == "win") {
            windowed(&path);
            return;
        }
        if std::env::args().any(|a| a == "syn") {
            direct_synthetic(&path);
            return;
        }
        let w: Vec<u16> = path.encode_utf16().chain([0]).collect();
        let mut pidl: *mut ITEMIDLIST = null_mut();
        SHParseDisplayName(PCWSTR(w.as_ptr()), None, &mut pidl, 0, None)
            .expect("SHParseDisplayName");
        let array = SHCreateShellItemArrayFromIDLists(&[pidl as *const _]).expect("item array");
        ILFree(Some(pidl));
        let cm: IContextMenu = array
            .BindToHandler(None, &BHID_SFUIObject)
            .expect("BindToHandler");
        let menu = CreatePopupMenu().expect("CreatePopupMenu");
        cm.QueryContextMenu(menu, 0, 1, 0x7FFF, CMF_NORMAL)
            .ok()
            .expect("QueryContextMenu");

        println!("========== 第一轮：QueryContextMenu 后 ==========");
        walk(menu, 0);

        let cm3: IContextMenu3 = cm.cast().expect("QI IContextMenu3");
        println!("\n========== 回调 WM_INITMENUPOPUP（逐层） ==========");
        send_init_menu_popup(&cm3, menu, 0);

        println!("\n========== 第二轮：INITMENUPOPUP 后 ==========");
        walk(menu, 0);
        let _ = DestroyMenu(menu);
    }
}

unsafe fn walk(menu: HMENU, depth: usize) {
    let n = GetMenuItemCount(Some(menu));
    let pad = "  ".repeat(depth);
    for i in 0..n {
        let mut info = MENUITEMINFOW {
            cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_FTYPE | MIIM_SUBMENU | MIIM_ID | MIIM_BITMAP | MIIM_STATE,
            ..Default::default()
        };
        if GetMenuItemInfoW(menu, i as u32, true, &mut info).is_err() {
            println!("{}[{}] <GetMenuItemInfo 失败>", pad, i);
            continue;
        }
        let mut flags: Vec<&str> = Vec::new();
        if info.fType.contains(MFT_OWNERDRAW) {
            flags.push("ownerdraw");
        }
        if info.fType.contains(MFT_BITMAP) {
            flags.push("bitmap");
        }
        if info.fType.contains(MFT_SEPARATOR) {
            flags.push("sep");
        }
        if info.fState.contains(MFS_DISABLED) {
            flags.push("disabled");
        }
        if info.hbmpItem == HBMMENU_CALLBACK {
            flags.push("hbmp-callback");
        }
        let text = item_text(menu, i as u32);
        println!(
            "{}[{}] id={} {:?} {}",
            pad,
            i,
            info.wID,
            text,
            flags.join(",")
        );
        if !info.hSubMenu.is_invalid() {
            let cnt = GetMenuItemCount(Some(info.hSubMenu));
            println!("{}   └─ 子菜单项数 = {}", pad, cnt);
            if depth < 4 {
                walk(info.hSubMenu, depth + 1);
            }
        }
    }
}

unsafe fn item_text(menu: HMENU, i: u32) -> String {
    let mut info = MENUITEMINFOW {
        cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
        fMask: MIIM_STRING,
        ..Default::default()
    };
    if GetMenuItemInfoW(menu, i, true, &mut info).is_err() {
        return String::new();
    }
    if info.cch == 0 {
        return String::new();
    }
    let mut buf = vec![0u16; (info.cch as usize) + 2];
    let mut info2 = MENUITEMINFOW {
        cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
        fMask: MIIM_STRING,
        dwTypeData: PWSTR(buf.as_mut_ptr()),
        cch: (buf.len() as u32) - 1,
        ..Default::default()
    };
    if GetMenuItemInfoW(menu, i, true, &mut info2).is_err() {
        return String::new();
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

unsafe fn send_init_menu_popup(cm3: &IContextMenu3, menu: HMENU, depth: usize) {
    if depth > 4 {
        return;
    }
    // 对照实验：同一弹层再经 IContextMenu2::HandleMenuMsg 转发一次（部分宿主
    // 只挂 IC2；聚合两条路径路由行为可能不同）
    let cm2_ok = cm3.cast::<IContextMenu2>().is_ok();
    let n = GetMenuItemCount(Some(menu));
    for i in 0..n {
        let mut info = MENUITEMINFOW {
            cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_SUBMENU,
            ..Default::default()
        };
        if GetMenuItemInfoW(menu, i as u32, true, &mut info).is_err() || info.hSubMenu.is_invalid()
        {
            continue;
        }
        // WM_INITMENUPOPUP：wParam = 子菜单句柄；lParam = MAKELPARAM(位置, 是否系统菜单)
        let wparam = WPARAM(info.hSubMenu.0 as usize);
        let lparam = LPARAM(((i as u32) & 0xFFFF) as isize);
        let mut lresult = LRESULT(0);
        let mut r = cm3.HandleMenuMsg2(WM_INITMENUPOPUP, wparam, lparam, Some(&mut lresult));
        if r.is_err()
            && cm2_ok
            && let Ok(ic2) = cm3.cast::<IContextMenu2>()
        {
            let r2 = ic2.HandleMenuMsg(WM_INITMENUPOPUP, wparam, lparam);
            println!(
                "{}  IC2 对照 -> hr=0x{:08X}",
                "  ".repeat(depth),
                match &r2 {
                    Ok(_) => 0u32,
                    Err(e) => e.code().0 as u32,
                }
            );
            if r2.is_ok() {
                r = Ok(());
            }
        }
        let cnt = GetMenuItemCount(Some(info.hSubMenu));
        println!(
            "{}INITMENUPOPUP 项[{}] -> hr=0x{:08X}，子菜单项数 = {}",
            "  ".repeat(depth),
            i,
            match &r {
                Ok(_) => 0u32,
                Err(e) => e.code().0 as u32,
            },
            cnt
        );
        send_init_menu_popup(cm3, info.hSubMenu, depth + 1);
    }
}

/// 直连模式：单独 CoCreate 坚果云处理器，观察其 QueryContextMenu 行为
unsafe fn direct_nutstore(path: &str) {
    use windows::Win32::System::Com::CLSCTX_INPROC_SERVER;
    use windows::Win32::System::Com::CoCreateInstance;
    let unknown: windows::core::IUnknown =
        CoCreateInstance(&CLSID_NUTSTORE_EXT, None, CLSCTX_INPROC_SERVER).unwrap_or_else(|e| {
            println!("CoCreateInstance 坚果云处理器失败：{e}");
            std::process::exit(1);
        });
    println!("CoCreateInstance 成功");
    let cm: IContextMenu = unknown.cast().unwrap_or_else(|e| {
        println!("QI IContextMenu 失败：{e}");
        std::process::exit(1);
    });
    let cm3_ok = cm.cast::<IContextMenu3>().is_ok();
    println!("QI IContextMenu3 = {cm3_ok}");
    let w: Vec<u16> = path.encode_utf16().chain([0]).collect();
    let mut pidl: *mut ITEMIDLIST = null_mut();
    SHParseDisplayName(PCWSTR(w.as_ptr()), None, &mut pidl, 0, None).expect("parse");
    let _array = SHCreateShellItemArrayFromIDLists(&[pidl as *const _]).expect("array");
    ILFree(Some(pidl));
    let menu = CreatePopupMenu().expect("menu");
    let hr = cm.QueryContextMenu(menu, 0, 1, 0x7FFF, CMF_NORMAL);
    println!(
        "QueryContextMenu hr = 0x{:08X} ok={} 低16位(添加项数) = {}",
        hr.0,
        hr.is_ok(),
        (hr.0 & 0xFFFF) as i16
    );
    walk(menu, 0);
    if let Ok(cm3) = cm.cast::<IContextMenu3>() {
        send_init_menu_popup(&cm3, menu, 0);
        println!("---- INITMENUPOPUP 后 ----");
        walk(menu, 0);
    }
    let _ = DestroyMenu(menu);
}

/// 窗口宿主模式：创建可见窗口作为前台 GUI 宿主再跑聚合枚举，
/// 验证「坚果云只在 GUI 宿主出手」假设 + INITMENUPOPUP 预填充对比
unsafe fn windowed(path: &str) {
    use windows::Win32::Graphics::Gdi::{GRAY_BRUSH, GetStockObject, HBRUSH};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CS_HREDRAW, CS_VREDRAW, CW_USEDEFAULT, CreateWindowExW, DispatchMessageW, GetMessageW,
        RegisterClassW, SHOW_WINDOW_CMD, SW_SHOW, TranslateMessage, WINDOW_EX_STYLE, WNDCLASSW,
        WS_OVERLAPPEDWINDOW,
    };
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    let class_buf = wide("MenuProbeWnd");
    let class_name = windows::core::PCWSTR::from_raw(class_buf.as_ptr());
    let hmodule = GetModuleHandleW(None).expect("module");
    let wc = WNDCLASSW {
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(def_wnd_proc),
        hInstance: windows::Win32::Foundation::HINSTANCE(hmodule.0),
        hCursor: windows::Win32::UI::WindowsAndMessaging::HCURSOR::default(),
        hbrBackground: HBRUSH(GetStockObject(GRAY_BRUSH).0),
        lpszClassName: class_name,
        ..Default::default()
    };
    let atom = RegisterClassW(&wc);
    assert!(atom != 0, "RegisterClassW");
    let title_buf = wide("菜单探针宿主");
    let title = windows::core::PCWSTR::from_raw(title_buf.as_ptr());
    let hwnd = CreateWindowExW(
        WINDOW_EX_STYLE(0),
        class_name,
        title,
        WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT,
        CW_USEDEFAULT,
        500,
        300,
        None,
        None,
        Some(windows::Win32::Foundation::HINSTANCE(hmodule.0)),
        None,
    )
    .expect("CreateWindowExW");
    let _ = windows::Win32::UI::WindowsAndMessaging::ShowWindow(hwnd, SHOW_WINDOW_CMD(SW_SHOW.0));
    let _ = windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(hwnd);
    std::thread::sleep(std::time::Duration::from_millis(600));

    let w: Vec<u16> = path.encode_utf16().chain([0]).collect();
    let mut pidl: *mut ITEMIDLIST = null_mut();
    SHParseDisplayName(PCWSTR(w.as_ptr()), None, &mut pidl, 0, None).expect("parse");
    let array = SHCreateShellItemArrayFromIDLists(&[pidl as *const _]).expect("array");
    ILFree(Some(pidl));
    let cm: IContextMenu = array.BindToHandler(None, &BHID_SFUIObject).expect("bind");
    let menu = CreatePopupMenu().expect("menu");
    let hr = cm.QueryContextMenu(menu, 0, 1, 0x7FFF, CMF_NORMAL);
    println!(
        "QueryContextMenu hr = 0x{:08X} 低16位 = {}",
        hr.0,
        (hr.0 & 0xFFFF) as i16
    );
    println!("========== 窗口宿主：第一轮 ==========");
    walk(menu, 0);
    let cm3: IContextMenu3 = cm.cast().expect("QI3");
    send_init_menu_popup(&cm3, menu, 0);
    println!("========== 窗口宿主：INITMENUPOPUP 后 ==========");
    walk(menu, 0);
    let _ = DestroyMenu(menu);
    // 消息泵收尾：发 WM_CLOSE 走 DefWindowProc → WM_DESTROY → PostQuitMessage
    let _ = windows::Win32::UI::WindowsAndMessaging::PostMessageW(
        Some(hwnd),
        windows::Win32::UI::WindowsAndMessaging::WM_CLOSE,
        windows::Win32::Foundation::WPARAM(0),
        windows::Win32::Foundation::LPARAM(0),
    );
    let mut msg = windows::Win32::UI::WindowsAndMessaging::MSG::default();
    loop {
        let r = GetMessageW(&mut msg, None, 0, 0);
        if r.0 <= 0 {
            break;
        }
        let _ = TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
}

unsafe extern "system" fn def_wnd_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::UI::WindowsAndMessaging::{DefWindowProcW, PostQuitMessage, WM_DESTROY};
    if msg == WM_DESTROY {
        PostQuitMessage(0);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

/// 直连合成处理器：绕过 shell 聚合，验证 IContextMenu2/3 转发链路本身
unsafe fn direct_synthetic(path: &str) {
    use windows::Win32::System::Com::CLSCTX_INPROC_SERVER;
    use windows::Win32::System::Com::CoCreateInstance;
    const CLSID_SYN: windows::core::GUID =
        windows::core::GUID::from_u128(0x9E3B6A72_5C41_4F8A_9D2E_7A1B0C3D4E5F);
    let unknown: windows::core::IUnknown = CoCreateInstance(&CLSID_SYN, None, CLSCTX_INPROC_SERVER)
        .expect("CoCreate 合成处理器失败（检查 HKCU 注册）");
    let cm: IContextMenu = unknown.cast().expect("QI IContextMenu");
    println!("直连成功");
    let w: Vec<u16> = path.encode_utf16().chain([0]).collect();
    let mut pidl: *mut ITEMIDLIST = null_mut();
    SHParseDisplayName(PCWSTR(w.as_ptr()), None, &mut pidl, 0, None).expect("parse");
    let _array = SHCreateShellItemArrayFromIDLists(&[pidl as *const _]).expect("array");
    ILFree(Some(pidl));
    let menu = CreatePopupMenu().expect("menu");
    let hr = cm.QueryContextMenu(menu, 0, 1, 0x7FFF, CMF_NORMAL);
    println!(
        "QueryContextMenu hr=0x{:08X} 低16位={}",
        hr.0,
        (hr.0 & 0xFFFF) as i16
    );
    walk(menu, 0);
    let cm3: IContextMenu3 = cm.cast().expect("QI IContextMenu3");
    send_init_menu_popup(&cm3, menu, 0);
    println!("---- INITMENUPOPUP 后 ----");
    walk(menu, 0);
    let _ = DestroyMenu(menu);
}
