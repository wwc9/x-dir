//! 配置备份（2026-12-09 用户需求「安装新版本不要覆盖掉原有用户的已有设置，
//! 包括右键菜单、窗格顶栏、所有设置项等，要注意不同版本之间配置的延续」
//! 「安装新版本之前给旧版本的配置文件保留一个备份，备份文件最多保留 20 份」；
//! 同日扩展「设置里面要支持手动备份配置文件……备份记录要支持在设置中查看
//! 备份清单，并选择其中一个恢复」）。
//!
//! 三条升级链路本就不覆盖用户配置（2026-12-09 审计）：NSIS 安装 = 纯覆盖语义
//! 只写自己的文件（installer.nsi 无任何 RMDir /r $INSTDIR）；卸载 = `RMDir`
//! 不带 /r，非空目录（含 config/）静默保留；应用层 = TS 侧 `{ ...DEFAULTS,
//! ...saved }` 全量合并、仅对非法脏值回落默认。本模块是针对未来任何迁移/
//! 写入缺陷的兜底保险 + 用户可操作的安全网：
//!
//! - **升级自动备份**：新版本首次启动时（= 安装/升级落位之后、任何配置写入
//!   之前——此刻磁盘上的配置与安装前逐字节一致）整份快照 config/ 到
//!   `config/backups/<旧版本>_to_<新版本>_<时间戳>/`；
//! - **手动备份**：设置 → 配置「立即备份」→ `manual_<版本>_<时间戳>/`；
//! - **恢复前安全备份**：设置 → 配置恢复某份备份前，先把当前配置快照为
//!   `prerestore_<版本>_<时间戳>/`（恢复动作本身可逆）。
//!
//! 三类共用一份 `backups/` 与同一个 MAX_KEEP=20 轮换（按目录名内嵌时间戳
//! 淘汰最旧——前缀三类并存时整名字典序不再等于时间序，轮换与清单排序都
//! 必须以末段时间戳为键）。恢复 = 同名覆盖、多余保留（与「导入配置」同
//! 语义），settings.json 最后经 `write_settings_doc_at` 原子写 = 提交点
//! （与 apply_bundle 同序，中途失败主档不动）。排除项：`backups/` 本体
//! （防递归）、版本标记、`index/`（NTFS 索引库可自动重建，体积可达数百
//! MB）、`clipboard.db`（剪贴板历史库——运行期热写的 SQLite，快照易撕裂
//! 且非配置数据）、`*.tmp`（原子写临时文件）、`*.log`（诊断日志）。

use serde_json::Value;
use std::io;
use std::path::{Path, PathBuf};

/// 备份保留上限默认值（用户定案：默认 20 份；2026-12-09 同日扩展「可以在
/// 设置中修改」——`settings.json` 的 `backupMaxKeep` 字段）
pub const MAX_KEEP: usize = 20;
/// 可配置上限的钳制区间（1 下限 = 至少保留当前份；100 上限 = 防误填天文
/// 数字把 backups/ 撑爆）
pub const MAX_KEEP_LIMITS: (usize, usize) = (1, 100);
/// 版本标记文件名（记录上次运行的版本号，与用户数据分离）
const MARKER: &str = "app-version.txt";
/// 备份根目录名（config/ 下）
const BACKUPS: &str = "backups";

/// 备份保留上限偏好（纯函数行为由 cargo test 锁定）：读 settings.json 的
/// `backupMaxKeep`（u64 数字），钳制 1–100；缺档/损坏/非数字/超界回落
/// 默认 20（超界钳到边界而非回落——用户填 5 份/50 份是合法选择）
pub fn max_keep_pref_at(root: &Path) -> usize {
    let v = crate::config::load_settings_doc_at(root).unwrap_or(serde_json::Value::Null);
    max_keep_from_value(&v)
}

pub fn max_keep_pref() -> usize {
    max_keep_pref_at(&crate::config::config_root())
}

/// max_keep_pref 的纯逻辑核（root 注入不可测的部分剥出）
fn max_keep_from_value(v: &serde_json::Value) -> usize {
    let raw = v
        .get("backupMaxKeep")
        .and_then(|x| x.as_u64())
        .unwrap_or(MAX_KEEP as u64);
    (raw as usize).clamp(MAX_KEEP_LIMITS.0, MAX_KEEP_LIMITS.1)
}

