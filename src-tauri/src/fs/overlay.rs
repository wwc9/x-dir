//! shell overlay 角标「挨个问」通道（2026-12-11 用户需求「把挨个问这一条
//! 加上」＋云盘共享状态补充驱动）：Explorer 显示各软件的角标，靠的是每家软件按
//! shell 扩展协议注册的 `IShellIconOverlayIdentifier` 处理器（HKLM/HKCU
//! `Explorer\ShellIconOverlayIdentifiers`，Explorer 对每个文件现场询问
//! IsMemberOf）。本模块把 x-dir 变成同类宿主：枚举注册表全量处理器（不受
//! 系统 15 overlay 槽位限制——真机 23 个处理器 Explorer 已挤掉 8 个，
//! OneDrive 以空格前缀名插队抢槽），逐文件询问，首个认领者即该文件的角标
//! 身份。加密软件的锁、共享角标、任意同步盘角标零适配自动出现——语义无需
//! 解析，前端只渲染处理器自报的图标。真机实绩（2026-12-11）：坚果云
//! NutstoreExt1 = UpToDate 绿勾认领已同步目录、**NutstoreExt3 = Pending
//! 认领内容上传被占用阻塞的待同步目录**（cfapi 静态通道判别不了的瞬态，
//! 处理器自有知识免费给出），对照组（非云根文件/目录）全部无误报。
//!
//! ⚠ 认领判定必须走裸 vtable 拿原始 HRESULT：windows-core 的 Result 转换
//! 按符号位判成败，S_OK(0)/S_FALSE(1) 同为 `Ok(())`——安全包装区分不了
//! 「认领/不认领」（首轮实装把全系统处理器都误读为认领的根因）。
//!
//! 护栏（性能三铁律）：处理器清单与角标图进程级缓存（注册表枚举与图标提取
//! 低频变化）；单次 IsMemberOf 实测超 `SLOW_IS_MEMBER_MS` 即拉黑（本进程
//! 不再询问，防个别处理器拖垮整页，swap 会乱序故 remove 保槽位序）；处理
//! 器加载失败/图标提取失败静默跳过。CoCreateInstance 加载第三方 DLL 的风
//! 险面与资源管理器/通用文件对话框同等（所有打开对话框都在进程内加载同一
//! 批处理器）。COM MTA 初始化共用 fs::cloud::com_mta。批内 CoCreate 现建
//! 现用不缓存接口指针（COM 包装非 Send，缓存需 unsafe impl Send；现建成本
//! µs 级，换来线程安全零负担）。

use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::OnceLock;
use std::time::Instant;

/// 单次 IsMemberOf 拉黑阈值：超过即视为慢处理器（个别处理器会联网/查库），
/// 本进程后续整页询问跳过它——宁可少角标不卡列表
#[cfg(windows)]
const SLOW_IS_MEMBER_MS: u128 = 150;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OverlayHandlerBadge {
    /// 注册表键名（去首尾空白；语义身份 = 前端角标图缓存键）
    pub id: String,
    /// 32×32 角标图（data URL）；加载/提取失败 = None（该处理器认领的文件不出角标）
    pub png: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OverlayBadge {
    pub path: String,
    /// 首个认领处理器 id；无人认领 = None（绝大多数普通文件）
    pub overlay: Option<String>,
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

/// 处理器角标图缓存（键名 → data URL；提取失败也缓存避免逐页重提）
#[cfg(windows)]
static ICONS: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();

/// 慢处理器拉黑名单（本进程生命周期）
#[cfg(windows)]
static BLACKLIST: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();

#[cfg(windows)]
fn registry_cache() -> &'static Mutex<Option<Vec<HandlerEntry>>> {
    REGISTRY.get_or_init(|| Mutex::new(None))
}

#[cfg(windows)]
fn icons_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    ICONS.get_or_init(Mutex::default)
}

#[cfg(windows)]
fn blacklist() -> &'static Mutex<std::collections::HashSet<String>> {
    BLACKLIST.get_or_init(Mutex::default)
}

/// 枚举注册表全量 overlay 处理器（HKLM+HKCU，按原始键名排序；CLSID 重复
/// 跨 hive 去重取先者）。键默认值 = CLSID 串，解析失败的处理器保留占位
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
            // 打开子键读默认值（= CLSID 串；默认值在子键上，父键无该值）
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

