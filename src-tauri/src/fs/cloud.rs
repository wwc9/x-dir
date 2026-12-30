//! 云占位状态分页补全（shell 属性存储）：std 的属性视图对本进程剥离 reparse/
//! sparse/pinned 等扩展位（见 fs::entry::cloud_state_of 注释），已水合的占位
//! 文件因此与普通文件不可分——「本地可用」状态走 Explorer 同源的 shell 属性
//! 存储 `System.FilePlaceholderStatus` 权威补全（每页 ≤500 条，spawn_blocking
//! 内批量执行；`FILE_READ_ATTRIBUTES` 级查询绝不触发按需水合）。
//!
//! 真机定案值（2026-12-10，OneDrive 个人版 + 企业版双账号采样）：
//! - 文件：0x08 = 云占位（仅联机）、0x0E = 内容在盘（本地可用）、
//!   0x06 = 非 cfapi 占位（普通文件/同步根本身）→ 状态清空
//! - 文件夹按提供商分支（同日四轮坚果云接入实测）：**坚果云 0x0F = 已全部
//!   下载（本地可用，真机 keepass）、0x0E = 云占位（仅联机，真机
//!   cherry-studio/我的坚果云）**——属性存储对坚果云文件夹有判别力；OneDrive
//!   文件夹两态同为 0x0E 无判别力 → 保留 scan 的 ReadOnly 启发式
//!
//! 仅云根目录内的 list_dir 分页走此通道（commands/files.rs 按路径前缀判定），
//! 属性存储查询失败的单条保留 scan 启发式值不中断整页。

use super::entry::{CloudState, FileEntry};

/// System.FilePlaceholderStatus → 占位状态（纯函数配测试，未知值 = None
/// 保留启发式）。文件与文件夹的定案值不同（见模块注释）
fn cloud_state_from_status(v: u32, is_dir: bool, provider: &str) -> Option<CloudState> {
    if is_dir {
        if provider == "nutstore" {
            // 坚果云文件夹两态可判别（真机 keepass 已下载并固定 0x0F / 占位
            // 0x0E）：0x0F = 始终保留（Explorer 实心绿勾）、0x0E = 仅联机
            return match v {
                0x0F => Some(CloudState::Pinned),
                0x0E => Some(CloudState::CloudOnly),
                _ => None,
            };
        }
        // OneDrive 文件夹两态同为 0x0E 无判别力
        return None;
    }
    match v {
        0x08 => Some(CloudState::CloudOnly),
        // 0x0E = 已水合未固定（本地可用）、0x0F = 已水合且用户固定（离线
        // 保存/始终保留，真机 7a16d85b 实测）——三态对齐 Explorer
        0x0E => Some(CloudState::Local),
        0x0F => Some(CloudState::Pinned),
        _ => None,
    }
}

/// 进程级 COM MTA 初始化（CoIncrementMTAUsage 一次性，cookie 不落盘）：
/// 属性存储查询（enrich）与 .lnk 快捷方式解析（files::lnk_target）共用——
/// 任意线程首次 COM 调用前调用，之后线程池全部线程可用 MTA
pub(crate) fn com_mta() {
    #[cfg(windows)]
    {
        use windows::Win32::System::Com::{CO_MTA_USAGE_COOKIE, CoIncrementMTAUsage};
        static MTA: std::sync::Once = std::sync::Once::new();
        MTA.call_once(|| unsafe {
            let _cookie: CO_MTA_USAGE_COOKIE = CoIncrementMTAUsage().unwrap_or_default();
        });
    }
}

/// 属性存储补全统计（诊断日志 2026-12-29）：ok/err = 查询成功/失败条数，
/// 属性值直方图（08 仅联机 / 0E 在盘 / 0F 在盘且固定 / 06 非占位 / xx 其他），
/// 另带首个失败的条目名与 HRESULT。「刷新后云状态消失」的判定依据：err 升高
/// = COM 查询在用户机上失败（单条失败静默保留启发式值 → 状态列空白）。
/// skipped = 时间预算止损后未查的条数（保留启发式值，2026-12-30）
#[derive(Default, Debug)]
pub struct EnrichStats {
    pub ok: u32,
    pub err: u32,
    pub skipped: u32,
    pub s08: u32,
    pub s0e: u32,
    pub s0f: u32,
    pub s06: u32,
    pub other: u32,
    pub first_err: Option<String>,
}

