//! 文件元数据条目与目录扫描（§6.4 FileEntry）。

use serde::Serialize;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use super::path::{file_name_of, join_name, same_name_ci, to_extended};

pub const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
pub const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
#[allow(dead_code)] // 备查：目录/文件 reparse 位（防环判定走 fs::path::is_reparse_dir）
pub const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
pub const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
pub const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
pub const FILE_ATTRIBUTE_ARCHIVE: u32 = 0x20;
#[allow(dead_code)] // 备查：传统 HSM 离线占位
pub const FILE_ATTRIBUTE_OFFLINE: u32 = 0x1000;
pub const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x4_0000;
pub const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x40_0000;

/// 云文件占位状态（2026-12-10 OneDrive 同步状态）：云文件 API（cfapi）占位
/// 由属性位判定——DirEntry::metadata 复用 FindData 即得，零额外系统调用、
/// 绝不触发按需水合
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CloudState {
    /// 仅在线（云占位）：打开/读取时才水合
    CloudOnly,
    /// 本地可用：占位已水合（本机全部内容在盘）
    Local,
}

/// 属性位 → 占位状态。文件：CloudOnly = 任一 RECALL/HSM 位（真机实绩：OneDrive
/// 云占位文件 = Archive|Sparse|ReparsePoint|Offline|RecallOnDataAccess
/// 0x401420）；Local = 占位已水合（ReparsePoint 在、RECALL 全清，真机实绩
/// ReadOnly|Archive|ReparsePoint 0x421）。
/// 目录（2026-12-10 二轮补，Explorer 状态列对云文件夹同样标云）：cfapi 占位
/// 目录恒带 ReparsePoint——无 Archive = 云占位目录（真机 Apps/Pictures/附件/
/// 文档 = Directory|ReparsePoint，Explorer 标云），带 Archive = 已落地目录
/// （真机 谢娟 = ReadOnly|Directory|Archive|ReparsePoint，Explorer 标本地绿
/// 勾）；无 reparse 的普通本地文件夹不受影响恒 None。junction/符号链接目录
/// 会被计入占位态，展示层只在云根目录内渲染状态列，误判不出窗
pub fn cloud_state_of(raw: u32, is_dir: bool) -> Option<CloudState> {
    if raw
        & (FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
            | FILE_ATTRIBUTE_RECALL_ON_OPEN
            | FILE_ATTRIBUTE_OFFLINE)
        != 0
    {
        return Some(CloudState::CloudOnly);
    }
    if raw & FILE_ATTRIBUTE_REPARSE_POINT == 0 {
        return None;
    }
    if is_dir {
        return if raw & FILE_ATTRIBUTE_ARCHIVE != 0 {
            Some(CloudState::Local)
        } else {
            Some(CloudState::CloudOnly)
        };
    }
    Some(CloudState::Local)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileAttrs {
    pub hidden: bool,
    pub system: bool,
    pub readonly: bool,
    /// 云文件占位状态（普通文件/无 reparse 目录 = None）
    pub cloud_state: Option<CloudState>,
}

#[derive(Serialize, Clone, Debug)]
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
pub fn scan_dir(dir: &str) -> std::io::Result<Vec<FileEntry>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(to_extended(dir))? {
        let Ok(entry) = entry else { continue };
        if let Some(e) = dir_entry_to_file(dir, &entry) {
            out.push(e);
        }
    }
    Ok(out)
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
        size: if is_dir { 0 } else { meta.len() },
        mtime_ms: systemtime_to_unix_ms(meta.modified().unwrap_or(UNIX_EPOCH)),
        ctime_ms: systemtime_to_unix_ms(meta.created().unwrap_or(UNIX_EPOCH)),
        attrs: FileAttrs {
            hidden: raw & FILE_ATTRIBUTE_HIDDEN != 0,
            system: raw & FILE_ATTRIBUTE_SYSTEM != 0,
            readonly: raw & FILE_ATTRIBUTE_READONLY != 0,
            cloud_state,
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
        // 真机实绩（OneDrive 个人版 C:\Users\PRIME\OneDrive 采样）：
        // 云占位文件 = Archive|SparseFile|ReparsePoint|Offline|RecallOnDataAccess
        assert_eq!(cloud_state_of(0x401420, false), Some(CloudState::CloudOnly));
        // 已水合占位 = ReadOnly|Archive|ReparsePoint（RECALL 全清）
        assert_eq!(cloud_state_of(0x421, false), Some(CloudState::Local));
        // 普通文件（仅 Archive）无状态
        assert_eq!(cloud_state_of(0x20, false), None);
        // 云占位文件夹 = Directory|ReparsePoint（真机 Apps/Pictures/附件/文档，
        // Explorer 标云）
        assert_eq!(cloud_state_of(0x410, true), Some(CloudState::CloudOnly));
        // 已落地文件夹 = +Archive（真机 谢娟 = ReadOnly|Directory|Archive|
        // ReparsePoint，Explorer 标本地绿勾）
        assert_eq!(cloud_state_of(0x431, true), Some(CloudState::Local));
        // 带 RECALL 位的目录按位优先命中 CloudOnly
        assert_eq!(cloud_state_of(0x401410, true), Some(CloudState::CloudOnly));
        // 无 reparse 的普通本地文件夹恒 None
        assert_eq!(cloud_state_of(0x30, true), None);
        // 传统 HSM 离线占位 = Offline 单独命中 CloudOnly
        assert_eq!(cloud_state_of(0x1000, false), Some(CloudState::CloudOnly));
        // 旧版 RECALL_ON_OPEN 同样命中
        assert_eq!(cloud_state_of(0x40020, false), Some(CloudState::CloudOnly));
        // junction/符号链接文件（reparse 无 RECALL）= 本地可用（展示层限云根目录内渲染）
        assert_eq!(cloud_state_of(0x420, false), Some(CloudState::Local));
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
