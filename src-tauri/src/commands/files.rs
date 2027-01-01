//! 文件查询与单文件操作命令（§6.5）。

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;

use tauri::Manager;

use crate::AppState;
use crate::fs::entry::{FileEntry, name_exists_ci, path_exists};
use crate::fs::path::{
    file_name_of, is_valid_name, join_name, norm_key, parent_of, same_name_ci, to_extended,
};
use crate::fs::sort::{DirPage, SortDir, SortKey, SortSpec};

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
}

impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl From<io::Error> for AppError {
    fn from(e: io::Error) -> Self {
        let code = match e.kind() {
            io::ErrorKind::NotFound => "E_NOT_FOUND",
            io::ErrorKind::PermissionDenied => "E_PERM",
            io::ErrorKind::AlreadyExists => "E_EXISTS",
            io::ErrorKind::InvalidInput => "E_INVALID_NAME",
            _ => "E_IO",
        };
        AppError::new(code, e.to_string())
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // 参数表 = §6.5 IPC 契约，双端同步不宜拆
pub async fn list_dir(
    app: tauri::AppHandle,
    path: String,
    sort: Option<SortSpec>,
    ext_filter: Option<Vec<String>>,
    name_filter: Option<String>,
    show_hidden: bool,
    offset: usize,
    limit: usize,
    force: Option<bool>,
    /// 日期分组（2027-01-01）：true = 视图按日期桶为主键重排，分页附带与
    /// 条目对齐的 groups 桶号（前端只做桶号 → 本地化组头文案映射）。
    /// 缺省 false = 关闭（旧调用方零改动）
    group_dates: Option<bool>,
) -> Result<DirPage, AppError> {
    let sort = sort.unwrap_or(SortSpec {
        key: SortKey::Name,
        dir: SortDir::Asc,
    });
    let exts = ext_filter.filter(|v| !v.is_empty());
    let query = name_filter.filter(|s| !s.trim().is_empty());
    let group_dates = group_dates.unwrap_or(false);
    // 诊断日志（2026-12-29）：首页请求（offset 0）恒记 Info——缓存命中 /
    // 重扫耗时 / 云提供商判定耗时 / 属性存储补全直方图与失败数，是「分块
    // 卡顿」「刷新后云状态消失」两类反馈的判定依据；翻页请求记 Debug
    let log_path = path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let force = force.unwrap_or(false);
        let t0 = std::time::Instant::now();
        let cache_hit = !state
            .cache
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .needs_scan(&path, force);
        ensure_snapshot(&state, &path, force).inspect_err(|e| {
            crate::diag::warn(
                "list",
                format!("list_dir scan fail path={path} err={}", e.message),
            );
        })?;
        let scan_ms = t0.elapsed().as_millis();
        let mut cache = state.cache.lock().unwrap_or_else(|p| p.into_inner());
        // 全局置顶（2026-12-08）：小写归一路径清单自 AppState 缓存取（启动/
        // save_settings/import_config 三处随磁盘档刷新），排序在 Rust 端完成
        let pinned = state
            .pinned
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        let sort_ref = &sort;
        let pinned_ref = &pinned;
        let exts_ref = exts.as_deref();
        let query_ref = query.as_deref();
        // 视图记忆化（2026-12-16 大目录分页优化）：同 (排序, 过滤, 置顶, 隐藏
        // 位, 日期分组) 的翻页请求复用已排序索引，不再每页全量重排（10 万条
        // 目录深滚旧路径每页 ≈78 万次比较器调用 × 200 页）
        let vkey = crate::fs::cache::ViewKey::new(
            sort_ref,
            show_hidden,
            exts_ref,
            query_ref,
            pinned_ref,
            group_dates,
        );
        let mut page = cache.with_page(&path, vkey, |entries, view| match view {
            // 命中：切片即得（锁内回调保持纯函数铁律）
            Some(v) => (
                v.clone(),
                crate::fs::sort::page_from_view(entries, v, offset, limit),
            ),
            None => {
                let v = crate::fs::sort::build_view(
                    entries,
                    sort_ref,
                    pinned_ref,
                    exts_ref,
                    query_ref,
                    show_hidden,
                    group_dates,
                    time_now(),
                );
                let page = crate::fs::sort::page_from_view(entries, &v, offset, limit);
                (v, page)
            }
        });
        drop(cache);
        // 云/shell 富集移出全局缓存锁（2026-12-16 大目录性能修复）：旧路径在
        // 持有全局互斥期间逐条目 COM 查询（第三方 shell 扩展单查询可达数百
        // ms），期间所有窗格的列目录、watcher 失效、任务收尾失效全部排队——
        // 违反 fs/cache.rs「锁内回调必须纯」铁律，是 2026-11-01 锁外扫描修复
        // 的漏网之鱼。page 是私有克隆，锁外补全不影响快照
        // 云根目录内：shell 属性存储批量补全占位状态（本地可用等
        // 剥离视图不可见的状态，2026-12-10；坚果云文件夹两态判别同日
        // 四轮补；每页 ≤500 次 COM 级查询，spawn_blocking 内执行）；
        // 占位项逐条探测占用锁定（2026-12-11 十九轮，DELETE+全共享
        // CreateFileW 微秒级）。共享标记（2026-12-11「一劳永逸包」2a）
        // 不挑目录：任意分页的目录条目补 System.IsShared（Explorer 同款
        // 共享角标数据源）；TTL 缓存 + 显式刷新（force）绕过，翻页不再
        // 重复查询同批目录条目
        let shared = crate::fs::cloud::enrich_shared_marks(&mut page.entries, force);
        // 共享标记止损留痕（2026-12-30）：此前这段不计时，用户机 19–26s 的
        // list_dir 只能靠排除法反推；skip>0 = 属性存储在慢（OneDrive 忙碌 / 第三方
        // shell 扩展），列表以 ≤250ms 收口、共享角标暂缺
        if shared.skipped > 0 {
            crate::diag::warn(
                "list",
                format!(
                    "shared-marks budget hit n={} asked={} skip={} us={} path={path}",
                    shared.asked + shared.skipped,
                    shared.asked,
                    shared.skipped,
                    shared.us
                ),
            );
        }
        let shared_part = format!(
            " shared_us={} asked={} skip={}",
            shared.us, shared.asked, shared.skipped
        );
        let t_prov = std::time::Instant::now();
        // 判定含 cfapi 兜底（2026-12-30）：注册表/已发现清单全空才问 cldflt 驱动
        let probe = crate::commands::drives::cloud_provider_probe(&path);
        let prov_us = t_prov.elapsed().as_micros();
        let provider = probe.provider;
        // cfapi 新发现的同步根：前端 clouds 清单还没有它（cloudDir 门控为假）
        // → 通知重拉，状态列 / 云根入口随清单到位
        if probe.fresh {
            use tauri::Emitter;
            let _ = app.emit("drives-changed", ());
        }
        if prov_us >= 50_000 {
            // 云根判定 = 注册表账号枚举 + 坚果云 OS 同步根枚举（10s TTL，锁外）
            // + cfapi 兜底（首次发现含向上找根），慢即全部分页串行卡住的嫌疑点
            crate::diag::warn(
                "cloud",
                format!("slow cloud-root lookup {prov_us}us path={path}"),
            );
        }
        // provider 恒记（none 显式写出，2026-12-29 盲区补齐：此前判定为空时
        // 字段整个缺席，「前端 cloudDir=1 却 states 全 none」的 Rust 侧原因
        // 只能靠反推）；cfapi = 判定来源（skip 清单命中未问 / miss 不在同步根内 /
        // <provider>:<根> 兜底命中 / unknown(名) 未接入提供商 / err(码)）
        let mut cloud_part = format!(
            " provider={} prov_us={prov_us} cfapi={}",
            provider.unwrap_or("none"),
            probe.cfapi
        );
        if let Some(provider) = provider {
            let before = tally_cloud(&page.entries);
            // 两段分别计时（实机 2026-12-29：7 条 ~70ms 量级，须分清是属性
            // 存储查询还是占用探测在慢——二者的修法完全不同）
            let t_en = std::time::Instant::now();
            let st = crate::fs::cloud::enrich_cloud_states(provider, &mut page.entries);
            let en_us = t_en.elapsed().as_micros();
            let t_occ = std::time::Instant::now();
            crate::fs::cloud::enrich_occupied_locks(&mut page.entries);
            let occ_us = t_occ.elapsed().as_micros();
            cloud_part.push_str(&format!(
                " enrich_us={en_us} occ_us={occ_us} skip={} before=[{before}] after=[{}] ph=[{}] err={}",
                st.skipped,
                tally_cloud(&page.entries),
                st.hist(),
                st.err
            ));
            if st.err > 0 {
                crate::diag::warn(
                    "cloud",
                    format!(
                        "enrich errors n={} of {} path={path} first=\"{}\"",
                        st.err,
                        page.entries.len(),
                        st.first_err.unwrap_or_default()
                    ),
                );
            }
            if st.skipped > 0 {
                // 云态补全止损留痕：余下条目保留扫描期属性位启发式值
                crate::diag::warn(
                    "cloud",
                    format!(
                        "enrich budget hit skip={} of {} us={en_us} path={path}",
                        st.skipped,
                        page.entries.len()
                    ),
                );
            }
            crate::diag::debug("cloud", || {
                let none: Vec<&str> = page
                    .entries
                    .iter()
                    .filter(|e| e.attrs.cloud_state.is_none())
                    .take(5)
                    .map(|e| e.name.as_str())
                    .collect();
                format!("no-state sample path={path} names=[{}]", none.join(" | "))
            });
        } else {
            crate::diag::debug("cloud", || {
                format!(
                    "no-provider roots=[{}]",
                    crate::commands::drives::cloud_roots_summary()
                )
            });
        }
        let line = format!(
            "list_dir path={path} off={offset} n={} total={} cache={} scan_ms={scan_ms} ms={}{}{}",
            page.entries.len(),
            page.total,
            if cache_hit { "hit" } else { "miss" },
            t0.elapsed().as_millis(),
            cloud_part,
            shared_part
        );
        // 首页恒记 Info；云目录的翻页也记 Info（补全 / 占用探测逐页都在跑，
        // 「分块卡顿」主要发生在这里，默认级别必须可见）；非云目录翻页 Debug
        if offset == 0 || provider.is_some() {
            crate::diag::info("list", line);
        } else {
            crate::diag::debug("list", || line);
        }
        Ok(page)
    })
    .await
    .map_err(|e| {
        crate::diag::warn(
            "list",
            format!("list_dir thread fail path={log_path} err={e}"),
        );
        AppError::new("E_IO", format!("列目录线程失败：{e}"))
    })?
}

