//! NTFS 名称索引（MFT 初建 + USN 日志增量）：Everything 式秒搜。
//! 架构：提权守护进程（--index-daemon）负责建索引与实时增量，索引以紧凑格式落盘
//! config/index/{盘}.idx；主程序（普通权限）mmap 只读查询——查询方零权限、私有内存
//! 几乎不涨（文件映射页可被系统回收）。守护进程不可用或索引过期时自动落回遍历兜底。
//!
//! 查询通道判定（[`try_search_indexed`] 返回 None 即回退遍历）：
//! 设置开关开启 + 守护心跳存活 + 所请求盘均有 5 分钟内同步的索引 + 查询含名称词。

pub mod daemon;
mod scan;
mod store;
mod table;
mod task;
mod volume;

pub use daemon::daemon_alive;

use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::fs::entry::FileEntry;
use crate::fs::matcher::{Query, TypeFilter};
use crate::fs::search::GlobalSearchResult;
use crate::fs::sort::{SortKey, SortSpec, cmp_entries, natural_cmp};

/// 状态回执的新鲜窗口：卷级 lastSync 超过该时长视为过期（回退遍历）
const FRESH_WINDOW: Duration = Duration::from_secs(5 * 60);

/// settings.json 的 nameIndex.enabled（主程序写、本进程读，松散解析）
fn index_enabled() -> bool {
    let p = crate::config::config_root().join("settings.json");
    std::fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| {
            v.get("nameIndex")
                .and_then(|n| n.get("enabled"))
                .and_then(|e| e.as_bool())
        })
        .unwrap_or(false)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 索引通道是否整体可用（开关 + 守护存活）
pub fn index_ready() -> bool {
    index_enabled() && daemon_alive()
}

/// 设置面板/搜索面板用：各卷索引状态。
/// configured = daemon.json 启用的卷清单——建索引期间 status.json 尚无该卷条目，
/// 前端靠"已配置但无回执"判定"初建中"。
pub fn status_summary() -> serde_json::Value {
    let daemon = daemon::daemon_alive();
    let configured: Vec<String> = daemon::read_daemon_config_public()
        .iter()
        .map(|l| (*l as char).to_string())
        .collect();
    let mut vols = serde_json::Map::new();
    if let Some(s) = daemon::read_status()
        && let Some(a) = s.get("volumes").and_then(|v| v.as_object())
    {
        for (k, v) in a {
            let fresh = v
                .get("lastSyncMs")
                .and_then(|m| m.as_u64())
                .map(|m| now_ms().saturating_sub(m) < FRESH_WINDOW.as_millis() as u64)
                .unwrap_or(false);
            vols.insert(
                k.clone(),
                serde_json::json!({
                    "entries": v.get("entries").and_then(|e| e.as_u64()).unwrap_or(0),
                    "fresh": fresh,
                    "error": v.get("error").and_then(|e| e.as_str()),
                }),
            );
        }
    }
    serde_json::json!({ "daemonAlive": daemon, "enabled": index_enabled(), "configured": configured, "volumes": vols })
}

/// 索引视图常驻缓存：mmap 常开 + 文件 mtime 变更即重载。
/// 每次查询重复 map/unmap 会让页面反复软缺页；常驻后首次加载之外的查询零缺页。
/// 缓存条目：视图 + 打开时的文件 mtime（变更即重载）
type CachedView = (std::sync::Arc<store::IndexView>, std::time::SystemTime);
type ViewCacheMap = HashMap<u8, CachedView>;

static VIEW_CACHE: OnceLock<Mutex<ViewCacheMap>> = OnceLock::new();

fn view_cache() -> &'static Mutex<ViewCacheMap> {
    VIEW_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 取（或打开并缓存）指定盘的索引视图；文件缺失/损坏返回 None
fn cached_view(letter: u8) -> Option<std::sync::Arc<store::IndexView>> {
    let path = store::index_path(&daemon::index_dir(), letter);
    let mtime = std::fs::metadata(&path).and_then(|m| m.modified()).ok()?;
    let mut c = view_cache().lock().unwrap();
    if let Some((v, t)) = c.get(&letter)
        && *t == mtime
    {
        return Some(v.clone());
    }
    let view = std::sync::Arc::new(store::IndexView::open(&path).ok()?);
    c.insert(letter, (view.clone(), mtime));
    Some(view)
}

/// 应用启动预热：索引模式开启且守护存活时，后台把各盘索引 mmap 并 prefault 进内存，
/// 消除首次查询的冷映射开销（页面进系统文件缓存，可被回收，不占私有内存）。
pub fn warm_views_async() {
    std::thread::spawn(|| {
        if !index_ready() {
            return;
        }
        for letter in daemon::read_daemon_config_public() {
            if let Some(v) = cached_view(letter) {
                v.prefault();
            }
        }
    });
}