impl EnrichStats {
    /// 直方图文本（诊断行内联）：`08:3 0e:5 0f:1 06:0 xx:0`
    pub fn hist(&self) -> String {
        format!(
            "08:{} 0e:{} 0f:{} 06:{} xx:{}",
            self.s08, self.s0e, self.s0f, self.s06, self.other
        )
    }
}

/// 单条属性存储查询「慢」阈值（2026-12-30 用户机诊断日志实证：OneDrive 忙碌时
/// `SHCreateItemFromParsingName` 单条可达数百 ms，32 个目录条目把 list_dir 拖到
/// 19–26s 而 scan_ms=0）：超时即停止本页余下查询（保留启发式值），下次翻页 /
/// 刷新再试
#[cfg(windows)]
const PROPERTY_SLOW_MS: u128 = 100;
/// 一页云态补全总预算（正常机 ~8ms/条：500 条页 0.5s 内收口；超出部分保留
/// 扫描期属性位启发式值——Co/Lo 仍正确，仅 Pinned 退为 Local）
#[cfg(windows)]
const CLOUD_BUDGET_MS: u128 = 500;
/// 一页共享标记总预算（仅目录条目；共享角标纯装饰，不值得为它拖住列表）
#[cfg(windows)]
const SHARED_BUDGET_MS: u128 = 250;

/// 共享标记补全统计（诊断行 `shared_us=asked=/skip=`）
#[derive(Default, Debug, Clone, Copy)]
pub struct SharedStats {
    pub asked: u32,
    pub skipped: u32,
    pub us: u128,
}

