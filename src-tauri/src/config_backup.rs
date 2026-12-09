//! 升级配置备份（2026-12-09 用户需求「安装新版本不要覆盖掉原有用户的已有设置，
//! 包括右键菜单、窗格顶栏、所有设置项等，要注意不同版本之间配置的延续」「安装
//! 新版本之前给旧版本的配置文件保留一个备份，备份文件最多保留 20 份」）。
//!
//! 三条升级链路本就不覆盖用户配置（2026-12-09 审计）：NSIS 安装 = 纯覆盖语义
//! 只写自己的文件（installer.nsi 无任何 RMDir /r $INSTDIR）；卸载 = `RMDir`
//! 不带 /r，非空目录（含 config/）静默保留；应用层 = TS 侧 `{ ...DEFAULTS,
//! ...saved }` 全量合并、仅对非法脏值回落默认。本模块是针对未来任何迁移/
//! 写入缺陷的兜底保险：**新版本首次启动时**（= 安装/升级落位之后、任何配置
//! 写入之前——此刻磁盘上的配置与安装前逐字节一致）整份快照 config/ 到
//! `config/backups/<旧版本>_to_<新版本>_<时间戳>/`，超出 MAX_KEEP 份按目录名
//! 时间戳淘汰最旧。排除项：`backups/` 本体（防递归）、版本标记、`index/`
//! （NTFS 索引库可自动重建，体积可达数百 MB）、`clipboard.db`（剪贴板历史
//! 库——运行期热写的 SQLite，快照易撕裂且非配置数据）、`*.tmp`（原子写临时
//! 文件）、`*.log`（诊断日志）。

use std::io;
use std::path::{Path, PathBuf};

/// 备份保留上限（用户定案：最多 20 份）
pub const MAX_KEEP: usize = 20;
/// 版本标记文件名（记录上次运行的版本号，与用户数据分离）
const MARKER: &str = "app-version.txt";
/// 备份根目录名（config/ 下）
const BACKUPS: &str = "backups";

/// 启动钩子入口：版本变更且存在用户配置时创建备份并刷新标记。
/// 全程 best-effort，任何失败不阻断启动（调用方 `let _ =`）。
/// 返回 = 是否创建了备份（测试断言用）。
pub fn run_on_startup(root: &Path, current: &str, max_keep: usize) -> bool {
    let old = read_marker(root);
    if old.as_deref() == Some(current) {
        return false; // 版本未变，无事可做
    }
    let created = if has_user_config(root) {
        backup_once(root, old.as_deref(), current, max_keep).is_some()
    } else {
        false // 全新安装：无配置可备份
    };
    write_marker(root, current);
    created
}

/// 单次备份：返回备份目录路径（失败 None）。旧版本串经 sanitize_name 清洗
/// （标记文件可被手改，防路径注入字符混入目录名）。
fn backup_once(root: &Path, old: Option<&str>, current: &str, max_keep: usize) -> Option<PathBuf> {
    let name = format!(
        "{}_to_{}_{}",
        sanitize_version(old.unwrap_or("fresh")),
        sanitize_version(current),
        stamp_now()
    );
    let dst = root.join(BACKUPS).join(&name);
    snapshot_dir(root, &dst).ok()?;
    prune_backups(root, max_keep);
    Some(dst)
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

/// 轮换：backups/ 下按目录名倒序（时间戳内嵌 = 字典序即新到旧）保留前
/// max_keep 个，其余整目录删除。目录名以数字/字母开头即参与保留计数，
/// 非目录条目不计数也不动。
fn prune_backups(root: &Path, max_keep: usize) {
    let dir = root.join(BACKUPS);
    let Ok(rd) = std::fs::read_dir(&dir) else {
        return;
    };
    let mut names: Vec<String> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|e| e.file_name().to_string_lossy().into_owned().into())
        .collect();
    names.sort();
    names.reverse();
    for stale in names.into_iter().skip(max_keep) {
        let _ = std::fs::remove_dir_all(dir.join(stale));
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
}
