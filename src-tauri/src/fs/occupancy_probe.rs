//! 占用溯源真机探针（#[ignore] 手跑，不入 CI）：逐通道验证 x-dir 自身是否
//! 把文件/文件夹「锁住」（持有缺 FILE_SHARE_DELETE 的句柄 → 用户重命名失败、
//! 系统点名 xdir.exe，2026-12-12 用户报告「打开xdir的时候，有的时候系统会
//! 认为 xdir 进程占用这个文件或文件夹。重命名就失败」驱动）。
//!
//! 方法：每步创建全新临时文件+文件夹 → 走一条 xdir 真实通道 → 立即
//! std::fs::rename 试探（MoveFileEx 需要 DELETE 访问，任何拒绝删共享的
//! 遗留句柄都会让重命名失败 = 该通道就是占用源）→ 可重命名即复原并清场。
//!
//! 运行：`cargo test --lib occupancy_probe -- --ignored --nocapture`
//! 通道清单 = x-dir 对单一路径的全部触达面：
//! 00 基线（未触任何通道）/ 01 std 读（预览文本）/ 02 DELETE 占用探测
//! （文件+文件夹两形态）/ 03 共享标记（System.IsShared）/ 04 云占位状态
//! （System.FilePlaceholderStatus，坚果云+OneDrive 两 provider 口径）/
//! 05 overlay「挨个问」（IsMemberOf 全量处理器——第三方扩展 DLL 装在
//! xdir 进程内，若其持有句柄，占用者即显示为 xdir.exe，本探针的核心假设）/
//! 06 真实图标（SHGetFileInfo）/ 07 缩略图（IShellItemImageFactory::GetImage）/
//! 08 watcher 存活期间重命名（notify 目录句柄共享模式核验）

use std::path::{Path, PathBuf};
use std::time::Instant;

use crate::fs::cloud::{enrich_cloud_states, enrich_shared_marks, probe_occupied};
use crate::fs::entry::{FileAttrs, FileEntry};
use crate::fs::overlay::overlay_badges;
use crate::icons::{file_icon_png, thumbnail_png};
use crate::watch::WatchManager;

fn entry(path: &Path, is_dir: bool) -> FileEntry {
    FileEntry {
        name: path.file_name().unwrap().to_string_lossy().into_owned(),
        path: path.to_string_lossy().into_owned(),
        is_dir,
        size: if is_dir { 0 } else { 16 },
        mtime_ms: 0,
        ctime_ms: 0,
        attrs: FileAttrs {
            hidden: false,
            system: false,
            readonly: false,
            cloud_state: None,
            occupied: None,
            shared: false,
        },
        py: None,
    }
}

/// 重命名试探：true = 未被占用（试完复原）；false = 共享冲突（通道遗留句柄）
fn rename_probe(p: &Path) -> bool {
    let alt = p.with_extension("occ-alt");
    match std::fs::rename(p, &alt) {
        Ok(()) => {
            std::fs::rename(&alt, p).unwrap();
            true
        }
        Err(e) => {
            eprintln!("    rename {:?} 失败：{e}", p.file_name().unwrap());
            false
        }
    }
}