/// 批量补全分页条目的占位状态（单条失败静默保留原值；COM 初始化进程级
/// 一次性（CoIncrementMTAUsage，worker 线程池复用）。provider = 云提供商
/// （"onedrive" | "nutstore"），文件夹判别规则按提供商分支。时间预算止损
/// （PROPERTY_SLOW_MS / CLOUD_BUDGET_MS）：超限后余下条目保留启发式值计入
/// skipped。返回补全统计（诊断日志用）
pub fn enrich_cloud_states(provider: &str, entries: &mut [FileEntry]) -> EnrichStats {
    let mut st = EnrichStats::default();
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::PROPERTYKEY;
        use windows::Win32::UI::Shell::PropertiesSystem::PSGetPropertyKeyFromName;
        use windows::Win32::UI::Shell::{IShellItem2, SHCreateItemFromParsingName};
        use windows::core::PCWSTR;

        com_mta();

        static KEY: std::sync::OnceLock<PROPERTYKEY> = std::sync::OnceLock::new();
        let key = *KEY.get_or_init(|| {
            let name = pw("System.FilePlaceholderStatus");
            let mut k = PROPERTYKEY::default();
            // 注册表属性名恒存在；失败 = 后续查询全部落空（保留启发式）
            unsafe { PSGetPropertyKeyFromName(PCWSTR::from_raw(name.as_ptr()), &mut k) }
                .expect("PSGetPropertyKeyFromName(System.FilePlaceholderStatus)");
            k
        });

        let t_all = std::time::Instant::now();
        let mut slow = false;
        for e in entries.iter_mut() {
            if slow || t_all.elapsed().as_millis() > CLOUD_BUDGET_MS {
                st.skipped += 1;
                continue;
            }
            let w = pw(&e.path);
            let t0 = std::time::Instant::now();
            let status: windows::core::Result<u32> = unsafe {
                SHCreateItemFromParsingName::<
                    windows::core::PCWSTR,
                    Option<&windows::Win32::System::Com::IBindCtx>,
                    IShellItem2,
                >(PCWSTR::from_raw(w.as_ptr()), None)
            }
            .and_then(|item| unsafe { item.GetUInt32(&key) });
            if t0.elapsed().as_millis() > PROPERTY_SLOW_MS {
                slow = true;
            }
            match status {
                Ok(v) => {
                    st.ok += 1;
                    match v {
                        0x08 => st.s08 += 1,
                        0x0E => st.s0e += 1,
                        0x0F => st.s0f += 1,
                        0x06 => st.s06 += 1,
                        _ => st.other += 1,
                    }
                    if let Some(state) = cloud_state_from_status(v, e.is_dir, provider) {
                        e.attrs.cloud_state = Some(state);
                    }
                }
                Err(err) => {
                    st.err += 1;
                    if st.first_err.is_none() {
                        st.first_err = Some(format!("{} {err}", e.name));
                    }
                }
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (provider, entries);
    }
    st
}

fn pw(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Win32 错误码 → 占用三值（纯函数配测试）：打开成功 = 无人占用 Some(false)、
/// 32 = ERROR_SHARING_VIOLATION（他进程持拒绝写删共享的句柄）Some(true)、
/// 其余（拒绝访问/不存在/锁冲突邻近码等）= 探测无效 None（前端不渲染）
fn occupancy_from_win32(code: Option<u32>) -> Option<bool> {
    match code {
        None => Some(false),
        Some(32) => Some(true),
        _ => None,
    }
}

/// 单条占用锁定探测（机制见 enrich_occupied_locks）；非 Windows 恒 None
#[cfg(windows)]
pub fn probe_occupied(path: &str, is_dir: bool) -> Option<bool> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, DELETE, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE,
    };
    use windows::core::PCWSTR;

    let w = pw(&super::path::to_extended(path).to_string_lossy());
    let flags = if is_dir {
        FILE_FLAG_BACKUP_SEMANTICS
    } else {
        windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES(0)
    };
    match unsafe {
        CreateFileW(
            PCWSTR::from_raw(w.as_ptr()),
            DELETE.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            windows::Win32::Storage::FileSystem::FILE_CREATION_DISPOSITION(3), // OPEN_EXISTING
            flags,
            None,
        )
    } {
        Ok(h) => {
            let _ = unsafe { CloseHandle(h) };
            occupancy_from_win32(None)
        }
        Err(e) => occupancy_from_win32(Some((e.code().0 as u32) & 0xFFFF)),
    }
}
#[cfg(not(windows))]
pub fn probe_occupied(_path: &str, _is_dir: bool) -> Option<bool> {
    None
}