/// 日期分组的「现在」（2027-01-01）：本地时区优先，偏移不可得的罕见环境
/// 回落 UTC（桶界随本地日历日，此时退化为 UTC 日历日——可接受）
fn time_now() -> time::OffsetDateTime {
    time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc())
}

/// 分页条目云占位状态计数（诊断行内联）：`co:仅联机 lo:本地可用 pi:始终保留
/// none:无状态`——「刷新后云状态消失」= after 的 none 升高而 06/xx 未升
fn tally_cloud(entries: &[FileEntry]) -> String {
    let (mut co, mut lo, mut pi, mut none) = (0u32, 0u32, 0u32, 0u32);
    for e in entries {
        match e.attrs.cloud_state {
            Some(crate::fs::entry::CloudState::CloudOnly) => co += 1,
            Some(crate::fs::entry::CloudState::Local) => lo += 1,
            Some(crate::fs::entry::CloudState::Pinned) => pi += 1,
            None => none += 1,
        }
    }
    format!("co:{co} lo:{lo} pi:{pi} none:{none}")
}

#[cfg(test)]
mod diag_tests {
    use super::*;

    fn entry(state: Option<crate::fs::entry::CloudState>) -> FileEntry {
        FileEntry {
            name: "x".into(),
            path: "C:\\x".into(),
            is_dir: false,
            size: 0,
            mtime_ms: 0,
            ctime_ms: 0,
            attrs: crate::fs::entry::FileAttrs {
                hidden: false,
                system: false,
                readonly: false,
                cloud_state: state,
                occupied: None,
                shared: false,
            },
            py: None,
        }
    }

    /// 诊断行内联计数：四态各归其位（「刷新后云状态消失」的判定依据）
    #[test]
    fn tally_cloud_counts_four_buckets() {
        use crate::fs::entry::CloudState::*;
        let es = vec![
            entry(Some(CloudOnly)),
            entry(Some(CloudOnly)),
            entry(Some(Local)),
            entry(Some(Pinned)),
            entry(None),
            entry(None),
            entry(None),
        ];
        assert_eq!(tally_cloud(&es), "co:2 lo:1 pi:1 none:3");
        assert_eq!(tally_cloud(&[]), "co:0 lo:0 pi:0 none:0");
    }
}

/// 占用锁定批量复探（2026-12-11 二十三轮，用户问「占用锁定可以在检测到文件
/// 关闭之后主动刷新消失吗」）：关闭文件句柄不产生任何目录事件（watch 链路
/// 收不到，~$ 锁文件增删是 Office 特例），提供商 Pending 认领消失（上传
/// 完成）更是零本地事件——Explorer 的新鲜度来自提供商主动 SHChangeNotify，
/// x-dir 等价通道 = 前端对可见瞬态行 2s 轮询双通道保鲜：占用通道走本命令
/// 逐条复探（probe_occupied 单条微秒级），认领通道走 get_overlay_badges
/// 强制重问。spawn_blocking 与 list_dir enrich 同款（不占 tokio worker）
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OccupiedProbeReq {
    pub path: String,
    pub is_dir: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OccupiedProbeItem {
    pub path: String,
    pub occupied: Option<bool>,
}

#[tauri::command]
pub async fn probe_occupied(
    items: Vec<OccupiedProbeReq>,
) -> Result<Vec<OccupiedProbeItem>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        items
            .into_iter()
            .map(|it| OccupiedProbeItem {
                occupied: crate::fs::cloud::probe_occupied(&it.path, it.is_dir),
                path: it.path,
            })
            .collect()
    })
    .await
    .map_err(|e| AppError::new("E_IO", format!("占用复探线程失败：{e}")))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictInfo {
    pub source_name: String,
    pub existing_is_dir: bool,
    pub existing_size: u64,
}

