//! 盘符、已知文件夹与快速访问命令（快速访问枚举走 shell COM IShellItem，其余
//! 仅 Win32 基础 API）。
//!
//! windows 0.62 说明：GetDriveTypeW 返回原始 u32（DRIVE_FIXED=3/REMOVABLE=2/CDROM=5），
//! 缓冲区参数为 `Option<&mut [u16]>`，详见各调用处。

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;
use windows::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW, GetVolumeInformationW,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_READ, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE, RegCloseKey,
    RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW,
};
use windows::Win32::System::SystemServices::SFGAO_FOLDER;
use windows::Win32::UI::Shell::{
    BHID_EnumItems, FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Downloads, FOLDERID_Music,
    FOLDERID_Pictures, FOLDERID_SkyDrive, FOLDERID_Videos, IEnumShellItems, IShellItem,
    KNOWN_FOLDER_FLAG, SHCreateItemFromParsingName, SHGetKnownFolderPath, SIGDN_FILESYSPATH,
    SIGDN_NORMALDISPLAY,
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

/// 资源管理器「快速访问」shell 命名空间宿主（固定 + 常用两组文件夹，Win10+；
/// Win7/8 无此命名空间，SHCreateItemFromParsingName 失败 = 空清单回落）
const QUICK_ACCESS_SHELL_PATH: &str = "shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}";

/// 快速访问条目（2026-12-18 用户需求「把电脑资源管理的中的快速访问项目也映射
/// 到我的电脑中，方便打开桌面、下载等」；同日二轮定案「只映射系统文件夹就行」
/// ——自定固定/常用文件夹不出清单）。name = shell 显示名（本机 UI 语言，
/// Explorer 侧栏同款）；path = 文件系统全路径（真实目录，浏览/导航/收藏全链
/// 路可用）；kind = 已知文件夹身份（恒有值：desktop/downloads/documents/
/// pictures/music/videos 与 get_known_folder 同清单）——前端语义图标 +
/// 类型列「系统文件夹」单源
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAccessInfo {
    pub name: String,
    pub path: String,
    pub kind: String,
}

/// 快速访问清单（仅系统文件夹条目）：shell 枚举顺序即 Explorer 序（固定按
/// 固定序 + 常用按频次序），不重排；路径小写去重防固定与常用同现重复行。
/// COM 枚举微秒级 + 6 个已知路径解析，同步直返；任一环节失败 = 空清单（不
/// 拖垮此电脑页，驱动器/云同步行不受影响）。过滤链：仅文件夹（.lnk 剔除）→
/// 仅已知文件夹（known_kind_of 未命中剔 = 二轮定案）→ is_dir 剔失效目标
/// （固定后目录被删/盘被拔）
#[tauri::command]
pub fn get_quick_access() -> Vec<QuickAccessInfo> {
    // 线程 COM best-effort 自初始化（与 icons.rs 回收站现提同口径）：本线程
    // 未初始化时 SHCreateItemFromParsingName 报 CO_E_NOTINITIALIZED；已按其他
    // 套间初始化（CoGuard 返回 None）时 COM 可用，照常枚举
    let _com = crate::native_ops::CoGuard::new();
    unsafe { quick_access_items() }.unwrap_or_default()
}

/// 已知文件夹身份判定：路径小写折叠 + 分隔符归一 + 剪尾分隔符比对（每次枚举
/// 解析六个已知路径，注册表级微秒开销）。独立纯函数配测试锁定
fn known_kind_of(path: &str, knowns: &[(&'static str, String)]) -> Option<&'static str> {
    let lower = path
        .replace('/', "\\")
        .trim_end_matches(['\\', '/'])
        .to_lowercase();
    knowns
        .iter()
        .find(|(_, p)| {
            p.replace('/', "\\")
                .trim_end_matches(['\\', '/'])
                .to_lowercase()
                == lower
        })
        .map(|(k, _)| *k)
}

unsafe fn quick_access_items() -> Option<Vec<QuickAccessInfo>> {
    let knowns: Vec<(&'static str, String)> = [
        (FOLDERID_Desktop, "desktop"),
        (FOLDERID_Downloads, "downloads"),
        (FOLDERID_Documents, "documents"),
        (FOLDERID_Pictures, "pictures"),
        (FOLDERID_Music, "music"),
        (FOLDERID_Videos, "videos"),
    ]
    .into_iter()
    .filter_map(|(id, kind)| {
        let p = unsafe { SHGetKnownFolderPath(&id, KNOWN_FOLDER_FLAG(0), None) }.ok()?;
        let s = unsafe { p.to_string() }.unwrap_or_default();
        unsafe { CoTaskMemFree(Some(p.as_ptr().cast())) };
        (!s.is_empty()).then_some((kind, s))
    })
    .collect();
    let w = pwstr(QUICK_ACCESS_SHELL_PATH);
    let root: IShellItem =
        unsafe { SHCreateItemFromParsingName(PCWSTR::from_raw(w.as_ptr()), None) }.ok()?;
    let items: IEnumShellItems = unsafe { root.BindToHandler(None, &BHID_EnumItems) }.ok()?;
    let mut out: Vec<QuickAccessInfo> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    loop {
        let mut slot = [None];
        if unsafe { items.Next(&mut slot, None) }.is_err() || slot[0].is_none() {
            break;
        }
        let item = slot[0].as_ref().expect("Next 成功后槽位必有项");
        // 仅文件夹：最近使用的文件（.lnk）非本页语义，按 SFGAO_FOLDER 剔除
        let is_folder =
            unsafe { item.GetAttributes(SFGAO_FOLDER) }.is_ok_and(|a| a.contains(SFGAO_FOLDER));
        if !is_folder {
            continue;
        }
        // 单条目失败只剔该条：不 let ? 短路整个清单
        let Some(pw) = unsafe { item.GetDisplayName(SIGDN_FILESYSPATH) }.ok() else {
            continue;
        };
        let path = unsafe { pw.to_string() }.unwrap_or_default();
        unsafe { CoTaskMemFree(Some(pw.as_ptr().cast())) };
        if path.is_empty() {
            continue;
        }
        let key = path.to_lowercase();
        if seen.contains(&key) {
            continue;
        }
        if !Path::new(&path).is_dir() {
            continue;
        }
        // 二轮定案「只映射系统文件夹就行」：已知文件夹未命中（自定固定/常用
        // 文件夹）整条剔除
        let Some(kind) = known_kind_of(&path, &knowns) else {
            continue;
        };
        let name = unsafe { item.GetDisplayName(SIGDN_NORMALDISPLAY) }
            .ok()
            .and_then(|nw| {
                let s = unsafe { nw.to_string() }.unwrap_or_default();
                unsafe { CoTaskMemFree(Some(nw.as_ptr().cast())) };
                (!s.is_empty()).then_some(s)
            })
            .unwrap_or_else(|| {
                Path::new(&path)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| path.clone())
            });
        seen.push(key);
        out.push(QuickAccessInfo {
            kind: kind.to_string(),
            name,
            path,
        });
    }
    Some(out)
}

/// 云同步根（OneDrive 同步文件夹）：name = 显示名（Explorer 侧边栏同款口径
/// = 同步根目录名，个人 "OneDrive"、企业 "OneDrive - 公司名"），path = 本地
/// 同步根全路径；custom = 坚果云自选同步文件夹（OS 同步根枚举补齐的任意
/// 路径同步单元，2026-12-10 用户反馈「这种自选的同步文件夹要能够返回文件
/// 夹上一级」）——磁盘上的普通目录，前端 cloudRootSelf 跳过「上一级 = 此
/// 电脑」的类磁盘语义走物理父目录；OneDrive 根与坚果云云桥根恒 false
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CloudRootInfo {
    pub name: String,
    pub path: String,
    pub custom: bool,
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
    let roots = cloud_roots();
    // 诊断日志（2026-12-29）：前端 drives store 的状态列门控（cloudDir）由此
    // 清单驱动——每次下发记一条（启动 / 设备事件 / 此电脑页加载，低频）
    let by_provider: Vec<String> = cloud_roots_with_provider()
        .into_iter()
        .filter(|(_, _, folder, _)| Path::new(folder).is_dir())
        .fold(
            std::collections::BTreeMap::<&str, u32>::new(),
            |mut m, (p, _, _, _)| {
                *m.entry(p).or_default() += 1;
                m
            },
        )
        .into_iter()
        .map(|(p, n)| format!("{p}:{n}"))
        .collect();
    crate::diag::info(
        "cloud",
        format!(
            "get_cloud_roots n={} providers=[{}] roots=[{}]",
            roots.len(),
            by_provider.join(","),
            roots
                .iter()
                .map(|r| format!("{}={}", r.name, r.path))
                .collect::<Vec<_>>()
                .join(" | ")
        ),
    );
    // 诊断日志（2026-12-29 盲区补齐）：来源链里有根目录当前不可见（is_dir 落空
    // 被收录门槛滤掉）= 卷短暂不可见窗口 / 根被移走正在发生——前端 cloudDir 前缀
    // 匹配随之为假，是「状态列刚开有、过会儿没了」的直接原因之一
    for (_, _, folder, _) in cloud_roots_with_provider() {
        if !Path::new(&folder).is_dir() {
            crate::diag::warn(
                "cloud",
                format!("cloud-root folder missing (is_dir false) path={folder}"),
            );
        }
    }
    roots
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
        custom: false,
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

/// 云根来源清单里是否已含该目录（小写折叠、剪尾反斜杠）
fn has_folder(out: &[(&'static str, Option<String>, String, bool)], folder: &str) -> bool {
    let k = folder.trim_end_matches('\\').to_lowercase();
    out.iter()
        .any(|(_, _, f, _)| f.trim_end_matches('\\').to_lowercase() == k)
}

/// 字符串值读取：REG_SZ 原样；REG_EXPAND_SZ 展开 `%VAR%`（2026-12-30：首版
/// 只认 REG_SZ，用户把 OneDrive 目录迁到别盘 / 重定位用户目录的机器客户端可能
/// 写展开式 → 整条来源链静默落空）；不存在 / 其他类型 / 读失败 = None
fn reg_string_value(hkey: HKEY, name: &str) -> Option<String> {
    let val = pwstr(name);
    let pc = PCWSTR::from_raw(val.as_ptr());
    let mut ty = REG_VALUE_TYPE(0);
    let mut len = 0u32;
    if !unsafe { RegQueryValueExW(hkey, pc, None, Some(&mut ty), None, Some(&mut len)) }.is_ok()
        || len == 0
    {
        return None;
    }
    let expand = ty == REG_EXPAND_SZ;
    if ty != REG_SZ && !expand {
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
    let s = String::from_utf16_lossy(&units);
    Some(if expand { expand_env(&s) } else { s })
}

/// `%VAR%` 展开（REG_EXPAND_SZ；纯函数配测试）：变量名取两个 `%` 之间的
/// 非空、不含 `%` 的串，环境里查不到（或名字为空）原样保留；`%%` 不视为
/// 变量。环境变量名不区分大小写（Windows 语义；std::env::var 在 Windows 上
/// 同样不区分）
fn expand_env(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('%') {
        let Some(j) = rest[i + 1..].find('%').map(|j| i + 1 + j) else {
            break;
        };
        out.push_str(&rest[..i]);
        let name = &rest[i + 1..j];
        match if name.is_empty() {
            Err(std::env::VarError::NotPresent)
        } else {
            std::env::var(name)
        } {
            Ok(v) => out.push_str(&v),
            Err(_) => out.push_str(&rest[i..=j]),
        }
        rest = &rest[j + 1..];
    }
    out.push_str(rest);
    out
}

/// OneDrive 同步根的 OS 注册落点（2026-12-30 用户机诊断日志实证：Accounts\
/// UserFolder 来源链对「同步目录迁到别盘 / 重定位用户目录 / 账号键无 UserFolder」
/// 的机器一个根都读不到——日志全程 provider=none、cloudDir=0，状态列只能靠
/// 处理器认领撑着；本机 Business1 账号键同样没有 UserFolder 值而 Explorer 照常
/// 显示云态）：Explorer 的云态以 cfapi 同步根注册为准，`HKLM\…\Explorer\
/// SyncRootManager\OneDrive!<SID>!<账号>` 下 `UserSyncRoots` 各 SID 值 = 本地
/// 同步根路径（Explorer 同源权威；注册表读取微秒级，不走 WinRT 枚举——用户机
/// 实测该枚举 112–394ms）。只收 `OneDrive!` 前缀键（坚果云自有来源）、目录存在
/// 者（他用户的根 / 已卸载残留自然剔除，不进「folder missing」告警）
#[cfg(windows)]
fn onedrive_sync_root_paths() -> Vec<String> {
    use windows::Win32::System::Registry::{HKEY_LOCAL_MACHINE, RegEnumValueW};

    let base = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager";
    let basew = pwstr(base);
    let mut hbase = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR::from_raw(basew.as_ptr()),
            None,
            KEY_READ,
            &mut hbase,
        )
    }
    .is_err()
    {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    let mut idx = 0u32;
    loop {
        let mut name = [0u16; 512];
        let mut len = name.len() as u32;
        let status = unsafe {
            RegEnumKeyExW(
                hbase,
                idx,
                Some(PWSTR(name.as_mut_ptr())),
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
        idx += 1;
        let root_id = from_wide(&name[..len as usize]);
        if !root_id.to_ascii_lowercase().starts_with("onedrive!") {
            continue;
        }
        let usname = pwstr(&format!("{root_id}\\UserSyncRoots"));
        let mut husr = HKEY::default();
        if unsafe {
            RegOpenKeyExW(
                hbase,
                PCWSTR::from_raw(usname.as_ptr()),
                None,
                KEY_READ,
                &mut husr,
            )
        }
        .is_err()
        {
            continue;
        }
        let mut vidx = 0u32;
        loop {
            let mut vname = [0u16; 256];
            let mut vlen = vname.len() as u32;
            if !unsafe {
                RegEnumValueW(
                    husr,
                    vidx,
                    Some(PWSTR(vname.as_mut_ptr())),
                    &mut vlen,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .is_ok()
                || vlen == 0
            {
                break;
            }
            vidx += 1;
            if let Some(p) = reg_string_value(husr, &from_wide(&vname[..vlen as usize]))
                && Path::new(&p).is_dir()
            {
                out.push(p);
            }
        }
        let _ = unsafe { RegCloseKey(husr) };
    }
    let _ = unsafe { RegCloseKey(hbase) };
    out
}

#[cfg(not(windows))]
fn onedrive_sync_root_paths() -> Vec<String> {
    Vec::new()
}

/// OS 同步根注册补上了 Accounts\UserFolder 没有的 OneDrive 根（诊断：首次
/// Info 留痕——说明该机账号键来源链有盲区；此后 Debug，本函数挂在每分页的
/// cloud_provider_of 门控上不刷屏）
fn diag_onedrive_root_from_sync_registry(folder: &str) {
    static SEEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let line = format!(
        "onedrive root from OS sync-root registry (Accounts\\UserFolder 未覆盖) path={folder}"
    );
    if !SEEN.swap(true, std::sync::atomic::Ordering::Relaxed) {
        crate::diag::info("cloud", line);
    } else {
        crate::diag::debug("cloud", || line);
    }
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

/// 云根来源明细：(提供商, 可选显示名兜底, 同步根路径, 自选同步文件夹标记)。
/// provider = "onedrive" | "nutstore"（真实图标提取按提供商定位客户端 exe）；
/// custom = 坚果云自选同步文件夹（OS 同步根枚举补齐的任意路径同步单元，
/// 2026-12-10 用户反馈「这种自选的同步文件夹要能够返回文件夹上一级」）——
/// 本质是磁盘上的普通目录，不参与「云根 = 类磁盘、上一级 = 此电脑」的
/// 命名空间层级语义（前端 panes.cloudRootSelf 据此跳过，走物理父目录）；
/// OneDrive 根与坚果云云桥根仍为 false（类磁盘语义不变）
pub(crate) fn cloud_roots_with_provider() -> Vec<(&'static str, Option<String>, String, bool)> {
    let mut out: Vec<(&'static str, Option<String>, String, bool)> = Vec::new();
    // 现役 OneDrive 客户端：每账号一键，Personal 排前（Explorer 同序），其余保持枚举序
    let accounts = open_key("Software\\Microsoft\\OneDrive\\Accounts");
    if accounts.is_none() {
        diag_accounts_key_unreadable(key_open_error("Software\\Microsoft\\OneDrive\\Accounts"));
    }
    if let Some(accounts) = accounts {
        let mut keys = account_keys(accounts);
        keys.sort_by_key(|k| if k == "Personal" { 0u8 } else { 1u8 });
        for key in keys {
            if let Some(h) = open_key(&format!("Software\\Microsoft\\OneDrive\\Accounts\\{key}")) {
                let folder = reg_string_value(h, "UserFolder");
                let display = reg_string_value(h, "DisplayName");
                let _ = unsafe { RegCloseKey(h) };
                if let Some(folder) = folder {
                    out.push(("onedrive", display, folder, false));
                }
            }
        }
        let _ = unsafe { RegCloseKey(accounts) };
    }
    // OS 同步根注册（2026-12-30）：Explorer 同源权威，Accounts\UserFolder 覆盖
    // 不到的机器（同步目录迁盘 / 账号键无 UserFolder）靠它兜住；路径小写去重
    // （账号键已给出的根不重复、不记日志）
    for folder in onedrive_sync_root_paths() {
        if has_folder(&out, &folder) {
            continue;
        }
        diag_onedrive_root_from_sync_registry(&folder);
        out.push(("onedrive", None, folder, false));
    }
    // 旧版客户端兜底：SkyDrive 键（UserFolder 单值，无 DisplayName）
    if !out.iter().any(|(p, _, _, _)| *p == "onedrive")
        && let Some(h) = open_key("Software\\Microsoft\\Windows\\CurrentVersion\\SkyDrive")
    {
        let folder = reg_string_value(h, "UserFolder");
        let _ = unsafe { RegCloseKey(h) };
        if let Some(folder) = folder {
            out.push(("onedrive", None, folder, false));
        }
    }
    // 终兜底：SkyDrive 已知文件夹（注册表布局再变也有正确落点）
    if !out.iter().any(|(p, _, _, _)| *p == "onedrive")
        && let Ok(p) =
            unsafe { SHGetKnownFolderPath(&FOLDERID_SkyDrive, KNOWN_FOLDER_FLAG(0), None) }
    {
        let s = unsafe { p.to_string() }.unwrap_or_default();
        unsafe { CoTaskMemFree(Some(p.as_ptr().cast())) };
        if !s.is_empty() {
            out.push(("onedrive", None, s, false));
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
        out.push(("nutstore", Some(name), folder.clone(), false));
    }
    // 自选同步文件夹（2026-12-10 用户反馈「我选择文件夹在坚果云同步，但是
    // xdir 没有展示同步状态」）：OS 同步根枚举补齐 UsersMap 云桥根覆盖不到
    // 的任意路径同步单元；嵌在云桥根内的（云桥模式 sandbox）已覆盖 → 丢弃。
    // 显示名 = 「坚果云 - <目录名>」（此电脑云同步根列表可直达；同时是前端
    // cloudDir 状态列门控与 enrich 前缀门控的数据源，缺它整链不生效）
    let bridge: Vec<String> = nutstore.iter().map(|(_, f)| f.clone()).collect();
    for p in merge_nutstore_sandbox_roots(&bridge, nutstore_sandbox_roots()) {
        let name = Path::new(&p)
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| p.clone());
        out.push(("nutstore", Some(format!("坚果云 - {name}")), p, true));
    }
    // cfapi 发现的同步根（注册表来源全空时按路径问驱动的结果，见
    // cfapi_provider_probe；注册表链已给出的根不重复）
    for (provider, display, root, custom) in discovered_roots() {
        if has_folder(&out, &root) {
            continue;
        }
        out.push((provider, display, root, custom));
    }
    out
}

/// 云根来源链摘要「提供商:根路径 | …」（诊断日志用：list_dir 判定为空时带上，
/// 对照前端路径前缀匹配）
pub(crate) fn cloud_roots_summary() -> String {
    cloud_roots_with_provider()
        .iter()
        .map(|(p, _, folder, _)| format!("{p}:{folder}"))
        .collect::<Vec<_>>()
        .join(" | ")
}

/// OneDrive 账号根键的打开错误码（0 = 可打开）。诊断用
fn key_open_error(subkey: &str) -> u32 {
    let sub = pwstr(subkey);
    let mut hkey = HKEY::default();
    let e = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR::from_raw(sub.as_ptr()),
            None,
            KEY_READ,
            &mut hkey,
        )
    };
    if e.is_ok() {
        let _ = unsafe { RegCloseKey(hkey) };
        0
    } else {
        e.0
    }
}

/// OneDrive 账号根键打不开且不是「不存在」（权限 / 损坏 / 重定向失败）= 云根
/// 判定整链为空、前端状态列门控随之为空的直接原因。本判定挂在每分页的
/// cloud_provider_of 门控上：60s 内只报一次
fn diag_accounts_key_unreadable(err: u32) {
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND};
    // 未装客户端 / 键不存在是常态，不记
    if err == 0 || err == ERROR_FILE_NOT_FOUND.0 || err == ERROR_PATH_NOT_FOUND.0 {
        return;
    }
    static LAST: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let now = crate::diag::now_ms();
    let last = LAST.load(std::sync::atomic::Ordering::Relaxed);
    if now.saturating_sub(last) < 60_000 {
        return;
    }
    LAST.store(now, std::sync::atomic::Ordering::Relaxed);
    crate::diag::warn(
        "cloud",
        format!("onedrive accounts key unreadable err={err}（云根判定将为空）"),
    );
}

pub fn cloud_roots() -> Vec<CloudRootInfo> {
    let fresh = cloud_roots_uncached();
    let fresh_empty = fresh.is_empty();
    let mut grace = CLOUD_ROOTS_GRACE_SLOT
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let out = grace.merge(fresh, std::time::Instant::now());
    // 诊断日志（2026-12-29）：现查为空却回落了缓存 = 卷短暂不可见窗口正在
    // 发生（Warn）；正常结果记 Debug（每次设备事件 / 此电脑页加载一条）
    if fresh_empty && !out.is_empty() {
        crate::diag::warn(
            "cloud",
            format!(
                "cloud-roots fresh read empty, grace fallback n={}",
                out.len()
            ),
        );
    } else {
        crate::diag::debug("cloud", || {
            format!("cloud-roots n={} fresh={}", out.len(), !fresh_empty)
        });
    }
    out
}

/// 云根空读取宽限窗（2026-12-28 用户反馈「OneDrive 状态列刚打开能显示、
/// 过一会儿就没了」）：同步根所在盘短暂不可见的窗口（休眠唤醒后卷重挂载、
/// USB 重枚举、BitLocker 解锁窗——WM_DEVICECHANGE 恒先于卷可挂载到达，
/// drives-changed 触发的前端重拉恰好落在窗口内）里 is_dir 收录门槛全数
/// 落空，一次空清单经前端 drives store 写入即把整条状态列门控（cloudDir）
/// 死到下一次设备事件——设备事件不再来（用户不插拔任何东西）就死到重启。
/// 非空读取随时刷新缓存与时间戳；空读取在宽限窗内回落最近一次非空清单，
/// 到期后如实下发空并弃缓存（真卸载/拔盘终态不被无限掩盖）。宽限 = 10
/// 分钟：挂载竞态窗口秒级～分钟级，10 分钟足够宽；真卸载后此电脑页云根
/// 行最迟 10 分钟收口可接受
const CLOUD_ROOTS_GRACE: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// 进程级最近一次非空云根清单（cloud_roots 全消费方共享：get_cloud_roots
/// 命令 / 此电脑页 / 全盘搜索覆盖断言）
static CLOUD_ROOTS_GRACE_SLOT: std::sync::Mutex<RootsGrace> =
    std::sync::Mutex::new(RootsGrace { slot: None });

/// 宽限缓存状态机（独立结构配测试，Instant 可注入）：
/// - fresh 非空 = 世界正常：更新缓存与时间戳并如实返回
/// - fresh 空 + 缓存未到期 = 疑似短暂不可见窗口：回落最近一次非空清单
/// - fresh 空 + 缓存到期/无缓存 = 如实返回空并弃缓存
struct RootsGrace {
    slot: Option<(std::time::Instant, Vec<CloudRootInfo>)>,
}

impl RootsGrace {
    fn merge(&mut self, fresh: Vec<CloudRootInfo>, now: std::time::Instant) -> Vec<CloudRootInfo> {
        if !fresh.is_empty() {
            self.slot = Some((now, fresh.clone()));
            return fresh;
        }
        if let Some((at, last)) = &self.slot
            && now.duration_since(*at) < CLOUD_ROOTS_GRACE
        {
            // &Vec 上 .clone() 经 Clone for &T 落回引用自身，显式克隆内层 Vec
            return Vec::clone(last);
        }
        self.slot = None;
        Vec::new()
    }
}

/// 现查（注册表账号枚举 + is_dir 收录门槛 + 去重），无宽限
fn cloud_roots_uncached() -> Vec<CloudRootInfo> {
    let mut out: Vec<CloudRootInfo> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    // provider 不入 IPC 结构（CloudRootInfo = name/path/custom）；内部归属
    // 判定走 cloud_provider_of（同源来源链）
    for (provider, display, folder, custom) in cloud_roots_with_provider() {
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
                out.push(CloudRootInfo {
                    name,
                    path: folder,
                    custom,
                });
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
        .find(|(_, _, root, _)| p == root.to_lowercase())
        .map(|(provider, _, _, _)| provider)
}

/// 路径所属云提供商（"onedrive" | "nutstore"），不在云根内 = None。
/// 真实图标提取（icons.rs）按提供商定位客户端 exe
pub fn cloud_provider_of(path: &str) -> Option<&'static str> {
    let p = path.to_lowercase();
    cloud_roots_with_provider()
        .into_iter()
        .rev()
        .find(|(_, _, root, _)| {
            let r = root.to_lowercase();
            p == r || p.starts_with(&format!("{r}\\"))
        })
        .map(|(provider, _, _, _)| provider)
}

/// 云根判定结果（list_dir 用）：provider + cfapi 诊断片段 + 本次是否新发现根
/// （新发现 = 前端清单还没有它，调用方发 `drives-changed` 让前端重拉）
pub struct CloudProbe {
    pub provider: Option<&'static str>,
    pub cfapi: String,
    pub fresh: bool,
}

/// 云根判定（含 cfapi 兜底）：注册表/已发现清单命中直接返回（不问驱动）；
/// 全空才 `CfGetSyncRootInfoByPath(path)` 问 cldflt（见模块 `cfapi_provider_probe`）
pub fn cloud_provider_probe(path: &str) -> CloudProbe {
    if let Some(p) = cloud_provider_of(path) {
        return CloudProbe {
            provider: Some(p),
            cfapi: "skip".to_string(),
            fresh: false,
        };
    }
    cfapi_provider_probe(path)
}

/// 驱动自报的提供商名 → 本项目接入的提供商（纯函数配测试）。真机形态
/// （CF_SYNC_ROOT_INFO_STANDARD.ProviderName = 注册时的 DisplayNameResource）：
/// "OneDrive - Personal" / "OneDrive - Business" / "Nutstore-mirror-root" /
/// "Nutstore-tc key-1D96F98"；只认 OneDrive / 坚果云（features.md §2.10 定案的
/// 两家），其他 cldflt 提供商（Google Drive / iCloud 等）= None 只记日志
fn cfapi_provider_from_name(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    if n.contains("onedrive") {
        Some("onedrive")
    } else if n.contains("nutstore") {
        Some("nutstore")
    } else {
        None
    }
}

/// cfapi 判定（2026-12-30 用户「cfapi 判定加上吧」）：注册表来源全空时直接问
/// 云文件驱动——`CfGetSyncRootInfoByPath(path, CF_SYNC_ROOT_INFO_STANDARD)`，
/// cldflt 亲自回答「该目录在不在同步根里 / 哪家提供商 / 同根 fileId」。不依赖
/// 任何注册表布局（Accounts\UserFolder / HKLM SyncRootManager）、不依赖客户端
/// 进程是否在忙；真机单次 12–104µs，路径须存在，大小写 / 尾反斜杠 / `..` /
/// `\\?\` 前缀均照收（Rust 侧实测；PowerShell P/Invoke 探针的「前缀拒收」是脚本
/// 字符串层吃掉一个反斜杠的假象），本项目照旧只传普通路径。SDK 的
/// STANDARD_INFO 不含根路径，只有按根恒定的 SyncRootFileId（真机：根与子目录
/// 同值）→ 向上逐级问、fileId 不变即同根，变即边界。发现的根进程级记忆
/// （DISCOVERED_TTL，并入 cloud_roots_with_provider → 前端清单 / cloudDir 门控 /
/// 云根真身图标全链路自动生效）。
/// 返回的诊断片段：`skip`（清单命中未问）/ `<provider>:<根路径>` / `miss`（驱动：
/// 不在同步根内）/ `unknown(<名>)` / `err(<码>)`
#[cfg(windows)]
fn cfapi_provider_probe(path: &str) -> CloudProbe {
    let t0 = std::time::Instant::now();
    let verdict = match cfapi_query(path) {
        Err(code) => {
            // 1 = ERROR_INVALID_FUNCTION（卷未挂 cldflt，真机 D:\）/ 390 =
            // ERROR_NOT_A_CLOUD_SYNC_ROOT（卷挂了但路径不在根内）：都是「不在
            // 同步根内」的常态；其余（不存在 / 缓冲不足等）如实带码
            let s = if matches!(code, 1 | 390) {
                "miss".to_string()
            } else {
                format!("err({code})")
            };
            CloudProbe {
                provider: None,
                cfapi: s,
                fresh: false,
            }
        }
        Ok(info) => match cfapi_provider_from_name(&info.provider_name) {
            None => {
                diag_cfapi_unknown_provider(&info.provider_name, path);
                CloudProbe {
                    provider: None,
                    cfapi: format!("unknown({})", info.provider_name),
                    fresh: false,
                }
            }
            Some(provider) => {
                let root = cfapi_root_path(path, info.file_id);
                let fresh = remember_discovered(provider, &info.provider_name, &root);
                CloudProbe {
                    provider: Some(provider),
                    cfapi: format!("{provider}:{root}"),
                    fresh,
                }
            }
        },
    };
    let us = t0.elapsed().as_micros();
    if us >= 20_000 {
        crate::diag::warn(
            "cloud",
            format!(
                "slow cfapi sync-root lookup {us}us path={path} -> {}",
                verdict.cfapi
            ),
        );
    } else {
        crate::diag::debug("cloud", || {
            format!("cfapi {us}us path={path} -> {}", verdict.cfapi)
        });
    }
    verdict
}

#[cfg(not(windows))]
fn cfapi_provider_probe(_path: &str) -> CloudProbe {
    CloudProbe {
        provider: None,
        cfapi: "n/a".to_string(),
        fresh: false,
    }
}

/// cfapi 一次查询结果：同根 fileId + 提供商名
#[cfg(windows)]
#[derive(Debug, PartialEq)]
struct CfInfo {
    file_id: i64,
    provider_name: String,
}

/// `CfGetSyncRootInfoByPath` 封装：Err = Win32 错误码（HRESULT 低 16 位）。
/// STANDARD_INFO 尾部是变长 SyncRootIdentity，缓冲在结构体尺寸上多留 1KB
#[cfg(windows)]
fn cfapi_query(path: &str) -> Result<CfInfo, u32> {
    use windows::Win32::Storage::CloudFilters::{
        CF_SYNC_ROOT_INFO_STANDARD, CF_SYNC_ROOT_STANDARD_INFO, CfGetSyncRootInfoByPath,
    };
    use windows::core::PCWSTR;

    let w = pwstr(path);
    let mut buf = vec![0u8; std::mem::size_of::<CF_SYNC_ROOT_STANDARD_INFO>() + 1024];
    let hr = unsafe {
        CfGetSyncRootInfoByPath(
            PCWSTR::from_raw(w.as_ptr()),
            CF_SYNC_ROOT_INFO_STANDARD,
            buf.as_mut_ptr().cast(),
            buf.len() as u32,
            None,
        )
    };
    if let Err(e) = hr {
        return Err((e.code().0 as u32) & 0xFFFF);
    }
    // 固定段在缓冲头部（repr(C) 布局），变长身份段不读
    let info = unsafe { &*(buf.as_ptr() as *const CF_SYNC_ROOT_STANDARD_INFO) };
    let name = String::from_utf16_lossy(&info.ProviderName)
        .trim_end_matches('\0')
        .trim()
        .to_string();
    Ok(CfInfo {
        file_id: info.SyncRootFileId,
        provider_name: name,
    })
}

/// 向上找根：逐级问父目录，fileId 不变即同根、变（或问不到）即边界。盘符根
/// 同步根（`E:\`）补回尾反斜杠（`E:` 是「E 盘当前目录」语义，is_dir 会答错）
#[cfg(windows)]
fn cfapi_root_path(dir: &str, file_id: i64) -> String {
    let mut root = dir.trim_end_matches('\\').to_string();
    while let Some(parent) = crate::fs::path::parent_of(&root) {
        let parent = parent.trim_end_matches('\\').to_string();
        match cfapi_query(&parent) {
            Ok(info) if info.file_id == file_id => root = parent,
            _ => break,
        }
    }
    if root.len() == 2 && root.ends_with(':') {
        root.push('\\');
    }
    root
}

/// cfapi 发现的同步根（进程级记忆；来源元组与注册表链同形）
#[cfg(windows)]
struct Discovered {
    provider: &'static str,
    display: Option<String>,
    root: String,
    custom: bool,
    at: std::time::Instant,
}

/// 发现记忆 TTL：同步根注册只在客户端增删同步文件夹时变化（低频），到期后
/// 由下一次分页的 cfapi 判定重新发现（20–100µs）
#[cfg(windows)]
const DISCOVERED_TTL: std::time::Duration = std::time::Duration::from_secs(10 * 60);

#[cfg(windows)]
static DISCOVERED: std::sync::Mutex<Vec<Discovered>> = std::sync::Mutex::new(Vec::new());

/// 记住一个 cfapi 发现的根：已记过（路径小写同）= 续期、不重复记日志，返回
/// false；新根 = 记入 + Info 留痕，返回 true（调用方发 drives-changed）。
/// 坚果云根：UsersMap 云桥根之外的 = 自选同步文件夹（custom，与 WinRT 枚举
/// 来源同口径：磁盘普通目录，「上一级」走物理父目录）
#[cfg(windows)]
fn remember_discovered(provider: &'static str, provider_name: &str, root: &str) -> bool {
    let now = std::time::Instant::now();
    let mut list = DISCOVERED.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(d) = list.iter_mut().find(|d| d.root.eq_ignore_ascii_case(root)) {
        d.at = now;
        return false;
    }
    let bridge: Vec<String> = nutstore_roots().into_iter().map(|(_, f)| f).collect();
    let custom = provider == "nutstore" && !bridge.iter().any(|b| b.eq_ignore_ascii_case(root));
    let display = if custom {
        Some(format!(
            "坚果云 - {}",
            Path::new(root)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| root.to_string())
        ))
    } else {
        None
    };
    crate::diag::info(
        "cloud",
        format!(
            "cfapi discovered sync root provider={provider} name=\"{provider_name}\" custom={custom} root={root}"
        ),
    );
    list.push(Discovered {
        provider,
        display,
        root: root.to_string(),
        custom,
        at: now,
    });
    true
}

/// 发现记忆读取（过期剔除）；并入 cloud_roots_with_provider 尾部
#[cfg(windows)]
fn discovered_roots() -> Vec<(&'static str, Option<String>, String, bool)> {
    let mut list = DISCOVERED.lock().unwrap_or_else(|p| p.into_inner());
    list.retain(|d| d.at.elapsed() < DISCOVERED_TTL);
    list.iter()
        .map(|d| (d.provider, d.display.clone(), d.root.clone(), d.custom))
        .collect()
}

#[cfg(not(windows))]
fn discovered_roots() -> Vec<(&'static str, Option<String>, String, bool)> {
    Vec::new()
}

/// 驱动认出同步根但提供商未接入（Google Drive / iCloud 等）：Info 留痕供日后
/// 决策（每提供商名 60s 一次；本函数挂在每分页的判定上不刷屏）
#[cfg(windows)]
fn diag_cfapi_unknown_provider(name: &str, path: &str) {
    static LAST: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let now = crate::diag::now_ms();
    let last = LAST.load(std::sync::atomic::Ordering::Relaxed);
    if now.saturating_sub(last) < 60_000 {
        return;
    }
    LAST.store(now, std::sync::atomic::Ordering::Relaxed);
    crate::diag::info(
        "cloud",
        format!(
            "cfapi sync root of unknown provider name=\"{name}\" path={path}（未接入：仅 OneDrive / 坚果云）"
        ),
    );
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
mod quick_access_tests {
    use super::*;

    #[test]
    fn known_kind_matches_case_insensitive_and_trailing_slash() {
        let knowns = vec![
            ("desktop", r"C:\Users\u\Desktop".to_string()),
            ("downloads", r"C:\Users\u\Downloads".to_string()),
        ];
        // 精确命中 + 大小写折叠 + 剪尾反斜杠 + 正斜杠
        assert_eq!(
            known_kind_of(r"C:\Users\u\Desktop", &knowns),
            Some("desktop")
        );
        assert_eq!(
            known_kind_of(r"C:\users\u\desktop", &knowns),
            Some("desktop")
        );
        assert_eq!(
            known_kind_of(r"C:\Users\u\Downloads\", &knowns),
            Some("downloads")
        );
        assert_eq!(
            known_kind_of("C:/Users/u/Desktop", &knowns),
            Some("desktop")
        );
        // 子目录不算、未知目录 None
        assert_eq!(known_kind_of(r"C:\Users\u\Desktop\新建", &knowns), None);
        assert_eq!(known_kind_of(r"D:\Tools", &knowns), None);
    }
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

/// 坚果云自选同步文件夹（2026-12-10 用户反馈「我选择文件夹在坚果云同步，
/// 但是 xdir 没有展示同步状态」）：7.x 自选同步每个同步单元（sandbox，如
/// E:\Tools\tc key）独立注册为 OS 级 cfapi 同步根（Explorer 同源），可落
/// 任意本地路径——不在 UsersMap.json 云桥根前缀内，云根前缀门控下状态列/
/// 右键离线保存整链不生效。此处经 StorageProviderSyncRootManager 枚举
/// OS 同步根补齐：Id 含 "nutstore"（大小写不敏感，OneDrive 自家根天然排除）
/// 且目录在盘者取路径。注册表无镜像、客户端私有 SQLite（db1/nutstore.db
/// sndconfig*.sandbox_name.localAbsPath）不值得为其引 SQLite 依赖——OS 同步
/// 根注册表才是 Explorer 同源的权威单源。
///
/// 进程内 10s TTL 缓存：同步根注册只在客户端增删同步文件夹时变化（低频），
/// 而本清单随 cloud_roots_with_provider 挂在每分页的 cloud_provider_of 门控
/// 上，避免每分页一次 COM 枚举往返。枚举失败/环境不支持 = 空表（回落
/// UsersMap 云桥根，旧客户端/无自选文件夹/CI 常态）。
///
/// 过期刷新在锁外执行（2026-12-30 用户机诊断日志实证：`slow sync-roots
/// enumerate 112511us / 394613us`——首版持锁枚举，TTL 一到全部并发分页排队等
/// 这一次 COM 往返）：命中直接返回；过期后各自现查再回写（并发首查重复枚举
/// 一次可接受，比全体等待便宜）
#[cfg(windows)]
fn nutstore_sandbox_roots() -> Vec<String> {
    static CACHE: std::sync::Mutex<Option<(std::time::Instant, Vec<String>)>> =
        std::sync::Mutex::new(None);
    let ttl = std::time::Duration::from_secs(10);
    if let Some((at, v)) = CACHE.lock().unwrap_or_else(|e| e.into_inner()).as_ref()
        && at.elapsed() < ttl
    {
        return v.clone();
    }
    let t0 = std::time::Instant::now();
    let v = nutstore_sandbox_roots_uncached();
    // 诊断日志（2026-12-29）：本枚举挂在每分页的 cloud_provider_of 门控上——
    // 慢即每 10s 一次分页多等这么久
    let us = t0.elapsed().as_micros();
    if us >= 50_000 {
        crate::diag::warn(
            "cloud",
            format!("slow sync-roots enumerate {us}us n={}", v.len()),
        );
    } else {
        crate::diag::debug("cloud", || format!("sync-roots n={} {us}us", v.len()));
    }
    *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some((std::time::Instant::now(), v.clone()));
    v
}

#[cfg(windows)]
fn nutstore_sandbox_roots_uncached() -> Vec<String> {
    use windows::Storage::Provider::StorageProviderSyncRootManager;
    let Ok(roots) = StorageProviderSyncRootManager::GetCurrentSyncRoots() else {
        return Vec::new();
    };
    let Ok(n) = roots.Size() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for i in 0..n {
        let Ok(info) = roots.GetAt(i) else { continue };
        // Id 形态（2026-12-10 真机实测）= "<提供商标记>!<SID>!<账号>"：
        // Nutstore-mirror-root!SID!b64账号（云桥根）/ Nutstore-tc
        // key-1D96F98!SID!b64账号（自选文件夹，标记里带目录名）/
        // OneDrive!SID!Personal|... —— contains "nutstore" 恰好全收坚果云、
        // 天然排除 OneDrive，第三方提供商不误收
        let is_nutstore = info
            .Id()
            .map(|id| id.to_string().to_lowercase().contains("nutstore"))
            .unwrap_or(false);
        if !is_nutstore {
            continue;
        }
        // 同步根路径经 IStorageFolder.Path（IStorageItem 属性）；Path 未注册
        // / 目录已删 = 跳过
        let path = info
            .Path()
            .ok()
            .and_then(|f| f.Path().ok())
            .map(|p| p.to_string())
            .unwrap_or_default();
        if !path.is_empty() && Path::new(&path).is_dir() {
            out.push(path);
        }
    }
    out.sort();
    out.dedup();
    out
}

#[cfg(not(windows))]
fn nutstore_sandbox_roots() -> Vec<String> {
    Vec::new()
}

/// 合并 UsersMap 云桥根与 OS 枚举的自选同步根（纯函数配测试）：嵌在云桥根
/// 内/与之相等的自选根已在前者前缀覆盖 → 丢弃（云桥模式下每个 sandbox 都
/// 是独立同步根，但均在 cachePath\账号ID 之内）；其余保持枚举序
fn merge_nutstore_sandbox_roots(bridge_roots: &[String], sandboxes: Vec<String>) -> Vec<String> {
    sandboxes
        .into_iter()
        .filter(|p| {
            let pl = p.to_lowercase();
            !bridge_roots.iter().any(|r| {
                let rl = r.to_lowercase();
                pl == rl || pl.starts_with(&format!("{rl}\\"))
            })
        })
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

    #[test]
    fn sandbox_merge_drops_nested_into_bridge_root() {
        // 云桥模式 sandbox（我的坚果云等）均嵌在云桥根内 → 已覆盖丢弃；
        // 自选同步文件夹在任意路径（真机 E:\Tools\tc key 形态）→ 保留
        let bridge = vec![r"C:\Users\PRIME\Nutstore\1".to_string()];
        let merged = merge_nutstore_sandbox_roots(
            &bridge,
            vec![
                r"C:\Users\PRIME\Nutstore\1\我的坚果云".to_string(),
                r"E:\Tools\tc key".to_string(),
            ],
        );
        assert_eq!(merged, vec![r"E:\Tools\tc key".to_string()]);
    }

    #[test]
    fn sandbox_merge_equal_and_case_fold() {
        // 恰好等于云桥根（小写折叠）= 已覆盖；大小写不同也命中
        let bridge = vec![r"C:\ns\1".to_string()];
        assert!(merge_nutstore_sandbox_roots(&bridge, vec![r"C:\ns\1".to_string()]).is_empty());
        assert!(merge_nutstore_sandbox_roots(&bridge, vec![r"c:\NS\1".to_string()]).is_empty());
        // 云桥根本身为空（UsersMap 失效）= 自选根全保留
        assert_eq!(
            merge_nutstore_sandbox_roots(&[], vec![r"E:\a".to_string()]),
            vec![r"E:\a".to_string()]
        );
    }

    #[test]
    #[cfg(windows)]
    fn sandbox_roots_covered_by_provider_gate() {
        // 实机校验（CI/未装 cfapi 客户端 = 枚举空表自然跳过）：枚举到的每个
        // 自选同步根必须命中云提供商前缀门控（状态列/enrich 的数据链入口）；
        // --nocapture 打印真实同步根 Id/Path 供 Id 过滤器校准
        use windows::Storage::Provider::StorageProviderSyncRootManager;
        if let Ok(roots) = StorageProviderSyncRootManager::GetCurrentSyncRoots()
            && let Ok(n) = roots.Size()
        {
            eprintln!("== total sync roots: {n}");
            for i in 0..n {
                if let Ok(info) = roots.GetAt(i) {
                    let id = info.Id().map(|s| s.to_string()).unwrap_or_default();
                    let path = info
                        .Path()
                        .ok()
                        .and_then(|f| f.Path().ok())
                        .map(|p| p.to_string())
                        .unwrap_or_default();
                    eprintln!("   [{i}] id={id} path={path}");
                }
            }
        }
        let all = nutstore_sandbox_roots_uncached();
        eprintln!("== nutstore sandboxes: {all:?}");
        for p in &all {
            assert!(
                cloud_provider_of(p).is_some(),
                "sandbox root {p} not covered by cloud_provider_of"
            );
        }
        // 嵌套去重后接入 cloud_roots_with_provider 的合并结果同样全覆盖
        let merged = {
            let bridge: Vec<String> = nutstore_roots().into_iter().map(|(_, f)| f).collect();
            merge_nutstore_sandbox_roots(&bridge, all)
        };
        for p in &merged {
            assert!(cloud_provider_of(p).is_some());
            assert!(
                cloud_roots().iter().any(|r| r.path.eq_ignore_ascii_case(p)),
                "sandbox root {p} missing from get_cloud_roots"
            );
        }
    }
}

#[cfg(test)]
mod onedrive_sync_root_tests {
    use super::*;

    #[test]
    fn expand_env_handles_known_unknown_and_edge_cases() {
        // 测试进程内设环境变量（edition 2024 要求 unsafe 块）
        unsafe { std::env::set_var("XDIR_TEST_VAR", r"C:\OneDrive") };
        assert_eq!(expand_env(r"%XDIR_TEST_VAR%\sub"), r"C:\OneDrive\sub");
        // 不区分大小写（Windows 环境变量语义）
        assert_eq!(expand_env(r"%xdir_test_var%"), r"C:\OneDrive");
        // 未知变量原样保留；`%%` 不是变量；单个 `%` 原样
        assert_eq!(
            expand_env(r"%NO_SUCH_VAR_XDIR%\x %% y %"),
            r"%NO_SUCH_VAR_XDIR%\x %% y %"
        );
        assert_eq!(expand_env("plain"), "plain");
    }

    #[test]
    fn has_folder_folds_case_and_trailing_slash() {
        let out = vec![
            ("onedrive", None, r"E:\OneDrive - X".to_string(), false),
            (
                "nutstore",
                Some("坚果云".to_string()),
                r"E:\ns".to_string(),
                true,
            ),
        ];
        assert!(has_folder(&out, r"e:\onedrive - x\"));
        assert!(!has_folder(&out, r"E:\OneDrive - X\sub"));
        assert!(!has_folder(&out, r"E:\other"));
    }

    /// 真机校验：OS 同步根注册表里的每个 OneDrive 根都必须被提供商门控认领
    /// （cloud_provider_of = onedrive）并出现在下发清单里（CI/未装 OneDrive =
    /// 空表自然跳过；--nocapture 打印来源对照）
    #[cfg(windows)]
    #[test]
    fn sync_registry_onedrive_roots_are_covered() {
        let paths = onedrive_sync_root_paths();
        eprintln!("== onedrive sync-root registry paths: {paths:?}");
        for p in &paths {
            assert_eq!(cloud_provider_of(p), Some("onedrive"), "root {p}");
            assert!(
                cloud_roots().iter().any(|r| r.path.eq_ignore_ascii_case(p)),
                "sync-registry root {p} missing from cloud_roots"
            );
        }
    }

    /// 驱动自报提供商名 → 接入提供商（真机四种形态 + 未接入 + 空）
    #[test]
    fn cfapi_provider_name_maps_known_providers_only() {
        assert_eq!(
            cfapi_provider_from_name("OneDrive - Personal"),
            Some("onedrive")
        );
        assert_eq!(
            cfapi_provider_from_name("OneDrive - Business"),
            Some("onedrive")
        );
        assert_eq!(cfapi_provider_from_name("onedrive"), Some("onedrive"));
        assert_eq!(
            cfapi_provider_from_name("Nutstore-mirror-root"),
            Some("nutstore")
        );
        assert_eq!(
            cfapi_provider_from_name("Nutstore-tc key-1D96F98"),
            Some("nutstore")
        );
        assert_eq!(cfapi_provider_from_name("Google Drive"), None);
        assert_eq!(cfapi_provider_from_name("iCloudDrive"), None);
        assert_eq!(cfapi_provider_from_name(""), None);
    }

    /// 真机校验（cfapi 判定）：注册表 OneDrive 根 → 驱动答 onedrive；其子目录与根
    /// 同 fileId、向上找根回到注册表根；`\\?\` 前缀实测照收（只打印）；
    /// 非云路径（临时目录）判 miss/err 且 provider None；发现记忆首记 fresh=true、
    /// 再记 false，并入清单不与注册表根重复（CI/未装 OneDrive = 根表空自然跳过）
    #[cfg(windows)]
    #[test]
    fn cfapi_probe_agrees_with_registry_roots() {
        let Some(root) = onedrive_sync_root_paths().into_iter().next() else {
            eprintln!("真机无 OneDrive 同步根，跳过");
            return;
        };
        let info = cfapi_query(&root).expect("sync root must answer");
        eprintln!(
            "== cfapi root {root}: file_id={} provider=\"{}\"",
            info.file_id, info.provider_name
        );
        assert_eq!(
            cfapi_provider_from_name(&info.provider_name),
            Some("onedrive")
        );
        // 子目录：同根 fileId + 向上找根
        let sub = std::fs::read_dir(&root)
            .into_iter()
            .flatten()
            .flatten()
            .find(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .map(|e| e.path().to_string_lossy().to_string());
        if let Some(sub) = sub.as_deref() {
            let si = cfapi_query(sub).expect("subdir of sync root must answer");
            assert_eq!(si.file_id, info.file_id, "subdir shares root file id");
            assert_eq!(si.provider_name, info.provider_name);
            let found = cfapi_root_path(sub, si.file_id);
            eprintln!("== cfapi walk-up {sub} -> {found}");
            assert!(found.eq_ignore_ascii_case(&root), "walk-up root {found}");
            assert!(!sub.starts_with("\\\\?\\"));
        }
        // `\\?\` 前缀：真机 Rust 侧实测 cfapi 照收（PowerShell P/Invoke 探针报
        // ERROR_INVALID_NAME 是脚本字符串层吃掉一个反斜杠的假象）——只打印不断言；
        // Rust 侧照旧只传普通路径
        for r in onedrive_sync_root_paths() {
            eprintln!(
                "== cfapi extended-prefix {r} -> {:?}",
                cfapi_query(&format!("\\\\?\\{r}")).map(|i| i.provider_name)
            );
        }
        // 非云路径：provider None，诊断片段为 miss / err(码)
        let plain = std::env::temp_dir().to_string_lossy().to_string();
        let probe = cloud_provider_probe(&plain);
        assert_eq!(probe.provider, None);
        assert!(!probe.fresh);
        eprintln!("== cfapi plain dir {plain} -> {}", probe.cfapi);
        assert!(
            probe.cfapi == "miss" || probe.cfapi.starts_with("err("),
            "unexpected verdict {}",
            probe.cfapi
        );
        // 发现记忆状态机：直接走判定入口（绕过清单命中）→ 首记 fresh、再记非 fresh
        let sample = sub.unwrap_or_else(|| root.clone());
        let first = cfapi_provider_probe(&sample);
        assert_eq!(first.provider, Some("onedrive"));
        assert!(first.cfapi.starts_with("onedrive:"), "{}", first.cfapi);
        assert!(first.fresh, "首次发现应报告 fresh");
        let again = cfapi_provider_probe(&sample);
        assert!(!again.fresh, "重复发现不报告 fresh");
        // 并入清单：不与注册表根重复，且清单仍覆盖该根
        let list = cloud_roots_with_provider();
        assert_eq!(
            list.iter()
                .filter(|(_, _, f, _)| f.eq_ignore_ascii_case(&root))
                .count(),
            1,
            "root must appear exactly once"
        );
        assert_eq!(cloud_provider_of(&sample), Some("onedrive"));
    }
}

/// 同步根全局状态（2026-12-11「一劳永逸包」4，Win11 面包屑「同步已完成」
/// 同源通道）：同步根注册表 `StorageProviderStatusUISourceFactory`（进程外
/// LocalServer32，按需拉起）→ `IStorageProviderStatusUISourceFactory::
/// GetStatusUISource(syncrootid)` → `GetStatusUI` → ProviderStateLabel
/// （提供商本地化文案如「同步已完成」）+ ProviderStateIcon（Uri）。
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SyncRootStatus {
    /// 提供商本地化状态文案（如「同步已完成」）
    pub label: String,
    /// 状态图标 data URL（Uri 为 file:/// 时直读转码；其他 scheme 不下发）
    pub icon: Option<String>,
}

/// 同步根状态缓存条目：[时刻, 结果]
#[cfg(windows)]
type SyncStatusCacheEntry = (std::time::Instant, Option<SyncRootStatus>);

#[cfg(windows)]
static SYNC_STATUS_CACHE: std::sync::OnceLock<
    std::sync::Mutex<HashMap<String, SyncStatusCacheEntry>>,
> = std::sync::OnceLock::new();

/// 同步根注册表条目：本地路径、syncrootid（键名）、状态工厂 CLSID
#[cfg(windows)]
type SyncRootEntry = (String, String, windows::core::GUID);

/// 枚举同步根注册表（HKLM SyncRootManager）：子键 UserSyncRoots 下各 SID
/// 「值」的数据 = 本地路径，键名 = syncrootid，StorageProviderStatusUI
/// SourceFactory 值 = 状态工厂 CLSID 串
#[cfg(windows)]
fn sync_root_entries() -> Vec<SyncRootEntry> {
    use windows::Win32::System::Com::CLSIDFromString;
    use windows::Win32::System::Registry::{
        HKEY, HKEY_LOCAL_MACHINE, KEY_READ, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegEnumKeyExW,
        RegEnumValueW, RegOpenKeyExW, RegQueryValueExW,
    };
    use windows::core::{PCWSTR, PWSTR};

    let base = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager";
    let basew = pwstr(base);
    let mut hbase = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR::from_raw(basew.as_ptr()),
            None,
            KEY_READ,
            &mut hbase,
        )
    }
    .is_err()
    {
        return Vec::new();
    }
    let mut out: Vec<SyncRootEntry> = Vec::new();
    let mut idx = 0u32;
    loop {
        let mut name = [0u16; 512];
        let mut len = name.len() as u32;
        let status = unsafe {
            RegEnumKeyExW(
                hbase,
                idx,
                Some(PWSTR(name.as_mut_ptr())),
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
        idx += 1;
        let root_id = String::from_utf16_lossy(&name[..len as usize]);
        // 工厂 CLSID（键默认作用域下的具名值）
        let fsub = pwstr(&root_id);
        let mut hf = HKEY::default();
        if unsafe {
            RegOpenKeyExW(
                hbase,
                PCWSTR::from_raw(fsub.as_ptr()),
                None,
                KEY_READ,
                &mut hf,
            )
        }
        .is_err()
        {
            continue;
        }
        let fname = pwstr("StorageProviderStatusUISourceFactory");
        let fpc = PCWSTR::from_raw(fname.as_ptr());
        let mut ty = REG_VALUE_TYPE(0);
        let mut n = 0u32;
        let factory = if unsafe {
            RegQueryValueExW(hf, fpc, None, Some(&mut ty), None, Some(&mut n))
        }
        .is_ok()
            && ty == REG_SZ
            && n > 0
        {
            let mut fbuf = vec![0u8; n as usize];
            if unsafe {
                RegQueryValueExW(hf, fpc, None, None, Some(fbuf.as_mut_ptr()), Some(&mut n))
            }
            .is_ok()
            {
                let units: Vec<u16> = fbuf[..n as usize]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .take_while(|&c| c != 0)
                    .collect();
                unsafe {
                    CLSIDFromString(PCWSTR::from_raw(
                        pwstr(String::from_utf16_lossy(&units).trim()).as_ptr(),
                    ))
                }
                .ok()
            } else {
                None
            }
        } else {
            None
        };
        let _ = unsafe { RegCloseKey(hf) };
        // 工厂 CLSID 解析失败：该根无状态 UI 通道，跳过
        let Some(factory) = factory else { continue };
        // UserSyncRoots：各 SID「值」的数据 = 本地路径（取第一个非空）
        let usname = pwstr(&format!("{root_id}\\UserSyncRoots"));
        let mut husr = HKEY::default();
        if unsafe {
            RegOpenKeyExW(
                hbase,
                PCWSTR::from_raw(usname.as_ptr()),
                None,
                KEY_READ,
                &mut husr,
            )
        }
        .is_err()
        {
            continue;
        }
        let mut path = String::new();
        let mut vidx = 0u32;
        loop {
            let mut vname = [0u16; 128];
            let mut vlen = vname.len() as u32;
            let mut dty = 0u32;
            let mut dn = 0u32;
            let vs = unsafe {
                RegEnumValueW(
                    husr,
                    vidx,
                    Some(PWSTR(vname.as_mut_ptr())),
                    &mut vlen,
                    None,
                    Some(&mut dty),
                    None,
                    Some(&mut dn),
                )
            };
            if !vs.is_ok() {
                break;
            }
            vidx += 1;
            if dn == 0 || dty != REG_SZ.0 {
                continue;
            }
            let mut dbuf = vec![0u8; dn as usize];
            if unsafe {
                RegQueryValueExW(
                    husr,
                    PCWSTR::from_raw(vname.as_ptr()),
                    None,
                    None,
                    Some(dbuf.as_mut_ptr()),
                    Some(&mut dn),
                )
            }
            .is_ok()
            {
                let units: Vec<u16> = dbuf[..dn as usize]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .take_while(|&c| c != 0)
                    .collect();
                let p = String::from_utf16_lossy(&units);
                if !p.is_empty() {
                    path = p;
                    break;
                }
            }
        }
        let _ = unsafe { RegCloseKey(husr) };
        if path.is_empty() {
            // 无本地路径的根（脱管/仅元数据）：无法做路径前缀路由，跳过
            continue;
        }
        out.push((path, root_id, factory));
    }
    let _ = unsafe { RegCloseKey(hbase) };
    out
}

#[cfg(not(windows))]
fn sync_root_entries() -> Vec<(String, String, windows::core::GUID)> {
    Vec::new()
}

/// 同步根状态进程级缓存（路径 → [时刻, 结果]；15s TTL——状态由提供商异步
/// 推进，过短会频繁拉起进程外服务器）
#[cfg(windows)]
fn sync_status_cache() -> &'static std::sync::Mutex<HashMap<String, SyncStatusCacheEntry>> {
    SYNC_STATUS_CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

#[cfg(windows)]
const SYNC_STATUS_TTL_SECS: u64 = 15;

/// Uri（file:///C:/...）→ data URL（按扩展名给 mime；其他 scheme = None）。
/// 百分号解码手工实现（零新依赖）
#[cfg(windows)]
fn uri_to_data_url(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("file:///")?;
    // %XX 解码 + '/' 还原
    let bytes = rest.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            decoded.push((hi * 16 + lo) as u8);
            i += 3;
        } else {
            decoded.push(bytes[i]);
            i += 1;
        }
    }
    let path = String::from_utf8(decoded).ok()?;
    let mime = match path.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => return None,
    };
    let data = std::fs::read(crate::fs::path::to_extended(&path)).ok()?;
    Some(format!(
        "data:{mime};base64,{}",
        crate::icons::b64_encode(&data)
    ))
}

/// 同步根状态查询命令（前端面包屑芯片；同步根内路径返回提供商状态文案+
/// 图标，非同步根 = None）。进程级 15s TTL 缓存（含 None，防反复拉起
/// 进程外服务器）
#[tauri::command]
pub async fn get_sync_root_status(path: String) -> Result<Option<SyncRootStatus>, ()> {
    let key = path.to_lowercase();
    {
        let cache = sync_status_cache()
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if let Some((t0, hit)) = cache.get(&key)
            && t0.elapsed().as_secs() < SYNC_STATUS_TTL_SECS
        {
            return Ok(hit.clone());
        }
    }
    // 前缀找所属同步根（大小写折叠）
    let entries = sync_root_entries();
    let owned = entries
        .iter()
        .find(|(p, _, _)| {
            let pl = p.to_lowercase();
            let kl = key.as_str();
            kl == pl || kl.starts_with(&format!("{pl}\\"))
        })
        .map(|(_, id, f)| (id.clone(), *f));
    let Some((root_id, factory)) = owned else {
        sync_status_cache()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(key, (std::time::Instant::now(), None));
        return Ok(None);
    };
    // 进程外状态工厂（LocalServer32 按需拉起）→ 状态源 → 状态 UI
    use windows::Storage::Provider::IStorageProviderStatusUISourceFactory;
    use windows::Win32::System::Com::{CLSCTX_LOCAL_SERVER, CoCreateInstance};
    use windows::core::HSTRING;
    crate::fs::cloud::com_mta();
    let result: Option<SyncRootStatus> = (|| {
        let factory: IStorageProviderStatusUISourceFactory =
            unsafe { CoCreateInstance(&factory, None, CLSCTX_LOCAL_SERVER).ok()? };
        let source = factory.GetStatusUISource(&HSTRING::from(&root_id)).ok()?;
        let ui = source.GetStatusUI().ok()?;
        let label = ui.ProviderStateLabel().ok()?.to_string();
        let icon = ui
            .ProviderStateIcon()
            .ok()
            .and_then(|u| u.ToString().ok())
            .and_then(|s| uri_to_data_url(&s.to_string()));
        Some(SyncRootStatus { label, icon })
    })();
    sync_status_cache()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(key.clone(), (std::time::Instant::now(), result.clone()));
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 真机探针（临时）：同步根状态通道逐步定位
    #[cfg(windows)]
    #[test]
    fn sync_root_status_probe_real_machine() {
        use windows::Storage::Provider::IStorageProviderStatusUISourceFactory;
        use windows::Win32::System::Com::{CLSCTX_LOCAL_SERVER, CoCreateInstance};
        use windows::core::HSTRING;
        crate::fs::cloud::com_mta();
        let entries = sync_root_entries();
        for (path, id, factory) in &entries {
            println!("root: {path} id={id} factory={factory:?}");
        }
        for (path, id, factory) in &entries {
            let f: Result<IStorageProviderStatusUISourceFactory, _> =
                unsafe { CoCreateInstance(factory, None, CLSCTX_LOCAL_SERVER) };
            let Ok(f) = f else {
                println!("{path}: 工厂 CoCreate 失败");
                continue;
            };
            let src = f.GetStatusUISource(&HSTRING::from(id));
            let Ok(src) = src else {
                println!("{path}: GetStatusUISource 失败");
                continue;
            };
            let ui = src.GetStatusUI();
            let Ok(ui) = ui else {
                println!("{path}: GetStatusUI 失败");
                continue;
            };
            let label = ui.ProviderStateLabel().map(|l| l.to_string());
            let icon = ui
                .ProviderStateIcon()
                .map(|u| u.ToString().map(|s| s.to_string()));
            println!("{path}: label={label:?} icon={icon:?}");
        }
    }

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

    /// 宽限缓存状态机（2026-12-28 状态列消失修复）：非空随时入账、窗内空
    /// 回落最近非空、到期空如实下发并弃缓存
    #[test]
    fn roots_grace_keeps_last_good_on_transient_empty() {
        let root = CloudRootInfo {
            name: "OneDrive".into(),
            path: "C:\\Users\\u\\OneDrive".into(),
            custom: false,
        };
        let t0 = std::time::Instant::now();
        let mut g = RootsGrace { slot: None };

        // 无缓存 + 空读取 = 如实空（未装客户端常态）
        assert!(g.merge(Vec::new(), t0).is_empty());
        assert!(g.slot.is_none());

        // 非空读取入账并刷新时间戳
        let got = g.merge(vec![root.clone()], t0);
        assert_eq!(got.len(), 1);
        assert_eq!(g.slot.as_ref().unwrap().1.len(), 1);

        // 窗内空读取（卷短暂不可见窗口）：回落最近非空，缓存与时间戳不动
        // （时间戳不动 = 间歇抖动不无限续期，到期仍如实收口）
        let got = g.merge(Vec::new(), t0 + std::time::Duration::from_secs(30));
        assert_eq!(got.len(), 1);
        assert_eq!(g.slot.as_ref().unwrap().0, t0);

        // 到期空读取：如实空 + 弃缓存（真卸载/拔盘终态）
        let got = g.merge(
            Vec::new(),
            t0 + CLOUD_ROOTS_GRACE + std::time::Duration::from_secs(1),
        );
        assert!(got.is_empty());
        assert!(g.slot.is_none());

        // 弃缓存后再空读取仍空，直到非空重新入账
        assert!(
            g.merge(
                Vec::new(),
                t0 + CLOUD_ROOTS_GRACE + std::time::Duration::from_secs(2)
            )
            .is_empty()
        );
        assert_eq!(g.merge(vec![root], t0).len(), 1);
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

#[cfg(test)]
mod uri_tests {
    use super::*;

    #[test]
    fn uri_to_data_url_real_icon() {
        let uri = "file:///C:/Program%20Files/Nutstore/bin-7.2.12/Images/StatusUI/Synced.svg";
        let rest = uri.strip_prefix("file:///").unwrap();
        println!("rest = {rest}");
        let read = std::fs::read(rest);
        println!("direct read = {:?}", read.as_ref().map(|d| d.len()));
        let read2 = std::fs::read(rest.replace("%20", " "));
        println!("decoded read = {:?}", read2.as_ref().map(|d| d.len()));
        let r = uri_to_data_url(uri);
        println!("result = {:?}", r.as_ref().map(|s| s.len()));
        assert!(r.is_some());
        assert!(r.unwrap().starts_with("data:image/svg+xml"));
    }
}
