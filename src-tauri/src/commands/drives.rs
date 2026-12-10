//! 盘符与已知文件夹命令（仅 Win32 基础 API，无 COM 对象生命周期）。
//!
//! windows 0.62 说明：GetDriveTypeW 返回原始 u32（DRIVE_FIXED=3/REMOVABLE=2/CDROM=5），
//! 缓冲区参数为 `Option<&mut [u16]>`，详见各调用处。

use std::path::Path;

use serde::Serialize;
use windows::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW, GetVolumeInformationW,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_READ, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegEnumKeyExW,
    RegOpenKeyExW, RegQueryValueExW,
};
use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Downloads, FOLDERID_Music, FOLDERID_Pictures,
    FOLDERID_SkyDrive, FOLDERID_Videos, KNOWN_FOLDER_FLAG, SHGetKnownFolderPath,
};
use windows::core::{PCWSTR, PWSTR};

use super::files::AppError;

const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const DRIVE_REMOTE: u32 = 4;
const DRIVE_CDROM: u32 = 5;

fn pwstr(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn from_wide(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    pub letter: String,
    pub label: String,
    pub drive_type: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
    /// 卷信息是否可读（2026-11-27 审查修复）：断连网络盘/未就绪设备此前
    /// 静默落 0 值照常入清单，此电脑页显示 0 B/0 B 与满盘无从区分
    pub reachable: bool,
}

/// 盘符清单 + 每盘卷信息。spawn_blocking：逐盘 GetVolumeInformationW，
/// 冷光驱/断连的网络盘单次可达百毫秒级（2026-11-01 移出主线程）
#[tauri::command]
pub async fn get_drives() -> Result<Vec<DriveInfo>, AppError> {
    tauri::async_runtime::spawn_blocking(logical_roots_and_info)
        .await
        .map_err(|e| AppError::new("E_IO", format!("盘符枚举线程失败：{e}")))?
}

fn logical_roots_and_info() -> Result<Vec<DriveInfo>, AppError> {
    Ok(logical_roots()
        .into_iter()
        .filter_map(|root| drive_info(&root))
        .collect())
}

/// 所有逻辑盘根（如 C:\），解析失败的一段直接跳过；回收站枚举（recyclebin.rs）复用
pub fn logical_roots() -> Vec<String> {
    let mut buf = [0u16; 512];
    let mut out = Vec::new();
    let n = unsafe { GetLogicalDriveStringsW(Some(&mut buf)) } as usize;
    let mut start = 0;
    while start < n {
        let end = buf[start..n]
            .iter()
            .position(|&c| c == 0)
            .map(|i| start + i)
            .unwrap_or(n);
        if end > start {
            out.push(String::from_utf16_lossy(&buf[start..end]));
        }
        start = end + 1;
    }
    out
}

fn drive_type_of(root: &str) -> u32 {
    let wide = pwstr(root);
    unsafe { GetDriveTypeW(PCWSTR::from_raw(wide.as_ptr())) }
}

/// 全盘搜索（search_all）的根列表：仅固定磁盘（可移动盘/光驱不扫）
pub fn fixed_drive_roots() -> Vec<String> {
    logical_roots()
        .into_iter()
        .filter(|r| drive_type_of(r) == DRIVE_FIXED)
        .collect()
}

fn drive_info(root: &str) -> Option<DriveInfo> {
    let wide = pwstr(root);
    let pc = PCWSTR::from_raw(wide.as_ptr());
    let drive_type = match unsafe { GetDriveTypeW(pc) } {
        DRIVE_FIXED => "fixed",
        DRIVE_REMOVABLE => "removable",
        DRIVE_CDROM => "cdrom",
        // 网络位置（2026-11-25 用户需求）：映射盘（DRIVE_REMOTE）入清单——
        // std fs 对 UNC/映射盘天然支持，浏览/复制/删除全链路可用；RAM 盘等
        // 其余类型仍排除。全盘搜索根列表（fixed_drive_roots）继续不扫网络盘
        DRIVE_REMOTE => "remote",
        _ => return None,
    };
    let mut label = [0u16; 128];
    let mut fsname = [0u16; 64];
    let label = if unsafe {
        GetVolumeInformationW(pc, Some(&mut label), None, None, None, Some(&mut fsname))
    }
    .is_ok()
    {
        from_wide(&label)
    } else {
        String::new()
    };
    let (mut free, mut total, mut _free_total) = (0u64, 0u64, 0u64);
    let reachable = unsafe {
        GetDiskFreeSpaceExW(
            pc,
            Some(&mut free),
            Some(&mut total),
            Some(&mut _free_total),
        )
    }
    .is_ok();
    Some(DriveInfo {
        letter: root[..2].to_string(),
        label,
        drive_type: drive_type.into(),
        total_bytes: total,
        free_bytes: free,
        reachable,
    })
}

#[tauri::command]
pub fn get_volume(path: String) -> Result<serde_json::Value, AppError> {
    let wide = pwstr(&path);
    let (mut free, mut total, mut _ft) = (0u64, 0u64, 0u64);
    unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR::from_raw(wide.as_ptr()),
            Some(&mut free),
            Some(&mut total),
            Some(&mut _ft),
        )
    }
    .map_err(|e| AppError::new("E_IO", e.to_string()))?;
    Ok(serde_json::json!({ "freeBytes": free, "totalBytes": total }))
}

