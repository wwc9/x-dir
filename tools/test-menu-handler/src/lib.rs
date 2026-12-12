//! 合成测试 shell 扩展（复现「系统菜单二级菜单无法展开」根因的阳性对照品）：
//! QueryContextMenu 时只插入一个**空弹层**「测试动态菜单」，真实项在收到
//! WM_INITMENUPOPUP 转发时才动态填充（含一个 WM_DRAWITEM 自绘项）——与
//! 坚果云（LogicNP EZNamespaceExtensions）/WinRAR 等扩展的动态子菜单行为同构。
//! 宿主不转发 IContextMenu2/3 消息（如 x-dir 修复前）→ 子菜单悬停无内容 = 无法展开。
//!
//! 注册（HKCU 用户级，免管理员）：见 tools/test-menu-handler/register.ps1
//! 注销：register.ps1 -u
//!
//! 验证日志写 %TEMP%\testdynmenu.log：探针/应用每次转发消息都会留痕，
//! 以此区分「消息转发已发生」与「子菜单已填充」。

#![cfg(windows)]

use windows::core::{implement, Interface, IUnknown, PWSTR, GUID, BOOL, Ref, HRESULT};
use windows::Win32::Foundation::{COLORREF, HANDLE, HINSTANCE, LPARAM, RECT, WPARAM, LRESULT, E_FAIL, CLASS_E_NOAGGREGATION, CLASS_E_CLASSNOTAVAILABLE};
use windows::Win32::Graphics::Gdi::{CreateSolidBrush, DeleteObject, FillRect, HBRUSH, HDC};
use windows::Win32::System::Com::{IClassFactory, IClassFactory_Impl, IDataObject};
use windows::Win32::System::Ole::{IObjectWithSite, IObjectWithSite_Impl};
use windows::Win32::UI::Controls::{DRAWITEMSTRUCT, MEASUREITEMSTRUCT, ODT_MENU};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    IContextMenu, IContextMenu_Impl, IContextMenu2, IContextMenu2_Impl, IContextMenu3,
    IContextMenu3_Impl, IShellExtInit, IShellExtInit_Impl, CMINVOKECOMMANDINFO,
};
use windows::Win32::System::Registry::HKEY;
use windows::Win32::UI::WindowsAndMessaging::{
    CreatePopupMenu, GetMenuItemCount, InsertMenuItemW, HMENU, MENUITEMINFOW, MIIM_ID, MIIM_STRING,
    MIIM_SUBMENU, MFT_OWNERDRAW, MFT_STRING,
};

const CLSID: GUID = GUID::from_u128(0x9E3B6A72_5C41_4F8A_9D2E_7A1B0C3D4E5F);

const CMD_A: usize = 1; // 动态项甲
const CMD_B: usize = 2; // 动态项乙
const CMD_DRAW: usize = 3; // 动态自绘项（owner-draw）

