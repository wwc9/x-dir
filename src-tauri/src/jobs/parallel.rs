//! 并行复制引擎（2026-12-24 §2.22，借鉴 Arke 思路自行实现，零第三方代码）。
//!
//! 万级中小文件复制是 §12.4 实测的头号吞吐瓶颈：全局串行引擎单线程 1030MB/s
//! （0.46× robocopy 基线），Arke 并行引擎 2272MB/s。本模块在**复制任务内部**
//! 并行（全局串行槽不变——任务间仍逐个跑，避免 HDD/卷间争用）：
//!
//! 1. **规划（只读不落盘）**：单次枚举每棵源树 → 计划文件清单（含冲突解析、
//!    reparse 子项跳过、覆盖安全网回收标记——trash 延迟到执行，规划失败可
//!    无副作用回落串行）；同卷移动整树/散文件 = rename 计划（瞬时路径保留）。
//! 2. **执行**：目标骨架 → 计划内回收 → 同卷 rename → `min(8, cores)` 工作
//!    线程按「大文件优先、游标取件」并行拷贝（≥8MiB 走 CopyFile2 块间回调
//!    进度，<8MiB std::fs::copy 一步到位）；主线程心跳快照上报
//!    （doneBytes/doneFiles 原子计数），取消/暂停旗标全程生效。
//! 3. **收尾**：move 删源（子树有失败则整树保留——与串行 copy_dir 同口径，
//!    绝不删未完整复制的源）、items（撤销映射）按顶层成对组装（串行同口径：
//!    整树一对，且要求子树**全部条目完成**——取消中途的半树不入撤销）。
//!
//! 准入（gate_ok）：计划文件 ≥2 且 每个含文件顶层源卷 + 目标卷均实测为 SSD
//! （IOCTL_STORAGE_QUERY_PROPERTY 查寻道惩罚，失败一律按 HDD 回落串行——
//! 机械盘并行写会互相寻道，反而更慢）。未准入 → plan/execute 全不落盘。

use std::io;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::fs::entry::path_exists;
use crate::fs::filetools::ProgressSink;
use crate::fs::path::{file_name_of, is_reparse_dir, is_same_volume, join_name, to_extended};

use super::copyfile2;
use super::pick;
use super::{
    CHUNK_COPY_MIN, FailItem, JobProgress, Policy, TransferPair, clear_readonly_if_set,
    is_cancelled, push_fail, target_is_dir, with_sharing_retry,
};

#[cfg(windows)]
use std::collections::HashMap;
#[cfg(windows)]
use std::sync::OnceLock;

/// 并行线程上限：SSD 双侧准入已排除机械盘，纯 IO 密集工作线程可超过物理核
/// 数吃满 NVMe 深队列（2026-12-24 第二轮复测驱动上调：8 线程 1512 MB/s 未
/// 饱和写混合带宽，16 线程实测见 _bench 报告 §14）
const MAX_THREADS: usize = 16;
/// 并行准入的最少计划文件数：单文件无并行收益，走串行原路径
const MIN_FILES: usize = 2;

/// 计划条目状态（工作线程独占下标写，主线程 join 后读）
const ST_PENDING: u8 = 0;
const ST_OK: u8 = 1;
const ST_FAILED: u8 = 2;

// ─────────────────────────────── 计划结构 ───────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TopKind {
    /// 顶层散文件（1 个计划条目）
    File,
    /// 顶层目录树（0..n 个计划条目）
    Dir,
    /// 同卷移动整树/散文件 = 纯 rename，无字节搬运
    Rename,
}

struct TopSrc {
    src: String,
    target: String,
    kind: TopKind,
    /// 覆盖安全网：执行前先把既有目标移入回收站（仅文件目标）
    trash: bool,
    /// 该顶层在 files 数组中的条目区间 [start, end)
    range: (usize, usize),
}

struct FileCopy {
    src: String,
    target: String,
    size: u64,
    top: usize,
    /// 覆盖安全网：执行前先回收既有目标
    trash_first: bool,
}

pub(crate) struct ParallelPlan {
    tops: Vec<TopSrc>,
    /// 按 size 降序（大文件优先占线程，尾部失衡最小）
    files: Vec<FileCopy>,
    /// 目标目录骨架（含空目录；create_dir_all 天然支持乱序嵌套）
    dirs: Vec<String>,
    /// reparse 子项跳过/走查失败（top 归属；与串行「记失败项」口径一致）
    skip_fails: Vec<(usize, FailItem)>,
    /// 计划内待复制文件数（Rename 同卷整树移动不计——瞬时完成；Skip 冲突项
    /// 不计——未产生新物）：run_transfer 并行准入后直接作进度总量，免掉
    /// walk_stats 第二次全树遍历
    total_files: u64,
    /// 计划内待复制字节合计（同上，免二次遍历）
    total_bytes: u64,
}

// ─────────────────────────────── 规划（只读） ───────────────────────────────

/// 冲突解析的只读变体：与 resolve_conflict 同判定，回收动作以标记返回、
/// 延迟到执行（规划失败回落串行时零副作用——串行路径会重新解析一次）
fn plan_conflict(target: &str, policy: Policy, overwrite_trash: bool) -> Option<(String, bool)> {
    if !path_exists(target) {
        return Some((target.to_string(), false));
    }
    match policy {
        Policy::Skip => None,
        Policy::Rename => Some((pick::available_name(target), false)),
        Policy::CopyRename(word) => Some((pick::available_copy_name(target, word.as_str()), false)),
        Policy::Overwrite => {
            if overwrite_trash && !target_is_dir(target) {
                Some((target.to_string(), true))
            } else {
                Some((target.to_string(), false))
            }
        }
    }
}

