//! shell overlay 角标「挨个问」通道（2026-12-11 用户需求「把挨个问这一条
//! 加上」「和资源管理器一样的通道和展示方式」驱动）：Explorer 显示各软件的角标
//! 与状态列，靠的是每家软件按 shell 扩展协议注册的 `IShellIconOverlayIdentifier`
//! 处理器（HKLM/HKCU `Explorer\ShellIconOverlayIdentifiers`，Explorer 对每个
//! 文件现场询问 IsMemberOf）。本模块把 x-dir 变成同类宿主：枚举注册表全量
//! 处理器（不受系统 15 overlay 槽位限制——真机 23 个处理器 Explorer 已挤掉
//! 8 个，OneDrive 以空格前缀名插队抢槽，坚果云五个处理器全无槽位），逐文件
//! 询问全部认领。加密软件的锁、共享角标、任意同步盘角标零适配自动出现——
//! 语义无需解析，前端只渲染处理器自报的图标。
//!
//! **状态列角色分类（二十轮，Explorer 状态列复刻）**：真机定案 Explorer 状态
//! 列 = 基础占位状态图标（cfapi FilePlaceholderStatus，x-dir cloudState 已有）
//! ＋提供商自定义状态图标（金锁/蓝箭头，来源 = 处理器认领，图标文件名自带
//! 语义：NutstoreUpToDate/Syncing/Pending/Readonly/Online.ico）。按 GetOverlayInfo
//! 图标路径名分类认领角色——**Replace**（同步中瞬态：替换基础图标）、**Append**
//! （锁定/待处理等修饰：与基础图标并排）、**Skip**（与基础状态重复：不渲染）。
//! 真机实绩：key1=[Ext1 UpToDate]→Skip→纯绿勾、wwc（内容被 Excel 占用阻塞）
//! = [Ext3 Pending]→Append→绿勾+金锁 = Explorer 逐像素一致；OneDrive 处理器
//! 在本进程同样认领（根目录→OneDrive3），dll 资源图标无名 → Skip 回落基础
//! 状态（安全降级不堆积）。
//!
//! ⚠ 认领判定必须走裸 vtable 拿原始 HRESULT：windows-core 的 Result 转换
//! 按符号位判成败，S_OK(0)/S_FALSE(1) 同为 `Ok(())`——安全包装区分不了
//! 「认领/不认领」（首轮实装把全系统处理器都误读为认领的根因）。
//!
//! 护栏（性能三铁律）：处理器清单与角标图进程级缓存；单次 IsMemberOf 实测
//! 超 `SLOW_IS_MEMBER_MS` 即坐冷板（到期回队，连续慢冷却翻倍，见 BenchBoard）；
//! 无图可画的处理器不问；单批总耗时超预算即截断返回；加载/提取失败静默跳过。
//! COM MTA 共用 fs::cloud::com_mta。批内 CoCreate 现建现用不缓存接口指针
//! （COM 包装非 Send；现建 µs 级）。

use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::OnceLock;
use std::time::Instant;

/// 单次 IsMemberOf 拉黑阈值：超过即视为慢处理器（个别处理器会联网/查库），
/// 本进程后续整页询问跳过它——宁可少角标不卡列表
#[cfg(windows)]
const SLOW_IS_MEMBER_MS: u128 = 150;

/// 慢处理器「坐冷板」板（2026-12-30 用户机诊断日志实证：一次卡顿里 OneDrive1–7 /
/// EnhancedStorageShell / Offline Files 全部单次超阈值被**永久**拉黑——24 秒内
/// 60+ 条 `handler slow → blacklisted`，此后 claims=0、状态列整进程消失，只有
/// 重启能救；Explorer 从不因慢永久放弃处理器）：单次 IsMemberOf 超
/// `SLOW_IS_MEMBER_MS` 即坐冷板，到期自动回队再试；连续慢则冷却翻倍
/// （30s→60s→…→上限 8min），一批内全程不慢则 strikes 衰减——系统忙时少问、
/// 恢复后自己回来。纯逻辑结构（now 注入）配测试
#[cfg(any(windows, test))]
#[derive(Default)]
struct BenchBoard {
    map: HashMap<String, (u32, Option<Instant>)>,
}

#[cfg(any(windows, test))]
impl BenchBoard {
    /// 冷却时长：30s × 2^(strikes-1)，封顶 8min
    fn cooldown(strikes: u32) -> std::time::Duration {
        let shift = strikes.clamp(1, 5) - 1;
        std::cmp::min(
            std::time::Duration::from_secs(30) * (1u32 << shift),
            std::time::Duration::from_secs(8 * 60),
        )
    }

    fn is_benched(&self, id: &str, now: Instant) -> bool {
        self.map
            .get(id)
            .and_then(|(_, until)| *until)
            .is_some_and(|until| now < until)
    }

    /// 记一次慢：strikes +1、冷却重新计时，返回 (strikes, 冷却时长)
    fn record_slow(&mut self, id: &str, now: Instant) -> (u32, std::time::Duration) {
        let e = self.map.entry(id.to_string()).or_insert((0, None));
        e.0 = (e.0 + 1).min(5);
        let cd = Self::cooldown(e.0);
        e.1 = now.checked_add(cd);
        (e.0, cd)
    }