/// 导航树：列出子目录名（自然排序；复用 list_dir 的目录缓存，无额外 IO）。
/// 与 list_dir 同款两阶段锁外扫描 + spawn_blocking（冷目录首扫不锁全局、
/// 不占主线程也不占 tokio worker）
/// 目录快照 ensure：缺快照或 force 时**锁外**扫描再回填。两阶段（2026-11-01
/// 审查修复）：整目录扫描不得在全局缓存锁内进行——冷/网络目录扫数秒期间所有
/// 窗格的列目录、watcher 失效、任务收尾失效全部排队等锁。list_dir 与
/// locate_in_dir 共用（调用方在 spawn_blocking 内执行，不占 tokio worker）
fn ensure_snapshot(
    state: &tauri::State<'_, AppState>,
    dir: &str,
    force_rescan: bool,
) -> Result<(), AppError> {
    let need = {
        let c = state.cache.lock().unwrap_or_else(|p| p.into_inner());
        c.needs_scan(dir, force_rescan)
    };
    if need {
        let entries = crate::fs::entry::scan_dir(dir)?;
        state
            .cache
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(dir, entries);
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocateHit {
    pub index: usize,
    pub total: usize,
}

/// 条目在分页视图中的序号（2026-12-27「大目录定位靠后条目丢选中」修复）：CLI
/// --select / Quicker reveal / 搜索定位落到未加载页时，前端据此滚到目标页再置选。
/// 排序 / 过滤 / 置顶 / 隐藏位与 list_dir 同 ViewKey（视图命中即零排序），序号
/// 就是 list_dir 的分页序号；条目不在视图（不存在 / 被过滤）= None
#[tauri::command]
#[allow(clippy::too_many_arguments)] // 参数表 = list_dir 同款 IPC 契约
pub async fn locate_in_dir(
    app: tauri::AppHandle,
    path: String,
    target: String,
    sort: Option<SortSpec>,
    ext_filter: Option<Vec<String>>,
    name_filter: Option<String>,
    show_hidden: bool,
    force: Option<bool>,
    /// 与 list_dir 的 group_dates 同值（同 ViewKey 才能命中同一视图，序号才
    /// 与前端展示一致，2027-01-01 日期分组）
    group_dates: Option<bool>,
) -> Result<Option<LocateHit>, AppError> {
    let sort = sort.unwrap_or(SortSpec {
        key: SortKey::Name,
        dir: SortDir::Asc,
    });
    let exts = ext_filter.filter(|v| !v.is_empty());
    let query = name_filter.filter(|s| !s.trim().is_empty());
    let group_dates = group_dates.unwrap_or(false);
    let name = file_name_of(&target).to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        ensure_snapshot(&state, &path, force.unwrap_or(false))?;
        let pinned = state
            .pinned
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        let vkey = crate::fs::cache::ViewKey::new(
            &sort,
            show_hidden,
            exts.as_deref(),
            query.as_deref(),
            &pinned,
            group_dates,
        );
        let mut cache = state.cache.lock().unwrap_or_else(|p| p.into_inner());
        let locate = |entries: &[FileEntry], v: &crate::fs::sort::DirView| {
            crate::fs::sort::view_index_of(entries, v, &name).map(|index| LocateHit {
                index,
                total: v.order.len(),
            })
        };
        Ok(cache.with_page(&path, vkey, |entries, view| match view {
            Some(v) => (v.clone(), locate(entries, v)),
            None => {
                let v = crate::fs::sort::build_view(
                    entries,
                    &sort,
                    &pinned,
                    exts.as_deref(),
                    query.as_deref(),
                    show_hidden,
                    group_dates,
                    time_now(),
                );
                let hit = locate(entries, &v);
                (v, hit)
            }
        }))
    })
    .await
    .map_err(|e| AppError::new("E_IO", format!("定位序号线程失败：{e}")))?
}

#[tauri::command]
pub async fn list_dirs(
    app: tauri::AppHandle,
    path: String,
    show_hidden: Option<bool>,
) -> Result<Vec<String>, AppError> {
    let show_hidden = show_hidden.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let need = {
            let c = state.cache.lock().unwrap_or_else(|p| p.into_inner());
            c.needs_scan(&path, false)
        };
        if need {
            let entries = crate::fs::entry::scan_dir(&path)?;
            state
                .cache
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .insert(&path, entries);
        }
        let mut cache = state.cache.lock().unwrap_or_else(|p| p.into_inner());
        Ok(cache.with_entries(&path, |entries| {
            crate::fs::sort::dir_names(entries, show_hidden)
        }))
    })
    .await
    .map_err(|e| AppError::new("E_IO", format!("列目录线程失败：{e}")))?
}

/// 粘贴/拖放前的冲突预检（§6.7）。大小写折叠判定（§6.11）：
/// 一次读目录建立折叠名索引，同时覆盖 NTFS 与大小写敏感卷（Dev Drive 等）。
/// spawn_blocking：粘贴目标可能是上万条的目录，整目录枚举不能占住
/// tokio worker（2026-11-01：旧注释自称 async 不占主线程，但 async 命令
/// 直接在 runtime worker 上做阻塞 IO 同样拖慢全部并发 IPC）
#[tauri::command]
pub async fn check_conflicts(
    sources: Vec<String>,
    dest_dir: String,
) -> Result<Vec<ConflictInfo>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut existing: HashMap<String, (bool, u64)> = HashMap::new();
        if let Ok(rd) = fs::read_dir(to_extended(&dest_dir)) {
            for entry in rd.flatten() {
                let Ok(meta) = entry.metadata() else { continue };
                let name = entry.file_name().to_string_lossy().to_uppercase();
                existing.insert(
                    name,
                    (meta.is_dir(), if meta.is_dir() { 0 } else { meta.len() }),
                );
            }
        }
        Ok(sources
            .iter()
            .filter_map(|s| {
                let name = file_name_of(s);
                existing
                    .get(&name.to_uppercase())
                    .map(|(is_dir, size)| ConflictInfo {
                        source_name: name,
                        existing_is_dir: *is_dir,
                        existing_size: *size,
                    })
            })
            .collect())
    })
    .await
    .map_err(|e| AppError::new("E_IO", format!("冲突预检线程失败：{e}")))?
}

/// 批量重命名「添加文件」（2026-11-08）：原生多选对话框回传的路径批量转
/// FileEntry（可跨目录）。逐路径独立读取、失败路径跳过（可能已被移动/删除）；
/// spawn_blocking：选择集可能上百，阻塞 IO 不占 tokio worker
#[tauri::command]
pub async fn stat_paths(paths: Vec<String>) -> Result<Vec<FileEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(paths
            .iter()
            .filter_map(|p| crate::fs::entry::path_to_entry(p))
            .collect())
    })
    .await
    .map_err(|e| AppError::new("E_IO", format!("读取文件信息线程失败：{e}")))?
}

/// 云占位项 pin 批量回执（serde camelCase，ipc.ts 手工镜像）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudPinOutcome {
    pub pinned: bool,
    pub ok: usize,
    pub failed: Vec<String>,
}