/// 规划传输：一次枚举每棵源树，产出文件清单/骨架/rename/跳过项。
/// None = 存在无法并行承载的形态（无名称项/取消/枚举受阻），走串行原路径。
pub(crate) fn plan_transfer(
    is_move: bool,
    sources: &[String],
    dest: &str,
    policy: Policy,
    overwrite_trash: bool,
    cancel: &AtomicBool,
) -> Option<ParallelPlan> {
    let mut tops: Vec<TopSrc> = Vec::with_capacity(sources.len());
    let mut files: Vec<FileCopy> = Vec::new();
    let mut dirs: Vec<String> = Vec::new();
    let mut skip_fails: Vec<(usize, FailItem)> = Vec::new();
    let mut total_bytes = 0u64;

    for (ti, src) in sources.iter().enumerate() {
        if is_cancelled(cancel) {
            return None;
        }
        let name = file_name_of(src);
        if name.is_empty() {
            return None; // 盘符根等无名称项：串行路径既有语义处理
        }
        let target = join_name(dest, &name);
        // 源即目标（原地粘贴/拖放）+ 非「另起名」策略 = no-op 跳过（串行同款守卫）：
        // Rename（保留两者）/ CopyRename（同窗格副本）须放行解析旁名
        if src.eq_ignore_ascii_case(&target)
            && !matches!(policy, Policy::Rename | Policy::CopyRename(_))
        {
            continue;
        }
        // 顶层联接：记跳过失败（move 据此不删源），不深入（串行同口径）
        if is_reparse_dir(src) {
            skip_fails.push((
                ti,
                FailItem {
                    path: src.clone(),
                    message: "已跳过目录联接（防止联接环导致无限复制）".to_string(),
                    reason: None,
                },
            ));
            tops.push(TopSrc {
                src: src.clone(),
                target: String::new(),
                kind: TopKind::Dir,
                trash: false,
                range: (files.len(), files.len()),
            });
            continue;
        }
        let is_dir = std::fs::metadata(to_extended(src))
            .map(|m| m.is_dir())
            .unwrap_or(false);
        if is_dir {
            // 顶层目录目标先过冲突解析（2026-12-27 修复，与串行 resolve_conflict 同
            // 口径）：此前顶层目录不过解析——目标已有同名目录时 Rename / 同窗格
            // 副本会把子项改名散落进既有目录，而不是另起「foo (2) / foo - 副本」
            // 整目录。Overwrite = 合并（目标不变；目标是文件时回收标记随行）；
            // Skip = 整树跳过
            let Some((target, trash)) = plan_conflict(&target, policy, overwrite_trash) else {
                tops.push(TopSrc {
                    src: src.clone(),
                    target: String::new(),
                    kind: TopKind::Dir,
                    trash: false,
                    range: (files.len(), files.len()),
                });
                continue;
            };
            // 同卷移动整树：原子 rename（瞬时路径，串行同款判定）
            if is_move && is_same_volume(src, &target) && !path_exists(&target) {
                tops.push(TopSrc {
                    src: src.clone(),
                    target,
                    kind: TopKind::Rename,
                    trash: false,
                    range: (files.len(), files.len()),
                });
                continue;
            }
            let range_start = files.len();
            let ok = walk_tree(
                src,
                &target,
                ti,
                policy,
                overwrite_trash,
                &mut dirs,
                &mut files,
                &mut skip_fails,
                &mut total_bytes,
                cancel,
            );
            if !ok {
                return None; // 树走查受阻（枚举失败交串行路径按既有语义处理）
            }
            tops.push(TopSrc {
                src: src.clone(),
                target,
                kind: TopKind::Dir,
                trash,
                range: (range_start, files.len()),
            });
        } else {
            let Some((t, trash)) = plan_conflict(&target, policy, overwrite_trash) else {
                // Skip：顶层散文件跳过（无条目、无 items——串行同口径）
                tops.push(TopSrc {
                    src: src.clone(),
                    target: String::new(),
                    kind: TopKind::File,
                    trash: false,
                    range: (files.len(), files.len()),
                });
                continue;
            };
            if is_move && is_same_volume(src, &t) {
                tops.push(TopSrc {
                    src: src.clone(),
                    target: t,
                    kind: TopKind::Rename,
                    trash,
                    range: (files.len(), files.len()),
                });
                continue;
            }
            let size = std::fs::metadata(to_extended(src))
                .map(|m| m.len())
                .unwrap_or(0);
            total_bytes += size;
            tops.push(TopSrc {
                src: src.clone(),
                target: t.clone(),
                kind: TopKind::File,
                trash,
                range: (files.len(), files.len() + 1),
            });
            files.push(FileCopy {
                src: src.clone(),
                target: t,
                size,
                top: ti,
                trash_first: trash,
            });
        }
    }
    files.sort_by_key(|f| std::cmp::Reverse(f.size));
    Some(ParallelPlan {
        tops,
        total_files: files.len() as u64,
        files,
        dirs,
        skip_fails,
        total_bytes,
    })
}

/// 目录树走查（只读）：非 reparse 子目录递归、reparse 子项记跳过、文件条目
/// 逐个做冲突解析。返回 false = 枚举失败（move 绝不删未完整复制的源，交串行）。
#[allow(clippy::too_many_arguments)] // 规划上下文贯穿（与 run_transfer 同构）
fn walk_tree(
    src_dir: &str,
    dst_dir: &str,
    top: usize,
    policy: Policy,
    overwrite_trash: bool,
    dirs: &mut Vec<String>,
    files: &mut Vec<FileCopy>,
    skip_fails: &mut Vec<(usize, FailItem)>,
    total_bytes: &mut u64,
    cancel: &AtomicBool,
) -> bool {
    dirs.push(dst_dir.to_string());
    let rd = match std::fs::read_dir(to_extended(src_dir)) {
        Ok(rd) => rd,
        Err(_) => return false,
    };
    for entry in rd {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => return false, // 枚举中途出错：后续内容未知，交串行路径
        };
        if is_cancelled(cancel) {
            return false;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let child_src = join_name(src_dir, &name);
        if is_reparse_dir(&child_src) {
            skip_fails.push((
                top,
                FailItem {
                    path: child_src,
                    message: "已跳过目录联接（防止联接环导致无限复制）".to_string(),
                    reason: None,
                },
            ));
            continue;
        }
        let md = entry.metadata();
        let is_child_dir = md.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let child_dst_base = join_name(dst_dir, &name);
        if is_child_dir {
            // 目录子项：Overwrite = 合并进既有目录；Rename = 旁名；
            // Skip 命中已有 = 整子树跳过（串行同口径）
            let Some((child_dst, _)) = plan_conflict(&child_dst_base, policy, overwrite_trash)
            else {
                continue;
            };
            if !walk_tree(
                &child_src,
                &child_dst,
                top,
                policy,
                overwrite_trash,
                dirs,
                files,
                skip_fails,
                total_bytes,
                cancel,
            ) {
                return false;
            }
        } else {
            let Some((child_dst, trash)) = plan_conflict(&child_dst_base, policy, overwrite_trash)
            else {
                continue;
            };
            let size = md.as_ref().map(|m| m.len()).unwrap_or(0);
            *total_bytes += size;
            files.push(FileCopy {
                src: child_src,
                target: child_dst,
                size,
                top,
                trash_first: trash,
            });
        }
    }
    true
}