    /// 一批内全程不慢：strikes 衰减，归零出表
    fn record_ok(&mut self, id: &str) {
        if let Some(e) = self.map.get_mut(id) {
            e.0 = e.0.saturating_sub(1);
            if e.0 == 0 {
                self.map.remove(id);
            }
        }
    }
}

/// 单次批量询问总时间预算：超过即停止询问、只返回已问路径（未问路径前端
/// 视为未问过，下次可见窗口请求 / 换目录重问自然补上）。防「处理器集体
/// 中速（单次 <150ms 不触发坐冷板）× 48 路径 × 全部处理器」把一批拖到数十秒
#[cfg(windows)]
const BATCH_BUDGET_MS: u128 = 800;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OverlayHandlerBadge {
    /// 注册表键名（去首尾空白；语义身份 = 前端角标图缓存键）
    pub id: String,
    /// 角标图（data URL；逐档提取至字形长边 ≥ GLYPH_TARGET，见 handler_icon）；
    /// 加载/提取失败 = None（该处理器认领的文件不出角标）
    pub png: Option<String>,
}

/// 状态列角色（图标路径名分类，见模块头）
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OverlayStateRole {
    /// 同步中瞬态：替换基础占位状态图标（坚果云 Syncing 蓝箭头）
    Replace,
    /// 附加修饰：与基础图标并排（坚果云 Pending 金锁 / Readonly 只读锁）
    Append,
    /// 与基础状态重复：不渲染（坚果云 UpToDate 绿勾 = cloudState 已表达）
    Skip,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OverlayStateBadge {
    pub id: String,
    pub role: OverlayStateRole,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OverlayBadge {
    pub path: String,
    /// 首个认领处理器 id（图标角标用，Explorer 槽位序）；无人认领 = None
    pub overlay: Option<String>,
    /// 全部非 Skip 认领的状态徽章（状态列组合渲染用，处理器序）
    pub states: Vec<OverlayStateBadge>,
}

#[cfg(windows)]
fn pw(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 处理器清单条目：raw = 注册表原始键名（前导空格 = Explorer 插队语义，
/// 槽位序按它排序），id = 去空白展示/缓存键
#[cfg(windows)]
type HandlerEntry = (String, String, Option<windows::core::GUID>);

/// 注册表枚举缓存（HKLM+HKCU 合并按原始键名排序 ≈ Explorer 槽位序）。
/// None = 已枚举且为空（未装任何客户端的常态），区别于「尚未枚举」
#[cfg(windows)]
static REGISTRY: OnceLock<Mutex<Option<Vec<HandlerEntry>>>> = OnceLock::new();

/// 处理器图标缓存条目：[PNG data URL, 图标资源路径]
#[cfg(windows)]
type HandlerIconInfo = (String, String);

/// 处理器图标缓存（键名 → 条目；提取失败也缓存）
#[cfg(windows)]
static ICONS: OnceLock<Mutex<HashMap<String, Option<HandlerIconInfo>>>> = OnceLock::new();

/// 慢处理器坐冷板板（进程级；语义见 BenchBoard——到期回队，不再永久拉黑）
#[cfg(windows)]
static BENCH: OnceLock<Mutex<BenchBoard>> = OnceLock::new();

/// 槽位仿真缓存（键名 → 槽位 1..=15；无槽位 = 键缺失）：Explorer 的文件
/// 图标角标只画「有槽位」的处理器——注册表排序序前 15 个可加载者各占一槽
/// （**加载失败者也占槽不出图**：真机 Workspace×6 GetOverlayInfo 全 E_FAIL
/// 仍占 1-6 槽，把坚果云五处理器挤出 15 槽 = Explorer 文件图标无角标而状态
/// 列有金锁并存的实测根因）。角标门控仿真此规则
#[cfg(windows)]
static SLOTS: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();

#[cfg(windows)]
fn registry_cache() -> &'static Mutex<Option<Vec<HandlerEntry>>> {
    REGISTRY.get_or_init(|| Mutex::new(None))
}

#[cfg(windows)]
fn icons_cache() -> &'static Mutex<HashMap<String, Option<HandlerIconInfo>>> {
    ICONS.get_or_init(Mutex::default)
}

#[cfg(windows)]
fn bench_board() -> &'static Mutex<BenchBoard> {
    BENCH.get_or_init(Mutex::default)
}

/// 本进程内至少认领成功过一次的处理器（诊断用：IsMemberOf 从「能认领」翻为
/// 「报错」才值得 Warn——见 overlay_badges 尾部）
#[cfg(windows)]
static CLAIMED: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();

#[cfg(windows)]
fn mark_claimed(id: &str) {
    CLAIMED
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(id.to_string());
}

#[cfg(windows)]
fn has_claimed(id: &str) -> bool {
    CLAIMED
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .contains(id)
}

#[cfg(windows)]
fn slots_cache() -> &'static Mutex<HashMap<String, u32>> {
    SLOTS.get_or_init(Mutex::default)
}