#[tauri::command]
pub fn get_known_folder(id: String) -> Result<String, AppError> {
    let guid = match id.as_str() {
        "desktop" => FOLDERID_Desktop,
        "documents" => FOLDERID_Documents,
        "downloads" => FOLDERID_Downloads,
        "pictures" => FOLDERID_Pictures,
        "music" => FOLDERID_Music,
        "videos" => FOLDERID_Videos,
        _ => {
            return Err(AppError::new(
                "E_UNSUPPORTED",
                format!("未知文件夹 id：{id}"),
            ));
        }
    };
    let p = unsafe { SHGetKnownFolderPath(&guid, KNOWN_FOLDER_FLAG(0), None) }
        .map_err(|e| AppError::new("E_IO", e.to_string()))?;
    let s = unsafe { p.to_string() }.unwrap_or_default();
    unsafe { CoTaskMemFree(Some(p.as_ptr().cast())) };
    Ok(s)
}

/// 云同步根（OneDrive 同步文件夹）：name = 显示名（Explorer 侧边栏同款口径
/// = 同步根目录名，个人 "OneDrive"、企业 "OneDrive - 公司名"），path = 本地
/// 同步根全路径
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudRootInfo {
    pub name: String,
    pub path: String,
}

/// 云同步根清单（2026-12-10 用户需求「OneDrive 适配」）：OneDrive 不是逻辑盘，
/// GetLogicalDriveStringsW 天然不含——客户端把每个账号的同步根写在
/// HKCU\Software\Microsoft\OneDrive\Accounts\<账号>\UserFolder（Personal +
/// 多个 Business 并存；非账号键如 FileCoAuth 无 UserFolder 自然被剔除）。
/// 来源链：账号注册表 → 旧版 SkyDrive 键 → FOLDERID_SkyDrive 已知文件夹；
/// 目录不存在的条目剔除，路径小写去重。注册表读取微秒级 + 本地目录存在性
/// 检查，同步直返
#[tauri::command]
pub fn get_cloud_roots() -> Vec<CloudRootInfo> {
    cloud_roots()
}

/// 显示名：同步根目录名（Explorer 同款，含 "OneDrive" 品牌前缀且天然消歧
/// 多账号）优先；目录段缺失（盘根级罕见路径）时回落账号 DisplayName（客户端
/// 写入），再回落整路径。独立纯函数配测试
fn friendly_cloud_name(display: Option<&str>, folder: &str) -> String {
    if let Some(name) = Path::new(folder).file_name() {
        let trimmed = name.to_string_lossy().trim().to_string();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    match display.map(str::trim) {
        Some(d) if !d.is_empty() => d.to_string(),
        _ => folder.to_string(),
    }
}

/// 收录一个云同步根：剪尾反斜杠、目录必须存在、路径小写去重
fn push_unique(
    out: &mut Vec<CloudRootInfo>,
    seen: &mut Vec<String>,
    display: Option<&str>,
    folder: &str,
) {
    let folder = folder.trim().trim_end_matches('\\');
    if folder.is_empty() || !Path::new(folder).is_dir() {
        return;
    }
    let key = folder.to_lowercase();
    if seen.contains(&key) {
        return;
    }
    seen.push(key);
    out.push(CloudRootInfo {
        name: friendly_cloud_name(display, folder),
        path: folder.to_string(),
    });
}

/// HKCU 下打开子键（只读），失败 None
fn open_key(subkey: &str) -> Option<HKEY> {
    let sub = pwstr(subkey);
    let mut hkey = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR::from_raw(sub.as_ptr()),
            None,
            KEY_READ,
            &mut hkey,
        )
    }
    .is_ok()
    {
        Some(hkey)
    } else {
        None
    }
}