// ─────────────────────────────── SSD 准入 ───────────────────────────────

/// 卷根提取（与 fast_recycle 同规则）：`E:\a\b` → `E:\`；UNC/无盘符 → None
#[cfg(any(windows, test))]
fn volume_root_of(path: &str) -> Option<String> {
    let b = path.as_bytes();
    if b.len() >= 3 && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/') {
        Some(format!("{}:\\", (b[0] as char).to_ascii_uppercase()))
    } else {
        None
    }
}

#[cfg(not(windows))]
fn volume_is_ssd_of_path(_path: &str) -> bool {
    false // 非 Windows 恒串行（原路径语义不变）
}

/// 路径所在卷是否 SSD：查询失败/未知一律 false（串行兜底——机械盘并行写
/// 互相寻道反而更慢，Arke 同款保守策略）
#[cfg(windows)]
fn volume_is_ssd_of_path(path: &str) -> bool {
    match volume_root_of(path) {
        Some(root) => volume_is_ssd(&root),
        None => false,
    }
}

/// 并行准入：计划文件 ≥2、每个含文件顶层源卷与目标卷均实测 SSD。
/// rename 顶层（同卷移动，零字节搬运）不参与卷检查。
fn gate_ok(plan: &ParallelPlan, dest: &str) -> bool {
    if plan.files.len() < MIN_FILES {
        return false;
    }
    if !volume_is_ssd_of_path(dest) {
        return false;
    }
    plan.tops
        .iter()
        .all(|t| t.range.0 == t.range.1 || volume_is_ssd_of_path(&t.src))
}

#[cfg(windows)]
fn volume_is_ssd(root: &str) -> bool {
    static CACHE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(m) = cache.lock()
        && let Some(&v) = m.get(root)
    {
        return v;
    }
    let v = volume_is_ssd_probe(root);
    if let Ok(mut m) = cache.lock() {
        m.insert(root.to_string(), v);
    }
    v
}

/// IOCTL_STORAGE_QUERY_PROPERTY 直查寻道惩罚：IncursSeekPenalty = 0 → SSD。
/// 描述符结构体/CTL 码手工定义（windows crate 未导出该描述符；
/// CTL_CODE(0x2d, 0x0500, METHOD_BUFFERED, FILE_ANY_ACCESS)）。
/// 属性号先探 StorageAdapterSeekPenaltyProperty(7)、再探 StorageDeviceSeekPenaltyProperty(8)
/// ——两代 SDK 枚举位次不同，双探覆盖（2026-12-24 实测：误用设备协议属性 7
/// 会恒返回失败 → 全卷判 HDD，并行永远不启用）
#[cfg(windows)]
fn volume_is_ssd_probe(root: &str) -> bool {
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows::Win32::System::IO::DeviceIoControl;
    use windows::core::PCWSTR;

    const IOCTL_STORAGE_QUERY_PROPERTY: u32 = 0x002D_1400;
    /// StorageAdapterSeekPenaltyProperty（Win8+ winioctl.h 枚举）
    const STORAGE_ADAPTER_SEEK_PENALTY_PROPERTY: u32 = 7;
    /// StorageDeviceSeekPenaltyProperty（部分 SDK 代次位次）
    const STORAGE_DEVICE_SEEK_PENALTY_PROPERTY: u32 = 8;

    let dev = format!("\\\\.\\{}", root.trim_end_matches('\\'));
    let (_dev_buf, dev_ptr) = {
        let v: Vec<u16> = dev.encode_utf16().chain(std::iter::once(0)).collect();
        let p = PCWSTR::from_raw(v.as_ptr());
        (v, p)
    };
    let opened = unsafe {
        CreateFileW(
            dev_ptr,
            0, // 查询属性无需访问权（0 = 不占用设备）
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(0),
            None,
        )
    }
    .ok();
    let Some(h) = opened else {
        return false;
    };
    // DEVICE_SEEK_PENALTY_DESCRIPTOR { Version(4) Size(4) IncursSeekPenalty(1) }
    let mut out = [0u8; 16];
    let mut ssd = false;
    for prop in [
        STORAGE_ADAPTER_SEEK_PENALTY_PROPERTY,
        STORAGE_DEVICE_SEEK_PENALTY_PROPERTY,
    ] {
        // STORAGE_PROPERTY_QUERY { PropertyId, QueryType, AdditionalParameters[1] }
        // —— x64 对齐 sizeof = 12 字节（传 8 会 ERROR_BAD_LENGTH 0x18）
        let inp = [prop, 0u32, 0u32];
        let mut returned = 0u32;
        let r = unsafe {
            DeviceIoControl(
                h,
                IOCTL_STORAGE_QUERY_PROPERTY,
                Some(inp.as_ptr().cast()),
                12,
                Some(out.as_mut_ptr().cast()),
                16,
                Some(&mut returned),
                None,
            )
        };
        if r.is_ok() && returned >= 9 {
            ssd = out[8] == 0;
            break;
        }
    }
    let _ = unsafe { windows::Win32::Foundation::CloseHandle(h) };
    ssd
}

