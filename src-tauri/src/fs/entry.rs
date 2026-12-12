//! 文件元数据条目与目录扫描（§6.4 FileEntry）。

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use super::path::{file_name_of, join_name, same_name_ci, to_extended};

pub const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
pub const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
#[allow(dead_code)] // 备查：目录/文件 reparse 位（防环判定走 fs::path::is_reparse_dir）
pub const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
pub const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
pub const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
#[allow(dead_code)] // 备查：占位目录 archive 位在剥离视图不参与判别（三轮改 ReadOnly 判别）
pub const FILE_ATTRIBUTE_ARCHIVE: u32 = 0x20;
#[allow(dead_code)] // 备查：传统 HSM 离线占位
pub const FILE_ATTRIBUTE_OFFLINE: u32 = 0x1000;
pub const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x4_0000;
pub const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x40_0000;

/// 云文件占位状态（2026-12-10 OneDrive 同步状态）：云文件 API（cfapi）占位
/// 由属性位判定——DirEntry::metadata 复用 FindData 即得，零额外系统调用、
/// 绝不触发按需水合
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CloudState {
    /// 仅在线（云占位）：打开/读取时才水合
    CloudOnly,
    /// 本地可用：占位已水合（本机全部内容在盘），但未被固定——空间紧张时
    /// 云客户端可将其转回仅联机
    Local,
    /// 始终保留在此设备（用户主动离线保存/固定，PINNED）：空间紧张也不会被
    /// 回收（Explorer 实心绿底白勾同语义）
    Pinned,
}