/// 备份类别（目录名前缀 + 设置页清单的 kind 标签来源）
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum BackupKind {
    /// 版本升级自动备份（`<旧>_to_<新>_<戳>`）
    Upgrade,
    /// 设置页手动备份（`manual_<版本>_<戳>`）
    Manual,
    /// 恢复动作前的安全快照（`prerestore_<版本>_<戳>`）
    PreRestore,
}

impl BackupKind {
    fn as_str(self) -> &'static str {
        match self {
            BackupKind::Upgrade => "upgrade",
            BackupKind::Manual => "manual",
            BackupKind::PreRestore => "prerestore",
        }
    }
}

/// 备份清单条目（IPC，serde camelCase 与 src/lib/ipc.ts 手工镜像）
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupMeta {
    /// 备份目录名（恢复命令的定位键）
    pub name: String,
    /// 类别：upgrade / manual / prerestore
    pub kind: String,
    /// 升级备份的旧版本（其余类别 None）
    pub from_version: Option<String>,
    /// 备份时的新版本 / 当前版本
    pub to_version: Option<String>,
    /// 内嵌时间戳原串 `YYYYMMDD-HHMMSS`（排序键）
    pub stamp: String,
    /// 展示串 `YYYY-MM-DD HH:MM:SS`
    pub stamp_text: String,
    /// 备份目录总字节数
    pub bytes: u64,
    /// 备份内文件总数
    pub files: u32,
}

/// 启动钩子入口：版本变更且存在用户配置时创建备份并刷新标记。
/// 全程 best-effort，任何失败不阻断启动（调用方 `let _ =`）。
/// 返回 = 是否创建了备份（测试断言用）。
pub fn run_on_startup(root: &Path, current: &str, max_keep: usize) -> bool {
    let old = read_marker(root);
    if old.as_deref() == Some(current) {
        return false; // 版本未变，无事可做
    }
    let created = if has_user_config(root) {
        create_backup(root, BackupKind::Upgrade, old.as_deref(), current, max_keep).is_ok()
    } else {
        false // 全新安装：无配置可备份
    };
    write_marker(root, current);
    created
}

/// 创建一次备份（升级/手动/恢复前共用），返回新备份元信息。
/// 旧版本串经 sanitize_name 清洗（标记文件可被手改，防路径注入字符混入
/// 目录名）；错误向上传播供手动备份命令回执（启动路径 `let _ =` 吞掉）。
pub fn create_backup(
    root: &Path,
    kind: BackupKind,
    old: Option<&str>,
    current: &str,
    max_keep: usize,
) -> Result<BackupMeta, String> {
    let head = match kind {
        BackupKind::Upgrade => format!(
            "{}_to_{}",
            sanitize_version(old.unwrap_or("fresh")),
            sanitize_version(current)
        ),
        BackupKind::Manual => format!("manual_{}", sanitize_version(current)),
        BackupKind::PreRestore => format!("prerestore_{}", sanitize_version(current)),
    };
    let name = format!("{}_{}", head, stamp_now());
    let dst = root.join(BACKUPS).join(&name);
    snapshot_dir(root, &dst).map_err(|e| format!("备份写入失败：{e}"))?;
    prune_backups(root, max_keep);
    backup_meta(&root.join(BACKUPS), &name).ok_or_else(|| "备份目录异常".into())
}

/// 备份清单（设置 → 配置页）：backups/ 下可解析目录名的元信息，按内嵌
/// 时间戳新到旧排序。备份目录缺失/不可读 = 空清单（全新安装常态）。
pub fn list_backups(root: &Path) -> Vec<BackupMeta> {
    let dir = root.join(BACKUPS);
    let Ok(rd) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out: Vec<BackupMeta> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|e| backup_meta(&dir, &e.file_name().to_string_lossy()))
        .collect();
    // 时间戳新到旧（字典序即时间序）；同名戳不可能，name 兜底稳序
    out.sort_by(|a, b| b.stamp.cmp(&a.stamp).then_with(|| b.name.cmp(&a.name)));
    out
}