fn log(msg: &str) {
    let path = std::env::temp_dir().join("testdynmenu.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        use std::io::Write;
        let _ = writeln!(f, "{msg}");
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

thread_local! {
    static ID_BASE: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[implement(IClassFactory)]
struct Factory;

impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        outer: Ref<'_, IUnknown>,
        iid: *const GUID,
        obj: *mut *mut core::ffi::c_void,
    ) -> windows::core::Result<()> {
        unsafe {
            if outer.is_some() {
                return Err(windows::core::Error::from_hresult(CLASS_E_NOAGGREGATION));
            }
            let unk: IUnknown = TestMenu.into();
            let hr = unk.query(iid, obj);
            if hr.is_ok() { Ok(()) } else { Err(windows::core::Error::from_hresult(hr)) }
        }
    }
    fn LockServer(&self, _flock: BOOL) -> windows::core::Result<()> {
        Ok(())
    }
}

#[implement(IShellExtInit, IContextMenu, IContextMenu2, IContextMenu3, IObjectWithSite)]
struct TestMenu;

impl IObjectWithSite_Impl for TestMenu_Impl {
    fn SetSite(&self, _punksite: Ref<'_, IUnknown>) -> windows::core::Result<()> {
        log("IObjectWithSite::SetSite");
        Ok(())
    }
    fn GetSite(
        &self,
        _riid: *const GUID,
        _ppvsite: *mut *mut core::ffi::c_void,
    ) -> windows::core::Result<()> {
        Err(windows::core::Error::from_hresult(E_FAIL))
    }
}

impl IShellExtInit_Impl for TestMenu_Impl {
    fn Initialize(
        &self,
        _pidlfolder: *const ITEMIDLIST,
        _pdtobj: Ref<'_, IDataObject>,
        _hkeyprogid: HKEY,
    ) -> windows::core::Result<()> {
        log("IShellExtInit::Initialize");
        Ok(())
    }
}

impl IContextMenu_Impl for TestMenu_Impl {
    fn QueryContextMenu(
        &self,
        hmenu: HMENU,
        indexmenu: u32,
        idcmdfirst: u32,
        _idcmdlast: u32,
        _uflags: u32,
    ) -> HRESULT {
        log(&format!(
            "QueryContextMenu index={indexmenu} idFirst={idcmdfirst}"
        ));
        unsafe {
            let submenu = match CreatePopupMenu() {
                Ok(m) => m,
                Err(e) => return HRESULT(E_FAIL.0 | (e.code().0 & 0xFFFF)),
            };
            ID_BASE.replace(idcmdfirst as usize);

            // 子菜单预置两个静态项：真实扩展惯例——聚合按「子菜单首项命令号」
            // 定位属主处理器转发 INITMENUPOPUP，空弹层会被聚合拒转（实测 E_FAIL）
            insert_static(&submenu, (idcmdfirst + 1) as u32, "静态文本项");
            insert_ownerdraw(&submenu, (idcmdfirst + 2) as u32, "静态自绘项");

            let label_buf = wide("测试动态菜单(&X)");
            let mi = MENUITEMINFOW {
                cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
                fMask: MIIM_ID | MIIM_STRING | MIIM_SUBMENU,
                fType: MFT_STRING,
                wID: idcmdfirst,
                dwTypeData: PWSTR(label_buf.as_ptr() as *mut u16),
                hSubMenu: submenu,
                ..Default::default()
            };
            InsertMenuItemW(hmenu, indexmenu, true, &mi);
            // MAKE_HRESULT(SEVERITY_SUCCESS, 0, 1)：添加了 1 个顶层项
            HRESULT(1)
        }
    }

    fn InvokeCommand(&self, pici: *const CMINVOKECOMMANDINFO) -> windows::core::Result<()> {
        unsafe {
            let verb = (*pici).lpVerb.0 as usize;
            log(&format!("InvokeCommand verb={verb}"));
        }
        Ok(())
    }

    fn GetCommandString(
        &self,
        idcmd: usize,
        utype: u32,
        _preserved: *const u32,
        pszname: PWSTR_alias,
        cchmax: u32,
    ) -> windows::core::Result<()> {
        // 聚合按 GCS_VERBW/A 解析各项动词（路由/规范化身份）；GCS_VALIDATEW/A
        // 校验命令号。实现动词解析是聚合把消息路由回本处理器的必要条件（实测：
        // 动词解析全失败 → HandleMenuMsg2 对本处理器条目一律 E_NOTIMPL 拒转）
        const GCS_UNICODE: u32 = 0x0000_0004;
        const GCS_VALIDATEA: u32 = 2;
        let verbs = ["dynText", "dynOwnerDraw", "dynExtra"];
        if utype & GCS_VALIDATEA != 0 || (utype & GCS_UNICODE) == GCS_VALIDATEA {
            if idcmd < verbs.len() {
                return Ok(());
            }
            return Err(windows::core::Error::from_hresult(E_FAIL));
        }
        let Some(verb) = verbs.get(idcmd) else {
            return Err(windows::core::Error::from_hresult(E_FAIL));
        };
        log(&format!("GetCommandString idcmd={idcmd} utype={utype}"));
        unsafe {
            if utype & GCS_UNICODE != 0 {
                let mut wbuf: Vec<u16> = verb.encode_utf16().chain([0]).collect();
                if wbuf.len() > cchmax as usize {
                    return Err(windows::core::Error::from_hresult(E_FAIL));
                }
                let dst = pszname.as_ptr() as *mut u16;
                std::ptr::copy_nonoverlapping(wbuf.as_ptr(), dst, wbuf.len());
            } else {
                let abuf = verb.as_bytes();
                if abuf.len() + 1 > cchmax as usize {
                    return Err(windows::core::Error::from_hresult(E_FAIL));
                }
                let dst = pszname.as_ptr();
                std::ptr::copy_nonoverlapping(abuf.as_ptr(), dst, abuf.len());
                *dst.add(abuf.len()) = 0;
            }
        }
        Ok(())
    }
}

// PSTR（ANSI）形参别名，避免与 PWSTR 混淆
type PWSTR_alias = windows::core::PSTR;

impl IContextMenu2_Impl for TestMenu_Impl {
    fn HandleMenuMsg(&self, umsg: u32, wparam: WPARAM, lparam: LPARAM) -> windows::core::Result<()> {
        unsafe {
            handle_menu_msg_impl(umsg, wparam, lparam);
        }
        Ok(())
    }
}

impl IContextMenu3_Impl for TestMenu_Impl {
    fn HandleMenuMsg2(
        &self,
        umsg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        plresult: *mut LRESULT,
    ) -> windows::core::Result<()> {
        unsafe {
            let r = handle_menu_msg_impl(umsg, wparam, lparam);
            if !plresult.is_null() {
                *plresult = LRESULT(r);
            }
        }
        Ok(())
    }
}

unsafe fn insert_static(hmenu: &HMENU, id: u32, text: &str) {
    let buf = wide(text);
    let mi = MENUITEMINFOW {
        cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
        fMask: MIIM_ID | MIIM_STRING,
        fType: MFT_STRING,
        wID: id,
        dwTypeData: PWSTR(buf.as_ptr() as *mut u16),
        ..Default::default()
    };
    InsertMenuItemW(*hmenu, u32::MAX, true, &mi);
}

unsafe fn insert_ownerdraw(hmenu: &HMENU, id: u32, _label: &str) {
    let mi = MENUITEMINFOW {
        cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
        fMask: MIIM_ID,
        fType: MFT_OWNERDRAW,
        wID: id,
        ..Default::default()
    };
    InsertMenuItemW(*hmenu, u32::MAX, true, &mi);
}

/// 处理三类转发消息：INITMENUPOPUP（动态填充）、MEASUREITEM、DRAWITEM（自绘）
unsafe fn handle_menu_msg_impl(umsg: u32, wparam: WPARAM, lparam: LPARAM) -> isize {
    const WM_INITMENUPOPUP: u32 = 0x0117;
    const WM_MEASUREITEM: u32 = 0x021C;
    const WM_DRAWITEM: u32 = 0x002B;
    match umsg {
        WM_INITMENUPOPUP => {
            let hmenu = HMENU(wparam.0 as *mut _);
            let n = GetMenuItemCount(Some(hmenu));
            log(&format!("WM_INITMENUPOPUP 子菜单现有项数={n}"));
            // 已有静态项时补一个动态项（幂等防重入）：模拟 WinRAR/坚果云类
            // 扩展「收到 INITMENUPOPUP 再刷新/增补条目」的真实行为
            if n == 2 {
                let base = ID_BASE.get();
                let buf = wide("动态补充项(转发后出现)");
                let mi = MENUITEMINFOW {
                    cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
                    fMask: MIIM_ID | MIIM_STRING,
                    fType: MFT_STRING,
                    wID: (base + CMD_B) as u32,
                    dwTypeData: PWSTR(buf.as_ptr() as *mut u16),
                    ..Default::default()
                };
                InsertMenuItemW(hmenu, 2, true, &mi);
                log("INITMENUPOPUP：动态补充项已插入");
            }
            0
        }
        WM_MEASUREITEM => {
            let mis = lparam.0 as *mut MEASUREITEMSTRUCT;
            if !mis.is_null() && (*mis).CtlType == ODT_MENU {
                (*mis).itemWidth = 140;
                (*mis).itemHeight = 24;
                log("WM_MEASUREITEM 自绘项测量");
                return 1;
            }
            0
        }
        WM_DRAWITEM => {
            let dis = lparam.0 as *const DRAWITEMSTRUCT;
            if !dis.is_null() && (*dis).CtlType == ODT_MENU {
                let rc = RECT {
                    left: (*dis).rcItem.left + 2,
                    top: (*dis).rcItem.top + 2,
                    right: (*dis).rcItem.right - 2,
                    bottom: (*dis).rcItem.bottom - 2,
                };
                let hdc: HDC = HDC((*dis).hDC.0);
                let brush: HBRUSH = CreateSolidBrush(COLORREF(0x0000FF)); // 红色
                FillRect(hdc, &rc, brush);
                let _ = DeleteObject(brush.into());
                log("WM_DRAWITEM 自绘项绘制");
                return 1;
            }
            0
        }
        _ => 0,
    }
}

#[no_mangle]
pub extern "system" fn DllGetClassObject(
    rclsid: *const GUID,
    riid: *const GUID,
    ppv: *mut *mut core::ffi::c_void,
) -> HRESULT {
    unsafe {
        if *rclsid != CLSID {
            return CLASS_E_CLASSNOTAVAILABLE;
        }
        let factory: IClassFactory = Factory.into();
        factory.query(riid, ppv)
    }
}

// 防 dead_code：保留 DllMain 之外暂未走到的导入（保持最小体积即可）
#[allow(dead_code)]
fn keep_imports() {
    let _ = (HINSTANCE::default(), HANDLE::default(), HDC::default());
}