/// REG_SZ 字符串值读取；不存在/非 REG_SZ/读失败 = None
fn reg_string_value(hkey: HKEY, name: &str) -> Option<String> {
    let val = pwstr(name);
    let pc = PCWSTR::from_raw(val.as_ptr());
    let mut ty = REG_VALUE_TYPE(0);
    let mut len = 0u32;
    if !unsafe { RegQueryValueExW(hkey, pc, None, Some(&mut ty), None, Some(&mut len)) }.is_ok()
        || ty != REG_SZ
        || len == 0
    {
        return None;
    }
    let mut buf = vec![0u8; len as usize];
    if !unsafe { RegQueryValueExW(hkey, pc, None, None, Some(buf.as_mut_ptr()), Some(&mut len)) }
        .is_ok()
    {
        return None;
    }
    let units: Vec<u16> = buf[..len as usize]
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|&c| c != 0)
        .collect();
    Some(String::from_utf16_lossy(&units))
}

/// 账号子键名枚举（注册表键名字符上限 255，256 单元缓冲必容；
/// 非成功码 = 枚举到尾）
fn account_keys(accounts: HKEY) -> Vec<String> {
    let mut out = Vec::new();
    let mut idx = 0u32;
    loop {
        let mut buf = [0u16; 256];
        let mut len = buf.len() as u32;
        let status = unsafe {
            RegEnumKeyExW(
                accounts,
                idx,
                Some(PWSTR(buf.as_mut_ptr())),
                &mut len,
                None,
                None,
                None,
                None,
            )
        };
        if !status.is_ok() || len == 0 {
            break;
        }
        out.push(from_wide(&buf[..len as usize]));
        idx += 1;
    }
    out
}

/// 路径是否位于任一云同步根之内（含根本身与子目录；小写折叠前缀匹配）。
/// 云占位状态分页补全（fs::cloud）的开关判定
pub fn path_in_cloud_root(path: &str) -> bool {
    cloud_provider_of(path).is_some()
}