/// 升级自愈（2026-12-27 v0.10.0 私包验收发现）：索引格式升版后的「一次性全量
/// 重建」由**新版守护**打开旧 .idx 失败触发（见 store::FORMAT_VERSION 注释），
/// 但守护副本只在开关重新拨到「开」且旧守护已退出时才被覆盖
/// （launch_elevated_daemon：运行中的 exe 覆写失败），登录自启任务又持续拉起
/// 旧副本——升级后旧守护继续跑，新主程序 IndexView::open 判「索引格式不符」后
/// 静默退回遍历，界面仍显示索引在线，且永远不会自动重建。启动期发现
/// 「开关开 + 守护存活 + 副本版本 ≠ 当前程序」即写停止文件：旧守护收场
/// （保存并退出、撤自启任务），界面转入既有「守护离线 · 重新启用索引」态，
/// 用户点一下过一次 UAC → 新守护 → 副本刷新 → 旧索引判废全量重建
pub fn stop_stale_daemon_async() {
    std::thread::spawn(|| {
        if !is_stale_daemon(
            index_enabled(),
            daemon::daemon_alive(),
            std::env::current_exe().ok().and_then(|p| file_version(&p)),
            file_version(&daemon::index_dir().join("x-dir-daemon.exe")),
        ) {
            return;
        }
        log::warn!(
            "索引守护副本版本与当前程序不一致（升级后旧守护仍在运行）：已写停止请求，重新启用索引即刷新副本并重建"
        );
        daemon::request_stop();
    });
}

/// 旧守护判定（纯函数，单测锁定）：开关开 + 守护存活 + 两侧版本资源都读得到
/// 且不相等。任一侧缺版本资源（cargo test 二进制、未嵌资源的 dev 守护 bin）
/// = 不判定，维持原行为——宁可少停，不可误停
fn is_stale_daemon(
    enabled: bool,
    alive: bool,
    current: Option<[u16; 4]>,
    copy: Option<[u16; 4]>,
) -> bool {
    match (current, copy) {
        (Some(a), Some(b)) => enabled && alive && a != b,
        _ => false,
    }
}

/// exe / dll 的 FileVersion 四段（无版本资源 / 读失败 = None）
fn file_version(path: &std::path::Path) -> Option<[u16; 4]> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VS_FIXEDFILEINFO, VerQueryValueW,
    };
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let name = windows::core::PCWSTR(wide.as_ptr());
    // SAFETY：入参均为本函数内的有效缓冲；VerQueryValueW 回传的指针指向 buf
    // 内部，仅在 buf 存活期内读取
    unsafe {
        let size = GetFileVersionInfoSizeW(name, None);
        if size == 0 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        GetFileVersionInfoW(name, None, size, buf.as_mut_ptr().cast()).ok()?;
        let mut ptr: *mut core::ffi::c_void = std::ptr::null_mut();
        let mut len = 0u32;
        // 根块（"\"）= VS_FIXEDFILEINFO
        if !VerQueryValueW(
            buf.as_ptr().cast(),
            windows::core::w!("\\"),
            &mut ptr,
            &mut len,
        )
        .as_bool()
            || ptr.is_null()
        {
            return None;
        }
        let info = &*ptr.cast::<VS_FIXEDFILEINFO>();
        if info.dwSignature != 0xFEEF_04BD {
            return None;
        }
        Some([
            (info.dwFileVersionMS >> 16) as u16,
            info.dwFileVersionMS as u16,
            (info.dwFileVersionLS >> 16) as u16,
            info.dwFileVersionLS as u16,
        ])
    }
}

/// 全盘搜索的索引通道。
/// 返回：Ok(Some) = 索引服务；Ok(None) = 设计上不适用（开关未开/纯路径词/纯体积时间词），
/// 全盘索引通道命中的最小形态（排序补元数据用的注入型测试也基于它）
struct Hit {
    path: String,
    name: String,
    is_dir: bool,
}

/// 命中集 → 结果条目。默认（sort 无 / 按名称类键）：沿用「文件夹优先 + 名称序」
/// 的产出序逐条补元数据，凑满 max_results 即止（护栏内最坏 2 万次取属性）；
/// **size / mtime 排序（2026-12-28 第三批，用户定案「都做」）改为对全部命中补齐
/// 元数据后按请求序全量排序再截断**——否则前端只对「名称序前 N 条」再排，
/// 「按大小降序」的第一名并不是全库最大。取属性代价与既有属性过滤词路径同阶
/// （都封顶在 OVER_COLLECT 命中窗内），索引通道毫秒级扫描后多花一次属性遍历。
/// 返回 (entries, truncated_meta)：truncated_meta 仅默认分支产生（凑满即止仍有
/// 未消费命中）；排序分支已消费全部命中，截断语义由 overflow（命中超护栏）
/// 承担。`fetch` = 元数据取数（生产 = GetFileAttributesExW，测试注入）。
fn fill_entries(
    all: &[Hit],
    max_results: usize,
    sort: Option<SortSpec>,
    query: &Query,
    fetch: impl Fn(&str) -> Option<FileEntry>,
) -> (Vec<FileEntry>, bool) {
    let meta_sorted = sort.is_some_and(|s| matches!(s.key, SortKey::Size | SortKey::Mtime));
    if meta_sorted {
        let sort = sort.unwrap();
        let mut es: Vec<FileEntry> = Vec::with_capacity(all.len());
        for h in all {
            let Some(e) = fetch(&h.path) else {
                continue; // 路径过期（文件已删）
            };
            if !query.attr_allows_meta(&e) {
                continue;
            }
            es.push(e);
        }
        es.sort_by(|a, b| cmp_entries(a, b, &sort));
        es.truncate(max_results);
        return (es, false);
    }
    let mut entries: Vec<FileEntry> = Vec::new();
    let mut truncated_meta = false;
    for (pos, h) in all.iter().enumerate() {
        let Some(e) = fetch(&h.path) else {
            continue;
        };
        if !query.attr_allows_meta(&e) {
            continue;
        }
        entries.push(e);
        if entries.len() >= max_results {
            // 同 scoped_search_view：封顶后仍有未消费命中必须如实上报截断，
            // 不得静默丢行（与遍历通道 / scoped 两处同语义）
            truncated_meta = pos + 1 < all.len();
            break;
        }
    }
    (entries, truncated_meta)
}