/// 恢复备份到配置根（设置 → 配置「恢复」）。流程 = 校验目录名 → 当前配置
/// 先快照一份 prerestore 安全备份（恢复本身可逆）→ 备份内容回灌（同名
/// 覆盖、多余保留，与「导入配置」同语义；settings.json 最后原子写 = 提交
/// 点，与 apply_bundle 同序）。
pub fn restore_backup(
    root: &Path,
    name: &str,
    current: &str,
    max_keep: usize,
) -> Result<(), String> {
    // 严格校验：清单回传的原名必须逐字通过清洗（防路径注入/相对名穿越，
    // `..` 经 sanitize 后不变但不是合法备份名），且必须能解析为三类备份
    // 之一并真实存在于 backups/ 下
    let safe = sanitize_version(name);
    if name.is_empty() || safe != name || parse_backup_name(name).is_none() {
        return Err("备份名称不合法".into());
    }
    let src = root.join(BACKUPS).join(&safe);
    if !src.is_dir() {
        return Err("备份不存在或已被清理".into());
    }
    if has_user_config(root) {
        let _ = create_backup(root, BackupKind::PreRestore, None, current, max_keep);
    }
    restore_dir(&src, root)
}

/// 回灌单个备份目录：目录项递归复制（再过一遍排除清单防手动塞入易变
/// 存储被回灌），顶层 settings.json 改读档后走 write_settings_doc_at
/// 原子写（带 .bak 快照）且最后执行 = 提交点
fn restore_dir(src: &Path, root: &Path) -> Result<(), String> {
    let rd = std::fs::read_dir(src).map_err(|e| format!("备份读取失败：{e}"))?;
    let mut settings: Option<Value> = None;
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let to = root.join(&name);
        if name == "settings.json" && entry.file_type().map(|t| !t.is_dir()).unwrap_or(false) {
            let text = std::fs::read_to_string(entry.path())
                .map_err(|e| format!("备份 settings.json 读取失败：{e}"))?;
            let v: Value = serde_json::from_str(&text)
                .map_err(|e| format!("备份 settings.json 不是有效 JSON：{e}"))?;
            settings = Some(v);
            continue;
        }
        if entry
            .file_type()
            .map_err(|e| format!("备份条目读取失败：{e}"))?
            .is_dir()
        {
            snapshot_dir(&entry.path(), &to).map_err(|e| format!("恢复 {name} 失败：{e}"))?;
        } else {
            std::fs::copy(entry.path(), &to).map_err(|e| format!("恢复 {name} 失败：{e}"))?;
        }
    }
    if let Some(v) = settings {
        crate::config::write_settings_doc_at(root, &v)?;
    }
    Ok(())
}

/// 目录名解析（纯函数，cargo test 锁定）：`<头>_<时间戳>`，头三类——
/// `<旧>_to_<新>` = 升级、`manual_<版本>` = 手动、`prerestore_<版本>` =
/// 恢复前。时间戳不合法或头不匹配 = None（不进清单、不参与轮换计数）。
fn parse_backup_name(name: &str) -> Option<(BackupKind, Option<String>, Option<String>, String)> {
    let (head, stamp) = name.rsplit_once('_')?;
    if !valid_stamp(stamp) {
        return None;
    }
    if let Some((from, to)) = head.split_once("_to_") {
        return Some((
            BackupKind::Upgrade,
            Some(from.to_string()),
            Some(to.to_string()),
            stamp.to_string(),
        ));
    }
    if let Some(ver) = head.strip_prefix("manual_") {
        return Some((
            BackupKind::Manual,
            None,
            Some(ver.to_string()),
            stamp.to_string(),
        ));
    }
    if let Some(ver) = head.strip_prefix("prerestore_") {
        return Some((
            BackupKind::PreRestore,
            None,
            Some(ver.to_string()),
            stamp.to_string(),
        ));
    }
    None
}

/// 时间戳合法性：`YYYYMMDD-HHMMSS` 15 字节，第 9 位 '-' 其余全数字
///（不做月日时分秒值域校验——排序与展示对乱值同样成立）
fn valid_stamp(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 15
        && b[8] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 8 || c.is_ascii_digit())
}