// ─────────────────────────────── 执行 ───────────────────────────────

/// 锁毒恢复取守卫（与 mod.rs try_lock_recover 同思路：工作线程内已无
/// panic 源，此处兜底解毒，不让单点异常卡死计数）
fn lock_ok<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// 失败目录前缀命中（盘符大小写折叠 + 分隔符边界，防 b 前缀误伤 b2）
fn under_failed_dir(target: &str, failed_dirs: &[String]) -> bool {
    let t = target.to_ascii_lowercase();
    failed_dirs.iter().any(|d| {
        t.starts_with(d) && (t.len() == d.len() || t.as_bytes().get(d.len()) == Some(&b'\\'))
    })
}

/// 并行快速路径入口：规划 → 准入 → 执行。返回 false = 未准入（调用方走
/// 原串行逐源路径，零副作用）。
#[allow(clippy::too_many_arguments)] // 任务上下文贯穿（同 run_transfer）
pub(crate) fn try_run(
    is_move: bool,
    sources: &[String],
    dest: &str,
    policy: Policy,
    overwrite_trash: bool,
    cancel: &AtomicBool,
    pause: Option<&AtomicBool>,
    prog: &mut JobProgress,
    sink: &mut dyn ProgressSink,
    failed: &mut Vec<FailItem>,
    items: &mut Vec<TransferPair>,
) -> bool {
    if is_cancelled(cancel) {
        return false;
    }
    let Some(plan) = plan_transfer(is_move, sources, dest, policy, overwrite_trash, cancel) else {
        return false;
    };
    if !gate_ok(&plan, dest) {
        return false;
    }
    // 总量取自计划（2026-12-24 优化）：plan_transfer 走查时已顺带计数，免去
    // run_transfer 串行侧 walk_stats 的第二次全树遍历（10 万文件树省百毫秒级）。
    // 语义微差：total 只含计划内实际复制的文件/字节（同卷整树 Rename 与 Skip
    // 冲突项不计）——比串行 walk_stats 的「全部文件」更贴近真实工作量
    prog.total_files = plan.total_files;
    prog.total_bytes = plan.total_bytes;
    // 总量就绪即报：前端从「…」切到实时百分比（串行路径同款时点）
    sink.progress(prog);
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, MAX_THREADS);
    execute_plan(
        plan, is_move, cancel, pause, threads, prog, sink, failed, items,
    );
    true
}

fn snapshot(
    prog: &JobProgress,
    phase: &'static str,
    done_files: &AtomicU64,
    done_bytes: &AtomicU64,
    cur: &Mutex<String>,
) -> JobProgress {
    JobProgress {
        job_id: prog.job_id,
        phase,
        total_files: prog.total_files,
        done_files: done_files.load(Ordering::SeqCst),
        total_bytes: prog.total_bytes,
        done_bytes: done_bytes.load(Ordering::SeqCst),
        current_path: lock_ok(cur).clone(),
        note: None,
    }
}