/// 云占位项 pin 状态批量设置（2026-12-10 用户需求「右键文件进行离线保存
/// 或者释放空间」）：`pinned = true` 离线保存（PINNED，客户端立即开始下载
/// 并常驻本地）、`false` 释放空间（UNPINNED，内容回收云端留占位）。走 cfapi
/// `CfSetPinState`（OneDrive/坚果云云桥等 Cloud Files 提供商通用）；目录项
/// 递归整树（Explorer 对文件夹的语义）。逐路径独立执行，失败路径回执不中断；
/// spawn_blocking：COM/句柄级操作不占 tokio worker
#[tauri::command]
pub async fn cloud_set_pin(paths: Vec<String>, pinned: bool) -> Result<CloudPinOutcome, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut ok = 0usize;
        let mut failed: Vec<String> = Vec::new();
        for p in &paths {
            // 目录项递归整树（Explorer 对文件夹的 pin 语义）；用 path_to_entry
            // 的完整属性视角判定目录身份（std is_dir 对 reparse 目录恒 false）
            let is_dir = crate::fs::entry::path_to_entry(p)
                .map(|e| e.is_dir)
                .unwrap_or(false);
            match crate::fs::cloud::set_pin_state(p, pinned, is_dir) {
                Ok(()) => ok += 1,
                Err(e) => failed.push(format!("{}：{}", crate::fs::path::file_name_of(p), e)),
            }
        }
        Ok(CloudPinOutcome { pinned, ok, failed })
    })
    .await
    .map_err(|e| AppError::new("E_IO", format!("云占位状态设置线程失败：{e}")))?
}

/// 解析 .lnk 快捷方式的**目录**目标（2026-12-10 用户反馈「坚果云中的自选
/// 同步文件夹快捷方式点击之后要能进入对应的文件夹，而不是调用资源管理器
/// 来打开这个文件夹」）：坚果云云桥根内客户端为每个自选同步文件夹生成
/// tc key.lnk（目标 = 磁盘真实目录），双击应在应用内导航。IShellLinkW +
/// IPersistFile（COM，Explorer 同源解析）。仅目录目标返回 Some（路径）；
/// 非 .lnk / 目标是文件 / 目标不存在 / 解析失败 = None（前端回落默认程序
/// 打开，行为与旧版一致）。spawn_blocking：COM 调用不占 tokio worker
#[tauri::command]
pub async fn lnk_target(path: String) -> Result<Option<String>, AppError> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || Ok(lnk_target_dir(&path)))
            .await
            .map_err(|e| AppError::new("E_IO", format!("快捷方式解析线程失败：{e}")))?
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Ok(None)
    }
}

#[cfg(windows)]
fn lnk_target_dir(path: &str) -> Option<String> {
    use windows::Win32::Storage::FileSystem::WIN32_FIND_DATAW;
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, CoCreateInstance, IPersistFile, STGM_READ,
    };
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
    use windows::core::{Interface, PCWSTR};

    let lower = path.to_lowercase();
    if !lower.ends_with(".lnk") {
        return None;
    }
    crate::fs::cloud::com_mta();
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        let pf: IPersistFile = link.cast().ok()?;
        let w = pw16(path);
        pf.Load(PCWSTR::from_raw(w.as_ptr()), STGM_READ).ok()?;
        let mut buf = [0u16; 1024]; // 长路径兜底（GetPath 按缓冲截断）
        let mut find = WIN32_FIND_DATAW::default();
        link.GetPath(&mut buf, &mut find, 0).ok()?;
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        if len == 0 {
            return None;
        }
        let target = String::from_utf16_lossy(&buf[..len]);
        if target.is_empty() {
            return None;
        }
        // 目录目标且在盘（死链/网络目标回落默认程序打开）；非目录 = None
        // 走旧行为（openItem 经 ShellExecute 由系统处置，lnk 指文件/程序照旧）。
        // 目标目录带 reparse 位（云桥自选根实测 0x80430）时 std is_dir 恒 false
        // ——目录身份走 path_to_entry 的 FindData 完整属性视角（cloud_set_pin 同款）
        let is_dir = crate::fs::entry::path_to_entry(&target)
            .map(|e| e.is_dir)
            .unwrap_or(false);
        if is_dir { Some(target) } else { None }
    }
}

fn pw16(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 共享冲突短退避重试的 rename（2026-12-12 用户报告「打开 x-dir 时系统认为
/// xdir 进程占用文件/文件夹，重命名失败」）：x-dir 浏览瞬间的分页 enrich
/// 通道（overlay 挨个问/缩略图/云占位状态等，含**进程内第三方 shell 扩展**，
/// 个别处理器查询本地库/联网耗时数百 ms）正握着条目时重命名恰好落进查询
/// 窗口，即撞 ERROR_SHARING_VIOLATION(32)/ERROR_LOCK_VIOLATION(33)——占用
/// 者显示为 xdir.exe（扩展 DLL 在本进程内）。真机探针
/// （fs/occupancy_probe.rs，#[ignore]）证实 x-dir 自身句柄面全部全共享即释
/// 放（notify watch 句柄亦 FILE_SHARE_DELETE 全共享，被监控文件夹可改名），
/// 残余冲突均为瞬时窗口。短退避重试（0/300/600ms）吸收之；权限类拒绝（5）
/// 不重试。重试耗尽仍 32/33 = 附「被占用」提示（真锁死文件如 Excel 打开中，
/// Explorer 同款立即失败，多花 ≤0.9s）
fn rename_with_retry(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    const DELAYS_MS: [u64; 3] = [0, 300, 600];
    let mut last = None;
    for delay in DELAYS_MS {
        if delay > 0 {
            std::thread::sleep(std::time::Duration::from_millis(delay));
        }
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if matches!(e.raw_os_error(), Some(32) | Some(33)) => last = Some(e),
            Err(e) => return Err(e),
        }
    }
    Err(last.expect("共享冲突重试耗尽必有 last"))
}

/// 单项改名共享体：校验/冲突语义见 rename_item；成功返回落点全路径。
/// `ix` = 批量改名时的目录名索引（None = 单项现查目录，语义同旧路径）
fn rename_one(
    path: &str,
    new_name: &str,
    mut ix: Option<&mut DirNameIndex>,
) -> Result<String, String> {
    if !is_valid_name(new_name) {
        return Err(format!("非法文件名：{new_name}"));
    }
    let Some(parent) = parent_of(path) else {
        return Err("路径缺少父目录".into());
    };
    // 仅改大小写的重命名合法；折叠后与"其他"条目同名才冲突（§6.11）
    if !same_name_ci(new_name, &file_name_of(path)) {
        let exists = match &mut ix {
            Some(index) => index.exists(&parent, new_name),
            None => name_exists_ci(&parent, new_name),
        };
        if exists {
            return Err(format!("已存在同名项：{new_name}"));
        }
    }
    let target = join_name(&parent, new_name);
    rename_with_retry(
        std::path::Path::new(&to_extended(path)),
        std::path::Path::new(&to_extended(&target)),
    )
    .map_err(|e| {
        let name = file_name_of(path);
        if matches!(e.raw_os_error(), Some(32) | Some(33)) {
            format!("{name}：{e}（文件可能正被占用，请稍后重试）")
        } else {
            format!("{name}：{e}")
        }
    })?;
    if let Some(index) = &mut ix {
        index.apply(&parent, &file_name_of(path), new_name);
    }
    Ok(target)
}