/// 静默回退；Err(原因) = 降级回退（守护未运行/索引过期/文件加载失败），原因透传给前端展示。
/// `roots` = 请求的扫描根（None = 全部已索引盘）。
/// 名称词与扩展名词都跑在小写名表上（扩展名 = u16 尾缀）；体积/时间词在命中集
/// 补元数据后判定（天然在排序截断之后，多余取数由护栏封顶）。
pub fn try_search_indexed(
    query: &Query,
    tf: TypeFilter,
    max_results: usize,
    roots: Option<&[String]>,
    sort: Option<SortSpec>,
) -> Result<Option<GlobalSearchResult>, String> {
    let start = Instant::now();
    if !index_enabled() || (query.name_terms().is_empty() && !query.has_ext_terms()) {
        return Ok(None);
    }
    if !daemon_alive() {
        return Err("守护进程未运行".into());
    }
    // 请求盘字母（None = daemon.json 配置的全部）
    let want: Vec<u8> = match roots {
        Some(rs) if !rs.is_empty() => rs
            .iter()
            .filter_map(|r| r.chars().next())
            .filter(|c| c.is_ascii_uppercase())
            .map(|c| c as u8)
            .collect(),
        _ => daemon::read_daemon_config_public(),
    };
    if want.is_empty() {
        return Err("未配置索引卷".into());
    }
    // 每个请求盘都需要新鲜的索引文件
    let status = daemon::read_status().ok_or("守护状态回执缺失")?;
    let vols = status
        .get("volumes")
        .and_then(|v| v.as_object())
        .ok_or("守护状态回执缺失")?;
    let mut views = Vec::new();
    let mut scanned = 0usize;
    for letter in &want {
        let key = (*letter as char).to_string();
        let st = vols
            .get(&key)
            .ok_or(format!("{} 盘无索引状态", *letter as char))?;
        if let Some(err) = st.get("error").and_then(|e| e.as_str()) {
            return Err(format!("{} 盘索引错误：{}", *letter as char, err));
        }
        let sync = st.get("lastSyncMs").and_then(|m| m.as_u64()).unwrap_or(0);
        if now_ms().saturating_sub(sync) >= FRESH_WINDOW.as_millis() as u64 {
            return Err(format!("{} 盘索引已过期", *letter as char));
        }
        let Some(view) = cached_view(*letter) else {
            return Err(format!("{} 盘索引文件加载失败", *letter as char));
        };
        scanned += view.header.entry_count as usize;
        views.push(view);
    }

    // 并行扫描 + 路径词过滤 + 排序 + 元数据补全（体积/时间词在此判定）
    let cancel = AtomicBool::new(false);
    let mut all: Vec<Hit> = Vec::new();
    let mut overflow = false;
    for view in &views {
        let out = scan::scan_view(view, query, tf, &cancel, scan::OVER_COLLECT);
        overflow |= out.overflow;
        for idx in out.hits {
            let e = &view.entries()[idx as usize];
            let Some(path) = view.path_of(idx as usize) else {
                continue; // 孤儿条目
            };
            if query.has_path_terms() && !query.match_path(&path.to_lowercase()) {
                continue;
            }
            all.push(Hit {
                name: view.entry_name_string(e),
                path,
                is_dir: store::IndexView::is_dir(e),
            });
        }
    }
    // 产出序与遍历结果一致（文件夹恒在前 + 名称自然序）；size/mtime 请求序由
    // fill_entries 全量排序承担（见该函数注释，2026-12-28 第三批）
    all.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| natural_cmp(&a.name, &b.name))
    });
    let (entries, truncated_meta) =
        fill_entries(&all, max_results, sort, query, meta::file_entry_from_path);
    let elapsed_ms = start.elapsed().as_millis() as u64;
    Ok(Some(GlobalSearchResult {
        entries,
        truncated: overflow || truncated_meta,
        scanned,
        elapsed_ms,
        engine: "index",
        fallback_reason: None,
    }))
}