/// 云根来源明细：(提供商, 可选显示名兜底, 同步根路径)。provider =
/// "onedrive" | "nutstore"（真实图标提取按提供商定位客户端 exe）
pub(crate) fn cloud_roots_with_provider() -> Vec<(&'static str, Option<String>, String)> {
    let mut out: Vec<(&'static str, Option<String>, String)> = Vec::new();
    // 现役 OneDrive 客户端：每账号一键，Personal 排前（Explorer 同序），其余保持枚举序
    if let Some(accounts) = open_key("Software\\Microsoft\\OneDrive\\Accounts") {
        let mut keys = account_keys(accounts);
        keys.sort_by_key(|k| if k == "Personal" { 0u8 } else { 1u8 });
        for key in keys {
            if let Some(h) = open_key(&format!("Software\\Microsoft\\OneDrive\\Accounts\\{key}")) {
                let folder = reg_string_value(h, "UserFolder");
                let display = reg_string_value(h, "DisplayName");
                let _ = unsafe { RegCloseKey(h) };
                if let Some(folder) = folder {
                    out.push(("onedrive", display, folder));
                }
            }
        }
        let _ = unsafe { RegCloseKey(accounts) };
    }
    // 旧版客户端兜底：SkyDrive 键（UserFolder 单值，无 DisplayName）
    if !out.iter().any(|(p, _, _)| *p == "onedrive")
        && let Some(h) = open_key("Software\\Microsoft\\Windows\\CurrentVersion\\SkyDrive")
    {
        let folder = reg_string_value(h, "UserFolder");
        let _ = unsafe { RegCloseKey(h) };
        if let Some(folder) = folder {
            out.push(("onedrive", None, folder));
        }
    }
    // 终兜底：SkyDrive 已知文件夹（注册表布局再变也有正确落点）
    if !out.iter().any(|(p, _, _)| *p == "onedrive")
        && let Ok(p) =
            unsafe { SHGetKnownFolderPath(&FOLDERID_SkyDrive, KNOWN_FOLDER_FLAG(0), None) }
    {
        let s = unsafe { p.to_string() }.unwrap_or_default();
        unsafe { CoTaskMemFree(Some(p.as_ptr().cast())) };
        if !s.is_empty() {
            out.push(("onedrive", None, s));
        }
    }
    // 坚果云（2026-12-10 用户需求「再适配坚果云」）：云桥模式走同一 cldflt
    // 驱动（占位属性位与 OneDrive 同构），同步根配置在
    // %APPDATA%\Nutstore\config\UsersMap.json —— cachePath + users[<账号>] = 同步
    // 根目录（账号 ID 为子目录名，多账号每账号一根）。未装客户端/JSON 失效 =
    // 空跳过。显示名固定「坚果云」（同步根目录名是账号 ID 无意义）；多账号
    // 以「坚果云 - 账号ID」区分
    let nutstore = nutstore_roots();
    for (id, folder) in &nutstore {
        let name = if nutstore.len() > 1 {
            format!("坚果云 - {id}")
        } else {
            "坚果云".to_string()
        };
        out.push(("nutstore", Some(name), folder.clone()));
    }
    out
}

pub fn cloud_roots() -> Vec<CloudRootInfo> {
    let mut out: Vec<CloudRootInfo> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    // provider 不入 IPC 结构（CloudRootInfo 仅 name/path）；内部归属判定
    // 走 cloud_provider_of（同源来源链）
    for (provider, display, folder) in cloud_roots_with_provider() {
        if !Path::new(&folder).is_dir() {
            continue;
        }
        // 坚果云：显示名是权威名（同步根目录名是账号 ID "1" 无意义，
        // 不走 OneDrive 的目录名优先规则），直用 display
        if provider == "nutstore" {
            let key = folder.to_lowercase();
            if seen.contains(&key) {
                continue;
            }
            seen.push(key);
            if let Some(name) = display {
                out.push(CloudRootInfo { name, path: folder });
            }
            continue;
        }
        push_unique(&mut out, &mut seen, display.as_deref(), &folder);
    }
    out
}

/// 路径是否**恰好为**某云同步根本身（小写折叠；子目录不算）。
/// 真实图标提取（icons.rs）的客户端真身图标只用于根本身行/标签
pub fn cloud_root_exact(path: &str) -> Option<&'static str> {
    let p = path.to_lowercase();
    cloud_roots_with_provider()
        .into_iter()
        .find(|(_, _, root)| p == root.to_lowercase())
        .map(|(provider, _, _)| provider)
}

/// 路径所属云提供商（"onedrive" | "nutstore"），不在云根内 = None。
/// 真实图标提取（icons.rs）按提供商定位客户端 exe
pub fn cloud_provider_of(path: &str) -> Option<&'static str> {
    let p = path.to_lowercase();
    cloud_roots_with_provider()
        .into_iter()
        .rev()
        .find(|(_, _, root)| {
            let r = root.to_lowercase();
            p == r || p.starts_with(&format!("{r}\\"))
        })
        .map(|(provider, _, _)| provider)
}

/// 云客户端可执行文件路径（真实图标提取的图标源，2026-12-10 用户需求
/// 「onedrive 和坚果云的图标要用真实的」）：OneDrive = %LOCALAPPDATA%\
/// Microsoft\OneDrive\OneDrive.exe（兜底 ProgramFiles 的 Microsoft OneDrive）；
/// 坚果云 = %ProgramFiles%\Nutstore\bin-<版本>\NutstoreClient.exe 取版本最新。
/// 发现结果进程级缓存（OnceLock per 提供商）；未装客户端 = None（提取回落
/// 标准目录图标）
pub fn cloud_client_exe(provider: &str) -> Option<std::path::PathBuf> {
    static ONEDRIVE: std::sync::OnceLock<Option<std::path::PathBuf>> = std::sync::OnceLock::new();
    static NUTSTORE: std::sync::OnceLock<Option<std::path::PathBuf>> = std::sync::OnceLock::new();
    match provider {
        "onedrive" => ONEDRIVE
            .get_or_init(|| {
                let la = std::env::var("LOCALAPPDATA").ok()?;
                let pf = std::env::var("ProgramFiles").ok();
                let pfx86 = std::env::var("ProgramFiles(x86)").ok();
                onedrive_exe_candidates(&la, pf.as_deref(), pfx86.as_deref())
                    .into_iter()
                    .find(|p| p.is_file())
            })
            .clone(),
        "nutstore" => NUTSTORE
            .get_or_init(|| {
                let pf = std::env::var("ProgramFiles").ok()?;
                let pfx86 = std::env::var("ProgramFiles(x86)").ok();
                nutstore_exe_candidates(&pf, pfx86.as_deref())
                    .into_iter()
                    .find(|p| p.is_file())
            })
            .clone(),
        _ => None,
    }
}