/// 执行计划：骨架 → 计划内回收 → 同卷 rename → 多线程拷贝 → move 删源 →
/// items 组装 → 计数同步。取消/暂停旗标全程生效。
#[allow(clippy::too_many_arguments)] // 任务上下文贯穿（同 run_transfer）
pub(crate) fn execute_plan(
    plan: ParallelPlan,
    is_move: bool,
    cancel: &AtomicBool,
    pause: Option<&AtomicBool>,
    threads: usize,
    prog: &mut JobProgress,
    sink: &mut dyn ProgressSink,
    failed: &mut Vec<FailItem>,
    items: &mut Vec<TransferPair>,
) {
    if is_cancelled(cancel) {
        return;
    }
    // 1) 覆盖安全网的计划内回收（规划只读，回收延迟到执行；串行 resolve_conflict
    //    同序：先清只读位再回收）
    for f in &plan.files {
        if f.trash_first {
            clear_readonly_if_set(&f.target);
            let _ = trash::delete(to_extended(&f.target));
        }
    }
    for t in &plan.tops {
        if t.trash {
            clear_readonly_if_set(&t.target);
            let _ = trash::delete(to_extended(&t.target));
        }
    }

    // 2) 目标骨架：失败目录 = 整子树排除（每目录一条失败 + 子文件过滤，
    //    与串行 copy_dir「枚举失败计一条、子树不继续」口径一致）
    let mut failed_dirs: Vec<String> = Vec::new();
    for d in &plan.dirs {
        if let Err(e) = std::fs::create_dir_all(to_extended(d)) {
            push_fail(failed, d, &e);
            failed_dirs.push(d.to_ascii_lowercase());
        }
    }
    let files: Vec<&FileCopy> = plan
        .files
        .iter()
        .filter(|f| !under_failed_dir(&f.target, &failed_dirs))
        .collect();
    // 条目状态：工作线程各自独占下标写（AtomicU8 跨线程共享无竞争），
    // ST_PENDING = 未轮到/取消中断——不入 items
    let entry_state: Vec<AtomicU8> = (0..files.len())
        .map(|_| AtomicU8::new(ST_PENDING))
        .collect();

    // 3) 同卷 rename（move 瞬时路径；文件 rename 带共享冲突重试 + 只读位清除，
    //    目录 rename 原样——均与串行 copy_or_move_path 逐位对齐）
    let done_files = AtomicU64::new(0);
    let mut top_failed: Vec<bool> = vec![false; plan.tops.len()];
    let mut rename_ok: Vec<bool> = vec![false; plan.tops.len()];
    for (ti, t) in plan.tops.iter().enumerate() {
        if t.kind != TopKind::Rename || is_cancelled(cancel) {
            continue;
        }
        let is_dir = std::fs::metadata(to_extended(&t.src))
            .map(|m| m.is_dir())
            .unwrap_or(false);
        let r = if is_dir {
            std::fs::rename(to_extended(&t.src), to_extended(&t.target))
        } else {
            with_sharing_retry(|| std::fs::rename(to_extended(&t.src), to_extended(&t.target)))
                .or_else(|first| {
                    if clear_readonly_if_set(&t.target) {
                        with_sharing_retry(|| {
                            std::fs::rename(to_extended(&t.src), to_extended(&t.target))
                        })
                    } else {
                        Err(first)
                    }
                })
        };
        match r {
            Ok(()) => {
                rename_ok[ti] = true;
                done_files.fetch_add(1, Ordering::SeqCst);
            }
            Err(e) => {
                top_failed[ti] = true;
                push_fail(failed, &t.src, &e);
            }
        }
    }

    // 4) 并行拷贝：min(threads, files) 工作线程 + 游标取件（size 降序已在
    //    计划内）；主线程 20ms 轮询活口 + 100ms 心跳快照上报
    let done_bytes = AtomicU64::new(0);
    let cursor = AtomicUsize::new(0);
    let cur = Mutex::new(String::new());
    let fails: Mutex<Vec<(usize, String)>> = Mutex::new(Vec::new());
    let n = threads.min(files.len()).max(1);
    let active = AtomicUsize::new(n);
    let mut last_heartbeat = Instant::now();
    std::thread::scope(|s| {
        for _ in 0..n {
            s.spawn(|| {
                loop {
                    if is_cancelled(cancel) {
                        break;
                    }
                    let idx = cursor.fetch_add(1, Ordering::SeqCst);
                    if idx >= files.len() {
                        break;
                    }
                    // 粗粒度暂停（文件间 120ms 粒度）；≥CHUNK 大文件的块间
                    // 暂停由 CopyFile2 回调承担
                    if let Some(p) = pause {
                        while p.load(Ordering::SeqCst) && !is_cancelled(cancel) {
                            std::thread::sleep(Duration::from_millis(120));
                        }
                    }
                    let f = files[idx];
                    *lock_ok(&cur) = f.src.clone();
                    if f.size >= CHUNK_COPY_MIN {
                        let mut last = 0u64;
                        let r = copyfile2::copy_file2(
                            &to_extended(&f.src).to_string_lossy(),
                            &to_extended(&f.target).to_string_lossy(),
                            cancel,
                            pause,
                            &mut |total| {
                                if total > last {
                                    done_bytes.fetch_add(total - last, Ordering::SeqCst);
                                    last = total;
                                }
                            },
                        );
                        match r {
                            Ok(()) => {
                                entry_state[idx].store(ST_OK, Ordering::SeqCst);
                                done_files.fetch_add(1, Ordering::SeqCst);
                            }
                            // 取消：半成品已由 CopyFile2 清理，按取消终态收场
                            Err(e) if e.kind() == io::ErrorKind::Interrupted => break,
                            Err(e) => {
                                entry_state[idx].store(ST_FAILED, Ordering::SeqCst);
                                lock_ok(&fails).push((idx, e.to_string()));
                            }
                        }
                    } else {
                        match std::fs::copy(to_extended(&f.src), to_extended(&f.target)) {
                            Ok(bytes) => {
                                entry_state[idx].store(ST_OK, Ordering::SeqCst);
                                done_bytes.fetch_add(bytes, Ordering::SeqCst);
                                done_files.fetch_add(1, Ordering::SeqCst);
                            }
                            Err(e) => {
                                entry_state[idx].store(ST_FAILED, Ordering::SeqCst);
                                lock_ok(&fails).push((idx, e.to_string()));
                            }
                        }
                    }
                }
                active.fetch_sub(1, Ordering::SeqCst);
            });
        }
        // 心跳：active 归零即止（20ms 轮询防收尾迟滞），100ms 节流快照
        loop {
            if active.load(Ordering::SeqCst) == 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
            if last_heartbeat.elapsed() >= Duration::from_millis(100) {
                last_heartbeat = Instant::now();
                let phase = if pause.is_some_and(|p| p.load(Ordering::SeqCst)) {
                    "paused"
                } else {
                    "running"
                };
                sink.progress(&snapshot(prog, phase, &done_files, &done_bytes, &cur));
            }
        }
    });
    // 工作线程已全部 join：失败清单归主线程独占处理
    for (idx, msg) in lock_ok(&fails).drain(..) {
        push_fail(failed, &files[idx].src, &io::Error::other(msg));
    }

    // 5) skip 失败项入表（联接子项/走查失败 → 该顶层置败，无 items）
    for (ti, item) in plan.skip_fails {
        top_failed[ti] = true;
        failed.push(item);
    }
    for (idx, f) in files.iter().enumerate() {
        if entry_state[idx].load(Ordering::SeqCst) == ST_FAILED {
            top_failed[f.top] = true;
        }
    }

    // 6) move 删源：顶层有失败 = 整树保留（与串行 copy_dir「未完整复制
    //    绝不删源」同口径）；取消 = 不删源
    let mut top_deleted: Vec<bool> = vec![false; plan.tops.len()];
    if is_move && !is_cancelled(cancel) {
        for (ti, t) in plan.tops.iter().enumerate() {
            match t.kind {
                TopKind::Rename => {}
                TopKind::File => {
                    if !top_failed[ti] {
                        match with_sharing_retry(|| std::fs::remove_file(to_extended(&t.src))) {
                            Ok(()) => top_deleted[ti] = true,
                            Err(e) => {
                                push_fail(failed, &t.src, &e);
                                top_failed[ti] = true;
                            }
                        }
                    }
                }
                TopKind::Dir => {
                    if !top_failed[ti] {
                        match std::fs::remove_dir_all(to_extended(&t.src)) {
                            Ok(()) => top_deleted[ti] = true,
                            Err(e) => {
                                push_fail(failed, &t.src, &e);
                                top_failed[ti] = true;
                            }
                        }
                    }
                }
            }
        }
    }

    // 7) items 组装（顶层成对 = 串行同口径：整树一对，且复制类要求子树
    //    全部条目 OK——取消中途的半树不入撤销；空 target = Skip/联接跳过）
    for (ti, t) in plan.tops.iter().enumerate() {
        if t.target.is_empty() {
            continue;
        }
        let all_ok = match t.kind {
            TopKind::Rename => rename_ok[ti],
            TopKind::File => {
                t.range.1 > t.range.0 && entry_state[t.range.0].load(Ordering::SeqCst) == ST_OK
            }
            TopKind::Dir => {
                (t.range.0..t.range.1).all(|i| entry_state[i].load(Ordering::SeqCst) == ST_OK)
            }
        };
        if all_ok && (!is_move || top_deleted[ti]) {
            items.push(TransferPair {
                from: t.src.clone(),
                to: t.target.clone(),
            });
        }
    }

    // 8) 计数同步 + 终态进度（rename 与并行条目均已并入原子计数）
    prog.done_files = done_files.load(Ordering::SeqCst);
    prog.done_bytes = done_bytes.load(Ordering::SeqCst);
    sink.progress(prog);
}