/// 窗格递归搜索的索引通道：root 所在盘有新鲜索引时，整卷名称扫描 + 路径前缀过滤。
/// 任何不适用/不可用情形都返回 Ok(None) 静默回退遍历（流式+取消兜底体验已足够）；
/// 命中触护栏（溢出）同样回退——保证大范围查询的结果完整性。
/// 目录范围索引搜索的核心（给定视图；可用性 gates 由调用方判定）。
/// 返回 None = 不可信/不适用，调用方回退遍历。两类不可信（2026-12-15 用户
/// 实测「窗格搜索开启穿透后反而无结果」定位——遍历通道 deep ⊇ shallow 数学上
/// 不可能空，空结果只能来自索引通道的「成功空返回」被当作权威下发）：
/// ① 整卷命中触护栏（结果不完整）；
/// ② 前缀过滤后零命中，或前缀命中的路径全部元数据取数失败——「真无匹配」与
///    「索引子树缺失/路径过期」（守护 USN 增量链路存在静默丢档位面）不可区分，
///    宁可回退遍历：范围仅限该目录子树、代价可控且流式可取消，正确性优先。
fn scoped_search_view(
    view: &store::IndexView,
    root: &str,
    query: &Query,
    tf: TypeFilter,
    max_results: usize,
    cancel: &AtomicBool,
) -> Option<crate::fs::search::SearchResult> {
    let start = Instant::now();
    // 前缀归一："E:\a\b" → "e:\a\b\"（drive 根 "E:\" 保持自身）
    let mut root_lower = root.trim_end_matches('\\').to_lowercase();
    if root_lower.ends_with(':') {
        root_lower.push('\\');
    }
    let prefix = if root_lower.ends_with('\\') {
        root_lower.clone()
    } else {
        format!("{root_lower}\\")
    };

    let out = scan::scan_view(view, query, tf, cancel, scan::SCOPED_OVER_COLLECT);
    if out.overflow {
        return None; // 整卷命中过多 → 遍历兜底保证目录范围的完整性
    }
    struct Hit {
        path: String,
        name: String,
        is_dir: bool,
    }
    let mut all: Vec<Hit> = Vec::new();
    for idx in &out.hits {
        let e = &view.entries()[*idx as usize];
        let Some(path) = view.path_of(*idx as usize) else {
            continue; // 孤儿条目
        };
        let path_lower = path.to_lowercase();
        // 严格在 root 之下（root 自身不算命中，与遍历语义一致）
        if path_lower != root_lower && path_lower.starts_with(&prefix) {
            all.push(Hit {
                name: view.entry_name_string(e),
                path,
                is_dir: store::IndexView::is_dir(e),
            });
        }
    }
    if all.is_empty() {
        return None; // 目录范围零命中：索引可能缺失该子树 → 遍历兜底
    }
    // 与遍历同序：文件夹恒在前 + 名称自然序；体积/时间过滤词在元数据补全时判定
    all.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| natural_cmp(&a.name, &b.name))
    });
    let mut entries: Vec<FileEntry> = Vec::new();
    let mut meta_fail = 0usize;
    let mut truncated = false;
    for (pos, h) in all.iter().enumerate() {
        let Some(e) = meta::file_entry_from_path(&h.path) else {
            meta_fail += 1;
            continue;
        };
        if !query.attr_allows_meta(&e) {
            continue;
        }
        entries.push(e);
        if entries.len() >= max_results {
            // 封顶即停：后面还有未消费命中 = 结果不完整，必须如实上报（与遍历
            // 通道同语义）。曾硬编码 false——前端未传 maxResults 恒为默认 500，
            // 大子树命中超限即静默截断且状态条无「已截断」提示（2026-12-24
            // 用户实测「穿透搜索结果不完整」的成因之一）
            truncated = pos + 1 < all.len();
            break;
        }
    }
    if entries.is_empty() && meta_fail > 0 {
        return None; // 前缀命中但路径全部取属性失败 = 路径已过期 → 遍历兜底
    }
    Some(crate::fs::search::SearchResult {
        entries,
        truncated,
        scanned: 0, // 索引通道无"已扫描"语义，前端按引擎标识展示
        elapsed_ms: start.elapsed().as_millis() as u64,
        engine: "index",
    })
}

/// 窗格递归搜索的索引通道：root 所在盘有新鲜索引时，整卷名称扫描 + 路径前缀过滤。
/// 任何不适用/不可用情形都返回 Ok(None) 静默回退遍历（流式+取消兜底体验已足够）；
/// 命中触护栏（溢出）同样回退——保证大范围查询的结果完整性。
pub fn try_search_dir_indexed(
    root: &str,
    query: &Query,
    tf: TypeFilter,
    max_results: usize,
    cancel: &AtomicBool,
) -> Option<crate::fs::search::SearchResult> {
    if !index_ready() || (query.name_terms().is_empty() && !query.has_ext_terms()) {
        return None;
    }
    // root 必须是可识别的本地盘路径且该盘索引新鲜
    let letter = root
        .chars()
        .next()
        .map(|c| c.to_ascii_uppercase() as u8)
        .filter(|c| c.is_ascii_uppercase())?;
    if !daemon::read_daemon_config_public().contains(&letter) {
        return None;
    }
    let status = daemon::read_status()?;
    let st = status
        .get("volumes")?
        .as_object()?
        .get(&(letter as char).to_string())?;
    if st.get("error").and_then(|e| e.as_str()).is_some() {
        return None;
    }
    let sync = st.get("lastSyncMs").and_then(|m| m.as_u64()).unwrap_or(0);
    if now_ms().saturating_sub(sync) >= FRESH_WINDOW.as_millis() as u64 {
        return None;
    }
    let view = cached_view(letter)?;
    scoped_search_view(&view, root, query, tf, max_results, cancel)
}