/// 处理器角标图（GetOverlayInfo → SHDefExtractIconW 32×32 → PNG data URL，
/// 进程级缓存）。GetOverlayInfo 失败 / 无图标资源 / 提取失败 = None
#[cfg(windows)]
fn handler_icon(
    id: &str,
    ident: &windows::Win32::UI::Shell::IShellIconOverlayIdentifier,
) -> Option<String> {
    let hit = icons_cache()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(id)
        .cloned();
    if let Some(v) = hit {
        return v;
    }
    use windows::Win32::UI::Shell::{ISIOI_ICONFILE, ISIOI_ICONINDEX};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};
    use windows::core::PCWSTR;

    let png: Option<String> = unsafe {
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
                let mut hicon = HICON::default();
                let hr = windows::Win32::UI::Shell::SHDefExtractIconW(
                    PCWSTR::from_raw(w.as_ptr()),
                    index,
                    0,
                    Some(&mut hicon),
                    None,
                    32,
                );
                if hr.is_ok() && !hicon.is_invalid() {
                    let png = crate::icons::hicon_to_png(hicon);
                    let _ = DestroyIcon(hicon);
                    png.map(|p| crate::icons::png_data_url(&p))
                } else {
                    None
                }
            }
        }
    };
    icons_cache()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(id.to_string(), png.clone());
    png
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

/// 批量询问：逐路径逐处理器 IsMemberOf，首个认领（注册表原始键名排序序 =
/// Explorer 槽位序近似）即角标身份。返回与入参同序的清单（含无人认领的 None）
#[cfg(windows)]
pub fn overlay_badges(paths: &[String]) -> Vec<OverlayBadge> {
    use windows::core::PCWSTR;

    crate::fs::cloud::com_mta();
    let handlers = handlers_cached();
    let black = blacklist()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone();
    // 批内现建实例（仅非拉黑且有 CLSID 的处理器）
    struct Live {
        id: String,
        ident: windows::Win32::UI::Shell::IShellIconOverlayIdentifier,
    }
    let mut live: Vec<Live> = Vec::new();
    for (_, id, clsid) in &handlers {
        if black.contains(id) {
            continue;
        }
        if let Some(ident) = clsid.as_ref().and_then(create_ident) {
            live.push(Live {
                id: id.clone(),
                ident,
            });
        }
    }

    let mut out = Vec::with_capacity(paths.len());
    for path in paths {
        let mut claimed: Option<String> = None;
        if !live.is_empty() {
            let attrib = attributes_of(path);
            let w = pw(path);
            let pc = PCWSTR::from_raw(w.as_ptr());
            let mut i = 0;
            while i < live.len() {
                let h = &live[i];
                let t0 = Instant::now();
                // 裸 vtable 取原始 HRESULT：S_OK(0) = 认领；S_FALSE(1)/错误码
                // = 不认领（windows-core 的 Result 转换区分不了 0/1，见模块头）
                let hr = unsafe {
                    (windows_core::Interface::vtable(&h.ident).IsMemberOf)(
                        windows_core::Interface::as_raw(&h.ident),
                        pc,
                        attrib,
                    )
                };
                if t0.elapsed().as_millis() > SLOW_IS_MEMBER_MS {
                    // 慢处理器拉黑：本进程不再问；remove 保住槽位序
                    blacklist()
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .insert(h.id.clone());
                    let _ = live.remove(i);
                    continue;
                }
                if hr.0 == 0 {
                    claimed = Some(h.id.clone());
                    break;
                }
                i += 1;
            }
        }
        out.push(OverlayBadge {
            path: path.clone(),
            overlay: claimed,
        });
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
            .and_then(|ident| handler_icon(id, &ident));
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

    /// 真机探针（CI 无第三方处理器环境自然空表跳过；--nocapture 打印全量
    /// 处理器清单/角标图/样本认领供语义校准，2026-12-11 同 d682149 探针先例）。
    /// 样本含对照组（非云根文件/目录应无人认领 = None）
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
        samples.push(
            std::env::temp_dir()
                .join("xdir-ctrl.txt")
                .to_string_lossy()
                .into(),
        );
        let _ = std::fs::write(&samples[samples.len() - 1], b"x");
        for b in overlay_badges(&samples) {
            println!("{:<52} overlay={:?}", b.path, b.overlay);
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

    /// 纯逻辑：返回值与入参同序、无人认领 = None（非 Windows 分支同形，
    /// Windows 上无处理器环境同形——认领语义由真机探针人工核对）
    #[test]
    fn overlay_badges_shape_matches_input() {
        let paths = vec!["a".to_string(), "b".to_string()];
        let out = overlay_badges(&paths);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].path, "a");
        assert_eq!(out[1].path, "b");
        assert_eq!(out[0].overlay, None);
    }
}
