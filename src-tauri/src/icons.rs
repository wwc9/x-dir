//! V2 真实文件图标（SHGetFileInfo）。输出统一为 PNG data URL；
//! 缓存 LRU——图标 512 条上限（铁律 2）。

use std::collections::{HashMap, VecDeque};

#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DeleteObject, GetDC, GetDIBits,
    GetObjectW, HBITMAP, HGDIOBJ, ReleaseDC,
};
#[cfg(windows)]
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_DIRECTORY, FILE_FLAGS_AND_ATTRIBUTES};
#[cfg(windows)]
use windows::Win32::UI::Shell::{
    SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES, SHGetFileInfoW,
};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};
#[cfg(windows)]
use windows::core::PCWSTR;

use crate::fs::path::file_name_of;
use crate::fs::sort::ext_of;

const ICON_CACHE_MAX: usize = 512;
/// 缩略图缓存上限（铁律 2：约 200 张 LRU 淘汰；键含 mtime 自动失效）
const THUMB_CACHE_MAX: usize = 200;

/// 回收站前端伪路径（lib/ipc.ts RECYCLE_BIN，虚拟页/入口行哨兵）——不是可
/// 解析的 shell 路径，提取须映射到下方 shell 协议串
pub const RECYCLE_BIN_PSEUDO: &str = "::{RecycleBin}";
/// 回收站真身（shell 协议串 = 桌面命名空间里的回收站项）。注意不能直接用
/// 原始 CLSID 串 "::{645FF040-5081-101B-9F56-08002B2F9FB4}"——SHParseDisplayName
/// 在实测（Win11 24H2）对原始 GUID 串报 E_INVALIDARG，shell: 协议串解析可靠
const RECYCLE_BIN_SHELL_PATH: &str = "shell:RecycleBinFolder";

// ---------- LRU 缓存 ----------

pub struct ImageCache {
    max: usize,
    map: HashMap<String, String>,
    order: VecDeque<String>,
}