/// 属性位 → 占位状态。文件：CloudOnly = 任一 RECALL/HSM 位（真机实绩：OneDrive
/// 云占位文件 = Archive|Sparse|ReparsePoint|Offline|RecallOnDataAccess
/// 0x401420）；Local = 占位已水合（ReparsePoint 在、RECALL 全清，真机实绩
/// ReadOnly|Archive|ReparsePoint 0x421）。
/// 目录（2026-12-10 二轮补，Explorer 对云根内文件夹同样标云）：**std 的属性
/// 视图会剥离 reparse/sparse/pinned 等扩展位**（真机实测：powershell.exe 内
/// P/Invoke 同 API 能看到占位文件夹 0x410，本进程只见 0x10——驱动按进程呈现，
/// 机制未明但全天稳定）。目录判别三轮定案 = **ReadOnly 位**（三轮坚果云接入
/// 时发现 Archive 判别被坚果云云桥推翻：坚果云占位目录 = Directory|Archive
/// 剥后 0x30 无 ReadOnly，Explorer/坚果云客户端同标云；OneDrive 已落地目录
/// = 0x31 ReadOnly|Directory|Archive，Explorer 标本地绿勾）→ 目录带
/// ReadOnly = Local、无 = CloudOnly。普通 NTFS 目录默认无 ReadOnly，云根内
/// 得 CloudOnly、云根外不渲染状态列误判不出窗（junction 目录同理）。已知
/// 残差：坚果云「已全部下载」的目录与占位目录在本视图同形（同为 0x30），将
/// 显示仅联机——与坚果云云桥客户端自身的云图标视觉一致
pub fn cloud_state_of(raw: u32, is_dir: bool) -> Option<CloudState> {
    if raw
        & (FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
            | FILE_ATTRIBUTE_RECALL_ON_OPEN
            | FILE_ATTRIBUTE_OFFLINE)
        != 0
    {
        return Some(CloudState::CloudOnly);
    }
    if is_dir {
        return if raw & FILE_ATTRIBUTE_READONLY != 0 {
            Some(CloudState::Local)
        } else {
            Some(CloudState::CloudOnly)
        };
    }
    if raw & FILE_ATTRIBUTE_REPARSE_POINT == 0 {
        return None;
    }
    Some(CloudState::Local)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileAttrs {
    pub hidden: bool,
    pub system: bool,
    pub readonly: bool,
    /// 云文件占位状态（普通文件 = None；目录按 Archive 判别，见上）
    pub cloud_state: Option<CloudState>,
    /// 占用锁定（2026-12-11 坚果云 Explorer 同款黄锁）：Some(true) = 被他进程
    /// 以拒绝删除共享的句柄持有（Excel/Word 等占用中）、Some(false) = 无人
    /// 占用、None = 探测失败未知（不渲染）。仅云根分页 enrich 批量探测，
    /// 见 fs::cloud::enrich_occupied_locks
    pub occupied: Option<bool>,
    /// 局域网共享（2026-12-11 Explorer 同款共享角标）：System.IsShared 属性
    /// （SMB 共享文件夹 = true）。仅目录 enrich（fs::cloud::enrich_shared_marks），
    /// 文件恒 false
    pub shared: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    /// 字节；目录恒 0（V1 不计算目录大小）
    pub size: u64,
    pub mtime_ms: u64,
    /// 创建时间（§7.3 属性对话框）；文件系统不支持时为 0
    pub ctime_ms: u64,
    pub attrs: FileAttrs,
    /// 拼音首字母匹配变体（首字母跳转用；多音字全读音首字母的组合，首选
    /// 读音变体在前；不含汉字为 None，前端回落名称前缀匹配）
    pub py: Option<Vec<String>>,
}

pub fn systemtime_to_unix_ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// UTF-8 → NUL 结尾 UTF-16（Win32 路径参数）
fn pwstr(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn path_exists(path: &str) -> bool {
    Path::new(&to_extended(path)).exists()
}

/// 目录内是否存在与 name 同名（大小写折叠）的条目（§6.11）。
/// 目录不可读时退回直接探测（NTFS 默认大小写不敏感可隐式命中）。
pub fn name_exists_ci(dir: &str, name: &str) -> bool {
    if let Ok(rd) = std::fs::read_dir(to_extended(dir)) {
        for entry in rd.flatten() {
            let n = entry.file_name().to_string_lossy().into_owned();
            if same_name_ci(&n, name) {
                return true;
            }
        }
        return false;
    }
    path_exists(&join_name(dir, name))
}

/// 扫描目录（单层，不递归）。单个条目失败时跳过，不中断整体（§6.10）。
/// Win32 FindFirstFileW 直读（2026-12-10 实测修复）：std `DirEntry::metadata`
/// 会**剥离扩展属性位**——真机 OneDrive 占位文件夹经其只剩 DIRECTORY 0x10
/// （reparse/archive 全丢）、占位文件只剩 Archive|RecallOnDataAccess 0x400020
/// （sparse/offline/pinned 全丢），云占位状态因此对文件夹恒空；FindData.
/// dwFileAttributes 是完整原始位（与 Explorer/attrib 同源），且枚举本身零
/// 额外系统调用（原 per-entry metadata 同样来自 FindData，无回退）
pub fn scan_dir(dir: &str) -> std::io::Result<Vec<FileEntry>> {
    #[cfg(windows)]
    {
        use windows::Win32::Storage::FileSystem::{
            FindFirstFileW, FindNextFileW, WIN32_FIND_DATAW,
        };
        use windows::core::PCWSTR;

        let pattern = format!("{}\\*", to_extended(dir).display());
        let wide = pwstr(&pattern);
        let mut data = WIN32_FIND_DATAW::default();
        let handle = unsafe { FindFirstFileW(PCWSTR::from_raw(wide.as_ptr()), &mut data) }
            .map_err(|e| {
                let hr = e.code().0 as u32;
                std::io::Error::from_raw_os_error((hr & 0xFFFF) as i32)
            })?;
        let mut out = Vec::new();
        loop {
            // cFileName 定长 [u16; 260]，截到首个 NUL；. / .. 非真实条目
            let end = data.cFileName.iter().position(|&c| c == 0).unwrap_or(260);
            let name = String::from_utf16_lossy(&data.cFileName[..end]);
            if name != "." && name != ".." && !name.is_empty() {
                let raw = data.dwFileAttributes;
                let is_dir = raw & FILE_ATTRIBUTE_DIRECTORY != 0;
                let to_ms = |t: windows::Win32::Foundation::FILETIME| {
                    let ticks = ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64;
                    (ticks / 10_000).saturating_sub(11_644_473_600_000)
                };
                out.push(entry_from_parts(
                    join_name(dir, &name),
                    name,
                    is_dir,
                    if is_dir {
                        0
                    } else {
                        ((data.nFileSizeHigh as u64) << 32) | data.nFileSizeLow as u64
                    },
                    to_ms(data.ftLastWriteTime),
                    to_ms(data.ftCreationTime),
                    raw,
                ));
            }
            if unsafe { FindNextFileW(handle, &mut data) }.is_err() {
                break;
            }
        }
        Ok(out)
    }
    #[cfg(not(windows))]
    {
        let mut out = Vec::new();
        for entry in std::fs::read_dir(to_extended(dir))? {
            let Ok(entry) = entry else { continue };
            if let Some(e) = dir_entry_to_file(dir, &entry) {
                out.push(e);
            }
        }
        Ok(out)
    }
}

/// metadata → FileEntry（dir_entry_to_file 与 path_to_entry 共用构建器：
/// py 变体、Windows 属性位、目录 size 恒 0 等口径单源）
fn meta_to_file(path: String, name: String, meta: &std::fs::Metadata) -> FileEntry {
    // 目录判定按**原始属性 DIRECTORY 位**（2026-11-27 审查修复）：DirEntry::
    // metadata 不跟随 reparse，junction / 目录符号链接的 std is_dir() 恒 false
    // （symlink 语义）——列表被渲染成「文件 0 B」、双击无法进入、不参与文件夹
    // 置顶。DIRECTORY 位对 junction 恒置位，按位判定即恢复文件夹身份；遍历层
    // 防护不受影响（search/index/walk_files 用原始 file_type 或 is_symlink 闸，
    // 复制引擎走 is_reparse_dir，全都继续跳过联接目标）
    #[cfg(windows)]
    let is_dir =
        std::os::windows::fs::MetadataExt::file_attributes(meta) & FILE_ATTRIBUTE_DIRECTORY != 0;
    #[cfg(not(windows))]
    let is_dir = meta.is_dir();
    #[cfg(windows)]
    let raw = std::os::windows::fs::MetadataExt::file_attributes(meta);
    #[cfg(not(windows))]
    let raw = 0u32;
    entry_from_parts(
        path,
        name,
        is_dir,
        if is_dir { 0 } else { meta.len() },
        systemtime_to_unix_ms(meta.modified().unwrap_or(UNIX_EPOCH)),
        systemtime_to_unix_ms(meta.created().unwrap_or(UNIX_EPOCH)),
        raw,
    )
}

/// FileEntry 共用构建器（meta_to_file / find_data_to_file 单源口径：py 变体、
/// 属性位、云占位状态、目录 size 恒 0）
fn entry_from_parts(
    path: String,
    name: String,
    is_dir: bool,
    size: u64,
    mtime_ms: u64,
    ctime_ms: u64,
    #[cfg(windows)] raw: u32,
    #[cfg(not(windows))] raw: u32,
) -> FileEntry {
    // 定位 py 串只覆盖主名（2026-11-05 用户定案：不对扩展名定位）——文件夹
    // 整名即主名（"2.收子公司附件" 的点不是扩展名分隔）；首点文件
    // （".gitignore"）无扩展名不剥
    let stem: &str = if is_dir {
        name.as_str()
    } else {
        match name.rfind('.') {
            Some(i) if i > 0 && i + 1 < name.len() => &name[..i],
            _ => name.as_str(),
        }
    };
    let py = super::search::pinyin_initial_variants(stem, 32);
    #[cfg(windows)]
    let cloud_state = cloud_state_of(raw, is_dir);
    #[cfg(not(windows))]
    let cloud_state = None;
    FileEntry {
        path,
        name,
        is_dir,
        size,
        mtime_ms,
        ctime_ms,
        attrs: FileAttrs {
            hidden: raw & FILE_ATTRIBUTE_HIDDEN != 0,
            system: raw & FILE_ATTRIBUTE_SYSTEM != 0,
            readonly: raw & FILE_ATTRIBUTE_READONLY != 0,
            cloud_state,
            occupied: None,
            shared: false,
        },
        py,
    }
}

/// DirEntry → FileEntry（Windows 下 metadata 复用 FindData，无额外系统调用）
pub fn dir_entry_to_file(dir: &str, entry: &std::fs::DirEntry) -> Option<FileEntry> {
    let meta = entry.metadata().ok()?;
    let name = entry.file_name().to_string_lossy().into_owned();
    Some(meta_to_file(join_name(dir, &name), name, &meta))
}

/// 任意路径 → FileEntry（批量重命名「添加文件」用，2026-11-08）：原生多选
/// 对话框回传的路径可来自任意目录，逐路径读 metadata 补全 mtime/size/属性
/// （「加修改日期」等时间类规则才有正确数据）；路径不存在/不可读时 None
pub fn path_to_entry(path: &str) -> Option<FileEntry> {
    let meta = std::fs::metadata(to_extended(path)).ok()?;
    let name = file_name_of(path);
    if name.is_empty() {
        return None;
    }
    Some(meta_to_file(path.to_string(), name, &meta))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_state_bits_match_real_machine() {
        // 真机实绩（OneDrive 个人版 C:\Users\PRIME\OneDrive 采样，std 剥离视图）：
        // 云占位文件（剥后）= Archive|RecallOnDataAccess
        assert_eq!(cloud_state_of(0x400020, false), Some(CloudState::CloudOnly));
        // 完整视图口径（attrib/PowerShell 同源）= Archive|Sparse|ReparsePoint|
        // Offline|RecallOnDataAccess
        assert_eq!(cloud_state_of(0x401420, false), Some(CloudState::CloudOnly));
        // 已水合占位 = ReadOnly|Archive|ReparsePoint（RECALL 全清）
        assert_eq!(cloud_state_of(0x421, false), Some(CloudState::Local));
        // 普通文件（仅 Archive）无状态
        assert_eq!(cloud_state_of(0x20, false), None);
        // 云占位文件夹（剥后）= Directory|ReparsePoint 剥成 0x10（真机 Apps/
        // Pictures/附件/文档，Explorer 标云）
        assert_eq!(cloud_state_of(0x10, true), Some(CloudState::CloudOnly));
        // 已落地文件夹（剥后）= ReadOnly|Directory|Archive 0x31（真机 谢娟，
        // Explorer 标本地绿勾）
        assert_eq!(cloud_state_of(0x31, true), Some(CloudState::Local));
        // 完整视图口径的文件夹两态（驱动按进程呈现，两种视图都要正确）
        assert_eq!(cloud_state_of(0x410, true), Some(CloudState::CloudOnly));
        assert_eq!(cloud_state_of(0x431, true), Some(CloudState::Local));
        // 坚果云云桥占位文件夹（剥后）= Directory|Archive 0x30 无 ReadOnly
        // （真机 cherry-studio/keepass/我的坚果云，Explorer/坚果云客户端同标云）
        assert_eq!(cloud_state_of(0x30, true), Some(CloudState::CloudOnly));
        // 带 RECALL 位的目录按位优先命中 CloudOnly
        assert_eq!(cloud_state_of(0x401410, true), Some(CloudState::CloudOnly));
        // 传统 HSM 离线占位 = Offline 单独命中 CloudOnly
        assert_eq!(cloud_state_of(0x1000, false), Some(CloudState::CloudOnly));
        // 旧版 RECALL_ON_OPEN 同样命中
        assert_eq!(cloud_state_of(0x40020, false), Some(CloudState::CloudOnly));
        // junction/符号链接文件（reparse 无 RECALL）= 本地可用（展示层限云根目录内渲染）
        assert_eq!(cloud_state_of(0x420, false), Some(CloudState::Local));
    }

    #[test]
    #[ignore]
    fn nut_raw_probe() {
        let es = crate::fs::entry::scan_dir(r"C:\Users\PRIME\Nutstore\1").unwrap();
        for e in es.iter() {
            let m = std::fs::symlink_metadata(&e.path).unwrap();
            use std::os::windows::fs::MetadataExt;
            println!(
                "RAW name=[{}] raw=0x{:06X} cloud={:?}",
                e.name,
                m.file_attributes(),
                e.attrs.cloud_state
            );
        }
    }

    #[test]
    fn junction_lists_as_directory() {
        // junction（reparse 目录）在列表中必须是文件夹身份（2026-11-27 审查
        // 修复：std is_dir() 对 reparse 恒 false，曾被渲染成「文件 0 B」且
        // 双击无法进入）
        let tmp = std::env::temp_dir().join(format!("xdir-junc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let target = tmp.join("real-dir");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("inner.txt"), b"x").unwrap();
        let link = tmp.join("link-dir");
        let ok = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&link)
            .arg(&target)
            .output()
            .is_ok_and(|o| o.status.success());
        if ok {
            let mut hit = false;
            for e in std::fs::read_dir(&tmp).unwrap().flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if name == "link-dir" {
                    hit = true;
                    let fe = dir_entry_to_file(tmp.to_str().unwrap(), &e).unwrap();
                    assert!(fe.is_dir, "junction 行必须 isDir=true");
                    assert_eq!(fe.size, 0);
                }
            }
            assert!(hit, "junction 未出现在枚举中");
        }
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn dir_entry_fills_pinyin_initials() {
        let d = std::env::temp_dir().join(format!("xdir-entry-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("预算表.xlsx"), "x").unwrap();
        let mut rd = std::fs::read_dir(&d).unwrap();
        let e = rd.next().unwrap().unwrap();
        let fe = dir_entry_to_file(d.to_str().unwrap(), &e).unwrap();
        assert_eq!(fe.name, "预算表.xlsx");
        assert_eq!(fe.py.as_deref(), Some(&["ysb".to_string()][..])); // 主名定位：xlsx 扩展名不入 py
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn path_to_entry_fills_meta_and_skips_missing() {
        let d = std::env::temp_dir().join(format!("xdir-pentry-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("数据2026.csv");
        std::fs::write(&p, "hello").unwrap();
        let ps = p.to_str().unwrap();
        let fe = path_to_entry(ps).unwrap();
        assert_eq!(fe.name, "数据2026.csv");
        assert_eq!(fe.path, ps);
        assert!(!fe.is_dir);
        assert_eq!(fe.size, 5); // 逐路径 metadata：size/mtime 真实值（时间类规则依赖）
        assert!(fe.mtime_ms > 0);
        assert_eq!(fe.py.as_deref(), Some(&["sj2026".to_string()][..])); // ASCII 数字原样入变体
        assert!(path_to_entry(&d.join("不存在.exe").to_string_lossy()).is_none());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