/// OneDrive 客户端 exe 候选（按优先级；纯函数配测试）。历史安装位置三代
/// 并存于现网机器：per-user LOCALAPPDATA（旧默认）→ ProgramFiles（现默认，
/// 真机实绩本机在此）→ ProgramFiles(x86)（旧 32 位安装器）
fn onedrive_exe_candidates(
    localappdata: &str,
    pf: Option<&str>,
    pfx86: Option<&str>,
) -> Vec<std::path::PathBuf> {
    use std::path::PathBuf;
    let mut out = vec![PathBuf::from(localappdata).join(r"Microsoft\OneDrive\OneDrive.exe")];
    for root in [pf, pfx86].into_iter().flatten() {
        out.push(PathBuf::from(root).join(r"Microsoft OneDrive\OneDrive.exe"));
    }
    out
}

/// 坚果云客户端 exe 候选：枚举 Nutstore\bin-<版本> 子目录按**语义版本**取
/// 最新（点分段数值逐段比较——字典序会把 bin-7.10 排在 bin-7.9 前，实测踩坑）；
/// 纯函数配测试
fn nutstore_exe_candidates(pf: &str, pfx86: Option<&str>) -> Vec<std::path::PathBuf> {
    use std::path::PathBuf;
    let mut out = Vec::new();
    for root in [Some(pf.to_string()), pfx86.map(str::to_string)]
        .into_iter()
        .flatten()
    {
        let nut = PathBuf::from(&root).join("Nutstore");
        let mut bins: Vec<(Vec<u32>, std::path::PathBuf)> = std::fs::read_dir(&nut)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| {
                e.file_type().map(|t| t.is_dir()).unwrap_or(false)
                    && e.file_name().to_string_lossy().starts_with("bin-")
            })
            .map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                (bin_version_key(&name), e.path())
            })
            .collect();
        bins.sort_by_key(|(v, _)| v.clone());
        if let Some((_, latest)) = bins.pop() {
            out.push(latest.join("NutstoreClient.exe"));
        }
    }
    out
}