impl ImageCache {
    pub fn new(max: usize) -> Self {
        Self {
            max,
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    pub fn get(&mut self, key: &str) -> Option<&String> {
        if self.map.contains_key(key) {
            self.order.retain(|k| k != key);
            self.order.push_back(key.to_string());
        }
        self.map.get(key)
    }

    pub fn put(&mut self, key: String, value: String) {
        if self.map.insert(key.clone(), value).is_none() {
            self.order.push_back(key);
        }
        while self.map.len() > self.max {
            if let Some(evict) = self.order.pop_front() {
                self.map.remove(&evict);
            }
        }
    }
}

pub struct IconStore {
    pub icons: ImageCache,
    /// 缩略图（2026-11-25 缩略图视图）：键 = path|mtime，96px PNG data URL
    pub thumbs: ImageCache,
}

impl IconStore {
    pub fn new() -> Self {
        Self {
            icons: ImageCache::new(ICON_CACHE_MAX),
            thumbs: ImageCache::new(THUMB_CACHE_MAX),
        }
    }
}

/// 图标缓存键：普通目录共享一份；盘符根、云同步根与逐文件不同的类型按路径缓存
pub fn icon_key(path: &str, is_dir: bool) -> String {
    if is_dir {
        // 盘符根（恰为 "X:\"，长度 3）有各自的图标，不能与普通目录共用 "dir" 键——
        // 否则首个被提取的盘符图标会污染全部目录（导航树定位功能踩坑）
        if path.len() == 3 && path.as_bytes()[1] == b':' {
            return format!("p:{path}");
        }
        // 云同步根本身（2026-12-10）：按提供商共享专属键（OneDrive/坚果云各一，
        // 图标来自客户端 exe 真身提取，见 file_icon_png），不得混入 "dir"；
        // 云根内的子目录仍是普通目录（真身提取为黄色文件夹）
        if let Some(provider) = crate::commands::drives::cloud_root_exact(path) {
            return format!("c:{provider}");
        }
        return "dir".to_string();
    }
    let ext = ext_of(&file_name_of(path)).to_lowercase();
    match ext.as_str() {
        "exe" | "msi" | "lnk" | "scr" | "dll" | "ico" | "cur" | "ani" => format!("p:{path}"),
        _ => format!("e:{ext}"),
    }
}

/// PNG data URL（`data:image/png;base64,...`）
pub fn png_data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", b64_encode(png))
}

// ---------- PNG / base64（纯函数，单测覆盖） ----------

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn b64_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            B64[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

/// GDI 产出的 32bpp BGRA 是预乘 alpha；PNG 要直通 alpha，逐像素还原
pub fn un_premultiply_bgra(px: &mut [u8]) {
    for c in px.as_chunks_mut::<4>().0 {
        let a = c[3] as u32;
        if a == 0 || a == 255 {
            continue;
        }
        for v in c.iter_mut().take(3) {
            *v = ((*v as u32 * 255 + a / 2) / a).min(255) as u8;
        }
    }
}

/// BGRA（top-down）→ RGBA
pub fn bgra_to_rgba(px: &mut [u8]) {
    for c in px.as_chunks_mut::<4>().0 {
        c.swap(0, 2);
    }
}

fn encode_png(rgba: &[u8], w: u32, h: u32) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
    }
    Some(out)
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// HBITMAP（32bpp）→ PNG 字节。缩略图 / 图标位图共用。
#[cfg(windows)]
unsafe fn hbitmap_to_png(hbm: HBITMAP) -> Option<Vec<u8>> {
    unsafe { hbitmap_to_rgba(hbm) }.and_then(|(px, w, h)| encode_png(&px, w, h))
}

/// HBITMAP（32bpp）→ RGBA 像素（已反预乘）。裁剪变体与编码分離。
#[cfg(windows)]
unsafe fn hbitmap_to_rgba(hbm: HBITMAP) -> Option<(Vec<u8>, u32, u32)> {
    unsafe {
        let mut bmp = BITMAP::default();
        let n = GetObjectW(
            HGDIOBJ(hbm.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(std::ptr::from_mut(&mut bmp).cast()),
        );
        if n == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
            return None;
        }
        let (w, h) = (bmp.bmWidth as u32, bmp.bmHeight as u32);
        let mut px = vec![0u8; (w * h * 4) as usize];
        let mut bi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                biHeight: -(h as i32), // 负高 = top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let hdc = GetDC(None);
        let ok = GetDIBits(
            hdc,
            hbm,
            0,
            h,
            Some(px.as_mut_ptr().cast()),
            &mut bi,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, hdc);
        if ok == 0 {
            return None;
        }
        un_premultiply_bgra(&mut px);
        bgra_to_rgba(&mut px);
        Some((px, w, h))
    }
}

/// HICON → (PNG 字节, 字形宽, 字形高)（alpha 包围盒裁剪版）：状态列/角标消费的
/// 提供商图标资源多为带透明边距的画布（金锁实形仅占 ~60%，OneDrive 256 档云朵
/// 仅占 48px），直接缩放会比同框满格图形视觉小一圈——裁掉全透明边距让实形铺满
/// 框，与基础状态图标等高；字形尺寸随带返回供选档（overlay::handler_icon）
#[cfg(windows)]
pub(crate) unsafe fn hicon_to_png_trimmed(icon: HICON) -> Option<(Vec<u8>, u32, u32)> {
    unsafe {
        let mut ii = ICONINFO::default();
        if GetIconInfo(icon, std::ptr::from_mut(&mut ii)).is_err() {
            return None;
        }
        let png = if ii.hbmColor.is_invalid() {
            None
        } else {
            hbitmap_to_rgba(ii.hbmColor).and_then(|(px, w, h)| {
                // alpha 包围盒（RGBA 步长 4，A 在 [3]）
                let (wu, hu) = (w as usize, h as usize);
                let (mut x0, mut y0, mut x1, mut y1) = (wu, hu, 0usize, 0usize);
                let mut found = false;
                for y in 0..hu {
                    for x in 0..wu {
                        if px[(y * wu + x) * 4 + 3] > 0 {
                            found = true;
                            x0 = x0.min(x);
                            y0 = y0.min(y);
                            x1 = x1.max(x);
                            y1 = y1.max(y);
                        }
                    }
                }
                if !found {
                    return None;
                }
                x1 += 1;
                y1 += 1;
                let (cw, ch) = (x1 - x0, y1 - y0);
                let mut cropped = Vec::with_capacity(cw * ch * 4);
                for y in y0..y1 {
                    let start = (y * w as usize + x0) * 4;
                    cropped.extend_from_slice(&px[start..start + cw * 4]);
                }
                encode_png(&cropped, cw as u32, ch as u32).map(|p| (p, cw as u32, ch as u32))
            })
        };
        let _ = DeleteObject(HGDIOBJ(ii.hbmColor.0));
        let _ = DeleteObject(HGDIOBJ(ii.hbmMask.0));
        png
    }
}

/// 单个路径的 32×32 真实图标 → PNG data URL。
/// 目录：经 SHGFI_USEFILEATTRIBUTES + FILE_ATTRIBUTE_DIRECTORY 取标准文件夹图标——
/// 目录图标的 Shell 提取（IShellFolder）需要 COM 初始化，命令线程未初始化时会失败。
#[cfg(windows)]
pub fn file_icon_png(path: &str, is_dir: bool) -> Option<String> {
    // 回收站哨兵走真身提取（跟随系统空/满态；调用方对其跳过 LRU 现提）
    if path == RECYCLE_BIN_PSEUDO {
        return recycle_bin_png();
    }
    // 正斜杠路径 SHGetFileInfoW 对文件类路径（真实提取）必失败、目录类
    // （SHGFI_USEFILEATTRIBUTES 属性回退）不受影响——提取层不信任上游口径，
    // 一律归一为反斜杠（2026-12-19 v0.9.5 文件图标空白实报的根因）
    let path: &str = &path.replace('/', "\\");
    // 云同步根走客户端真身图标（2026-12-10 用户需求「onedrive 和坚果云的
    // 图标要用真实的」）：同步根目录的 shell 提取只会拿到通用黄色文件夹
    // （SHGFI_USEFILEATTRIBUTES 标准图标/SHGetFileInfo 不读云根的定制呈现），
    // 改从已装客户端 exe（OneDrive.exe 蓝云 / NutstoreClient.exe 松果）提取；
    // 提取失败回落下方标准目录链路
    if is_dir
        && let Some(provider) = crate::commands::drives::cloud_root_exact(path)
        && let Some(png) = cloud_client_png(provider)
    {
        return Some(png);
    }
    unsafe {
        let w = wide(path);
        let mut info = SHFILEINFOW::default();
        // 盘符根走真实提取（返回该盘的实际图标）；其余目录走属性回退
        let is_drive_root = is_dir && path.len() == 3 && path.as_bytes()[1] == b':';
        let (attrs, flags) = if is_dir && !is_drive_root {
            (
                FILE_FLAGS_AND_ATTRIBUTES(FILE_ATTRIBUTE_DIRECTORY.0),
                SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES,
            )
        } else {
            (FILE_FLAGS_AND_ATTRIBUTES(0), SHGFI_ICON | SHGFI_LARGEICON)
        };
        let ok = SHGetFileInfoW(
            PCWSTR::from_raw(w.as_ptr()),
            attrs,
            Some(std::ptr::from_mut(&mut info)),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            flags,
        );
        if ok == 0 || info.hIcon.is_invalid() {
            return None;
        }
        let png = hicon_to_png(info.hIcon);
        let _ = DestroyIcon(info.hIcon);
        png.map(|p| png_data_url(&p))
    }
}

#[cfg(windows)]
pub(crate) unsafe fn hicon_to_png(icon: HICON) -> Option<Vec<u8>> {
    unsafe {
        let mut ii = ICONINFO::default();
        if GetIconInfo(icon, std::ptr::from_mut(&mut ii)).is_err() {
            return None;
        }
        // 彩色位图为 0 的是单色光标类资源，交回内置图标
        let png = if ii.hbmColor.is_invalid() {
            None
        } else {
            hbitmap_to_png(ii.hbmColor)
        };
        let _ = DeleteObject(HGDIOBJ(ii.hbmColor.0));
        let _ = DeleteObject(HGDIOBJ(ii.hbmMask.0));
        png
    }
}

/// 云客户端真身图标（32×32）：提取提供商客户端 exe 的图标资源（OneDrive 蓝
/// 云 / 坚果云松果）。exe 路径发现失败 = None（调用方回落标准目录图标）。
/// 提取结果由调用方 icon_key 的提供商专属键（c:<provider>）LRU 缓存
#[cfg(windows)]
fn cloud_client_png(provider: &str) -> Option<String> {
    let exe = crate::commands::drives::cloud_client_exe(provider)?;
    unsafe {
        let w = wide(exe.to_string_lossy().as_ref());
        let mut info = SHFILEINFOW::default();
        let ok = SHGetFileInfoW(
            PCWSTR::from_raw(w.as_ptr()),
            FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(std::ptr::from_mut(&mut info)),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        );
        if ok == 0 || info.hIcon.is_invalid() {
            return None;
        }
        let png = hicon_to_png(info.hIcon);
        let _ = DestroyIcon(info.hIcon);
        png.map(|p| png_data_url(&p))
    }
}

/// 回收站真身图标（2026-11-26 用户需求「跟随系统状态」）：shell: 协议串经
/// SHParseDisplayName 解析成 pidl，再 SHGFI_PIDL 提取——shell 按当前态解析，
/// 空/满两态图标自动跟随（Windows 回收站图标随是否含项目翻面）。
/// 线程 COM best-effort 自初始化（命令/测试线程未初始化时 SHParseDisplayName
/// 会 CO_E_NOTINITIALIZED，目录图标注释同坑）——is_ok() 配对 CoUninitialize
/// 与 COM 契约逐字一致：成功码都要平衡反初始化（S_OK 首初始化 + S_FALSE 已
/// 初始化，官方文档明确含 S_FALSE），仅换模式失败码 RPC_E_CHANGED_MODE 不配对
#[cfg(windows)]
fn recycle_bin_png() -> Option<String> {
    use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
    unsafe {
        let com_self_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let png = recycle_bin_png_inner();
        if com_self_init {
            CoUninitialize();
        }
        png
    }
}

#[cfg(windows)]
unsafe fn recycle_bin_png_inner() -> Option<String> {
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows::Win32::UI::Shell::{ILFree, SHGFI_PIDL, SHParseDisplayName};
    unsafe {
        let w = wide(RECYCLE_BIN_SHELL_PATH);
        let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        SHParseDisplayName(PCWSTR::from_raw(w.as_ptr()), None, &mut pidl, 0, None).ok()?;
        if pidl.is_null() {
            return None;
        }
        let mut info = SHFILEINFOW::default();
        let ok = SHGetFileInfoW(
            PCWSTR::from_raw(pidl.cast()),
            FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(std::ptr::from_mut(&mut info)),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON | SHGFI_PIDL,
        );
        let png = if ok == 0 || info.hIcon.is_invalid() {
            None
        } else {
            let png = hicon_to_png(info.hIcon);
            let _ = DestroyIcon(info.hIcon);
            png
        };
        ILFree(Some(pidl));
        png.map(|p| png_data_url(&p))
    }
}

/// 单路径缩略图（2026-11-25 缩略图视图）：IShellItemImageFactory::GetImage
/// 96×96（SIIGBF_BIGGERSIZEOK = 允许取更大源图由 Shell 缩），系统已装预览
/// 处理器时对 PDF/视频等同样出图；HBITMAP → PNG data URL 复用图标管线。
/// 调用方（commands/icons.rs）持有 AppState.thumbs LRU，这里纯提取无缓存。
#[cfg(windows)]
pub fn thumbnail_png(path: &str) -> Option<String> {
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::DeleteObject;
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
    };
    use windows::core::PCWSTR;
    // 正斜杠路径 SHCreateItemFromParsingName 同样解析失败（同 file_icon_png，
    // 2026-12-19）——提取层统一归一
    let path: &str = &path.replace('/', "\\");
    unsafe {
        let w = wide(path);
        let factory: IShellItemImageFactory =
            SHCreateItemFromParsingName(PCWSTR::from_raw(w.as_ptr()), None).ok()?;
        let hbm = factory
            .GetImage(SIZE { cx: 96, cy: 96 }, SIIGBF_BIGGERSIZEOK)
            .ok()?;
        let png = hbitmap_to_png(hbm);
        let _ = DeleteObject(hbm.into());
        png.map(|b| png_data_url(&b))
    }
}