// ─────────────────────────────── 测试 ───────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::AtomicUsize;

    struct CountingSink(AtomicUsize);
    impl ProgressSink for CountingSink {
        fn progress(&mut self, _p: &JobProgress) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("xdir_par_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn write(p: &Path, size: usize, fill: u8) {
        std::fs::write(p, vec![fill; size]).unwrap();
    }

    fn find_top<'a>(plan: &'a ParallelPlan, src: &Path) -> &'a TopSrc {
        plan.tops
            .iter()
            .find(|t| t.src.eq_ignore_ascii_case(&src.to_string_lossy()))
            .unwrap()
    }

    #[test]
    fn plan_tree_and_loose_files() {
        let root = tmp("plan");
        let src = root.join("src");
        std::fs::create_dir_all(src.join("sub")).unwrap();
        std::fs::create_dir_all(src.join("empty")).unwrap();
        write(&src.join("a.txt"), 100, 1);
        write(&src.join("sub").join("b.dat"), 500, 2);
        write(&src.join("c.txt"), 300, 3);
        let d = root.join("d.txt");
        write(&d, 200, 4);
        let dest = root.join("dest");
        std::fs::create_dir_all(&dest).unwrap();

        let cancel = AtomicBool::new(false);
        let plan = plan_transfer(
            false,
            &[
                src.to_string_lossy().to_string(),
                d.to_string_lossy().to_string(),
            ],
            &dest.to_string_lossy(),
            Policy::Overwrite,
            false,
            &cancel,
        )
        .unwrap();
        // 4 个计划文件（含空目录 empty 不产文件条目）
        assert_eq!(plan.files.len(), 4);
        // 大→小排序：b(500) c(300) d(200) a(100)
        let sizes: Vec<u64> = plan.files.iter().map(|f| f.size).collect();
        let mut sorted = sizes.clone();
        sorted.sort_by(|x, y| y.cmp(x));
        assert_eq!(sizes, sorted);
        // 骨架含 dest/src、dest/src/sub、dest/src/empty
        assert!(plan.dirs.iter().any(|x| x.ends_with("dest\\src\\empty")));
        // 顶层：目录 + 散文件
        assert_eq!(find_top(&plan, &src).kind, TopKind::Dir);
        assert_eq!(find_top(&plan, &d).kind, TopKind::File);
        assert_eq!(plan.total_bytes, 1100);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_conflict_policies() {
        let root = tmp("conf");
        let src = root.join("src");
        std::fs::create_dir_all(&src).unwrap();
        write(&src.join("a.txt"), 10, 1);
        let dest = root.join("dest");
        std::fs::create_dir_all(dest.join("src")).unwrap();
        std::fs::write(dest.join("src").join("a.txt"), b"old").unwrap();

        let cancel = AtomicBool::new(false);
        let s = vec![src.to_string_lossy().to_string()];
        let d = dest.to_string_lossy().to_string();
        // Skip：冲突子项剔除
        let plan = plan_transfer(false, &s, &d, Policy::Skip, false, &cancel).unwrap();
        assert_eq!(plan.files.len(), 0);
        // Rename：旁名
        let plan = plan_transfer(false, &s, &d, Policy::Rename, false, &cancel).unwrap();
        assert_eq!(plan.files.len(), 1);
        assert!(plan.files[0].target.contains(" (2)"));
        // Overwrite + 覆盖安全网：回收标记
        let plan = plan_transfer(false, &s, &d, Policy::Overwrite, true, &cancel).unwrap();
        assert!(plan.files[0].trash_first);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_same_folder_copy_and_dir_keep_both() {
        // 顶层目录先过冲突解析（2026-12-27 修复，此前顶层目录不过解析）：
        // ① 同窗格粘贴目录副本 → 另起「foo - 副本」整目录，子项保持原名落入
        //    （旧实现把子项改名散落在 foo 自己内部）
        // ② Rename × 既有同名目录 → 另起「foo (2)」整目录（串行 resolve_conflict 同口径）
        // ③ 同窗格粘贴文件 ×2 → 各落「a - 副本.txt」「b - 副本.txt」，源即目标不被 no-op 吞掉
        use crate::jobs::CopyWord;
        let root = tmp("keepboth");
        let foo = root.join("foo");
        std::fs::create_dir_all(foo.join("sub")).unwrap();
        write(&foo.join("a.txt"), 10, 1);
        write(&foo.join("sub").join("b.txt"), 10, 2);
        write(&root.join("a.txt"), 10, 3);
        write(&root.join("b.txt"), 10, 4);
        let cancel = AtomicBool::new(false);
        let d = root.to_string_lossy().to_string();
        let copy_rename = Policy::CopyRename(CopyWord::Zh);

        let s = vec![foo.to_string_lossy().to_string()];
        let plan = plan_transfer(false, &s, &d, copy_rename, false, &cancel).unwrap();
        let base = root.join("foo - 副本").to_string_lossy().into_owned();
        assert_eq!(plan.files.len(), 2);
        assert!(
            plan.files.iter().all(|f| f.target.starts_with(&base)),
            "子项须整树落入 foo - 副本：{:?}",
            plan.files
                .iter()
                .map(|f| f.target.clone())
                .collect::<Vec<_>>()
        );
        assert!(find_top(&plan, &foo).target.ends_with("foo - 副本"));
        assert!(plan.dirs.iter().any(|x| x.ends_with("foo - 副本\\sub")));

        let dest = root.join("dest");
        std::fs::create_dir_all(dest.join("foo")).unwrap();
        let plan = plan_transfer(
            false,
            &s,
            &dest.to_string_lossy(),
            Policy::Rename,
            false,
            &cancel,
        )
        .unwrap();
        assert!(
            plan.files.iter().all(|f| f.target.contains("foo (2)\\")),
            "Rename 须另起 foo (2) 整目录：{:?}",
            plan.files
                .iter()
                .map(|f| f.target.clone())
                .collect::<Vec<_>>()
        );

        let s = vec![
            root.join("a.txt").to_string_lossy().to_string(),
            root.join("b.txt").to_string_lossy().to_string(),
        ];
        let plan = plan_transfer(false, &s, &d, copy_rename, false, &cancel).unwrap();
        let names: Vec<String> = plan
            .files
            .iter()
            .map(|f| {
                std::path::Path::new(&f.target)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(
            names,
            vec!["a - 副本.txt".to_string(), "b - 副本.txt".to_string()]
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_same_volume_move_is_rename() {
        let root = tmp("mv");
        let src = root.join("src");
        std::fs::create_dir_all(&src).unwrap();
        write(&src.join("a.txt"), 10, 1);
        let dest = root.join("dest");
        std::fs::create_dir_all(&dest).unwrap();
        let cancel = AtomicBool::new(false);
        let plan = plan_transfer(
            true,
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy(),
            Policy::Overwrite,
            false,
            &cancel,
        )
        .unwrap();
        assert_eq!(plan.tops[0].kind, TopKind::Rename);
        // 散文件同卷移动同为 rename
        let f = root.join("f.txt");
        write(&f, 5, 1);
        let plan = plan_transfer(
            true,
            &[f.to_string_lossy().to_string()],
            &dest.to_string_lossy(),
            Policy::Overwrite,
            false,
            &cancel,
        )
        .unwrap();
        assert_eq!(plan.tops[0].kind, TopKind::Rename);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn execute_copies_tree_and_counts() {
        let root = tmp("exec");
        let src = root.join("src");
        std::fs::create_dir_all(src.join("sub")).unwrap();
        write(&src.join("a.txt"), 100, 0xAA);
        write(&src.join("sub").join("b.dat"), 4096, 0xBB);
        std::fs::create_dir_all(src.join("empty")).unwrap();
        let d = root.join("d.txt");
        write(&d, 2048, 0xCC);
        let dest = root.join("dest");
        std::fs::create_dir_all(&dest).unwrap();

        let cancel = AtomicBool::new(false);
        let plan = plan_transfer(
            false,
            &[
                src.to_string_lossy().to_string(),
                d.to_string_lossy().to_string(),
            ],
            &dest.to_string_lossy(),
            Policy::Overwrite,
            false,
            &cancel,
        )
        .unwrap();
        let mut prog = JobProgress {
            job_id: 1,
            phase: "running",
            total_files: plan.files.len() as u64,
            done_files: 0,
            total_bytes: plan.total_bytes,
            done_bytes: 0,
            current_path: String::new(),
            note: None,
        };
        let mut sink = CountingSink(AtomicUsize::new(0));
        let mut failed = Vec::new();
        let mut items = Vec::new();
        execute_plan(
            plan,
            false,
            &cancel,
            None,
            4,
            &mut prog,
            &mut sink,
            &mut failed,
            &mut items,
        );
        assert!(failed.is_empty(), "无失败项：{failed:?}");
        // 内容逐字节一致 + 空目录保留
        assert_eq!(
            std::fs::read(dest.join("src").join("a.txt")).unwrap(),
            vec![0xAA; 100]
        );
        assert_eq!(
            std::fs::read(dest.join("src").join("sub").join("b.dat")).unwrap(),
            vec![0xBB; 4096]
        );
        assert!(dest.join("src").join("empty").is_dir());
        assert_eq!(std::fs::read(dest.join("d.txt")).unwrap(), vec![0xCC; 2048]);
        // 计数：done_files = 3，done_bytes = 6244；items = 2（整树一对 + 散文件一对）
        assert_eq!(prog.done_files, 3);
        assert_eq!(prog.done_bytes, 100 + 4096 + 2048);
        assert_eq!(items.len(), 2);
        // 心跳至少发过一次终态进度
        assert!(sink.0.load(Ordering::SeqCst) >= 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn execute_move_copies_and_deletes_source() {
        let root = tmp("execmv");
        let f1 = root.join("f1.txt");
        let f2 = root.join("f2.txt");
        write(&f1, 100, 0x11);
        write(&f2, 50, 0x22);
        let dest = root.join("dest");
        std::fs::create_dir_all(&dest).unwrap();
        let d = dest.to_string_lossy().to_string();

        // 手工构造跨卷移动形态的计划（同盘 plan_transfer 会判 Rename，
        // 无法走到 File+删源分支；单盘只能直接构造验证删源路径）
        let plan = ParallelPlan {
            tops: vec![
                TopSrc {
                    src: f1.to_string_lossy().to_string(),
                    target: join_name(&d, "f1.txt"),
                    kind: TopKind::File,
                    trash: false,
                    range: (0, 1),
                },
                TopSrc {
                    src: f2.to_string_lossy().to_string(),
                    target: join_name(&d, "f2.txt"),
                    kind: TopKind::File,
                    trash: false,
                    range: (1, 2),
                },
            ],
            files: vec![
                FileCopy {
                    src: f1.to_string_lossy().to_string(),
                    target: join_name(&d, "f1.txt"),
                    size: 100,
                    top: 0,
                    trash_first: false,
                },
                FileCopy {
                    src: f2.to_string_lossy().to_string(),
                    target: join_name(&d, "f2.txt"),
                    size: 50,
                    top: 1,
                    trash_first: false,
                },
            ],
            dirs: vec![d.clone()],
            skip_fails: vec![],
            total_files: 2,
            total_bytes: 150,
        };
        let mut prog = JobProgress {
            job_id: 2,
            phase: "running",
            total_files: 2,
            done_files: 0,
            total_bytes: 150,
            done_bytes: 0,
            current_path: String::new(),
            note: None,
        };
        let mut sink = CountingSink(AtomicUsize::new(0));
        let mut failed = Vec::new();
        let mut items = Vec::new();
        execute_plan(
            plan,
            true,
            &AtomicBool::new(false),
            None,
            4,
            &mut prog,
            &mut sink,
            &mut failed,
            &mut items,
        );
        assert!(failed.is_empty(), "无失败项：{failed:?}");
        assert!(!f1.exists() && !f2.exists(), "散文件源应被删除");
        assert_eq!(std::fs::read(dest.join("f1.txt")).unwrap(), vec![0x11; 100]);
        assert_eq!(std::fs::read(dest.join("f2.txt")).unwrap(), vec![0x22; 50]);
        assert_eq!(prog.done_files, 2);
        assert_eq!(prog.done_bytes, 150);
        assert_eq!(items.len(), 2);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn execute_cancelled_is_noop() {
        let root = tmp("cancel");
        let src = root.join("src");
        std::fs::create_dir_all(&src).unwrap();
        write(&src.join("a.txt"), 100, 1);
        write(&src.join("b.txt"), 100, 2);
        let dest = root.join("dest");
        let cancel = AtomicBool::new(true);
        let plan = plan_transfer(
            false,
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy(),
            Policy::Overwrite,
            false,
            &cancel,
        );
        assert!(plan.is_none(), "取消态规划应返回 None");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn gate_requires_two_files_and_ssd() {
        let root = tmp("gate");
        let src = root.join("src");
        std::fs::create_dir_all(&src).unwrap();
        write(&src.join("a.txt"), 10, 1);
        write(&src.join("b.txt"), 10, 2);
        let dest = root.join("dest");
        std::fs::create_dir_all(&dest).unwrap();
        let cancel = AtomicBool::new(false);
        let plan = plan_transfer(
            false,
            &[src.to_string_lossy().to_string()],
            &dest.to_string_lossy(),
            Policy::Overwrite,
            false,
            &cancel,
        )
        .unwrap();
        assert_eq!(plan.files.len(), 2);
        // gate 与 SSD 探测联动（探测结果依赖真机卷型，此处验证接线一致性）
        let d = dest.to_string_lossy().to_string();
        assert_eq!(gate_ok(&plan, &d), volume_is_ssd_of_path(&d));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// live 吞吐复测（`cargo test --release parallel -- --ignored --nocapture`）：
    /// 1000 × 1MiB 并行引擎（execute_plan, 8 线程）vs 串行逐个 std::fs::copy
    /// 同机对照——隔离并行化收益（两者文件级原语一致，均 <8MiB 走 fs::copy）
    #[test]
    #[ignore = "live：1 GiB 级写入"]
    fn live_bench_throughput() {
        let root = tmp("bench");
        let src = root.join("src");
        std::fs::create_dir_all(&src).unwrap();
        let body = vec![0x55u8; 1024 * 1024];
        for i in 0..1000 {
            std::fs::write(src.join(format!("m{:04}.bin", i)), &body).unwrap();
        }
        println!(
            "C: 卷 SSD 探测 = {}",
            volume_is_ssd_of_path(&src.to_string_lossy())
        );
        let n_files = 1000u64;

        // 串行基线（旧引擎逐文件路径同款原语）
        let dst1 = root.join("dest1");
        std::fs::create_dir_all(&dst1).unwrap();
        let t = Instant::now();
        for i in 0..1000 {
            std::fs::copy(
                to_extended(
                    src.join(format!("m{:04}.bin", i))
                        .to_string_lossy()
                        .as_ref(),
                ),
                to_extended(
                    dst1.join(format!("m{:04}.bin", i))
                        .to_string_lossy()
                        .as_ref(),
                ),
            )
            .unwrap();
        }
        let ms_serial = t.elapsed().as_secs_f64() * 1000.0;
        let _ = std::fs::remove_dir_all(&dst1);

        // 并行引擎（同一条 execute_plan 路径，线程数与生产一致）
        let dst2 = root.join("dest2");
        std::fs::create_dir_all(&dst2).unwrap();
        let cancel = AtomicBool::new(false);
        let plan = plan_transfer(
            false,
            &[src.to_string_lossy().to_string()],
            &dst2.to_string_lossy(),
            Policy::Overwrite,
            false,
            &cancel,
        )
        .unwrap();
        let mut prog = JobProgress {
            job_id: 9,
            phase: "running",
            total_files: n_files,
            done_files: 0,
            total_bytes: plan.total_bytes,
            done_bytes: 0,
            current_path: String::new(),
            note: None,
        };
        let mut sink = CountingSink(AtomicUsize::new(0));
        let mut failed = Vec::new();
        let mut items = Vec::new();
        let t = Instant::now();
        execute_plan(
            plan,
            false,
            &cancel,
            None,
            8,
            &mut prog,
            &mut sink,
            &mut failed,
            &mut items,
        );
        let ms_par = t.elapsed().as_secs_f64() * 1000.0;
        assert!(failed.is_empty());
        assert_eq!(prog.done_files, n_files);

        println!(
            "1000×1MiB：串行 {ms_serial:.0} ms（{:.0} MB/s）  并行 {ms_par:.0} ms（{:.0} MB/s）  {:#.1}×",
            1000.0 / ms_serial * 1000.0,
            1000.0 / ms_par * 1000.0,
            ms_serial / ms_par,
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