/// 批量改名目录名索引（2026-12-16 大批量优化）：旧路径逐项 `name_exists_ci`
/// = 每项一次整目录枚举（1 万项 × 万级目录 = 1 万次枚举、亿级字符比较）。
/// 按目录懒建一次大写折叠名集合，改名成功后同步更新（源名移除、目标名加
/// 入），同批冲突照旧逐项精确判出；目录不可读时回落 `path_exists` 直接探测
/// （NTFS 默认大小写不敏感可隐式命中，与 name_exists_ci 同口径）
#[derive(Default)]
struct DirNameIndex {
    dirs: HashMap<String, Option<std::collections::HashSet<String>>>,
}

impl DirNameIndex {
    fn exists(&mut self, dir: &str, name: &str) -> bool {
        let set = self
            .dirs
            .entry(dir.to_lowercase())
            .or_insert_with(|| {
                std::fs::read_dir(to_extended(dir)).ok().map(|rd| {
                    rd.flatten()
                        .map(|e| e.file_name().to_string_lossy().into_owned().to_uppercase())
                        .collect::<std::collections::HashSet<String>>()
                })
            })
            .as_ref();
        match set {
            Some(names) => names.contains(&name.to_uppercase()),
            None => path_exists(&join_name(dir, name)), // 不可读回落直接探测
        }
    }

    /// 改名成功后同步索引（批量内「a→x」成功后「c→x」仍会判冲突，与串行
    /// 现查磁盘语义一致——Windows std rename 对已存在目标会覆盖，此处拦截）
    fn apply(&mut self, dir: &str, old: &str, new: &str) {
        let key = dir.to_lowercase();
        if let Some(Some(set)) = self.dirs.get_mut(&key) {
            set.remove(&old.to_uppercase());
            set.insert(new.to_uppercase());
        }
    }
}

#[tauri::command]
pub fn rename_item(path: String, new_name: String) -> Result<(), AppError> {
    rename_one(&path, &new_name, None)
        .map(|_| ())
        .map_err(|e| AppError::new("E_INVALID_NAME", e))
}

/// 批量改名回执单行（camelCase 下发前端；ok=false 时 message 给原因）
#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenameOutcome {
    pub from: String,
    pub name: String,
    pub ok: bool,
    /// 成功 = 实际落点全路径（撤销栈构造用）；失败 = 空
    pub to: String,
    pub message: String,
}

/// 批量改名输入对（批量重命名对话框的执行清单）
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePair {
    pub path: String,
    pub new_name: String,
}

/// 批量重命名（批量重命名对话框执行清单）：一次 IPC 逐项顺序执行，单项
/// 失败不中断整批——替代前端逐条 rename_item 串行往返（上千项时每次
/// invoke 往返 ~1ms 级累积可观，2026-11-09 现有功能增强）。校验/冲突语义
/// 与 rename_item 完全一致
#[tauri::command]
pub fn rename_items(items: Vec<RenamePair>) -> Result<Vec<RenameOutcome>, AppError> {
    if items.len() > 10000 {
        return Err(AppError::new("E_INVALID_NAME", "单次上限 10000 项"));
    }
    // 批量走目录名索引（2026-12-16）：同目录 1 万项从 1 万次整目录枚举收敛
    // 为 1 次建索引 + 每次成功改名 O(1) 更新
    let mut index = DirNameIndex::default();
    Ok(items
        .iter()
        .map(|it| {
            let name = file_name_of(&it.path);
            match rename_one(&it.path, &it.new_name, Some(&mut index)) {
                Ok(to) => RenameOutcome {
                    from: it.path.clone(),
                    name,
                    ok: true,
                    to,
                    message: String::new(),
                },
                Err(message) => RenameOutcome {
                    from: it.path.clone(),
                    name,
                    ok: false,
                    to: String::new(),
                    message,
                },
            }
        })
        .collect())
}

#[tauri::command]
pub fn create_dir(parent_dir: String, name: String) -> Result<String, AppError> {
    if !is_valid_name(&name) {
        return Err(AppError::new(
            "E_INVALID_NAME",
            format!("非法文件夹名：{name}"),
        ));
    }
    let p = join_name(&parent_dir, &name);
    fs::create_dir(to_extended(&p))?;
    Ok(p)
}

#[tauri::command]
pub fn create_file(parent_dir: String, name: String) -> Result<String, AppError> {
    if !is_valid_name(&name) {
        return Err(AppError::new(
            "E_INVALID_NAME",
            format!("非法文件名：{name}"),
        ));
    }
    let p = join_name(&parent_dir, &name);
    // 重名拒绝（大小写不敏感，与 create_dir 冲突语义一致）：File::create 对
    // 已存在文件是截断为 0 字节、办公模板是整体覆盖——静默清空用户旧文件
    // 属数据丢失，Explorer 对话框新建同场景也是报错而非覆盖
    if name_exists_ci(&parent_dir, &name) {
        return Err(AppError::new("E_EXISTS", format!("同名文件已存在：{p}")));
    }
    // 办公格式带最小合法模板落盘（方案 A，2026-11-05 定案）：0 字节的
    // docx/xlsx/pptx 不是合法 OOXML（ZIP 容器缺 [Content_Types].xml 等部件），
    // Office/WPS 打开报损坏，rtf 须带规范头；txt/md/csv/py 等纯文本空文件
    // 本就合法，维持 0 字节（2026-11-12 新建格式扩充）
    if let Some(bytes) = office_template(&name) {
        fs::write(to_extended(&p), bytes)?;
    } else {
        fs::File::create(to_extended(&p))?;
    }
    Ok(p)
}

// ── 新建办公文档模板（最小合法 OOXML；与资源管理器 ShellNew 模板产物同级）──

/// zip 容器打包（[Content_Types].xml 等部件按序写入，Deflated 压缩）
fn zip_parts(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut cur = std::io::Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut cur);
        let opt = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, body) in parts {
            w.start_file(*name, opt).expect("模板部件写入");
            use std::io::Write;
            w.write_all(body.as_bytes()).expect("模板部件内容");
        }
        w.finish().expect("模板 zip 收尾");
    }
    cur.into_inner()
}