fn step(name: &str, f: impl FnOnce(&Path, &Path)) {
    let root = std::env::temp_dir().join(format!("xdir-occ-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let dir = root.join("folder");
    std::fs::create_dir(&dir).unwrap();
    let file = root.join("file.txt");
    std::fs::write(&file, b"occupancy probe").unwrap();
    let t0 = Instant::now();
    f(&file, &dir);
    let ok_f = rename_probe(&file);
    let ok_d = rename_probe(&dir);
    let mark = |ok: bool| if ok { "可重命名" } else { "!! 占用 !!" };
    println!(
        "[{name}] 文件={}  文件夹={}  通道耗时 {:?}",
        mark(ok_f),
        mark(ok_d),
        t0.elapsed()
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// 全通道逐一试探（真机跑；无第三方 shell 扩展的环境 05 通道自然为空转，
/// 结论只对本机装了的扩展集有效——与 Explorer 同宿主语义）
#[test]
#[ignore = "真机探针：手动 cargo test --lib occupancy_probe -- --ignored --nocapture"]
fn occupancy_channel_probe() {
    step("00-基线", |_, _| {});
    step("01-std读文件", |f, _| {
        let _ = std::fs::read(f);
    });
    step("02-占用探测", |f, d| {
        let _ = probe_occupied(f.to_str().unwrap(), false);
        let _ = probe_occupied(d.to_str().unwrap(), true);
    });
    step("03-共享标记", |f, d| {
        let mut es = [entry(f, false), entry(d, true)];
        enrich_shared_marks(&mut es, true);
    });
    step("04-云占位状态", |f, d| {
        for provider in ["nutstore", "onedrive"] {
            let mut es = [entry(f, false), entry(d, true)];
            enrich_cloud_states(provider, &mut es);
        }
    });
    step("05-overlay挨个问", |f, d| {
        let badges = overlay_badges(&[
            f.to_str().unwrap().to_string(),
            d.to_str().unwrap().to_string(),
        ]);
        println!(
            "    overlay 认领：{:?}",
            badges
                .iter()
                .filter(|b| b.overlay.is_some())
                .map(|b| &b.path)
                .collect::<Vec<_>>()
        );
    });
    step("06-真实图标", |f, d| {
        let _ = file_icon_png(f.to_str().unwrap(), false);
        let _ = file_icon_png(d.to_str().unwrap(), true);
    });
    step("07-缩略图", |f, _| {
        let _ = thumbnail_png(f.to_str().unwrap());
    });
    // watcher 存活期间重命名被监控文件夹（step 尾部 rename 时 watcher 仍在场）
    step("08-watch存活期重命名", |f, d| {
        let m = WatchManager::new();
        m.watch(d.to_str().unwrap(), |_, _| {}).unwrap();
        let _ = std::fs::read(f);
    });
    println!("完成。!! 占用 !! 即该通道遗留了拒绝删共享句柄（重命名失败复现路径）。");

    // ── 同步根内变体（核心假设核验）：坚果云/OneDrive 的 overlay 处理器与
    //    placeholder 属性处理只对同步根内条目出手——temp 目录 05 通道认领
    //    为空即旁证。在真实同步根内落一枚探针文件，走全部 enrich 通道后
    //    rename 试探；结束后删除（同步一份小文件+删除，云端留痕即净）──
    sync_root_probe();
}

/// 从注册表 SyncRootManager 枚举本地同步根路径（UserSyncRoots 值）
fn sync_roots() -> Vec<PathBuf> {
    let out = std::process::Command::new("reg")
        .args([
            "query",
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\SyncRootManager",
            "/s",
        ])
        .output();
    let Ok(out) = out else { return vec![] };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut roots = vec![];
    for line in text.lines() {
        let line = line.trim();
        // UserSyncRoots 下的值行：`<名>    REG_SZ    <C:\...路径>`
        if !line.contains("REG_SZ") {
            continue;
        }
        let Some(raw) = line.split("REG_SZ").nth(1) else {
            continue;
        };
        let raw = raw.trim();
        if raw.len() > 3 && raw.as_bytes()[1] == b':' && Path::new(raw).is_dir() {
            roots.push(PathBuf::from(raw));
        }
    }
    roots.dedup();
    roots
}

/// 同步根内探针：每根落一枚探针文件 → 全通道 → rename 试探 → 清理
fn sync_root_probe() {
    let roots = sync_roots();
    println!("=== 同步根内变体（{} 根）===", roots.len());
    for root in roots.iter().take(3) {
        let probe = root.join(format!("xdir-occ-probe-{}.txt", std::process::id()));
        if std::fs::write(&probe, b"occupancy probe").is_err() {
            println!("[{}] 探针文件写入失败（只读根？），跳过", root.display());
            continue;
        }
        let t0 = Instant::now();
        // 全 enrich 通道（图标/缩略图/共享标记/云占位/overlay 挨个问/占用探测）
        let _ = file_icon_png(probe.to_str().unwrap(), false);
        let _ = thumbnail_png(probe.to_str().unwrap());
        let mut es = [entry(&probe, false)];
        enrich_shared_marks(&mut es, true);
        for provider in ["nutstore", "onedrive"] {
            let mut es = [entry(&probe, false)];
            enrich_cloud_states(provider, &mut es);
        }
        let badges = overlay_badges(&[probe.to_str().unwrap().to_string()]);
        let claimed = badges.iter().filter(|b| b.overlay.is_some()).count();
        let _ = probe_occupied(probe.to_str().unwrap(), false);
        let ok = rename_probe(&probe);
        println!(
            "[同步根 {}] 文件={}  认领处理器数={claimed}  通道耗时 {:?}",
            root.display(),
            if ok { "可重命名" } else { "!! 占用 !!" },
            t0.elapsed()
        );
        let _ = std::fs::remove_file(&probe);
    }
}