/// 槽位仿真（首次现算）：排序序遍历，CLSID 可加载（CoCreate 成功）者依次
/// 占槽，至 15 为止；加载失败/无 CLSID/超槽者无槽位
#[cfg(windows)]
fn slots_cached() -> HashMap<String, u32> {
    let mut cache = slots_cache().lock().unwrap_or_else(|p| p.into_inner());
    if cache.is_empty() {
        let mut slot = 1u32;
        for (_, id, clsid) in handlers_cached() {
            if slot > 15 {
                break;
            }
            if let Some(g) = clsid
                && create_ident(&g).is_some()
            {
                cache.insert(id, slot);
                slot += 1;
            }
        }
    }
    cache.clone()
}

/// 图标路径名 → 状态角色（纯函数配测试）。判定序列 = Skip → Replace →
/// Append（默认回落）：Skip/Replace 命中关键词优先于 Append
pub fn classify_state_role(icon_path: Option<&str>) -> OverlayStateRole {
    const SKIP: &[&str] = &[
        "uptodate", "synced", "insync", "updated", "done", "ok", "online", "offline", "cloud",
        "normal", "none",
    ];
    const REPLACE: &[&str] = &[
        "syncing",
        "inprogress",
        "uploading",
        "downloading",
        "transfer",
        "progress",
    ];
    let Some(p) = icon_path else {
        // 无图标资源可渲染（GetOverlayInfo 失败）→ Skip（没图可画）
        return OverlayStateRole::Skip;
    };
    let base = p
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(p)
        .to_ascii_lowercase();
    // 资源式图标（dll/exe，如 OneDrive FileSyncShell64.dll 的状态字形）：
    // 名字不可辨但认领本身就是提供商报告的状态 → Replace（提供商自有状态
    // 字形顶替基础图标 = Explorer 状态列对 dll 态提供商的同款呈现）
    if base.ends_with(".dll") || base.ends_with(".exe") {
        return OverlayStateRole::Replace;
    }
    if SKIP.iter().any(|k| base.contains(k)) {
        OverlayStateRole::Skip
    } else if REPLACE.iter().any(|k| base.contains(k)) {
        OverlayStateRole::Replace
    } else {
        // Append = 默认回落（pending/lock/readonly/error 等修饰 + 未知命名
        // 的独立 .ico/.png：宁多展示不丢状态）
        OverlayStateRole::Append
    }
}