/// 文件 SHA-256（守护副本完整性校验用）
fn sha256_file(p: &std::path::Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let mut f = std::fs::File::open(p).map_err(|e| format!("打开 {} 失败：{e}", p.display()))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = std::io::Read::read(&mut f, &mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(format!("{:x}", h.finalize()))
}

/// UAC 拉起提权守护进程（ShellExecuteExW runas；用户取消 UAC → Err）。
/// 守护源两级查找（2026-11-27）：优先程序目录同排的独立 daemon bin（dev 场景
/// cargo 自动产出，无条件 windows 子系统——登录自启/UAC 拉起永不弹控制台黑窗）；
/// 便携/安装版未随包带 bin 时回落主程序自身副本（release 本就是 windows 子系统，
/// 同样无黑窗；debug 副本由守护启动时 FreeConsole 兜底剥离）。config/index
/// 副本机制保持：常驻跑副本，dev 热重编译不被锁、安装目录只读也不受影响
pub fn launch_elevated_daemon() -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
    use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let src = match exe.parent() {
        Some(dir) if dir.join("x-dir-daemon.exe").exists() => dir.join("x-dir-daemon.exe"),
        _ => exe,
    };
    let cfg = crate::config::config_root();
    let dir = cfg.join("index");
    let _ = std::fs::create_dir_all(&dir);
    let daemon_exe = dir.join("x-dir-daemon.exe");
    if std::fs::copy(&src, &daemon_exe).is_err() && !daemon_exe.exists() {
        return Err("无法准备守护进程副本（config/index/x-dir-daemon.exe）".into());
    }
    // 副本完整性校验（2026-11-01 安全加固）：副本落点在用户可写目录而拉起
    // 走 runas 提权——同用户恶意进程可在复制后/复用旧副本时替换之以骗取
    // 一次管理员执行。哈希比对不一致即拒绝提权（复制 → 比对 → 拉起之间的
    // 窗口已压缩到一瞬；彻底消除需计划任务/服务承载，见发布前议题）
    if sha256_file(&src)? != sha256_file(&daemon_exe)? {
        return Err(
            "守护副本与当前程序不一致（可能被替换或上次复制中断），已拒绝提权拉起；\
             删除 config/index/x-dir-daemon.exe 后重试"
                .into(),
        );
    }
    let params_str = format!("--index-daemon \"{}\"", cfg.to_string_lossy());
    let file: Vec<u16> = daemon_exe
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let params: Vec<u16> = params_str
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let verb: Vec<u16> = "runas".encode_utf16().chain(std::iter::once(0)).collect();
    let mut sei = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: windows::core::PCWSTR::from_raw(verb.as_ptr()),
        lpFile: windows::core::PCWSTR::from_raw(file.as_ptr()),
        lpParameters: windows::core::PCWSTR::from_raw(params.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut sei) }.map_err(|e| {
        if (e.code().0 as u32) & 0xFFFF == 1223 {
            "已取消授权（UAC）".to_string()
        } else {
            e.to_string()
        }
    })?;
    Ok(())
}

/// 结果元数据补全（GetFileAttributesExW；仅对最终 ≤maxResults 条调用）
pub(crate) mod meta {
    use crate::fs::entry::{
        FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_READONLY, FILE_ATTRIBUTE_SYSTEM, FileAttrs,
        FileEntry, cloud_state_of,
    };
    use windows::Win32::Storage::FileSystem::{
        GetFileAttributesExW, GetFileExInfoStandard, WIN32_FILE_ATTRIBUTE_DATA,
    };
    use windows::core::PCWSTR;

    fn filetime_to_unix_ms(ft: &windows::Win32::Foundation::FILETIME) -> u64 {
        let t = ((ft.dwHighDateTime as u64) << 32) | ft.dwLowDateTime as u64;
        // 1601-01-01 → 1970-01-01：减去 11644473600 秒（100ns 单位 → 毫秒）
        (t / 10_000).saturating_sub(11_644_473_600_000)
    }