/// 批量探测分页条目占用锁定（2026-12-11 十九轮，用户反馈「坚果云还有一个占用
/// 锁定的状态，文件或者文件夹被占用时有一个锁定图标」附 Explorer 绿勾旁黄锁
/// 截图驱动；坚果云注册 NutstoreExt1-5 overlay 由其客户端注入占用知识，本实现
/// 不读私有数据、以 OS 通用信号复现同一语义）：**DELETE 访问 + 全共享打开**
/// （CreateFileW 微秒级，纯元数据操作绝不触发按需水合）——被 Excel/Word 等
/// 办公程序占用的文件以「拒绝写删共享」句柄持有（Word 同款锁法），申请
/// DELETE 访问即撞 ERROR_SHARING_VIOLATION（真机实绩 2026-12-11：截图占用中
/// 的 xlsx 探测 = 32、绿勾 WINCMD.KEY 与 Explorer 正在浏览的目录均成功打开
/// = Explorer 自身句柄全共享不误报）；目录同口径（FILE_FLAG_BACKUP_SEMANTICS
/// 打开，cmd/安装器持目录句柄即命中）。仅探属性存储有占位值的条目——锁定
/// 徽章只与云状态图标同框（与坚果云一致），普通文件不探；探测失败（拒绝
/// 访问/不存在）= None 保守不渲染。每次 list_dir 分页现查无缓存，占用释放
/// 后随刷新翻面
pub fn enrich_occupied_locks(entries: &mut [FileEntry]) {
    #[cfg(windows)]
    for e in entries.iter_mut() {
        if e.attrs.cloud_state.is_some() {
            e.attrs.occupied = probe_occupied(&e.path, e.is_dir);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = entries;
    }
}

/// 局域网共享标记批量补全（2026-12-11「一劳永逸包」2a，Explorer 同款共享
/// 角标）：shell 属性存储 `System.IsShared`（SMB 共享文件夹 = true，OS 标准
/// 属性零提供商依赖）。仅查目录（目录是共享主单元，文件共享罕见且省查询）；
/// 查询失败静默 false。与 enrich 同款属性存储链路（FILE_READ_ATTRIBUTES 级
/// 查询绝不触发按需水合）
///
/// TTL 缓存（2026-12-16 大目录分页优化）：单条 `SHCreateItemFromParsingName`
/// 可达数百 ms（第三方 shell 扩展 DLL 注入查询链），旧路径每次翻页对同批
/// 目录条目原样重查——10 子目录 ×20 页 = 200 次 COM 级查询。命中窗口（15s，
/// 与人类操作共享状态的频率对齐）内翻页直接复用；`fresh`（用户显式刷新，
/// force=true）绕过缓存现查。缓存读写均不持任何其他锁，绝不与全局快照锁
/// 互嵌（无死锁面）
///
/// 阶段二：COM 查询在缓存锁外逐条执行（单条可达数百 ms，锁内执行会把
/// 翻页路径串行化），随后回写条目与缓存。**时间预算止损**（2026-12-30 用户机
/// 诊断日志实证：OneDrive 忙碌时该查询单条数百 ms，32 个目录条目把 list_dir
/// 拖到 19–26s——日志 scan_ms=0、prov_us 微秒级，时间全在此处且此前未计时）：
/// 单条超 PROPERTY_SLOW_MS 或累计超 SHARED_BUDGET_MS 即停止，余下条目不查
/// 也不入缓存（共享角标暂缺，下次翻页 / 刷新再试）。返回统计供诊断行
#[cfg(windows)]
pub fn enrich_shared_marks(entries: &mut [FileEntry], fresh: bool) -> SharedStats {
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::UI::Shell::PropertiesSystem::PSGetPropertyKeyFromName;
    use windows::Win32::UI::Shell::{IShellItem2, SHCreateItemFromParsingName};
    use windows::core::PCWSTR;

    let mut stats = SharedStats::default();
    com_mta();
    static KEY: std::sync::OnceLock<PROPERTYKEY> = std::sync::OnceLock::new();
    let key = *KEY.get_or_init(|| {
        let name = pw("System.IsShared");
        let mut k = PROPERTYKEY::default();
        unsafe { PSGetPropertyKeyFromName(PCWSTR::from_raw(name.as_ptr()), &mut k) }
            .expect("PSGetPropertyKeyFromName(System.IsShared)");
        k
    });
    let now = std::time::Instant::now();
    // 阶段一（缓存锁内纯查表）：命中的直接答题，只有未命中目录条目进查询清单
    let mut misses: Vec<(usize, String)> = Vec::new();
    {
        let mut cache = shared_marks_cache()
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        for (i, e) in entries.iter_mut().enumerate() {
            if !e.is_dir {
                continue;
            }
            match cache.lookup(&e.path, now, fresh) {
                Some(v) => e.attrs.shared = v,
                None => misses.push((i, e.path.clone())),
            }
        }
    }
    if misses.is_empty() {
        return stats;
    }
    let t_all = std::time::Instant::now();
    let mut results: Vec<bool> = Vec::with_capacity(misses.len());
    for (_, p) in &misses {
        if t_all.elapsed().as_millis() > SHARED_BUDGET_MS {
            break;
        }
        let w = pw(p);
        let t0 = std::time::Instant::now();
        let v = unsafe {
            SHCreateItemFromParsingName::<
                windows::core::PCWSTR,
                Option<&windows::Win32::System::Com::IBindCtx>,
                IShellItem2,
            >(PCWSTR::from_raw(w.as_ptr()), None)
            .ok()
            .and_then(|item| item.GetBool(&key).ok())
        }
        .is_some_and(|b| b.as_bool());
        results.push(v);
        if t0.elapsed().as_millis() > PROPERTY_SLOW_MS {
            break;
        }
    }
    stats.asked = results.len() as u32;
    stats.skipped = (misses.len() - results.len()) as u32;
    stats.us = t_all.elapsed().as_micros();
    let mut cache = shared_marks_cache()
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    for ((i, p), v) in misses.iter().zip(results) {
        entries[*i].attrs.shared = v;
        cache.store(p, v, now);
    }
    stats
}

#[cfg(not(windows))]
pub fn enrich_shared_marks(entries: &mut [FileEntry], fresh: bool) -> SharedStats {
    let _ = (entries, fresh);
    SharedStats::default()
}

#[cfg(windows)]
fn shared_marks_cache() -> &'static std::sync::Mutex<SharedMarksCache> {
    static C: std::sync::OnceLock<std::sync::Mutex<SharedMarksCache>> = std::sync::OnceLock::new();
    C.get_or_init(|| std::sync::Mutex::new(SharedMarksCache::default()))
}