/// 扩展名 → 最小合法模板字节（docx/pptx = zip 打包部件；xlsx = rust_xlsxwriter
/// 空工作簿——项目唯一宽松协议 xlsx 写库，天然合法；rtf = 规范最小文档）；
/// 其余扩展名 None（0 字节）。OnceLock 惰性构建一次复用
fn office_template(name: &str) -> Option<&'static [u8]> {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
    match ext.as_deref() {
        Some("docx") => {
            static T: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
            Some(T.get_or_init(|| {
                zip_parts(&[
                    (
                        "[Content_Types].xml",
                        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#,
                    ),
                    (
                        "_rels/.rels",
                        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
                    ),
                    (
                        "word/document.xml",
                        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>"#,
                    ),
                ])
            }))
        }
        Some("xlsx") => {
            static T: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
            Some(T.get_or_init(|| {
                let mut wb = rust_xlsxwriter::Workbook::new();
                wb.add_worksheet();
                wb.save_to_buffer().expect("模板 xlsx 序列化")
            }))
        }
        Some("pptx") => {
            static T: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
            Some(T.get_or_init(|| {
                // 最小演示文稿：presentation → slideMaster + theme + slide；
                // master → layout + theme；slide → layout（PowerPoint 严格校验
                // 引用链，缺任一环会弹修复框——部件齐备才干净打开）
                const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
                const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
                const P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
                const SP_TREE: &str = r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>"#;
                let theme = format!(
                    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="{A}" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"#
                );
                let slide = format!(
                    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}"><p:cSld><p:spTree>{SP_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#
                );
                let layout = format!(
                    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>{SP_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#
                );
                let master = format!(
                    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}"><p:cSld><p:spTree>{SP_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>"#
                );
                let presentation = format!(
                    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"#
                );
                // 关系部件：pairs = (关系类型, 目标)，Id 按序 rId1…rIdN
                let rels = |pairs: &[(&str, String)]| {
                    let built: String = pairs
                        .iter()
                        .enumerate()
                        .map(|(i, (ty, target))| {
                            format!(r#"<Relationship Id="rId{}" Type="{}" Target="{}"/>"#, i + 1, ty, target)
                        })
                        .collect();
                    format!(
                        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{built}</Relationships>"#
                    )
                };
                let rel_ty = |leaf: &str| format!("{R}/{leaf}");
                zip_parts(&[
                    (
                        "[Content_Types].xml",
                        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>"#,
                    ),
                    (
                        "_rels/.rels",
                        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>"#,
                    ),
                    (
                        "ppt/presentation.xml",
                        &presentation,
                    ),
                    (
                        "ppt/_rels/presentation.xml.rels",
                        &rels(&[
                            (&rel_ty("slideMaster"), "slideMasters/slideMaster1.xml".into()),
                            (&rel_ty("slide"), "slides/slide1.xml".into()),
                            (&rel_ty("theme"), "theme/theme1.xml".into()),
                        ]),
                    ),
                    ("ppt/slideMasters/slideMaster1.xml", &master),
                    (
                        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
                        &rels(&[
                            (&rel_ty("slideLayout"), "../slideLayouts/slideLayout1.xml".into()),
                            (&rel_ty("theme"), "../theme/theme1.xml".into()),
                        ]),
                    ),
                    ("ppt/slideLayouts/slideLayout1.xml", &layout),
                    (
                        "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
                        &rels(&[(&rel_ty("slideMaster"), "../slideMasters/slideMaster1.xml".into())]),
                    ),
                    ("ppt/slides/slide1.xml", &slide),
                    (
                        "ppt/slides/_rels/slide1.xml.rels",
                        &rels(&[(&rel_ty("slideLayout"), "../slideLayouts/slideLayout1.xml".into())]),
                    ),
                    ("ppt/theme/theme1.xml", &theme),
                ])
            }))
        }
        Some("rtf") => {
            // 最小合法 RTF（RTF 规范 1.x 范式）：写字板/Word/WPS 干净打开；
            // 后续中文内容由编辑器运行时字体回退兜底，模板无需带字体表
            Some(b"{\\rtf1\\ansi}".as_slice())
        }
        _ => None,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDirFail {
    pub name: String,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDirsResult {
    /// 实际创建路径（与磁盘重名时自动 "(2)" 递增，可能异于请求名）
    pub created: Vec<String>,
    pub failed: Vec<CreateDirFail>,
}

/// 批量新建文件夹：逐个创建。与磁盘已有项重名自动 (2)（与冲突"保留两者"
/// 同一套 available_name）；名单内重名（大小写不敏感）与非法名逐条报错不中断。
/// 轻量命令不入任务引擎；上限 500。spawn_blocking：available_name 逐项
/// 探测磁盘，网络父目录下数百次探测可拖到秒级（2026-11-01 移出主线程）
#[tauri::command]
pub async fn create_dirs(
    parent_dir: String,
    names: Vec<String>,
) -> Result<CreateDirsResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || create_dirs_blocking(parent_dir, names))
        .await
        .map_err(|e| AppError::new("E_IO", format!("批量创建线程失败：{e}")))?
}

fn create_dirs_blocking(
    parent_dir: String,
    names: Vec<String>,
) -> Result<CreateDirsResult, AppError> {
    if names.is_empty() {
        return Err(AppError::new("E_INVALID_NAME", "名单为空"));
    }
    if names.len() > 500 {
        return Err(AppError::new("E_INVALID_NAME", "一次最多创建 500 个文件夹"));
    }
    if !path_exists(&parent_dir) {
        return Err(AppError::new(
            "E_NOT_FOUND",
            format!("目录不存在：{parent_dir}"),
        ));
    }
    let mut res = CreateDirsResult {
        created: vec![],
        failed: vec![],
    };
    let mut seen = std::collections::HashSet::new();
    for req in &names {
        let name = req.trim();
        if !is_valid_name(name) {
            res.failed.push(CreateDirFail {
                name: req.clone(),
                message: "名称含非法字符或为 Windows 保留名".into(),
            });
            continue;
        }
        if !seen.insert(norm_key(name)) {
            res.failed.push(CreateDirFail {
                name: name.to_string(),
                message: "名单内重名".into(),
            });
            continue;
        }
        let target = crate::jobs::pick::available_name(&join_name(&parent_dir, name));
        match fs::create_dir(to_extended(&target)) {
            Ok(()) => res.created.push(target),
            Err(e) => res.failed.push(CreateDirFail {
                name: name.to_string(),
                message: e.to_string(),
            }),
        }
    }
    Ok(res)
}