/// 枚举注册表全量 overlay 处理器（HKLM+HKCU，按原始键名排序；CLSID 重复
/// 跨 hive 去重取先者）。键默认值 = CLSID 串（**必须 RegOpen 子键后读**，
/// 父键无默认值——首版全 NULL 的实绩教训），解析失败的处理器保留占位
/// （id 进清单供展示，ask 时自然跳过）——清单完整性优先
#[cfg(windows)]
fn registered_handlers() -> Vec<HandlerEntry> {
    use windows::Win32::System::Com::CLSIDFromString;
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, REG_SZ, REG_VALUE_TYPE, RegCloseKey,
        RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW,
    };
    use windows::core::{PCWSTR, PWSTR};

    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<HandlerEntry> = Vec::new();
    let roots = [
        (
            HKEY_LOCAL_MACHINE,
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\ShellIconOverlayIdentifiers",
        ),
        (
            HKEY_CURRENT_USER,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\ShellIconOverlayIdentifiers",
        ),
    ];
    for (root, sub) in roots {
        let subw = pw(sub);
        let mut hkey = HKEY::default();
        if unsafe {
            RegOpenKeyExW(
                root,
                PCWSTR::from_raw(subw.as_ptr()),
                None,
                KEY_READ,
                &mut hkey,
            )
        }
        .is_err()
        {
            continue;
        }
        let mut index = 0u32;
        loop {
            let mut name = [0u16; 256];
            let mut len = name.len() as u32;
            let status = unsafe {
                RegEnumKeyExW(
                    hkey,
                    index,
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
            index += 1;
            let raw = String::from_utf16_lossy(&name[..len as usize]);
            let id = raw.trim().to_string();
            if id.is_empty() || !seen.insert(id.to_lowercase()) {
                continue;
            }
            // 打开子键读默认值（= CLSID 串）
            let namew = pw(&raw);
            let mut ck = HKEY::default();
            if unsafe {
                RegOpenKeyExW(
                    hkey,
                    PCWSTR::from_raw(namew.as_ptr()),
                    None,
                    KEY_READ,
                    &mut ck,
                )
            }
            .is_err()
            {
                continue;
            }
            let valw = pw("");
            let pc = PCWSTR::from_raw(valw.as_ptr());
            let mut ty = REG_VALUE_TYPE(0);
            let mut n = 0u32;
            let clsid =
                if unsafe { RegQueryValueExW(ck, pc, None, Some(&mut ty), None, Some(&mut n)) }
                    .is_ok()
                    && ty == REG_SZ
                    && n > 0
                {
                    let mut buf = vec![0u8; n as usize];
                    if unsafe {
                        RegQueryValueExW(ck, pc, None, None, Some(buf.as_mut_ptr()), Some(&mut n))
                    }
                    .is_ok()
                    {
                        let units: Vec<u16> = buf[..n as usize]
                            .as_chunks::<2>()
                            .0
                            .iter()
                            .map(|c| u16::from_le_bytes([c[0], c[1]]))
                            .take_while(|&c| c != 0)
                            .collect();
                        unsafe {
                            CLSIDFromString(PCWSTR::from_raw(
                                pw(String::from_utf16_lossy(&units).trim()).as_ptr(),
                            ))
                        }
                        .ok()
                    } else {
                        None
                    }
                } else {
                    None
                };
            let _ = unsafe { RegCloseKey(ck) };
            out.push((raw, id, clsid));
        }
        let _ = unsafe { RegCloseKey(hkey) };
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// 处理器清单缓存读取（首次现枚举）
#[cfg(windows)]
fn handlers_cached() -> Vec<HandlerEntry> {
    let mut cache = registry_cache().lock().unwrap_or_else(|p| p.into_inner());
    if cache.is_none() {
        *cache = Some(registered_handlers());
    }
    cache.clone().unwrap_or_default()
}

/// CoCreate 处理器实例（批内现建现用；失败 None）
#[cfg(windows)]
fn create_ident(
    clsid: &windows::core::GUID,
) -> Option<windows::Win32::UI::Shell::IShellIconOverlayIdentifier> {
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    unsafe { CoCreateInstance(clsid, None, CLSCTX_INPROC_SERVER).ok() }
}

/// 提取候选档位（升序逐档试到达标为止）。真机矩阵（2026-12-29「状态图标有点
/// 模糊」）：OneDrive FileSyncShell64.dll 的 32/64/128 档字形仅 15/18/25px——只有
/// 256 档才有 48px 真实细节；坚果云 / 离线文件等 .ico 在 128 档已有 44–59px
#[cfg(windows)]
const ICON_SIZES: [u32; 4] = [32, 64, 128, 256];

/// 字形长边目标（设备像素）：状态列图标框 14 CSS px × DPR 3.4 封顶——此前
/// 恒提 32 档，DPR 2.5 下 15px 字形被拉到 35 设备像素放大 2.3 倍必糊
#[cfg(any(windows, test))]
const GLYPH_TARGET: u32 = 48;

/// 选档纯函数：候选按提取档位升序给出 (档位, 裁剪后字形长边)，返回应采用
/// 的下标——字形长边 ≥ 目标的最小档（PNG 最小）；全不达标则字形最大的那档
/// （并列取大画布，缩放抗锯齿更好）；空表 = None
#[cfg(any(windows, test))]
fn pick_icon_size(cands: &[(u32, u32)]) -> Option<usize> {
    let mut best: Option<(usize, u32, u32)> = None; // (下标, 字形长边, 档位)
    for (i, &(size, long)) in cands.iter().enumerate() {
        if long >= GLYPH_TARGET {
            return Some(i);
        }
        let better = match best {
            None => true,
            Some((_, bl, bs)) => long > bl || (long == bl && size > bs),
        };
        if better {
            best = Some((i, long, size));
        }
    }
    best.map(|(i, _, _)| i)
}

/// 处理器图标（GetOverlayInfo → SHDefExtractIconW 逐档提取至字形长边达标
/// → PNG data URL + 图标资源路径留存供状态角色分类，进程级缓存）。
/// 任一环失败 = None
#[cfg(windows)]
fn handler_icon(
    id: &str,
    ident: &windows::Win32::UI::Shell::IShellIconOverlayIdentifier,
) -> Option<(String, String)> {
    if let Some(v) = icons_cache()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(id)
        .cloned()
    {
        return v;
    }
    use windows::Win32::UI::Shell::{ISIOI_ICONFILE, ISIOI_ICONINDEX};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};
    use windows::core::PCWSTR;

    let info: Option<HandlerIconInfo> = unsafe {
        let mut buf = [0u16; 1040];
        let mut index = 0i32;
        let mut flags = ISIOI_ICONFILE | ISIOI_ICONINDEX;
        if ident
            .GetOverlayInfo(&mut buf, &mut index, &mut flags)
            .is_err()
        {
            None
        } else {
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let path = String::from_utf16_lossy(&buf[..end]);
            if path.is_empty() {
                None
            } else {
                let w = pw(&path);
                let mut pngs: Vec<(Vec<u8>, u32)> = Vec::with_capacity(ICON_SIZES.len());
                let mut cands: Vec<(u32, u32)> = Vec::with_capacity(ICON_SIZES.len());
                for size in ICON_SIZES {
                    let mut hicon = HICON::default();
                    let hr = windows::Win32::UI::Shell::SHDefExtractIconW(
                        PCWSTR::from_raw(w.as_ptr()),
                        index,
                        0,
                        Some(&mut hicon),
                        None,
                        size,
                    );
                    if hr.is_ok() && !hicon.is_invalid() {
                        let png = crate::icons::hicon_to_png_trimmed(hicon);
                        let _ = DestroyIcon(hicon);
                        if let Some((p, gw, gh)) = png {
                            let long = gw.max(gh);
                            cands.push((size, long));
                            pngs.push((p, size));
                            // 达标即停：更大档位只剩体积没有收益
                            if long >= GLYPH_TARGET {
                                break;
                            }
                        }
                    }
                }
                pick_icon_size(&cands)
                    .and_then(|i| pngs.get(i))
                    .map(|(p, _)| (crate::icons::png_data_url(p), path))
            }
        }
    };
    icons_cache()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(id.to_string(), info.clone());
    info
}

/// 文件属性位（IsMemberOf 的 dwAttrib 参数；处理器用它区分目录/隐藏等）。
/// 读不到 = 0。std 视图的扩展位剥离不影响处理器判定（它们查的是自己的
/// 路径规则/数据库，DIRECTORY 位是关键且保留）
#[cfg(windows)]
fn attributes_of(path: &str) -> u32 {
    std::fs::metadata(crate::fs::path::to_extended(path))
        .map(|m| std::os::windows::fs::MetadataExt::file_attributes(&m))
        .unwrap_or(0)
}

/// 批量询问：逐路径逐处理器 IsMemberOf（裸 vtable 原始 HRESULT，S_OK(0) =
/// 认领），收集全部认领（处理器序 = Explorer 槽位序近似）。返回清单与入参
/// **前缀同序**（时间预算内问完的路径；预算耗尽即截断——未问路径不返回，
/// 前端视为未问过，下次可见窗口请求 / 换目录重问自然补上）：
/// overlay = 首个「有槽位」认领（**图标角标槽位门控**——Explorer 只给前 15 个
/// 可加载处理器画文件图标角标，坚果云全无槽位故其状态只走状态列，与
/// Explorer 文件图标无角标实测一致）；states = 非 Skip 认领按角色分类（状态列
/// 组合渲染，**不受槽位门控**——金锁无槽位也在状态列呈现）。无人认领 =
/// overlay None / states 空
#[cfg(windows)]
pub fn overlay_badges(paths: &[String]) -> Vec<OverlayBadge> {
    use windows::core::PCWSTR;

    crate::fs::cloud::com_mta();
    let handlers = handlers_cached();
    let slots = slots_cached();
    let now = Instant::now();
    let benched: Vec<String> = {
        let board = bench_board().lock().unwrap_or_else(|p| p.into_inner());
        handlers
            .iter()
            .filter(|(_, id, _)| board.is_benched(id, now))
            .map(|(_, id, _)| id.clone())
            .collect()
    };
    // 批内现建实例：坐冷板期的跳过；**无图可画的处理器不问**（GetOverlayInfo /
    // 提取失败 = 认领也渲染不出任何徽章：角色 Skip + 角标图缺失，询问只付
    // 慢的代价——用户机 .WorkspaceExt×6 全在此列且照样被拖慢坐冷板）
    struct Live {
        id: String,
        ident: windows::Win32::UI::Shell::IShellIconOverlayIdentifier,
    }
    let mut live: Vec<Live> = Vec::new();
    for (_, id, clsid) in &handlers {
        if benched.iter().any(|b| b == id) {
            continue;
        }
        if let Some(ident) = clsid.as_ref().and_then(create_ident)
            && handler_icon(id, &ident).is_some()
        {
            live.push(Live {
                id: id.clone(),
                ident,
            });
        }
    }

    let mut out = Vec::with_capacity(paths.len());
    // 本批 IsMemberOf 报错（FAILED）计数：处理器 id → (次数, 首个 hr)
    let mut errs: HashMap<String, (u32, i32)> = HashMap::new();
    let mut asked_any = false;
    let mut budget_hit = false;
    let t_batch = Instant::now();
    'paths: for path in paths {
        let mut claims: Vec<(
            String,
            windows::Win32::UI::Shell::IShellIconOverlayIdentifier,
        )> = Vec::new();
        if !live.is_empty() {
            let attrib = attributes_of(path);
            let w = pw(path);
            let pc = PCWSTR::from_raw(w.as_ptr());
            let mut i = 0;
            while i < live.len() {
                let h = &live[i];
                asked_any = true;
                let t0 = Instant::now();
                let hr = unsafe {
                    (windows_core::Interface::vtable(&h.ident).IsMemberOf)(
                        windows_core::Interface::as_raw(&h.ident),
                        pc,
                        attrib,
                    )
                };
                let ms = t0.elapsed().as_millis();
                if ms > SLOW_IS_MEMBER_MS {
                    // 慢处理器坐冷板：到期回队再试（remove 保住槽位序）
                    let now = Instant::now();
                    let (strikes, cd) = bench_board()
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .record_slow(&h.id, now);
                    // 诊断（2026-12-29 盲区补齐）：坐冷板期内该处理器的状态徽章
                    // 全部缺席（OneDrive 瞬态图标「过几分钟没了」的直接嫌疑）
                    crate::diag::warn(
                        "overlay",
                        format!(
                            "handler slow → benched id={} {ms}ms strikes={strikes} cooldown={}s path={path}",
                            h.id,
                            cd.as_secs()
                        ),
                    );
                    let _ = live.remove(i);
                    continue;
                }
                if hr.0 == 0 {
                    claims.push((h.id.clone(), h.ident.clone()));
                    mark_claimed(&h.id);
                } else if hr.is_err() {
                    let e = errs.entry(h.id.clone()).or_insert((0, hr.0));
                    e.0 += 1;
                }
                i += 1;
            }
            // 时间预算：一批总耗时超限即停（慢处理器已在上面坐冷板，这里是
            // 「集体中速不触发阈值」的兜底）
            if t_batch.elapsed().as_millis() > BATCH_BUDGET_MS && out.len() + 1 < paths.len() {
                budget_hit = true;
            }
        }
        // 全认领按图标资源名分类（handler_icon 进程级缓存，首次提取）
        let states = claims
            .iter()
            .filter_map(|(id, ident)| {
                let role =
                    classify_state_role(handler_icon(id, ident).as_ref().map(|(_, p)| p.as_str()));
                (role != OverlayStateRole::Skip).then(|| OverlayStateBadge {
                    id: id.clone(),
                    role,
                })
            })
            .collect();
        out.push(OverlayBadge {
            path: path.clone(),
            overlay: claims
                .iter()
                .find(|(id, _)| slots.contains_key(id))
                .map(|(id, _)| id.clone()),
            states,
        });
        if budget_hit {
            break 'paths;
        }
    }
    if budget_hit {
        crate::diag::warn(
            "overlay",
            format!(
                "batch budget hit asked={}/{} ms={} handlers={} path0={}",
                out.len(),
                paths.len(),
                t_batch.elapsed().as_millis(),
                live.len(),
                paths.first().map(String::as_str).unwrap_or("")
            ),
        );
    }
    // 批尾：批内全程不慢（仍在 live）的处理器 strikes 衰减
    if asked_any {
        let mut board = bench_board().lock().unwrap_or_else(|p| p.into_inner());
        for h in &live {
            board.record_ok(&h.id);
        }
    }
    // 诊断（2026-12-29 盲区补齐）：IsMemberOf 返回失败码。曾认领过的处理器开始
    // 报错 = 其状态徽章正在丢失（Warn，如 OneDrive 客户端退出 / 忙碌）；从未认领
    // 的处理器报错多是其「不适用」语义（Debug，不刷屏）
    if !errs.is_empty() {
        let summary = errs
            .iter()
            .map(|(id, (n, hr))| format!("{id}:n={n} hr={hr:#010x}"))
            .collect::<Vec<_>>()
            .join(" ");
        let first = paths.first().map(String::as_str).unwrap_or("");
        if errs.keys().any(|id| has_claimed(id)) {
            crate::diag::warn(
                "overlay",
                format!("is-member-of errors [{summary}] path0={first}"),
            );
        } else {
            crate::diag::debug("overlay", || {
                format!("is-member-of errors [{summary}] path0={first}")
            });
        }
    }
    out
}

#[cfg(not(windows))]
pub fn overlay_badges(paths: &[String]) -> Vec<OverlayBadge> {
    paths
        .iter()
        .map(|p| OverlayBadge {
            path: p.clone(),
            overlay: None,
            states: Vec::new(),
        })
        .collect()
}

/// 全量处理器角标图清单（前端角标图缓存源；图标走进程级缓存，仅首次提取）
#[cfg(windows)]
pub fn overlay_handler_badges() -> Vec<OverlayHandlerBadge> {
    crate::fs::cloud::com_mta();
    let handlers = handlers_cached();
    let mut out = Vec::with_capacity(handlers.len());
    for (_, id, clsid) in &handlers {
        let png = clsid
            .as_ref()
            .and_then(create_ident)
            .and_then(|ident| handler_icon(id, &ident))
            .map(|(png, _)| png);
        out.push(OverlayHandlerBadge {
            id: id.clone(),
            png,
        });
    }
    out
}

#[cfg(not(windows))]
pub fn overlay_handler_badges() -> Vec<OverlayHandlerBadge> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// 角色分类（关键词 = 真机坚果云五态 ico 命名定案 + 通用语义词）
    #[test]
    fn state_role_classification() {
        // 坚果云五态真机命名（GetOverlayInfo 路径）
        assert_eq!(
            classify_state_role(Some(
                "C:\\Users\\x\\Nutstore\\icons\\overlay\\NutstoreUpToDate.ico"
            )),
            OverlayStateRole::Skip
        );
        assert_eq!(
            classify_state_role(Some(
                "C:\\Users\\x\\Nutstore\\icons\\overlay\\NutstoreSyncing.ico"
            )),
            OverlayStateRole::Replace
        );
        assert_eq!(
            classify_state_role(Some(
                "C:\\Users\\x\\Nutstore\\icons\\overlay\\NutstorePending.ico"
            )),
            OverlayStateRole::Append
        );
        assert_eq!(
            classify_state_role(Some(
                "C:\\Users\\x\\Nutstore\\icons\\overlay\\NutstoreReadonly.ico"
            )),
            OverlayStateRole::Append
        );
        // 仅联机/离线由基础 cloudState 表达 → Skip
        assert_eq!(
            classify_state_role(Some("NutstoreOnline.ico")),
            OverlayStateRole::Skip
        );
        // 资源式无名图标（OneDrive FileSyncShell64.dll）→ Replace（提供商
        // 自有状态字形顶替基础图标，Explorer 对 dll 态提供商同款呈现）
        assert_eq!(
            classify_state_role(Some(
                "C:\\Program Files\\Microsoft OneDrive\\FileSyncShell64.dll"
            )),
            OverlayStateRole::Replace
        );
        // 无路径 → Skip（没图可画）
        assert_eq!(classify_state_role(None), OverlayStateRole::Skip);
    }

    /// 纯逻辑：返回值与入参前缀同序、无人认领 = None/空 states（非 Windows 分支
    /// 同形；认领语义由真机探针人工核对）
    #[test]
    fn overlay_badges_shape_matches_input() {
        let paths = vec!["a".to_string(), "b".to_string()];
        let out = overlay_badges(&paths);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].path, "a");
        assert_eq!(out[1].path, "b");
        assert_eq!(out[0].overlay, None);
        assert!(out[0].states.is_empty());
    }

    /// 坐冷板板：慢 → 冷却期内跳过、到期回队；连续慢冷却翻倍（30s→60s→…→
    /// 封顶 8min）；一批不慢即衰减、归零出表（用户机实证的「一次卡顿全部永久
    /// 拉黑」回归锁）
    #[test]
    fn bench_board_cooldown_escalates_and_recovers() {
        let t0 = Instant::now();
        let mut b = BenchBoard::default();
        assert!(!b.is_benched("OneDrive1", t0));
        // 首慢：30s 冷却
        let (s, cd) = b.record_slow("OneDrive1", t0);
        assert_eq!((s, cd.as_secs()), (1, 30));
        assert!(b.is_benched("OneDrive1", t0 + Duration::from_secs(29)));
        // 到期回队
        assert!(!b.is_benched("OneDrive1", t0 + Duration::from_secs(31)));
        // 连续慢翻倍
        let (s, cd) = b.record_slow("OneDrive1", t0);
        assert_eq!((s, cd.as_secs()), (2, 60));
        let (s, cd) = b.record_slow("OneDrive1", t0);
        assert_eq!((s, cd.as_secs()), (3, 120));
        let (s, cd) = b.record_slow("OneDrive1", t0);
        assert_eq!((s, cd.as_secs()), (4, 240));
        let (s, cd) = b.record_slow("OneDrive1", t0);
        assert_eq!((s, cd.as_secs()), (5, 480));
        let (s, cd) = b.record_slow("OneDrive1", t0);
        assert_eq!((s, cd.as_secs()), (5, 480), "封顶 8min");
        assert_eq!(BenchBoard::cooldown(9).as_secs(), 480);
        // 其他处理器互不影响
        assert!(!b.is_benched("Offline Files", t0));
        // 一批不慢即衰减；两次归零出表
        b.record_ok("OneDrive1");
        assert_eq!(b.map["OneDrive1"].0, 4);
        b.record_ok("OneDrive1");
        b.record_ok("OneDrive1");
        b.record_ok("OneDrive1");
        b.record_ok("OneDrive1");
        assert!(!b.map.contains_key("OneDrive1"));
        // 对无记录项调用无害
        b.record_ok("unknown");
        assert!(b.map.is_empty());
    }

    /// 真机探针（CI 无第三方处理器环境自然空表跳过；--nocapture 打印全量
    /// 处理器清单/角标图/样本认领供语义校准）。样本含对照组
    /// （非云根文件/目录应无人认领）
    #[cfg(windows)]
    #[test]
    fn overlay_handlers_probe_real_machine() {
        let dir = "E:\\Tools\\tc key";
        let Ok(rd) = std::fs::read_dir(dir) else {
            eprintln!("真机探针目录不存在，跳过");
            return;
        };
        let mut samples: Vec<String> = rd
            .filter_map(|r| {
                let p = r.ok()?.path();
                p.to_str().map(|s| s.to_string())
            })
            .collect();
        samples.push("C:\\Windows\\notepad.exe".into());
        for b in overlay_badges(&samples) {
            println!(
                "{:<52} overlay={:?} states={:?}",
                b.path, b.overlay, b.states
            );
        }
        for h in overlay_handler_badges() {
            println!(
                "{:<40} png={}",
                h.id,
                h.png
                    .as_ref()
                    .map(|p| p.len().to_string())
                    .unwrap_or_else(|| "None".into())
            );
        }
        // 不断言具体清单（机器相关），只保证两条命令不 panic 且徽章数 = 路径数
        assert_eq!(overlay_badges(&samples).len(), samples.len());
    }

    /// 真机探针：48 路径整批耗时（BATCH_BUDGET_MS 定标依据；--nocapture 打印
    /// 冷/热两次 ms 与参问处理器数）。CI/未装 OneDrive 自然跳过。只断言形状：
    /// 返回 = 入参前缀同序（预算截断语义）
    #[cfg(windows)]
    #[test]
    fn overlay_batch_budget_probe_real_machine() {
        let root = crate::commands::drives::cloud_roots()
            .into_iter()
            .find(|r| r.name.eq_ignore_ascii_case("OneDrive"))
            .map(|r| r.path);
        let Some(root) = root else {
            eprintln!("真机无 OneDrive 根，跳过");
            return;
        };
        let Ok(rd) = std::fs::read_dir(&root) else {
            return;
        };
        let paths: Vec<String> = rd
            .filter_map(|r| r.ok())
            .map(|r| r.path().to_string_lossy().to_string())
            .take(48)
            .collect();
        let live_n = handlers_cached()
            .iter()
            .filter(|(_, id, clsid)| {
                clsid
                    .as_ref()
                    .and_then(create_ident)
                    .is_some_and(|i| handler_icon(id, &i).is_some())
            })
            .count();
        let t0 = Instant::now();
        let cold = overlay_badges(&paths);
        let cold_ms = t0.elapsed().as_millis();
        let t1 = Instant::now();
        let warm = overlay_badges(&paths);
        eprintln!(
            "== overlay batch: paths={} handlers(with icon)={live_n} cold={cold_ms}ms warm={}ms asked={}/{}",
            paths.len(),
            t1.elapsed().as_millis(),
            warm.len(),
            paths.len()
        );
        for (i, b) in warm.iter().enumerate() {
            assert_eq!(b.path, paths[i], "返回必须是入参前缀同序");
        }
        assert!(cold.len() <= paths.len() && warm.len() <= paths.len());
    }

    /// 选档（真机矩阵 2026-12-29）：OneDrive dll 仅 256 档有真实细节 → 取 256；
    /// 离线文件 128 档已达标 → 取 128（不再提 256）；全不达标取字形最大档；
    /// 达标边界含等号；并列取大画布；空表 None
    #[test]
    fn pick_icon_size_prefers_smallest_qualifying() {
        // OneDrive3（云朵）：32/64/128 档字形 15/18/25px，256 档 48px
        assert_eq!(
            pick_icon_size(&[(32, 15), (64, 18), (128, 25), (256, 48)]),
            Some(3)
        );
        // 离线文件：128 档 59px 已达标
        assert_eq!(pick_icon_size(&[(32, 16), (64, 31), (128, 59)]), Some(2));
        // 提前达标即停（候选表截断）：32 档就够的图标不再多提
        assert_eq!(pick_icon_size(&[(32, 50)]), Some(0));
        // 全不达标：取字形最大的那档
        assert_eq!(
            pick_icon_size(&[(32, 16), (64, 20), (128, 30), (256, 40)]),
            Some(3)
        );
        // 字形并列：取大画布
        assert_eq!(pick_icon_size(&[(32, 16), (64, 16), (128, 16)]), Some(2));
        // 字形非单调（坚果云 48/64 档 24→23 的真机抖动）：仍取最大者
        assert_eq!(pick_icon_size(&[(32, 16), (64, 24), (128, 23)]), Some(1));
        assert_eq!(pick_icon_size(&[]), None);
    }

    /// 真机探针：IStorageProviderItemPropertySource（cfapi CustomStateHandler
    /// 公开读接口 = Explorer 状态列自定义状态的字面来源）——CoCreate 坚果云
    /// 同步根注册的 CustomStateHandler，对 wwc（占用锁）/key1（纯勾）/xlsx 取
    /// 逐项自定义属性（Id/Value/IconResource）
    #[cfg(windows)]
    #[test]
    fn item_property_source_probe_real_machine() {
        use windows::Storage::Provider::IStorageProviderItemPropertySource;
        use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
        use windows::core::HSTRING;

        crate::fs::cloud::com_mta();
        let clsid = unsafe {
            windows::Win32::System::Com::CLSIDFromString(windows::core::PCWSTR::from_raw(
                pw("{8AF1464E-F6E9-4650-AE18-1BFC2505E769}").as_ptr(),
            ))
        };
        let Ok(clsid) = clsid else {
            eprintln!("CLSID 解析失败，跳过");
            return;
        };
        let src: Result<IStorageProviderItemPropertySource, _> =
            unsafe { CoCreateInstance(&clsid, None, CLSCTX_INPROC_SERVER) };
        let Ok(src) = src else {
            eprintln!("CustomStateHandler CoCreate/QI 失败（不实现该接口），跳过");
            return;
        };
        for path in [
            "E:\\Tools\\tc key\\wwc",
            "E:\\Tools\\tc key\\key1",
            "E:\\Tools\\tc key\\wwc\\新建 XLSX 工作表.xlsx",
            "C:\\Windows\\notepad.exe",
        ] {
            let t0 = Instant::now();
            match src.GetItemProperties(&HSTRING::from(path)) {
                Ok(iter) => {
                    let mut n = 0;
                    for p in iter {
                        n += 1;
                        let id = p.Id().unwrap_or(-1);
                        let value = p
                            .Value()
                            .map(|v| v.to_string())
                            .unwrap_or_else(|_| "<err>".into());
                        let icon = p
                            .IconResource()
                            .map(|u| u.to_string())
                            .unwrap_or_else(|_| "<err>".into());
                        println!("{path}: [{n}] id={id} value={value:?} icon={icon}");
                    }
                    if n == 0 {
                        println!("{path}: (空)");
                    }
                    println!(" 耗时 {}ms", t0.elapsed().as_millis());
                }
                Err(e) => println!("{path}: GetItemProperties err {e}"),
            }
        }
    }
}