/// 共享标记 TTL 缓存（进程级，键 = 路径小写）：窗口 15s——共享状态由人操作
/// SMB/网络发现驱动，变更频率以分钟计；显式刷新（fresh）即绕过。条目上限
/// 4096 LRU（万级目录的子目录集亦能整批常驻，内存 ≈ 每条 ~100 B 量级）
#[cfg(windows)]
#[derive(Default)]
struct SharedMarksCache {
    map: std::collections::HashMap<String, (std::time::Instant, bool)>,
    order: std::collections::VecDeque<String>,
}

#[cfg(windows)]
const SHARED_TTL: std::time::Duration = std::time::Duration::from_secs(15);
#[cfg(windows)]
const SHARED_CAP: usize = 4096;

#[cfg(windows)]
impl SharedMarksCache {
    fn lookup(&mut self, path: &str, now: std::time::Instant, fresh: bool) -> Option<bool> {
        if fresh {
            return None; // 显式刷新：一律现查（结果仍回写）
        }
        let key = path.to_lowercase();
        let v = match self.map.get(&key) {
            Some((at, v)) if now.duration_since(*at) < SHARED_TTL => Some(*v),
            _ => None,
        };
        if v.is_some() {
            self.order.retain(|k| k != &key);
            self.order.push_back(key);
        }
        v
    }

    fn store(&mut self, path: &str, shared: bool, now: std::time::Instant) {
        let key = path.to_lowercase();
        self.order.retain(|k| k != &key);
        self.map.insert(key.clone(), (now, shared));
        self.order.push_back(key);
        while self.order.len() > SHARED_CAP {
            if let Some(old) = self.order.pop_front() {
                self.map.remove(&old);
            } else {
                break; // 两集合失配（理论不可达）：让出而非空转
            }
        }
    }
}

/// 云占位项 pin 状态设置（2026-12-10 用户需求「右键文件进行离线保存或者
/// 释放空间」）：`pinned = true` 离线保存（PINNED——客户端立即开始下载并
/// 常驻本地）、`false` 释放空间（UNPINNED——客户端将内容回收云端留占位）。
/// 走 cfapi `CfSetPinState`（OneDrive/坚果云云桥等所有 Cloud Files 提供商
/// 通用；客户端异步完成实际下载/回收，状态随下次刷新跟进）。句柄以
/// FILE_READ_ATTRIBUTES 打开（不带 OPEN_REPARSE_POINT，cfapi 合同）——纯
/// 元数据操作，绝不触发按需水合。`recurse` 对文件夹递归整树生效
#[cfg(windows)]
pub fn set_pin_state(path: &str, pinned: bool, recurse: bool) -> Result<(), String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::CloudFilters::{
        CF_PIN_STATE_PINNED, CF_PIN_STATE_UNPINNED, CF_SET_PIN_FLAG_NONE, CF_SET_PIN_FLAG_RECURSE,
        CfSetPinState,
    };
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE,
        FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    use windows::core::PCWSTR;
    let w = pw(path);
    let handle = unsafe {
        CreateFileW(
            PCWSTR::from_raw(w.as_ptr()),
            FILE_READ_ATTRIBUTES.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            windows::Win32::Storage::FileSystem::FILE_CREATION_DISPOSITION(3), // OPEN_EXISTING
            FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
    }
    .map_err(|e| e.to_string())?;
    let state = if pinned {
        CF_PIN_STATE_PINNED
    } else {
        CF_PIN_STATE_UNPINNED
    };
    let flags = if recurse {
        CF_SET_PIN_FLAG_RECURSE
    } else {
        CF_SET_PIN_FLAG_NONE
    };
    let r = unsafe { CfSetPinState(handle, state, flags, None) };
    let _ = unsafe { CloseHandle(handle) };
    r.map_err(|e| e.to_string())
}

