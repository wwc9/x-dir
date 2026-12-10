//! 云占位状态分页补全（shell 属性存储）：std 的属性视图对本进程剥离 reparse/
//! sparse/pinned 等扩展位（见 fs::entry::cloud_state_of 注释），已水合的占位
//! 文件因此与普通文件不可分——「本地可用」状态走 Explorer 同源的 shell 属性
//! 存储 `System.FilePlaceholderStatus` 权威补全（每页 ≤500 条，spawn_blocking
//! 内批量执行；`FILE_READ_ATTRIBUTES` 级查询绝不触发按需水合）。
//!
//! 真机定案值（2026-12-10，OneDrive 个人版 + 企业版双账号采样）：
//! - 0x08 = 云占位（仅联机）
//! - 0x0E = 内容在盘（本地可用；对文件夹无判别力——两态同为 0x0E，文件夹
//!   保留 scan 的 Archive 位启发式）
//! - 0x06 = 非 cfapi 占位（普通文件/同步根本身）→ 状态清空
//!
//! 仅云根目录内的 list_dir 分页走此通道（commands/files.rs 按路径前缀判定），
//! 属性存储查询失败的单条保留 scan 启发式值不中断整页。

use super::entry::{CloudState, FileEntry};

/// System.FilePlaceholderStatus → 占位状态（仅文件口径；真机定案值见模块注释）。
/// 纯函数配测试，未知值 = None（保留启发式）
fn cloud_state_from_status(v: u32) -> Option<CloudState> {
    match v {
        0x08 => Some(CloudState::CloudOnly),
        0x0E => Some(CloudState::Local),
        _ => None,
    }
}

/// 批量补全**文件**条目的占位状态（目录保留 scan 启发式）。单条失败静默保留
/// 原值；COM 初始化进程级一次性（CoIncrementMTAUsage，worker 线程池复用）
pub fn enrich_file_cloud_states(entries: &mut [FileEntry]) {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::PROPERTYKEY;
        use windows::Win32::System::Com::{CO_MTA_USAGE_COOKIE, CoIncrementMTAUsage};
        use windows::Win32::UI::Shell::PropertiesSystem::PSGetPropertyKeyFromName;
        use windows::Win32::UI::Shell::{IShellItem2, SHCreateItemFromParsingName};
        use windows::core::PCWSTR;

        static MTA: std::sync::Once = std::sync::Once::new();
        MTA.call_once(|| unsafe {
            // 进程生命周期持有，cookie 不落盘
            let _cookie: CO_MTA_USAGE_COOKIE = CoIncrementMTAUsage().unwrap_or_default();
        });

        static KEY: std::sync::OnceLock<PROPERTYKEY> = std::sync::OnceLock::new();
        let key = *KEY.get_or_init(|| {
            let name = pw("System.FilePlaceholderStatus");
            let mut k = PROPERTYKEY::default();
            // 注册表属性名恒存在；失败 = 后续查询全部落空（保留启发式）
            unsafe { PSGetPropertyKeyFromName(PCWSTR::from_raw(name.as_ptr()), &mut k) }
                .expect("PSGetPropertyKeyFromName(System.FilePlaceholderStatus)");
            k
        });

        for e in entries.iter_mut() {
            if e.is_dir {
                continue;
            }
            let w = pw(&e.path);
            let status = unsafe {
                SHCreateItemFromParsingName::<
                    windows::core::PCWSTR,
                    Option<&windows::Win32::System::Com::IBindCtx>,
                    IShellItem2,
                >(PCWSTR::from_raw(w.as_ptr()), None)
                .ok()
                .and_then(|item| item.GetUInt32(&key).ok())
            };
            if let Some(state) = status.and_then(cloud_state_from_status) {
                e.attrs.cloud_state = Some(state);
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = entries;
    }
}

fn pw(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placeholder_status_maps_three_states() {
        // 真机定案值（2026-12-10）：0x08 = 云占位、0x0E = 内容在盘、0x06 = 非占位
        assert_eq!(cloud_state_from_status(0x08), Some(CloudState::CloudOnly));
        assert_eq!(cloud_state_from_status(0x0E), Some(CloudState::Local));
        assert_eq!(cloud_state_from_status(0x06), None);
        // 未知值保守回落 None（保留 scan 启发式）
        assert_eq!(cloud_state_from_status(0x02), None);
        assert_eq!(cloud_state_from_status(0), None);
    }
}

#[cfg(test)]
mod nut_probe_tmp {
    use super::pw;
    use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
    #[test]
    #[ignore]
    fn nut_prop_probe() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let base = r"C:\Users\PRIME\Nutstore\1";
        let mut entries: Vec<super::FileEntry> = crate::fs::entry::scan_dir(base).unwrap();
        // 保留 scan 启发式值打印 + enrich 后值打印
        for e in entries.iter() {
            println!(
                "PRE  name=[{}] isDir={} cloud={:?}",
                e.name, e.is_dir, e.attrs.cloud_state
            );
        }
        super::enrich_file_cloud_states(&mut entries);
        for e in entries.iter() {
            println!(
                "POST name=[{}] isDir={} cloud={:?}",
                e.name, e.is_dir, e.attrs.cloud_state
            );
        }
        use windows::Win32::Foundation::PROPERTYKEY;
        use windows::Win32::UI::Shell::PropertiesSystem::PSGetPropertyKeyFromName;
        use windows::Win32::UI::Shell::{IShellItem2, SHCreateItemFromParsingName};
        use windows::core::PCWSTR;
        let mut key = PROPERTYKEY::default();
        let kn = pw("System.FilePlaceholderStatus");
        unsafe { PSGetPropertyKeyFromName(PCWSTR::from_raw(kn.as_ptr()), &mut key) }.unwrap();
        for name in [
            r"C:\Users\PRIME\Nutstore\1\cherry-studio",
            r"C:\Users\PRIME\Nutstore\1\我的坚果云",
            r"C:\Users\PRIME\Nutstore\1",
        ] {
            let w = pw(name);
            let item = match unsafe {
                SHCreateItemFromParsingName::<
                    windows::core::PCWSTR,
                    Option<&windows::Win32::System::Com::IBindCtx>,
                    IShellItem2,
                >(PCWSTR::from_raw(w.as_ptr()), None)
            } {
                Ok(i) => i,
                Err(e) => {
                    println!("ITEMERR name=[{name}] hr=0x{:08X}", e.code().0);
                    continue;
                }
            };
            match unsafe { item.GetUInt32(&key) } {
                Ok(v) => println!("PROP name=[{name}] status=0x{v:08X}"),
                Err(e) => println!("GETERR name=[{name}] hr=0x{:08X}", e.code().0),
            }
        }
    }
}