    pub fn file_entry_from_path(path: &str) -> Option<FileEntry> {
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        let mut data = WIN32_FILE_ATTRIBUTE_DATA::default();
        unsafe {
            GetFileAttributesExW(
                PCWSTR::from_raw(wide.as_ptr()),
                GetFileExInfoStandard,
                &mut data as *mut _ as *mut std::ffi::c_void,
            )
        }
        .ok()?;
        let size = ((data.nFileSizeHigh as u64) << 32) | data.nFileSizeLow as u64;
        let is_dir = data.dwFileAttributes & 0x10 != 0;
        let name = crate::fs::path::file_name_of(path);
        // 定位 py 只覆盖主名（entry.rs 同款规则：文件夹整名、首点文件不剥）
        let stem: String = if is_dir {
            name.to_string()
        } else {
            match name.rfind('.') {
                Some(i) if i > 0 && i + 1 < name.len() => name[..i].to_string(),
                _ => name.to_string(),
            }
        };
        let py = crate::fs::search::pinyin_initial_variants(&stem, 32);
        Some(FileEntry {
            name,
            path: path.to_string(),
            is_dir,
            size: if is_dir { 0 } else { size },
            mtime_ms: filetime_to_unix_ms(&data.ftLastWriteTime),
            ctime_ms: filetime_to_unix_ms(&data.ftCreationTime),
            attrs: FileAttrs {
                hidden: data.dwFileAttributes & FILE_ATTRIBUTE_HIDDEN != 0,
                system: data.dwFileAttributes & FILE_ATTRIBUTE_SYSTEM != 0,
                readonly: data.dwFileAttributes & FILE_ATTRIBUTE_READONLY != 0,
                cloud_state: cloud_state_of(data.dwFileAttributes, is_dir),
                occupied: None,
                shared: false,
            },
            py,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_flag_parsed_loosely() {
        // 无 settings.json / 无该字段 → false（默认关闭，不影响验收基线）
        let _ = index_enabled();
    }

    fn hit(name: &str) -> Hit {
        Hit {
            path: format!("C:\\t\\{name}"),
            name: name.to_string(),
            is_dir: false,
        }
    }

    fn fe(name: &str, is_dir: bool, size: u64, mtime: u64) -> FileEntry {
        use crate::fs::entry::FileAttrs;
        FileEntry {
            path: format!("C:\\t\\{name}"),
            name: name.to_string(),
            is_dir,
            size,
            mtime_ms: mtime,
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

    /// size/mtime 请求序 = 全量命中排序后截断（2026-12-28 第三批）：取数闭包注入，
    /// 不需要真索引/真文件。旧口径（名称序前 N 条再由前端排）下 max=3 会拿到
    /// 名称序前 3 条 a/b10/b2；现在必须拿到 size 最大的 top3
    #[test]
    fn fill_entries_meta_sort_orders_whole_hit_set() {
        let all = vec![
            hit("a.txt"),
            hit("b10.txt"),
            hit("b2.txt"),
            hit("z.txt"),
            hit("d.txt"),
        ];
        let sizes: std::collections::HashMap<&str, u64> = [
            ("a.txt", 500),
            ("b10.txt", 100),
            ("b2.txt", 900),
            ("z.txt", 300),
            ("d.txt", 700),
        ]
        .into_iter()
        .collect();
        let fetch = |p: &str| {
            let name = p.rsplit('\\').next().unwrap_or(p);
            sizes.get(name).map(|&s| fe(name, false, s, 1000))
        };
        let q = Query::parse("");
        let sort = SortSpec {
            key: SortKey::Size,
            dir: crate::fs::sort::SortDir::Desc,
        };
        let (es, truncated_meta) = fill_entries(&all, 3, Some(sort), &q, fetch);
        let names: Vec<&str> = es.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            vec!["b2.txt", "d.txt", "a.txt"],
            "全量按 size 降序取 top3"
        );
        assert!(
            !truncated_meta,
            "排序分支已消费全部命中，截断由 overflow 承担"
        );

        // mtime 同口径：最新在前
        let mtimes: std::collections::HashMap<&str, u64> = [
            ("a.txt", 5),
            ("b10.txt", 90),
            ("b2.txt", 1),
            ("z.txt", 50),
            ("d.txt", 7),
        ]
        .into_iter()
        .collect();
        let fetch = |p: &str| {
            let name = p.rsplit('\\').next().unwrap_or(p);
            mtimes.get(name).map(|&m| fe(name, false, 1, m))
        };
        let sort = SortSpec {
            key: SortKey::Mtime,
            dir: crate::fs::sort::SortDir::Desc,
        };
        let (es, _) = fill_entries(&all, 100, Some(sort), &q, fetch);
        let names: Vec<&str> = es.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["b10.txt", "z.txt", "d.txt", "a.txt", "b2.txt"]);
    }

    /// 默认（无 sort / 名称类键）分支语义不变：产出序逐条补元、凑满即止并如实
    /// 上报 truncated_meta
    #[test]
    fn fill_entries_default_stops_at_max_and_reports_truncation() {
        let all = vec![hit("a.txt"), hit("b.txt"), hit("c.txt"), hit("d.txt")];
        let fetch = |p: &str| {
            let name = p.rsplit('\\').next().unwrap_or(p);
            Some(fe(name, false, 1, 1000))
        };
        let q = Query::parse("");
        let (es, truncated_meta) = fill_entries(&all, 2, None, &q, fetch);
        let names: Vec<&str> = es.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["a.txt", "b.txt"]);
        assert!(truncated_meta, "凑满后仍有未消费命中必须上报");
        // 恰好用满不误报
        let (es, truncated_meta) = fill_entries(&all, 4, None, &q, fetch);
        assert_eq!(es.len(), 4);
        assert!(!truncated_meta);
        // fetch 失败（路径过期）的条目被跳过，不占 max 名额
        let fetch = |p: &str| (p.ends_with("b.txt")).then(|| fe("b.txt", false, 1, 1));
        let (es, _) = fill_entries(&all, 2, None, &q, fetch);
        assert_eq!(es.len(), 1);
    }

    #[test]
    fn engine_not_ready_without_daemon() {
        // 守护未运行时索引通道不可用（CI/开发机常态）：必须回退遍历且给出原因
        let q = Query::parse("报表");
        // Ok(Some)（索引服务）只允许在守护存活时出现；其余分支都是合法回退
        if let Ok(Some(r)) = try_search_indexed(&q, TypeFilter::All, 100, None, None) {
            assert!(daemon_alive());
            assert_eq!(r.engine, "index");
        }
    }

    #[test]
    fn stale_daemon_needs_enabled_alive_and_both_versions() {
        let v0100 = Some([0, 10, 0, 0]);
        let v096 = Some([0, 9, 6, 0]);
        assert!(
            is_stale_daemon(true, true, v0100, v096),
            "升级后旧守护仍在跑 = 旧守护，须停下等用户重新启用"
        );
        assert!(
            !is_stale_daemon(true, true, v0100, v0100),
            "同版本不是旧守护"
        );
        assert!(
            !is_stale_daemon(false, true, v0100, v096),
            "开关关：不碰守护"
        );
        assert!(
            !is_stale_daemon(true, false, v0100, v096),
            "守护未运行：无事可做"
        );
        assert!(
            !is_stale_daemon(true, true, None, v096),
            "当前程序读不到版本资源：不判定"
        );
        assert!(
            !is_stale_daemon(true, true, v0100, None),
            "副本读不到版本资源：不判定"
        );
    }

    #[test]
    fn file_version_reads_resource_and_tolerates_missing() {
        // 不存在的文件 = None（不 panic）
        assert_eq!(
            file_version(std::path::Path::new(r"Z:\__no_such__\x.exe")),
            None
        );
        // 系统自带 DLL 必带版本资源：四段读取通路实跑一遍
        let sys = std::env::var("SystemRoot")
            .map(|r| std::path::PathBuf::from(r).join(r"System32\kernel32.dll"))
            .ok();
        if let Some(p) = sys.filter(|p| p.exists()) {
            let v = file_version(&p).expect("kernel32.dll 应带版本资源");
            assert!(v[0] >= 6 && v[1] > 0, "主次版本号应为合理值：{v:?}");
        }
    }

    /// 真实索引查询基准：对守护进程产出的 .idx 测完整查询链路
    /// （mmap 打开 → 并行扫描 → 路径重建 → 元数据补全）。需要提权守护已建索引。
    #[test]
    #[ignore]
    fn bench_real_index_query() {
        use std::time::Instant;
        let dir = std::path::Path::new("target/debug/config/index");
        if !store::index_path(dir, b'C').exists() {
            panic!("无真实索引（先运行提权守护建索引）");
        }
        let q = Query::parse("王文铖");
        let cancel = AtomicBool::new(false);
        let t0 = Instant::now();
        let views: Vec<_> = b"CDE"
            .iter()
            .filter_map(|l| store::IndexView::open(&store::index_path(dir, *l)).ok())
            .collect();
        let t_open = t0.elapsed();
        let mut total_hits = 0usize;
        let mut overflow = false;
        let t1 = Instant::now();
        let mut all_paths: Vec<String> = Vec::new();
        for view in &views {
            let out = scan::scan_view(view, &q, TypeFilter::All, &cancel, scan::OVER_COLLECT);
            overflow |= out.overflow;
            total_hits += out.hits.len();
            for idx in out.hits {
                if let Some(p) = view.path_of(idx as usize) {
                    all_paths.push(p);
                }
            }
        }
        let t_scan_path = t1.elapsed();
        let t2 = Instant::now();
        all_paths.sort();
        all_paths.truncate(500);
        let with_meta = all_paths
            .iter()
            .filter(|p| meta::file_entry_from_path(p).is_some())
            .count();
        if let (Some(first), 0) = (all_paths.first(), with_meta) {
            println!(
                "首条路径元数据失败，长度={}，前 8 字节={:?}",
                first.len(),
                &first.as_bytes()[..8.min(first.len())]
            );
        }
        let t_meta = t2.elapsed();
        println!("打开 mmap:    {:>8.1?}（{} 个卷）", t_open, views.len());
        println!(
            "扫描+路径重建: {:>8.1?}（命中 {} 条，overflow={}",
            t_scan_path, total_hits, overflow
        );
        println!("排序+元数据:  {:>8.1?}（补全 {}/500）", t_meta, with_meta);
        println!("总计:         {:>8.1?}", t0.elapsed());
        assert!(total_hits > 0, "预期王文铖有命中");

        // 目录范围索引搜索（窗格搜索通道）：整卷扫 + 路径前缀过滤
        for (root, label) in [
            (r"D:\Desktop\报表工作", "D-报表工作"),
            (r"C:\Users\PRIME", "C-用户目录"),
        ] {
            let prefix = format!("{}\\", root.to_lowercase());
            let t3 = Instant::now();
            let mut scoped = 0usize;
            for view in &views {
                let out = scan::scan_view(
                    view,
                    &q,
                    TypeFilter::All,
                    &cancel,
                    scan::SCOPED_OVER_COLLECT,
                );
                for idx in out.hits {
                    if let Some(p) = view.path_of(idx as usize)
                        && p.to_lowercase().starts_with(&prefix)
                    {
                        scoped += 1;
                    }
                }
            }
            println!(
                "窗格范围[{}]: {:>8.1?}（{} 条）",
                label,
                t3.elapsed(),
                scoped
            );
        }
    }

    /// 目录范围索引搜索核心（窗格穿透通道）回归：构造「子树缺失/路径过期」
    /// 两类坏索引态，锁定 2026-12-15 用户实测「开启穿透后反而无结果」的兜底
    /// 语义——零命中/元数据全失败必须回退遍历（None），不得以空结果冒充权威。
    mod scoped_tests {
        use super::*;
        use crate::index::store::{VolumeMeta, save};
        use crate::index::table::NameTable;

        fn tempdir(tag: &str) -> std::path::PathBuf {
            let d = std::env::temp_dir().join(format!("xdir-scoped-{}-{tag}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(&d).unwrap();
            d
        }

        /// 绝对路径逐组件登记进名表（合成父链 FRN，卷根 = 5）；`base_frn` =
        /// 本链 FRN 区段起点（不同链取不同区段，避免公共祖先组件撞号互覆）。
        /// 名表父链必须镜像真实磁盘组件序列，path_of 重建出的路径才能与
        /// 真实路径逐字一致（前缀过滤的比对基准）。
        fn upsert_path(t: &mut NameTable, abs: &std::path::Path, is_dir: bool, base_frn: u64) {
            let comps: Vec<String> = abs
                .components()
                .filter_map(|c| match c {
                    std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
                    _ => None,
                })
                .collect();
            let mut parent = 5u64; // NTFS 卷根固定 FRN
            let n = comps.len();
            for (i, name) in comps.iter().enumerate() {
                let frn = base_frn + i as u64;
                let is_last = i + 1 == n;
                t.upsert(frn, parent, name, if is_last { is_dir } else { true });
                parent = frn;
            }
        }

        /// 表 + 磁盘同构建库：{dir}\目标\{快报A.txt, 快报B.txt}、
        /// {dir}\其他\快报C.txt（范围外对照组）
        fn build(dir: &std::path::Path, with_target_subtree: bool) {
            let mut t = NameTable::new(5);
            if with_target_subtree {
                upsert_path(&mut t, &dir.join("目标"), true, 100);
                upsert_path(&mut t, &dir.join("目标").join("快报A.txt"), false, 200);
                upsert_path(&mut t, &dir.join("目标").join("快报B.txt"), false, 300);
            }
            upsert_path(&mut t, &dir.join("其他"), true, 400);
            upsert_path(&mut t, &dir.join("其他").join("快报C.txt"), false, 500);
            save(
                dir,
                b'C',
                &t,
                VolumeMeta {
                    volume_serial: 1,
                    journal_id: 1,
                    next_usn: 1,
                },
            )
            .unwrap();
            let target = dir.join("目标");
            if with_target_subtree {
                std::fs::create_dir_all(&target).unwrap();
                std::fs::write(target.join("快报A.txt"), b"a").unwrap();
                std::fs::write(target.join("快报B.txt"), b"b").unwrap();
            }
            let other = dir.join("其他");
            std::fs::create_dir_all(&other).unwrap();
            std::fs::write(other.join("快报C.txt"), b"c").unwrap();
        }

        fn scoped(root: &str, view: &store::IndexView) -> Option<crate::fs::search::SearchResult> {
            scoped_search_view(
                view,
                root,
                &Query::parse("快报"),
                TypeFilter::All,
                100,
                &AtomicBool::new(false),
            )
        }

        #[test]
        fn scoped_returns_subtree_hits() {
            let dir = tempdir("hits");
            build(&dir, true);
            let view = store::IndexView::open(&store::index_path(&dir, b'C')).unwrap();
            let root = dir.join("目标");
            let r = scoped(root.to_str().unwrap(), &view).expect("子树命中必须走索引通道");
            assert_eq!(r.engine, "index");
            let names: Vec<&str> = r.entries.iter().map(|e| e.name.as_str()).collect();
            assert_eq!(names, vec!["快报A.txt", "快报B.txt"]); // 范围外快报C 不入结果
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn scoped_zero_prefix_hits_falls_back() {
            // 表里只有范围外命中（其他\快报C.txt），目标子树整体缺失——
            // 修复前 = Some(空)（「成功空返回」冒充权威，用户看到无结果）；
            // 修复后 = None 回退遍历兜底
            let dir = tempdir("zeroscope");
            build(&dir, false);
            let view = store::IndexView::open(&store::index_path(&dir, b'C')).unwrap();
            let root = dir.join("目标");
            assert!(scoped(root.to_str().unwrap(), &view).is_none());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn scoped_stale_paths_fall_back() {
            // 表里有子树但磁盘文件已删（路径过期）：前缀命中全部元数据取数
            // 失败 → None 回退遍历，不得以空结果冒充权威
            let dir = tempdir("stale");
            build(&dir, true);
            // 先落盘索引再删磁盘文件：表与磁盘失配
            let idx = store::index_path(&dir, b'C');
            let bytes = std::fs::read(&idx).unwrap();
            std::fs::remove_dir_all(dir.join("目标")).unwrap();
            std::fs::write(&idx, &bytes).unwrap();
            let view = store::IndexView::open(&idx).unwrap();
            let root = dir.join("目标");
            assert!(scoped(root.to_str().unwrap(), &view).is_none());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        /// 封顶截断必须如实上报（2026-12-24 修复锁定）：max_results 截停后
        /// 仍有未消费命中 = truncated=true（旧实现硬编码 false——前端未传
        /// maxResults 恒 500，超限静默截断且无「已截断」提示）；恰好用满
        /// 不误报
        #[test]
        fn scoped_cap_reports_truncated_honestly() {
            let dir = tempdir("cap");
            let mut t = NameTable::new(5);
            upsert_path(&mut t, &dir.join("目标"), true, 100);
            for i in 0..4u64 {
                upsert_path(
                    &mut t,
                    &dir.join("目标").join(format!("快报{i}.txt")),
                    false,
                    200 + i * 10,
                );
            }
            save(
                &dir,
                b'C',
                &t,
                VolumeMeta {
                    volume_serial: 1,
                    journal_id: 1,
                    next_usn: 1,
                },
            )
            .unwrap();
            let target = dir.join("目标");
            std::fs::create_dir_all(&target).unwrap();
            for i in 0..4 {
                std::fs::write(target.join(format!("快报{i}.txt")), b"x").unwrap();
            }
            let view = store::IndexView::open(&store::index_path(&dir, b'C')).unwrap();
            let root = target.to_str().unwrap();
            // 封顶 2 条：命中 4 条 → truncated 必真
            let r = scoped_search_view(
                &view,
                root,
                &Query::parse("快报"),
                TypeFilter::All,
                2,
                &AtomicBool::new(false),
            )
            .expect("子树命中必须走索引通道");
            assert_eq!(r.entries.len(), 2);
            assert!(r.truncated, "封顶后仍有未消费命中必须上报截断");
            // max_results 恰好 = 命中数：不误报截断
            let r2 = scoped_search_view(
                &view,
                root,
                &Query::parse("快报"),
                TypeFilter::All,
                4,
                &AtomicBool::new(false),
            )
            .expect("子树命中必须走索引通道");
            assert_eq!(r2.entries.len(), 4);
            assert!(!r2.truncated, "恰好用满不得误报截断");
            std::fs::remove_dir_all(&dir).unwrap();
        }
    }
}