#[cfg(not(windows))]
pub fn set_pin_state(_path: &str, _pinned: bool, _recurse: bool) -> Result<(), String> {
    Err("not supported".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placeholder_status_maps_three_states() {
        // 真机定案值（2026-12-10）：文件 0x08 = 云占位、0x0E = 内容在盘、
        // 0x06 = 非占位
        assert_eq!(
            cloud_state_from_status(0x08, false, "onedrive"),
            Some(CloudState::CloudOnly)
        );
        assert_eq!(
            cloud_state_from_status(0x0E, false, "nutstore"),
            Some(CloudState::Local)
        );
        // 0x0F = 已水合且用户固定（离线保存，真机 7a16d85b 实测）= 始终保留
        assert_eq!(
            cloud_state_from_status(0x0F, false, "nutstore"),
            Some(CloudState::Pinned)
        );
        assert_eq!(cloud_state_from_status(0x06, false, "nutstore"), None);
        // 未知值保守回落 None（保留 scan 启发式）
        assert_eq!(cloud_state_from_status(0x02, false, "onedrive"), None);
        assert_eq!(cloud_state_from_status(0, false, "onedrive"), None);
    }

    #[test]
    fn nutstore_folder_status_discriminates() {
        // 坚果云文件夹两态可判别（真机 keepass 已下载并固定 0x0F / 占位 0x0E）
        assert_eq!(
            cloud_state_from_status(0x0F, true, "nutstore"),
            Some(CloudState::Pinned)
        );
        assert_eq!(
            cloud_state_from_status(0x0E, true, "nutstore"),
            Some(CloudState::CloudOnly)
        );
        // OneDrive 文件夹两态同为 0x0E 无判别力 → None（保留 ReadOnly 启发式）
        assert_eq!(cloud_state_from_status(0x0E, true, "onedrive"), None);
        assert_eq!(cloud_state_from_status(0x0F, true, "onedrive"), None);
    }

    #[test]
    fn occupancy_error_mapping() {
        // 打开成功 = 无人占用；32 = 共享冲突（被占用）；其余错误 = 未知
        assert_eq!(occupancy_from_win32(None), Some(false));
        assert_eq!(occupancy_from_win32(Some(32)), Some(true));
        // 拒绝访问 5 / 不存在 2 / 锁冲突邻近码 33（ERROR_LOCK_VIOLATION）保守归未知
        assert_eq!(occupancy_from_win32(Some(5)), None);
        assert_eq!(occupancy_from_win32(Some(2)), None);
        assert_eq!(occupancy_from_win32(Some(33)), None);
    }

    /// DELETE+全共享探测往返（真句柄）：持「拒绝写删共享」句柄（Word 同款
    /// 锁法，FILE_SHARE_READ）= 占用命中，释放 = 无占用；文件与目录（
    /// FILE_FLAG_BACKUP_SEMANTICS 句柄）两形态同口径
    #[cfg(windows)]
    #[test]
    fn occupied_probe_roundtrip_detects_delete_denying_handles() {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Foundation::{CloseHandle, GENERIC_READ};
        use windows::Win32::Storage::FileSystem::{
            CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_READ,
        };
        use windows::core::PCWSTR;

        let tmp = std::env::temp_dir().join(format!("xdir-cloud-occ-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let dir = tmp.join("d");
        std::fs::create_dir_all(&dir).unwrap();
        let file = tmp.join("f.txt");
        std::fs::write(&file, b"x").unwrap();
        let probe_dir = dir.to_str().unwrap().to_string();
        let probe_file = file.to_str().unwrap().to_string();

        // 无占用基线：文件与目录均可打开
        assert_eq!(probe_occupied(&probe_file, false), Some(false));
        assert_eq!(probe_occupied(&probe_dir, true), Some(false));

        // 持拒绝写删共享句柄 → DELETE 探测共享冲突；释放后翻回无占用
        let hold = |p: &std::path::Path, is_dir: bool| unsafe {
            let w: Vec<u16> = p
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            CreateFileW(
                PCWSTR::from_raw(w.as_ptr()),
                GENERIC_READ.0,
                FILE_SHARE_READ,
                None,
                windows::Win32::Storage::FileSystem::FILE_CREATION_DISPOSITION(3),
                if is_dir {
                    FILE_FLAG_BACKUP_SEMANTICS
                } else {
                    windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES(0)
                },
                None,
            )
            .unwrap()
        };
        let fh = hold(&file, false);
        assert_eq!(probe_occupied(&probe_file, false), Some(true));
        let _ = unsafe { CloseHandle(fh) };
        assert_eq!(probe_occupied(&probe_file, false), Some(false));

        let dh = hold(&dir, true);
        assert_eq!(probe_occupied(&probe_dir, true), Some(true));
        let _ = unsafe { CloseHandle(dh) };
        assert_eq!(probe_occupied(&probe_dir, true), Some(false));

        std::fs::remove_dir_all(&tmp).unwrap();
    }
}

#[cfg(all(test, windows))]
mod shared_cache_tests {
    use super::*;

    #[test]
    fn ttl_window_hits_then_expires() {
        let mut c = SharedMarksCache::default();
        let t0 = std::time::Instant::now();
        c.store("C:/d", true, t0);
        assert_eq!(c.lookup("c:/D", t0, false), Some(true)); // 大小写归一命中
        assert_eq!(
            c.lookup(
                "C:/d",
                t0 + SHARED_TTL - std::time::Duration::from_millis(1),
                false
            ),
            Some(true)
        );
        assert_eq!(
            c.lookup(
                "C:/d",
                t0 + SHARED_TTL + std::time::Duration::from_millis(1),
                false
            ),
            None
        );
    }

    #[test]
    fn fresh_bypasses_but_keeps_cache() {
        let mut c = SharedMarksCache::default();
        let t0 = std::time::Instant::now();
        c.store("C:/d", true, t0);
        assert_eq!(c.lookup("C:/d", t0, true), None); // 显式刷新绕过
        assert_eq!(c.lookup("C:/d", t0, false), Some(true)); // 绕过不清缓存
    }

    #[test]
    fn lru_cap_evicts_oldest() {
        let mut c = SharedMarksCache::default();
        let t0 = std::time::Instant::now();
        for i in 0..SHARED_CAP as u32 {
            c.store(&format!("C:/d/{i}"), true, t0);
        }
        c.store("C:/d/first", true, t0); // 再插一条挤掉最旧
        let evicted = format!("C:/d/{}", 0);
        let kept = format!("C:/d/{}", SHARED_CAP as u32 - 1);
        assert_eq!(c.map.len(), SHARED_CAP);
        assert!(c.lookup(&evicted, t0, false).is_none());
        assert_eq!(c.lookup(&kept, t0, false), Some(true));
    }

    #[test]
    fn store_updates_existing_without_dup_order() {
        let mut c = SharedMarksCache::default();
        let t0 = std::time::Instant::now();
        c.store("C:/d", true, t0);
        c.store("C:/D", false, t0); // 同键改值：order 不重复入队
        assert_eq!(c.order.len(), 1);
        assert_eq!(c.lookup("c:/d", t0, false), Some(false));
    }
}