#[cfg(not(windows))]
pub fn thumbnail_png(_path: &str) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn file_icon_png_probe_real_machine() {
        // 真机探针（2026-12-19 用户报 0.9.5 文件列表文件图标空白、目录正常）：
        // 隔离提取层——同批路径 文件/目录 × 正/反斜杠全组合。修复前正斜杠文件
        // 路径提取恒 None（SHGetFileInfoW 不认），修复后提取层内部归一必须一致
        let samples = [
            "E:\\xdir-priv8\\sub-a",
            "E:/xdir-priv8/sub-a",
            "E:\\xdir-priv8\\data.csv",
            "E:/xdir-priv8/data.csv",
            "E:\\xdir-priv8\\notes-r8.txt",
            "E:/xdir-priv8/notes-r8.txt",
            "E:\\xdir-priv8\\img-1.png",
            "E:/xdir-priv8/img-1.png",
            "C:\\Windows\\notepad.exe",
        ];
        if !std::path::Path::new("E:\\xdir-priv8").exists() {
            eprintln!("真机探针目录不存在，跳过");
            return;
        }
        // shell COM 提取在 cargo 并行测试线程上未显式 CoInitialize，与其余
        // shell/COM 类测试并发竞争时会偶发提取失败（2026-12-24 全绿门禁被
        // 该颤动打红两次定位；隔离运行恒绿、与应用内常驻 STA 通道无关）——
        // 探针加短重试守卫：失败退避 50ms 重提，3 次全空才判负
        let extract = |p: &str, is_dir: bool| -> Option<String> {
            let mut r = None;
            for attempt in 0..3 {
                r = file_icon_png(p, is_dir);
                if r.is_some() {
                    break;
                }
                if attempt < 2 {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
            }
            r
        };
        for p in samples {
            let is_dir = std::fs::metadata(p).map(|m| m.is_dir()).unwrap_or(false);
            let r = extract(p, is_dir);
            println!(
                "{:<40} is_dir={is_dir:5} → {}",
                p,
                r.as_ref()
                    .map(|s| format!("OK {}B", s.len()))
                    .unwrap_or_else(|| "None".into())
            );
            assert!(r.is_some(), "提取失败：{p}");
        }
        // 成对断言：同一路径两种斜杠形态产出一致（文件 + 目录各一对）
        let pairs = [
            ("E:\\xdir-priv8\\data.csv", "E:/xdir-priv8/data.csv", false),
            ("E:\\xdir-priv8\\sub-a", "E:/xdir-priv8/sub-a", true),
        ];
        for (bs, fs_, is_dir) in pairs {
            let a = extract(bs, is_dir).expect("反斜杠路径提取失败");
            let b = extract(fs_, is_dir).expect("正斜杠路径提取失败（修复失效）");
            assert_eq!(a, b, "两种斜杠形态图标不一致：{bs}");
        }
    }

    use super::*;

    #[test]
    fn base64_known_vectors() {
        assert_eq!(b64_encode(b""), "");
        assert_eq!(b64_encode(b"f"), "Zg==");
        assert_eq!(b64_encode(b"fo"), "Zm8=");
        assert_eq!(b64_encode(b"foo"), "Zm9v");
        assert_eq!(b64_encode(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn lru_evicts_and_promotes() {
        let mut c = ImageCache::new(2);
        c.put("a".into(), "1".into());
        c.put("b".into(), "2".into());
        assert_eq!(c.get("a").cloned(), Some("1".into())); // a 晋升为最新
        c.put("c".into(), "3".into()); // 淘汰 b
        assert!(c.get("b").is_none());
        assert_eq!(c.get("c").cloned(), Some("3".into()));
        assert!(c.get("a").is_some());
    }

    #[test]
    fn premultiply_restores_straight_alpha() {
        // 预乘 (128,0,0,128) → 直通 (255,0,0,128)
        let mut px = vec![128, 0, 0, 128, 10, 20, 30, 0, 1, 2, 3, 255];
        un_premultiply_bgra(&mut px);
        assert_eq!(px[0], 255);
        assert_eq!(&px[4..8], &[10, 20, 30, 0]); // 全透明不动
        assert_eq!(&px[8..12], &[1, 2, 3, 255]); // 不透明不动
        bgra_to_rgba(&mut px);
        assert_eq!(&px[0..4], &[0, 0, 255, 128]); // B/G/R 交换
    }

    #[test]
    fn dir_icon_extracts_on_real_fs() {
        // C:\Windows 在所有 Windows 机器上都存在；提取失败即 SHGetFileInfo 目录链路损坏
        let png = super::file_icon_png(r"C:\Windows", true);
        assert!(
            png.is_some(),
            "SHGetFileInfo directory icon extraction failed"
        );
    }

    #[test]
    fn recycle_bin_pseudo_extracts_real_icon() {
        // 回收站伪路径须映射 shell: 协议串经 pidl 提取出图（空/满两态均有效）；
        // 失败即 SHParseDisplayName/SHGFI_PIDL 链路损坏，前端会永久回退 lucide
        let png = super::file_icon_png(super::RECYCLE_BIN_PSEUDO, false);
        let png = png.expect("recycle bin icon extraction failed");
        assert!(png.starts_with("data:image/png;base64,"));
    }

    #[test]
    fn icon_keys_share_by_ext() {
        assert_eq!(icon_key("C:\\a\\x.txt", false), "e:txt");
        assert_eq!(icon_key("C:\\a\\y.TXT", false), "e:txt");
        assert_eq!(icon_key("C:\\a\\app.exe", false), "p:C:\\a\\app.exe");
        assert_eq!(icon_key("C:\\a", true), "dir");
    }

    #[test]
    fn drive_roots_have_own_keys() {
        // 盘符根各自独立，且不污染普通目录的 "dir" 共享键
        assert_eq!(icon_key("C:\\", true), "p:C:\\");
        assert_eq!(icon_key("D:\\", true), "p:D:\\");
        assert_ne!(icon_key("C:\\", true), icon_key("D:\\", true));
        assert_ne!(icon_key("C:\\", true), icon_key("C:\\a", true));
        // 大小写保持原样（SHGetFileInfo 按原路径取图标）
        assert_eq!(icon_key("e:\\", true), "p:e:\\");
    }

    #[test]
    fn png_encoder_smoke() {
        let px = vec![255u8, 0, 0, 255];
        let out = encode_png(&px, 1, 1).expect("encode");
        assert_eq!(&out[..8], &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
        assert!(png_data_url(&out).starts_with("data:image/png;base64,"));
    }
}