/// bin-<版本> 目录名 → 语义版本键（点分段数值向量；不可解析段忽略）
fn bin_version_key(dir_name: &str) -> Vec<u32> {
    dir_name
        .strip_prefix("bin-")
        .map(|v| {
            v.split('.')
                .filter_map(|s| s.parse::<u32>().ok())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod client_exe_tests {
    use super::*;

    #[test]
    fn onedrive_candidates_order() {
        let c = onedrive_exe_candidates(
            r"C:\Users\u\AppData\Local",
            Some(r"C:\Program Files"),
            Some(r"C:\Program Files (x86)"),
        );
        assert_eq!(
            c,
            vec![
                std::path::PathBuf::from(
                    r"C:\Users\u\AppData\Local\Microsoft\OneDrive\OneDrive.exe"
                ),
                std::path::PathBuf::from(r"C:\Program Files\Microsoft OneDrive\OneDrive.exe"),
                std::path::PathBuf::from(r"C:\Program Files (x86)\Microsoft OneDrive\OneDrive.exe",),
            ]
        );
    }

    #[test]
    fn nutstore_candidates_pick_latest_bin_dir() {
        let tmp = std::env::temp_dir().join(format!("xdir-ns-{}", std::process::id()));
        let nut = tmp.join("Nutstore");
        std::fs::create_dir_all(nut.join("bin-7.2.12")).unwrap();
        std::fs::create_dir_all(nut.join("bin-7.10.0")).unwrap();
        std::fs::create_dir_all(nut.join("bin-7.9.9")).unwrap();
        let c = nutstore_exe_candidates(tmp.to_str().unwrap(), None);
        assert_eq!(
            c,
            vec![nut.join("bin-7.10.0").join("NutstoreClient.exe")],
            "语义版本取最新（7.10.0 > 7.9.9 > 7.2.12；字典序会错排 7.10）"
        );
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn bin_version_key_semantic() {
        assert!(bin_version_key("bin-7.10.0") > bin_version_key("bin-7.9.9"));
        assert!(bin_version_key("bin-7.2.12") < bin_version_key("bin-7.9.9"));
        assert_eq!(bin_version_key("junk"), Vec::<u32>::new());
    }
}

/// 坚果云同步根清单：%APPDATA%\Nutstore\config\UsersMap.json 解析
/// （{"cachePath": "...", "users": {"账号": "ID"}}）→ (账号ID, cachePath\ID)
/// 逐账号；目录不存在的不收
fn nutstore_roots() -> Vec<(String, String)> {
    let Ok(appdata) = std::env::var("APPDATA") else {
        return Vec::new();
    };
    let map_path = std::path::Path::new(&appdata)
        .join("Nutstore")
        .join("config")
        .join("UsersMap.json");
    let Ok(text) = std::fs::read_to_string(map_path) else {
        return Vec::new();
    };
    nutstore_roots_from_json(&text)
        .into_iter()
        .filter(|(_, p)| Path::new(p).is_dir())
        .collect()
}

fn nutstore_roots_from_json(text: &str) -> Vec<(String, String)> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else {
        return Vec::new();
    };
    let Some(cache_path) = v.get("cachePath").and_then(|x| x.as_str()) else {
        return Vec::new();
    };
    let Some(users) = v.get("users").and_then(|x| x.as_object()) else {
        return Vec::new();
    };
    users
        .values()
        .filter_map(|id| id.as_str())
        .map(|id| (id.to_string(), format!("{cache_path}\\{id}")))
        .collect()
}

#[cfg(test)]
mod nutstore_tests {
    use super::*;

    #[test]
    fn nutstore_json_parses_sync_roots() {
        // 真机 UsersMap.json 形态
        let text = r#"{"activeUser":"w-wc@foxmail.com","cachePath":"C:\\Users\\PRIME\\Nutstore","useNewMirrorName":true,"users":{"w-wc@foxmail.com":"1"}}"#;
        assert_eq!(
            nutstore_roots_from_json(text),
            vec![("1".to_string(), r"C:\Users\PRIME\Nutstore\1".to_string())]
        );
    }

    #[test]
    fn nutstore_json_multi_account_and_failures() {
        let multi = r#"{"cachePath":"C:\\ns","users":{"a@x.com":"11","b@y.com":"22"}}"#;
        assert_eq!(
            nutstore_roots_from_json(multi),
            vec![
                ("11".to_string(), r"C:\ns\11".to_string()),
                ("22".to_string(), r"C:\ns\22".to_string())
            ]
        );
        // 缺键/坏 JSON/非对象 = 空清单（未装客户端常态）
        assert!(nutstore_roots_from_json("{}").is_empty());
        assert!(nutstore_roots_from_json("not json").is_empty());
        assert!(nutstore_roots_from_json(r#"{"cachePath":"C:\\ns"}"#).is_empty());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_name_is_explorer_parity_label() {
        // 个人账号无 DisplayName：目录名 OneDrive
        assert_eq!(
            friendly_cloud_name(None, "C:\\Users\\u\\OneDrive"),
            "OneDrive"
        );
        // 企业账号 DisplayName 与目录名并存：目录名优先（Explorer 同款，
        // 含 OneDrive 品牌前缀；实测 DisplayName 只到公司名会丢品牌）
        assert_eq!(
            friendly_cloud_name(
                Some("Swire Coca-Cola Limited - CM"),
                "E:\\od\\OneDrive - Swire Coca-Cola Limited - CM"
            ),
            "OneDrive - Swire Coca-Cola Limited - CM"
        );
    }

    #[test]
    fn blank_dir_segment_falls_back_to_display_name() {
        assert_eq!(
            friendly_cloud_name(Some("OneDrive - Contoso"), "C:"),
            "OneDrive - Contoso"
        );
    }

    #[test]
    fn final_fallback_uses_raw_folder() {
        assert_eq!(friendly_cloud_name(Some("  "), "C:"), "C:");
        assert_eq!(friendly_cloud_name(None, "C:"), "C:");
    }

    #[test]
    fn personal_sorts_first_stable_for_rest() {
        let mut keys = vec![
            "Business1".to_string(),
            "Personal".to_string(),
            "Business2".to_string(),
        ];
        keys.sort_by_key(|k| if k == "Personal" { 0u8 } else { 1u8 });
        assert_eq!(keys, ["Personal", "Business1", "Business2"]);
    }
}