/// 时间戳原串 → 展示串（仅对 valid_stamp 通过的串调用）
fn stamp_text(raw: &str) -> String {
    format!(
        "{}-{}-{} {}:{}:{}",
        &raw[0..4],
        &raw[4..6],
        &raw[6..8],
        &raw[9..11],
        &raw[11..13],
        &raw[13..15]
    )
}

/// 单目录元信息（名字不可解析 = None；体积/文件数递归统计，备份目录均为
/// 配置级小体量，遍历成本可忽略）
fn backup_meta(backups_dir: &Path, name: &str) -> Option<BackupMeta> {
    let (kind, from, to, stamp) = parse_backup_name(name)?;
    let (mut bytes, mut files) = (0u64, 0u32);
    dir_stats(&backups_dir.join(name), &mut bytes, &mut files);
    Some(BackupMeta {
        name: name.to_string(),
        kind: kind.as_str().to_string(),
        from_version: from,
        to_version: to,
        stamp_text: stamp_text(&stamp),
        stamp,
        bytes,
        files,
    })
}

fn dir_stats(dir: &Path, bytes: &mut u64, files: &mut u32) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            dir_stats(&entry.path(), bytes, files);
        } else {
            *files += 1;
            *bytes += entry.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }
}

/// 目录名安全化（复用 config::sanitize_name 口径：剥路径/保留字符）
fn sanitize_version(v: &str) -> String {
    crate::config::sanitize_name(v)
}

/// 时间戳（本地时区，取不到回落 UTC——目录名按字典序即时间序，命名一致性
/// 比绝对时区正确更重要）
fn stamp_now() -> String {
    let n = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        n.year(),
        u8::from(n.month()),
        n.day(),
        n.hour(),
        n.minute(),
        n.second()
    )
}

/// 是否存在用户配置：根目录下除（标记/备份目录/临时与日志文件/易变存储）外
/// 还有任何条目即算。空根 = 全新安装不备份。
fn has_user_config(root: &Path) -> bool {
    let Ok(rd) = std::fs::read_dir(root) else {
        return false;
    };
    rd.filter_map(|e| e.ok())
        .any(|e| !is_skipped(&e.file_name().to_string_lossy()))
}

/// 快照条目是否排除（与模块头注释的排除清单一致）
fn is_skipped(name: &str) -> bool {
    name == MARKER
        || name == BACKUPS
        || name.ends_with(".tmp")
        || name.ends_with(".log")
        || name == "index"
        || name == "clipboard.db"
}

/// 递归复制 root → dst（dst 不存在则创建；跳过排除项；浅错误向上传播）
fn snapshot_dir(root: &Path, dst: &Path) -> io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if is_skipped(&name) {
            continue;
        }
        let to = dst.join(&name);
        if entry.file_type()?.is_dir() {
            snapshot_dir(&entry.path(), &to)?;
        } else {
            std::fs::copy(entry.path(), to)?;
        }
    }
    Ok(())
}

/// 轮换：backups/ 下按**内嵌时间戳**新到旧保留前 max_keep 个，其余整目录
/// 删除（升级/手动/恢复前三类前缀并存，整名字典序不等于时间序——排序键
/// 必须取末段时间戳；时间戳不可解析的名字按最旧处理最先淘汰）。非目录
/// 条目不计数也不动。
fn prune_backups(root: &Path, max_keep: usize) {
    let dir = root.join(BACKUPS);
    let Ok(rd) = std::fs::read_dir(&dir) else {
        return;
    };
    let mut keyed: Vec<(String, String)> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let stamp = parse_backup_name(&name)
                .map(|(_, _, _, s)| s)
                .unwrap_or_default();
            (stamp, name)
        })
        .collect();
    // (时间戳, 名字) 升序 = 旧到新；时间戳空串排最前 = 视作最旧。
    // 淘汰列表头部最旧的 (len - max_keep) 个，保留最新 max_keep 个
    keyed.sort();
    let stale_count = keyed.len().saturating_sub(max_keep);
    for (_, name) in keyed.drain(..stale_count) {
        let _ = std::fs::remove_dir_all(dir.join(name));
    }
}

fn marker_path(root: &Path) -> PathBuf {
    root.join(MARKER)
}