#[tauri::command]
pub fn open_item(path: String) -> Result<(), AppError> {
    if !path_exists(&path) {
        return Err(AppError::new("E_NOT_FOUND", path));
    }
    tauri_plugin_opener::open_path(Path::new(&path), None::<&str>)
        .map_err(|e| AppError::new("E_UNSUPPORTED", e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    static SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    fn tempdir() -> String {
        // 时间戳分量防 PID 复用撞名：Windows PID 快速回收，跨 cargo test 调用
        // 复用同 PID 时旧目录未清理会让去重断言全部错位（2026-11-14 发布门禁实测）
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let d = std::env::temp_dir().join(format!(
            "xdir-files-{}-{}-{}",
            std::process::id(),
            ts,
            SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        ));
        std::fs::create_dir_all(&d).unwrap();
        d.to_string_lossy().into_owned()
    }

    #[test]
    fn rename_items_batch_continues_on_failure() {
        let dir = tempdir();
        std::fs::write(join_name(&dir, "a.txt"), b"1").unwrap();
        std::fs::write(join_name(&dir, "b.txt"), b"2").unwrap();
        std::fs::write(join_name(&dir, "c.txt"), b"3").unwrap();
        std::fs::write(join_name(&dir, "占用.txt"), b"4").unwrap();
        let items = vec![
            RenamePair {
                path: join_name(&dir, "a.txt"),
                new_name: "甲.txt".into(),
            },
            // 非法名（Windows 保留名）→ 该项失败
            RenamePair {
                path: join_name(&dir, "b.txt"),
                new_name: "con".into(),
            },
            // 与 a 改名后的「甲.txt」同名 → 该项失败（先做的不算冲突，冲突按当时磁盘实况）
            RenamePair {
                path: join_name(&dir, "c.txt"),
                new_name: "甲.txt".into(),
            },
            // 仅大小写改名合法（同源名折叠）
            RenamePair {
                path: join_name(&dir, "占用.txt"),
                new_name: "大写.TXT".into(),
            },
        ];
        let out = rename_items(items).unwrap();
        assert_eq!(out.len(), 4);
        assert!(out[0].ok);
        assert_eq!(out[0].to, join_name(&dir, "甲.txt"));
        assert!(!out[1].ok);
        assert!(out[1].message.contains("非法文件名"));
        assert!(!out[2].ok);
        assert!(out[2].message.contains("已存在同名项"));
        assert!(out[3].ok, "case-only rename must pass: {:?}", out[3]);
        // 磁盘实况与回执一致
        assert!(path_exists(&join_name(&dir, "甲.txt")));
        assert!(path_exists(&join_name(&dir, "大写.TXT")));
        assert!(path_exists(&join_name(&dir, "b.txt"))); // 失败项原地保留
        assert!(path_exists(&join_name(&dir, "c.txt")));
        // 回执 to 可直接构造撤销路径对
        assert_eq!(out[0].from, join_name(&dir, "a.txt"));
    }

    #[test]
    fn rename_item_reports_conflict() {
        let dir = tempdir();
        std::fs::write(join_name(&dir, "a.txt"), b"1").unwrap();
        std::fs::write(join_name(&dir, "b.txt"), b"2").unwrap();
        let err = rename_one(&join_name(&dir, "a.txt"), "b.txt", None).unwrap_err();
        assert!(err.contains("已存在同名项"));
    }

    #[test]
    fn create_dirs_dedups_and_sideloads_existing() {
        let dir = tempdir();
        std::fs::create_dir_all(join_name(&dir, "已有")).unwrap();
        let r = create_dirs_blocking(
            dir.clone(),
            vec![
                "甲".into(),
                "乙".into(),
                "已有".into(), // 与磁盘重名 → 已有 (2)
                "甲".into(),   // 名单内重名（大小写不敏感语义）→ 报错不中断
                "ab".into(),
                "AB".into(),  // 名单内大小写冲突
                "con".into(), // Windows 保留名 → 报错不中断
            ],
        )
        .unwrap();
        assert_eq!(
            r.created,
            vec![
                join_name(&dir, "甲"),
                join_name(&dir, "乙"),
                join_name(&dir, "已有 (2)"),
                join_name(&dir, "ab"),
            ]
        );
        assert_eq!(r.failed.len(), 3);
        assert_eq!(r.failed[0].name, "甲");
        assert_eq!(r.failed[0].message, "名单内重名");
        assert_eq!(r.failed[1].name, "AB");
        assert_eq!(r.failed[2].name, "con");
        // 磁盘实况与回执一致
        assert!(path_exists(&join_name(&dir, "已有 (2)")));
        assert!(!path_exists(&join_name(&dir, "con")));
    }

    #[test]
    fn create_dirs_rejects_empty_and_missing_parent() {
        let dir = tempdir();
        assert!(create_dirs_blocking(dir.clone(), vec![]).is_err());
        assert!(create_dirs_blocking(join_name(&dir, "不存在"), vec!["a".into()]).is_err());
    }

    /// COM 建 .lnk（IShellLinkW.SetPath + IPersistFile.Save）供解析测试
    #[cfg(windows)]
    fn make_lnk(lnk_path: &str, target: &str) -> bool {
        use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, IPersistFile};
        use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
        use windows::core::{Interface, PCWSTR};
        crate::fs::cloud::com_mta();
        unsafe {
            let Ok(link): Result<IShellLinkW, _> =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
            else {
                return false;
            };
            if link.SetPath(&windows::core::HSTRING::from(target)).is_err() {
                return false;
            }
            let Ok(pf) = link.cast::<IPersistFile>() else {
                return false;
            };
            let w = pw16(lnk_path);
            pf.Save(PCWSTR::from_raw(w.as_ptr()), true).is_ok()
        }
    }

    #[test]
    #[cfg(windows)]
    fn lnk_target_resolves_directory_and_rejects_file() {
        // 往返：目录目标 .lnk → Some(目标路径)（坚果云自选同步文件夹快捷方式
        // 真机形态，目标常带 reparse 位，std is_dir 不可判）；文件目标 → None
        // （前端回落默认程序打开）；非 .lnk / 不存在 → None
        let dir = tempdir();
        let sub = join_name(&dir, "目标目录");
        std::fs::create_dir(&sub).unwrap();
        let file = join_name(&dir, "f.txt");
        std::fs::write(&file, b"x").unwrap();

        let dir_lnk = join_name(&dir, "目录.lnk");
        let file_lnk = join_name(&dir, "文件.lnk");
        assert!(make_lnk(&dir_lnk, &sub), "建目录 lnk 失败");
        assert!(make_lnk(&file_lnk, &file), "建文件 lnk 失败");

        assert_eq!(lnk_target_dir(&dir_lnk).as_deref(), Some(sub.as_str()));
        assert_eq!(lnk_target_dir(&file_lnk), None);
        assert_eq!(lnk_target_dir(&join_name(&dir, "备注.txt")), None);
        assert_eq!(lnk_target_dir(&join_name(&dir, "不存在.lnk")), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(test)]
mod office_template_tests {
    use super::*;
    use calamine::Reader;

    /// 解 zip 部件名清单（校验容器可读 + 关键部件在列）
    fn zip_names(bytes: &[u8]) -> Vec<String> {
        let cursor = std::io::Cursor::new(bytes.to_vec());
        let mut z = zip::ZipArchive::new(cursor).expect("zip 可读");
        (0..z.len())
            .map(|i| z.by_index(i).unwrap().name().to_string())
            .collect()
    }

    #[test]
    fn docx_template_is_valid_ooxml_zip() {
        let b = office_template("新建 Word 文档.docx").expect("docx 模板");
        assert_eq!(&b[..4], b"PK\x03\x04", "ZIP 魔数");
        let names = zip_names(b);
        for part in ["[Content_Types].xml", "_rels/.rels", "word/document.xml"] {
            assert!(names.iter().any(|n| n == part), "缺部件 {part}: {names:?}");
        }
    }

    #[test]
    fn pptx_template_has_full_reference_chain() {
        let b = office_template("演示文稿.PPTX").expect("pptx 模板（大写扩展名）");
        assert_eq!(&b[..4], b"PK\x03\x04");
        let names = zip_names(b);
        for part in [
            "[Content_Types].xml",
            "_rels/.rels",
            "ppt/presentation.xml",
            "ppt/_rels/presentation.xml.rels",
            "ppt/slideMasters/slideMaster1.xml",
            "ppt/slideMasters/_rels/slideMaster1.xml.rels",
            "ppt/slideLayouts/slideLayout1.xml",
            "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
            "ppt/slides/slide1.xml",
            "ppt/slides/_rels/slide1.xml.rels",
            "ppt/theme/theme1.xml",
        ] {
            assert!(names.iter().any(|n| n == part), "缺部件 {part}: {names:?}");
        }
    }

    #[test]
    fn xlsx_template_loads_in_calamine() {
        let b = office_template("新建 Excel 工作表.xlsx").expect("xlsx 模板");
        assert_eq!(&b[..4], b"PK\x03\x04");
        // calamine = 项目预览同源读取器：能开即合法（表格/sheet 可枚举）
        let tmp = std::env::temp_dir().join("xdir_tpl_test.xlsx");
        std::fs::write(&tmp, b).unwrap();
        let wb: calamine::Xlsx<_> = calamine::open_workbook(&tmp).expect("calamine 可打开");
        let sheets = wb.sheet_names().to_vec();
        assert!(!sheets.is_empty(), "至少一个工作表: {sheets:?}");
        std::fs::remove_file(&tmp).ok();
    }

    #[test]
    fn txt_md_stay_zero_bytes() {
        assert!(office_template("新建文本文档.txt").is_none());
        assert!(office_template("笔记.md").is_none());
        assert!(office_template("表.csv").is_none());
        assert!(office_template("脚本.py").is_none());
        assert!(office_template("无扩展名").is_none());
    }

    #[test]
    fn create_file_rejects_existing_name() {
        // 旧实现 File::create 对已存在文件截断为 0 字节、办公模板整体覆盖
        // ——静默清空用户旧文件属数据丢失；重名必须 E_EXISTS 拒绝
        let d = std::env::temp_dir().join(format!("xdir_cf_conflict_{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let dir = d.to_string_lossy().into_owned();
        let p = create_file(dir.clone(), "笔记.txt".into()).unwrap();
        std::fs::write(&p, "重要内容").unwrap();
        // 同名（精确）拒绝且原文件不被截断
        let err = create_file(dir.clone(), "笔记.txt".into()).unwrap_err();
        assert_eq!(err.code, "E_EXISTS", "同名新建必须报 E_EXISTS");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "重要内容");
        // 大小写不同、_ntfs 折叠视为同一文件（笔记.TXT ↔ 笔记.txt）
        let err2 = create_file(dir.clone(), "笔记.TXT".into()).unwrap_err();
        assert_eq!(err2.code, "E_EXISTS");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "重要内容");
        // 办公模板同名同理（此前会被模板字节整体覆盖）
        create_file(dir.clone(), "台账.docx".into()).unwrap();
        let err3 = create_file(dir, "台账.docx".into()).unwrap_err();
        assert_eq!(err3.code, "E_EXISTS");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn create_file_seeds_templates_on_disk() {
        let d = std::env::temp_dir().join("xdir_tpl_create_test");
        std::fs::create_dir_all(&d).unwrap();
        for (name, expect_pk) in [
            ("a.txt", false),
            ("b.md", false),
            ("c.docx", true),
            ("d.xlsx", true),
            ("e.pptx", true),
        ] {
            let p = create_file(d.to_string_lossy().into(), name.into()).unwrap();
            let bytes = std::fs::read(&p).unwrap();
            if expect_pk {
                assert_eq!(&bytes[..4], b"PK\x03\x04", "{name} 应为 zip 容器");
            } else {
                assert!(bytes.is_empty(), "{name} 应为 0 字节");
            }
        }
        // rtf = 规范最小文档（非 zip 容器、非 0 字节）
        let rtf = create_file(d.to_string_lossy().into(), "f.rtf".into()).unwrap();
        let bytes = std::fs::read(&rtf).unwrap();
        assert!(bytes.starts_with(b"{\\rtf1"), "rtf 应带规范头");
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// 本组测试本地临时目录（office_template_tests 模块无共享 tempdir 助手）
    #[cfg(windows)]
    fn occ_tempdir() -> String {
        let d = std::env::temp_dir().join(format!(
            "xdir-files-occ-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|t| t.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&d).unwrap();
        d.to_string_lossy().into_owned()
    }

    /// 真锁死（持拒绝删共享句柄）→ 重试耗尽仍失败且带「被占用」提示：
    /// Word/Excel 打开中的文件，Explorer 同款立即失败语义（多花 ≤0.9s）
    #[cfg(windows)]
    #[test]
    fn rename_retry_exhausts_on_real_lock() {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Foundation::GENERIC_READ;
        use windows::Win32::Storage::FileSystem::{CreateFileW, FILE_SHARE_READ, OPEN_EXISTING};
        use windows::core::PCWSTR;

        let d = occ_tempdir();
        let f = std::path::Path::new(&d).join("locked.txt");
        std::fs::write(&f, b"x").unwrap();
        let wide: Vec<u16> = f.as_os_str().encode_wide().chain(Some(0)).collect();
        let hold = unsafe {
            CreateFileW(
                PCWSTR(wide.as_ptr()),
                GENERIC_READ.0,
                FILE_SHARE_READ, // 拒绝写删共享（Word 同款锁法）
                None,
                OPEN_EXISTING,
                windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES(0),
                None,
            )
            .unwrap()
        };
        let err = rename_with_retry(&f, &f.with_extension("alt")).unwrap_err();
        assert_eq!(err.raw_os_error(), Some(32), "共享冲突应为 os error 32");
        // 单项改名路径（hold 仍开着 = 真锁死）：重试耗尽 + 失败信息附「被占用」提示
        let msg = rename_one(f.to_str().unwrap(), "renamed.txt", None).unwrap_err();
        assert!(msg.contains("被占用"), "应附被占用提示：{msg}");
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(hold);
        }
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// 瞬时占用（句柄在重试窗口内释放）→ 重试成功：浏览瞬间 enrich 通道
    /// （进程内第三方处理器查询）握着条目的冲突窗口被退避吸收——本修复主场景
    #[cfg(windows)]
    #[test]
    fn rename_retry_absorbs_transient_lock() {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Foundation::GENERIC_READ;
        use windows::Win32::Storage::FileSystem::{CreateFileW, FILE_SHARE_READ, OPEN_EXISTING};
        use windows::core::PCWSTR;

        let d = occ_tempdir();
        let f = std::path::Path::new(&d).join("transient.txt");
        std::fs::write(&f, b"x").unwrap();
        let wide: Vec<u16> = f.as_os_str().encode_wide().chain(Some(0)).collect();
        let hold = unsafe {
            CreateFileW(
                PCWSTR(wide.as_ptr()),
                GENERIC_READ.0,
                FILE_SHARE_READ,
                None,
                OPEN_EXISTING,
                windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES(0),
                None,
            )
            .unwrap()
        };
        // 100ms 后放句柄（< 首个退避间隔 300ms = 第二次尝试即成功）；
        // HANDLE 非 Send，跨线程传裸值线程内重建
        let hold_raw = hold.0 as usize;
        let releaser = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(100));
            unsafe {
                let _ = windows::Win32::Foundation::CloseHandle(
                    windows::Win32::Foundation::HANDLE(hold_raw as *mut core::ffi::c_void),
                );
            }
        });
        rename_with_retry(&f, &f.with_extension("alt")).expect("瞬时占用应被重试吸收");
        assert!(f.with_extension("alt").exists());
        releaser.join().unwrap();
        std::fs::remove_dir_all(&d).unwrap();
    }
}