fn read_marker(root: &Path) -> Option<String> {
    std::fs::read_to_string(marker_path(root))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// 标记写入：临时文件 + rename（与 settings.json 原子写同口径）
fn write_marker(root: &Path, version: &str) {
    let p = marker_path(root);
    let tmp = p.with_extension("txt.tmp");
    if std::fs::write(&tmp, version).is_ok() {
        let _ = std::fs::rename(&tmp, &p);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp_root(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("xdir_cfgbak_{tag}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn backup_dirs(root: &Path) -> Vec<String> {
        match fs::read_dir(root.join(BACKUPS)) {
            Ok(rd) => rd
                .filter_map(|e| e.ok())
                .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                .filter_map(|e| e.file_name().to_string_lossy().into_owned().into())
                .collect(),
            Err(_) => vec![],
        }
    }

    #[test]
    fn backup_created_on_version_change_with_config() {
        let root = tmp_root("change");
        fs::write(root.join("settings.json"), "{\"k\":1}").unwrap();
        fs::create_dir_all(root.join("workspaces")).unwrap();
        fs::write(root.join("workspaces").join("a.json"), "{}").unwrap();
        assert!(run_on_startup(&root, "0.6.0", MAX_KEEP));
        let dirs = backup_dirs(&root);
        assert_eq!(dirs.len(), 1);
        let backup = root.join(BACKUPS).join(&dirs[0]);
        assert_eq!(
            fs::read_to_string(backup.join("settings.json")).unwrap(),
            "{\"k\":1}"
        );
        assert_eq!(
            fs::read_to_string(backup.join("workspaces").join("a.json")).unwrap(),
            "{}"
        );
        // 目录名携带旧→新版本（无标记 = fresh）
        assert!(dirs[0].starts_with("fresh_to_0.6.0_"), "{}", dirs[0]);
        // 标记已刷新
        assert_eq!(read_marker(&root).as_deref(), Some("0.6.0"));
    }

    #[test]
    fn second_run_same_version_is_noop() {
        let root = tmp_root("noop");
        fs::write(root.join("settings.json"), "{}").unwrap();
        assert!(run_on_startup(&root, "0.6.0", MAX_KEEP));
        assert!(!run_on_startup(&root, "0.6.0", MAX_KEEP));
        assert_eq!(backup_dirs(&root).len(), 1);
    }

    #[test]
    fn fresh_install_gets_marker_but_no_backup() {
        let root = tmp_root("fresh");
        assert!(!run_on_startup(&root, "0.6.0", MAX_KEEP));
        assert!(backup_dirs(&root).is_empty());
        assert_eq!(read_marker(&root).as_deref(), Some("0.6.0"));
    }

    #[test]
    fn volatile_stores_excluded_from_snapshot() {
        let root = tmp_root("volatile");
        fs::write(root.join("settings.json"), "{}").unwrap();
        fs::create_dir_all(root.join("index")).unwrap();
        fs::write(root.join("index").join("db.bin"), "big").unwrap();
        fs::write(root.join("clipboard.db"), "sqlite").unwrap();
        fs::write(root.join("update-watchdog.log"), "log").unwrap();
        fs::write(root.join("settings.json.tmp"), "partial").unwrap();
        assert!(run_on_startup(&root, "0.7.0", MAX_KEEP));
        let dirs = backup_dirs(&root);
        assert_eq!(dirs.len(), 1);
        let backup = root.join(BACKUPS).join(&dirs[0]);
        assert!(backup.join("settings.json").exists());
        assert!(!backup.join("index").exists());
        assert!(!backup.join("clipboard.db").exists());
        assert!(!backup.join("update-watchdog.log").exists());
        assert!(!backup.join("settings.json.tmp").exists());
        // 旧版本号进入目录名（标记曾为 0.6.0 由测试预先无从写入——run 前无标记
        // 时为 fresh；此处验证 old 链路：手动预置标记）
        assert!(dirs[0].starts_with("fresh_to_0.7.0_"), "{}", dirs[0]);
    }

    #[test]
    fn upgrade_chain_records_previous_version_in_name() {
        let root = tmp_root("chain");
        fs::write(root.join("settings.json"), "{}").unwrap();
        assert!(run_on_startup(&root, "0.6.0", MAX_KEEP));
        assert!(run_on_startup(&root, "0.7.0", MAX_KEEP));
        let mut dirs = backup_dirs(&root);
        dirs.sort();
        assert_eq!(dirs.len(), 2);
        // 不假设字典序位次（"0.6…" < "fresh…"），按前缀各自命中
        assert!(
            dirs.iter().any(|d| d.starts_with("fresh_to_0.6.0_")),
            "{:?}",
            dirs
        );
        assert!(
            dirs.iter().any(|d| d.starts_with("0.6.0_to_0.7.0_")),
            "{:?}",
            dirs
        );
    }

    #[test]
    fn prune_keeps_newest_beyond_cap() {
        let root = tmp_root("prune");
        fs::write(root.join("settings.json"), "{}").unwrap();
        // 预置 5 份带时间戳的旧备份（时间戳字典序 = 时间序）
        let bk = root.join(BACKUPS);
        fs::create_dir_all(&bk).unwrap();
        for stamp in [
            "20260101-000001",
            "20260102-000001",
            "20260103-000001",
            "20260104-000001",
            "20260105-000001",
        ] {
            fs::create_dir_all(bk.join(format!("fresh_to_0.5.0_{stamp}"))).unwrap();
        }
        // 升级触发备份 + 轮换到 3 份：6 份中淘汰最旧 3 份（0101/0102/0103），
        // 剩余 = 0104、0105 与本次新建（时间戳字典序即新旧序）
        assert!(run_on_startup(&root, "0.6.0", 3));
        let mut dirs = backup_dirs(&root);
        dirs.sort();
        assert_eq!(dirs.len(), 3);
        assert!(
            dirs[0].starts_with("fresh_to_0.5.0_20260104"),
            "{}",
            dirs[0]
        );
        assert!(
            dirs[1].starts_with("fresh_to_0.5.0_20260105"),
            "{}",
            dirs[1]
        );
        assert!(dirs[2].starts_with("fresh_to_0.6.0_"), "{}", dirs[2]);
    }

    #[test]
    fn default_cap_is_twenty() {
        assert_eq!(MAX_KEEP, 20);
    }

    #[test]
    fn max_keep_pref_clamps_and_falls_back() {
        // 缺键 / 坏档 / 非数字 = 默认 20
        assert_eq!(max_keep_from_value(&serde_json::json!({})), 20);
        assert_eq!(
            max_keep_from_value(&serde_json::json!({"backupMaxKeep": "ten"})),
            20
        );
        assert_eq!(
            max_keep_from_value(&serde_json::json!({"backupMaxKeep": -3})),
            20
        );
        // 合法区间内取原值
        assert_eq!(
            max_keep_from_value(&serde_json::json!({"backupMaxKeep": 5})),
            5
        );
        assert_eq!(
            max_keep_from_value(&serde_json::json!({"backupMaxKeep": 50})),
            50
        );
        // 超界钳到边界（不回落默认：5 份 / 50 份是用户合法选择）
        assert_eq!(
            max_keep_from_value(&serde_json::json!({"backupMaxKeep": 0})),
            1
        );
        assert_eq!(
            max_keep_from_value(&serde_json::json!({"backupMaxKeep": 999})),
            100
        );
        assert_eq!(MAX_KEEP_LIMITS, (1, 100));
    }

    // ── 手动备份 / 清单 / 恢复（2026-12-09 设置页扩展） ──

    #[test]
    fn parse_backup_name_covers_three_kinds_and_rejects_garbage() {
        // 升级：from → to
        let (kind, from, to, stamp) = parse_backup_name("0.6.0_to_0.7.0_20261209-153002").unwrap();
        assert_eq!(kind, BackupKind::Upgrade);
        assert_eq!(from.as_deref(), Some("0.6.0"));
        assert_eq!(to.as_deref(), Some("0.7.0"));
        assert_eq!(stamp, "20261209-153002");
        // 手动 / 恢复前
        let (kind, from, to, _) = parse_backup_name("manual_0.7.0_20261209-160000").unwrap();
        assert_eq!(kind, BackupKind::Manual);
        assert!(from.is_none());
        assert_eq!(to.as_deref(), Some("0.7.0"));
        let (kind, _, _, _) = parse_backup_name("prerestore_0.7.0_20261209-160500").unwrap();
        assert_eq!(kind, BackupKind::PreRestore);
        // 垃圾名：无时间戳 / 时间戳格式不对 / 版本含 _to_ 但无戳 / 陌生前缀
        assert!(parse_backup_name("manual_0.7.0").is_none());
        assert!(parse_backup_name("manual_0.7.0_20261209").is_none());
        assert!(parse_backup_name("0.6.0_to_0.7.0_notstamp").is_none());
        assert!(parse_backup_name("oldname_20261209-153002").is_none());
        assert!(parse_backup_name("").is_none());
    }

    #[test]
    fn valid_stamp_shape_check() {
        assert!(valid_stamp("20261209-153002"));
        assert!(!valid_stamp("20261209153002")); // 缺分隔
        assert!(!valid_stamp("2026120a-153002")); // 非数字
        assert!(!valid_stamp("20261209-15300")); // 长度不足
    }

    #[test]
    fn manual_backup_names_and_meta() {
        let root = tmp_root("manual");
        fs::write(root.join("settings.json"), "{\"theme\":\"dark\"}").unwrap();
        let meta = create_backup(&root, BackupKind::Manual, None, "0.7.0", MAX_KEEP).unwrap();
        assert!(meta.name.starts_with("manual_0.7.0_"), "{}", meta.name);
        assert_eq!(meta.kind, "manual");
        assert_eq!(meta.from_version, None);
        assert_eq!(meta.to_version.as_deref(), Some("0.7.0"));
        assert_eq!(
            meta.stamp_text,
            format!(
                "{}-{}-{} {}:{}:{}",
                &meta.stamp[0..4],
                &meta.stamp[4..6],
                &meta.stamp[6..8],
                &meta.stamp[9..11],
                &meta.stamp[11..13],
                &meta.stamp[13..15]
            )
        );
        assert!(meta.bytes > 0);
        assert_eq!(meta.files, 1);
        // 清单能看到这一份且排第一
        let list = list_backups(&root);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, meta.name);
    }

    #[test]
    fn list_backups_sorted_by_stamp_newest_first() {
        let root = tmp_root("list");
        let bk = root.join(BACKUPS);
        fs::create_dir_all(&bk).unwrap();
        for name in [
            "manual_0.7.0_20261209-120000",
            "0.6.0_to_0.7.0_20261209-180000",
            "prerestore_0.7.0_20261209-150000",
        ] {
            fs::create_dir_all(bk.join(name)).unwrap();
        }
        fs::write(
            bk.join("manual_0.7.0_20261209-120000")
                .join("settings.json"),
            "{}",
        )
        .unwrap();
        let list = list_backups(&root);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].kind, "upgrade");
        assert_eq!(list[0].from_version.as_deref(), Some("0.6.0"));
        assert_eq!(list[1].kind, "prerestore");
        assert_eq!(list[2].kind, "manual");
    }

    #[test]
    fn prune_counts_stamp_order_across_kinds() {
        // 三类前缀并存：整名字典序（"0.6…" < "manual…" < "prerestore…"）
        // 与时间序不一致——轮换必须按内嵌时间戳淘汰最旧
        let root = tmp_root("mixprune");
        fs::write(root.join("settings.json"), "{}").unwrap();
        let bk = root.join(BACKUPS);
        fs::create_dir_all(&bk).unwrap();
        for name in [
            "prerestore_0.7.0_20261201-000001", // 最旧（时间戳）——先淘汰
            "manual_0.7.0_20261203-000001",
            "0.6.0_to_0.7.0_20261205-000001",
            "manual_0.7.0_20261207-000001",
        ] {
            fs::create_dir_all(bk.join(name)).unwrap();
        }
        create_backup(&root, BackupKind::Manual, None, "0.7.0", 3).unwrap();
        let dirs = backup_dirs(&root);
        // 5 份（4 预置 + 本次新建）轮换到 3：淘汰最旧的 2 份（1201/1203），
        // 剩 1205、1207 与本次——跨前缀按时间戳淘汰，不按整名字典序
        assert_eq!(dirs.len(), 3);
        assert!(
            dirs.iter()
                .all(|d| !d.contains("20261201") && !d.contains("20261203")),
            "{:?}",
            dirs
        );
        assert!(dirs.iter().any(|d| d.starts_with("manual_0.7.0_20261207")));
        assert!(
            dirs.iter()
                .any(|d| d.starts_with("0.6.0_to_0.7.0_20261205"))
        );
    }

    #[test]
    fn restore_overwrites_same_keeps_extra_and_snapshots_first() {
        let root = tmp_root("restore");
        // 备份：settings 旧主题 + 方案 A
        let bk = root.join(BACKUPS).join("manual_0.7.0_20261209-120000");
        fs::create_dir_all(bk.join("workspaces")).unwrap();
        fs::write(bk.join("settings.json"), "{\"theme\":\"light\"}").unwrap();
        fs::write(bk.join("workspaces").join("a.json"), "{\"name\":\"a\"}").unwrap();
        // 当前：settings 新主题 + 方案 B（备份中不存在 = 恢复后保留）
        fs::write(root.join("settings.json"), "{\"theme\":\"dark\"}").unwrap();
        fs::create_dir_all(root.join("workspaces")).unwrap();
        fs::write(root.join("workspaces").join("b.json"), "{\"name\":\"b\"}").unwrap();

        restore_backup(&root, "manual_0.7.0_20261209-120000", "0.7.0", MAX_KEEP).unwrap();
        // 同名覆盖 = 备份值回灌（走 write_settings_doc_at pretty 落盘，比 JSON 值）
        let restored: Value =
            serde_json::from_str(&fs::read_to_string(root.join("settings.json")).unwrap()).unwrap();
        assert_eq!(restored, serde_json::json!({"theme": "light"}));
        assert!(root.join("workspaces").join("a.json").exists());
        // 备份中没有的保留
        assert!(root.join("workspaces").join("b.json").exists());
        // 恢复前安全快照自动创建
        let dirs = backup_dirs(&root);
        assert_eq!(dirs.len(), 2);
        let pre_name = dirs
            .iter()
            .find(|d| d.starts_with("prerestore_0.7.0_"))
            .unwrap();
        let pre = root.join(BACKUPS).join(pre_name);
        // 安全快照记录的是恢复前的 dark 主题（恢复可逆的凭据）
        let snap: Value =
            serde_json::from_str(&fs::read_to_string(pre.join("settings.json")).unwrap()).unwrap();
        assert_eq!(snap, serde_json::json!({"theme": "dark"}));
    }

    #[test]
    fn restore_rejects_bad_names_and_missing_dirs() {
        let root = tmp_root("restorebad");
        let err = restore_backup(&root, "..", "0.7.0", MAX_KEEP).unwrap_err();
        assert!(err.contains("不合法"), "{err}");
        let err = restore_backup(&root, "a\\b", "0.7.0", MAX_KEEP).unwrap_err();
        assert!(err.contains("不合法"), "{err}");
        let err =
            restore_backup(&root, "manual_0.7.0_20261209-120000", "0.7.0", MAX_KEEP).unwrap_err();
        assert!(err.contains("不存在"), "{err}");
        // 三次拒绝都不得动磁盘（无任何备份产生）
        assert!(backup_dirs(&root).is_empty());
    }

    #[test]
    fn restore_corrupt_settings_json_is_rejected_without_touching_root() {
        let root = tmp_root("restorecorrupt");
        let bk = root.join(BACKUPS).join("manual_0.7.0_20261209-120000");
        fs::create_dir_all(&bk).unwrap();
        fs::write(bk.join("settings.json"), "{bad json").unwrap();
        fs::write(root.join("settings.json"), "{\"theme\":\"dark\"}").unwrap();
        assert!(restore_backup(&root, "manual_0.7.0_20261209-120000", "0.7.0", MAX_KEEP).is_err());
        // 拒绝 = 主档不动（提交点语义）
        assert_eq!(
            fs::read_to_string(root.join("settings.json")).unwrap(),
            "{\"theme\":\"dark\"}"
        );
    }
}
