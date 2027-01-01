//! 排序 / 过滤 / 分页（§6.4 分页与快照协议、§7.5 视图细节）。

use serde::Deserialize;
use serde::Serialize;
use std::cmp::Ordering;
use std::sync::OnceLock;

use super::entry::FileEntry;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum SortKey {
    Name,
    Size,
    Mtime,
    Type,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum SortDir {
    Asc,
    Desc,
}

#[derive(Deserialize, Clone, Copy, Debug)]
pub struct SortSpec {
    pub key: SortKey,
    pub dir: SortDir,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirPage {
    pub total: usize,
    pub entries: Vec<FileEntry>,
    /// 日期分组桶（与 entries 逐条对齐；未启用分组 = 缺席，前端照旧渲染）
    /// （2027-01-01 日期分组，前端镜像见 src/lib/ipc.ts DirPage）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups: Option<Vec<u8>>,
}

/// 日期分组视图（排序记忆化的产物）：order = 快照下标位次（原 Vec<u32> 视图），
/// groups = 与 order 对齐的日期分组桶（启用日期分组时 Some，翻页切片随之下发）。
/// 桶在视图构建时按「当时」的本地日历一次算定并随快照缓存——跨午夜/跨周后
/// 桶界陈旧属已知边界，下一次扫描/强制刷新自愈（资源管理器同款）
#[derive(Clone)]
pub struct DirView {
    pub order: Vec<u32>,
    pub groups: Option<Vec<u8>>,
}

pub fn ext_of(name: &str) -> &str {
    match name.rfind('.') {
        Some(i) if i + 1 < name.len() => &name[i + 1..],
        _ => "",
    }
}

/* ── 日期分组桶（2027-01-01 用户需求「下载文件夹要按照默认资源管理那样按照
日期分组展示」）────────────────────────────────────────────
Windows 11 资源管理器同款七桶，桶序 = 显示序（新 → 旧，组内沿用既有排序）：
  0 今天 [本地今天 00:00, ∞)
  1 昨天 [昨天 00:00, 今天 00:00)
  2 本周早些时候 [本周一 00:00, 昨天 00:00)
  3 上周 [上周一 00:00, 本周一 00:00)
  4 本月早些时候 [本月 1 日 00:00, 上周一 00:00)（月初几天为空桶，无头不渲染）
  5 上月 [上月 1 日 00:00, 本月 1 日 00:00)
  6 很早以前 (−∞, 上月 1 日 00:00)
相邻桶按时间轴首尾相接（上周一晚于本月 1 日时第 4 桶自然为空），任何时刻
全列表按桶序仍严格时间单调；周 = 周一起始（zh-CN 口径，前端组头词条同语义）。
mtime_ms == 0（文件系统未提供时间）= DG_NONE 恒沉底，前端不给它渲染组头。
分桶在 Rust 端（排序 = 铁律 3：扫描/排序/过滤全在 Rust 端分页下发）；前端只
把桶号映射成本地化组头文案，不做第二份日期算术（与 TYPE_GROUPS 的跨语言
镜像不同——算法镜像会漂移，标签映射不会）。 */

/// mtime_ms == 0 = 无时间（恒沉底、无组头）
pub const DG_NONE: u8 = u8::MAX;

/// 纯函数（now 注入便于测试）：mtime_ms → 桶序（见上表；now = 任意本地时区
/// 的当前时刻，桶界全部取其所在本地日历日）。
fn midnight_ms(d: time::Date, off: time::UtcOffset) -> u64 {
    (d.midnight().assume_offset(off).unix_timestamp() * 1000) as u64
}

fn month_start_ms(year: i32, month: time::Month, off: time::UtcOffset) -> u64 {
    // 1 日恒合法；年份越界只在系统时钟被改到 ±万年时发生，回落 MIN 防御
    midnight_ms(
        time::Date::from_calendar_date(year, month, 1).unwrap_or(time::Date::MIN),
        off,
    )
}

pub fn date_group_of(mtime_ms: u64, now: time::OffsetDateTime) -> u8 {
    if mtime_ms == 0 {
        return DG_NONE;
    }
    let off = now.offset();
    let today = now.date();
    let today_ms = midnight_ms(today, off);
    let yesterday_ms = midnight_ms(today - time::Duration::days(1), off);
    let week_ms = midnight_ms(
        today - time::Duration::days(i64::from(today.weekday().number_days_from_monday())),
        off,
    );
    let last_week_ms = midnight_ms(
        today - time::Duration::days(i64::from(today.weekday().number_days_from_monday()) + 7),
        off,
    );
    let month_ms = month_start_ms(today.year(), today.month(), off);
    let (ly, lm) = if today.month() == time::Month::January {
        (today.year() - 1, time::Month::December)
    } else {
        (today.year(), today.month().previous())
    };
    let last_month_ms = month_start_ms(ly, lm, off);
    let t = mtime_ms;
    if t >= today_ms {
        0
    } else if t >= yesterday_ms {
        1
    } else if t >= week_ms {
        2
    } else if t >= last_week_ms {
        3
    } else if t >= month_ms {
        4
    } else if t >= last_month_ms {
        5
    } else {
        6
    }
}

/// 桶序 → 排序主键：默认新桶在前；修改时间升序时整组倒序（很早以前置顶，
/// Explorer 口径）；无时间桶恒沉底
fn group_rank(b: u8, flip: bool) -> u8 {
    if b == DG_NONE {
        u8::MAX
    } else if flip {
        6 - b
    } else {
        b
    }
}

/// 测试专用固定时刻（2027-01-01 周五 +08:00）：视图缓存测试对分组位不敏感，
/// 固定值即可；桶界语义测试在 fs/sort.rs 自带全套
#[cfg(test)]
pub fn test_now() -> time::OffsetDateTime {
    time::macros::datetime!(2027-01-01 10:00 +08:00)
}

/* ── 类型排序键（2026-12-28 第三批，用户定案与全盘搜索统一）──────────
窗格「类型」列的排序键 = 列里显示的类型名：几十个扩展名同属「图片文件」，
按扩展名排会把同一类型打散夹在别的类型之间。扩展名 → 分组类型名表与前端
`src/lib/fileIcons.ts` 的 TYPE_GROUPS **同源手工镜像**（两处注释互相指向：
新增扩展名/分组 = 两侧同改，漏改一侧的表现 = 同一扩展名在窗格列表与全盘
搜索按不同组归组）。组名比较 = 西文组名恒在中文组名前（资源管理器口径）
+ 中文组名拼音序（StrCmpLogicalW 中文系统）；组内扩展名、再名称。未知
扩展名 = 扩展名自身作组（显示「{ext} 文件」同组语义，「报告.初稿」按
.初稿 成组与 Explorer 一致）。BY_NAME_TYPES（Dockerfile 等无扩展名全名
映射）不参与排序：无扩展名条目落空键组（组内名称序），显示名不受影响。 */
static TYPE_GROUPS: &[(&str, &str)] = &[
    ("pdf", "PDF 文档"),
    ("doc", "Word 文档"),
    ("docx", "Word 文档"),
    ("docm", "Word 文档"),
    ("dot", "Word 文档"),
    ("dotx", "Word 文档"),
    ("dotm", "Word 文档"),
    ("odt", "Word 文档"),
    ("ott", "Word 文档"),
    ("fodt", "Word 文档"),
    ("rtf", "Word 文档"),
    ("pages", "Word 文档"),
    ("wps", "Word 文档"),
    ("wpd", "Word 文档"),
    ("abw", "Word 文档"),
    ("msg", "Word 文档"),
    ("ppt", "演示文稿"),
    ("pptx", "演示文稿"),
    ("pptm", "演示文稿"),
    ("pot", "演示文稿"),
    ("potx", "演示文稿"),
    ("potm", "演示文稿"),
    ("pps", "演示文稿"),
    ("ppsx", "演示文稿"),
    ("ppsm", "演示文稿"),
    ("odp", "演示文稿"),
    ("fodp", "演示文稿"),
    ("otp", "演示文稿"),
    ("thmx", "演示文稿"),
    ("xls", "Excel 表格"),
    ("xlsx", "Excel 表格"),
    ("xlsm", "Excel 表格"),
    ("xlsb", "Excel 表格"),
    ("xlt", "Excel 表格"),
    ("xltx", "Excel 表格"),
    ("xltm", "Excel 表格"),
    ("xlam", "Excel 表格"),
    ("ods", "Excel 表格"),
    ("fods", "Excel 表格"),
    ("ots", "Excel 表格"),
    ("numbers", "Excel 表格"),
    ("et", "Excel 表格"),
    ("csv", "CSV 表格"),
    ("tsv", "CSV 表格"),
    ("dbf", "数据库表"),
    ("db", "数据库文件"),
    ("sqlite", "数据库文件"),
    ("sqlite3", "数据库文件"),
    ("db3", "数据库文件"),
    ("s3db", "数据库文件"),
    ("mdb", "数据库文件"),
    ("accdb", "数据库文件"),
    ("mdf", "数据库文件"),
    ("png", "图片文件"),
    ("jpg", "图片文件"),
    ("jpeg", "图片文件"),
    ("jfif", "图片文件"),
    ("jif", "图片文件"),
    ("gif", "图片文件"),
    ("webp", "图片文件"),
    ("bmp", "图片文件"),
    ("dib", "图片文件"),
    ("svg", "图片文件"),
    ("svgz", "图片文件"),
    ("ico", "图片文件"),
    ("icns", "图片文件"),
    ("cur", "图片文件"),
    ("tif", "图片文件"),
    ("tiff", "图片文件"),
    ("heic", "图片文件"),
    ("heif", "图片文件"),
    ("hif", "图片文件"),
    ("avif", "图片文件"),
    ("jp2", "图片文件"),
    ("jpx", "图片文件"),
    ("j2k", "图片文件"),
    ("jxl", "图片文件"),
    ("pnm", "图片文件"),
    ("ppm", "图片文件"),
    ("pgm", "图片文件"),
    ("pbm", "图片文件"),
    ("pfm", "图片文件"),
    ("tga", "图片文件"),
    ("pcx", "图片文件"),
    ("exr", "图片文件"),
    ("hdr", "图片文件"),
    ("dng", "相机 RAW"),
    ("cr2", "相机 RAW"),
    ("cr3", "相机 RAW"),
    ("nef", "相机 RAW"),
    ("arw", "相机 RAW"),
    ("orf", "相机 RAW"),
    ("rw2", "相机 RAW"),
    ("raf", "相机 RAW"),
    ("srw", "相机 RAW"),
    ("pef", "相机 RAW"),
    ("psd", "设计源文件"),
    ("psb", "设计源文件"),
    ("ai", "设计源文件"),
    ("eps", "设计源文件"),
    ("sketch", "设计源文件"),
    ("fig", "设计源文件"),
    ("xcf", "设计源文件"),
    ("cdr", "设计源文件"),
    ("drawio", "设计源文件"),
    ("obj", "3D 模型"),
    ("stl", "3D 模型"),
    ("3ds", "3D 模型"),
    ("fbx", "3D 模型"),
    ("dae", "3D 模型"),
    ("blend", "3D 模型"),
    ("blend1", "3D 模型"),
    ("glb", "3D 模型"),
    ("gltf", "3D 模型"),
    ("usdz", "3D 模型"),
    ("ply", "3D 模型"),
    ("abc", "3D 模型"),
    ("mp3", "音频文件"),
    ("wav", "音频文件"),
    ("flac", "音频文件"),
    ("m4a", "音频文件"),
    ("aac", "音频文件"),
    ("ogg", "音频文件"),
    ("oga", "音频文件"),
    ("opus", "音频文件"),
    ("wma", "音频文件"),
    ("aiff", "音频文件"),
    ("aif", "音频文件"),
    ("alac", "音频文件"),
    ("ape", "音频文件"),
    ("mka", "音频文件"),
    ("wv", "音频文件"),
    ("dsf", "音频文件"),
    ("mod", "音频文件"),
    ("xm", "音频文件"),
    ("it", "音频文件"),
    ("s3m", "音频文件"),
    ("mid", "MIDI 音频"),
    ("midi", "MIDI 音频"),
    ("m3u", "播放列表"),
    ("m3u8", "播放列表"),
    ("pls", "播放列表"),
    ("asx", "播放列表"),
    ("xspf", "播放列表"),
    ("wpl", "播放列表"),
    ("mp4", "视频文件"),
    ("m4v", "视频文件"),
    ("mkv", "视频文件"),
    ("avi", "视频文件"),
    ("mov", "视频文件"),
    ("wmv", "视频文件"),
    ("flv", "视频文件"),
    ("webm", "视频文件"),
    ("mpg", "视频文件"),
    ("mpeg", "视频文件"),
    ("mpe", "视频文件"),
    ("m2v", "视频文件"),
    ("vob", "视频文件"),
    ("ogv", "视频文件"),
    ("3gp", "视频文件"),
    ("3g2", "视频文件"),
    ("asf", "视频文件"),
    ("rm", "视频文件"),
    ("rmvb", "视频文件"),
    ("f4v", "视频文件"),
    ("divx", "视频文件"),
    ("m2ts", "视频文件"),
    ("srt", "字幕文件"),
    ("ass", "字幕文件"),
    ("ssa", "字幕文件"),
    ("sub", "字幕文件"),
    ("vtt", "字幕文件"),
    ("sbv", "字幕文件"),
    ("zip", "压缩包"),
    ("zipx", "压缩包"),
    ("rar", "压缩包"),
    ("7z", "压缩包"),
    ("tar", "压缩包"),
    ("gz", "压缩包"),
    ("bz2", "压缩包"),
    ("xz", "压缩包"),
    ("zst", "压缩包"),
    ("lz4", "压缩包"),
    ("lzma", "压缩包"),
    ("tgz", "压缩包"),
    ("tbz2", "压缩包"),
    ("txz", "压缩包"),
    ("cab", "压缩包"),
    ("lzh", "压缩包"),
    ("arj", "压缩包"),
    ("iso", "光盘镜像"),
    ("img", "光盘镜像"),
    ("bin", "光盘镜像"),
    ("cue", "光盘镜像"),
    ("mds", "光盘镜像"),
    ("nrg", "光盘镜像"),
    ("dmg", "光盘镜像"),
    ("vhd", "虚拟磁盘"),
    ("vhdx", "虚拟磁盘"),
    ("vdi", "虚拟磁盘"),
    ("vmdk", "虚拟磁盘"),
    ("qcow2", "虚拟磁盘"),
    ("wim", "虚拟磁盘"),
    ("esd", "虚拟磁盘"),
    ("swm", "虚拟磁盘"),
    ("torrent", "种子文件"),
    ("exe", "应用程序"),
    ("com", "应用程序"),
    ("pif", "应用程序"),
    ("scr", "应用程序"),
    ("lnk", "快捷方式"),
    ("msi", "安装程序"),
    ("msp", "安装程序"),
    ("mst", "安装程序"),
    ("apk", "安装程序"),
    ("ipa", "安装程序"),
    ("appx", "安装程序"),
    ("msix", "安装程序"),
    ("appxbundle", "安装程序"),
    ("msixbundle", "安装程序"),
    ("deb", "安装程序"),
    ("rpm", "安装程序"),
    ("pkg", "安装程序"),
    ("jar", "Java 包"),
    ("war", "Java 包"),
    ("ear", "Java 包"),
    ("dll", "系统组件"),
    ("sys", "系统组件"),
    ("drv", "系统组件"),
    ("ocx", "系统组件"),
    ("cpl", "系统组件"),
    ("mui", "系统组件"),
    ("reg", "系统组件"),
    ("inf", "系统组件"),
    ("bat", "脚本文件"),
    ("cmd", "脚本文件"),
    ("ps1", "脚本文件"),
    ("psm1", "脚本文件"),
    ("ttf", "字体文件"),
    ("otf", "字体文件"),
    ("ttc", "字体文件"),
    ("woff", "字体文件"),
    ("woff2", "字体文件"),
    ("eot", "字体文件"),
    ("fon", "字体文件"),
    ("cer", "证书文件"),
    ("crt", "证书文件"),
    ("pem", "证书文件"),
    ("key", "证书文件"),
    ("p12", "证书文件"),
    ("pfx", "证书文件"),
    ("p7b", "证书文件"),
    ("csr", "证书文件"),
    ("jks", "证书文件"),
    ("bak", "备份文件"),
    ("backup", "备份文件"),
    ("old", "备份文件"),
    ("sav", "备份文件"),
    ("version", "备份文件"),
    ("tmp", "临时文件"),
    ("txt", "文本文件"),
    ("nfo", "文本文件"),
    ("rst", "文本文件"),
    ("adoc", "文本文件"),
    ("org", "文本文件"),
    ("man", "文本文件"),
    ("authors", "文本文件"),
    ("notice", "文本文件"),
    ("install", "文本文件"),
    ("news", "文本文件"),
    ("todo", "文本文件"),
    ("md", "Markdown 文档"),
    ("markdown", "Markdown 文档"),
    ("mdx", "Markdown 文档"),
    ("log", "日志文件"),
    ("bib", "日志文件"),
    ("changelog", "日志文件"),
    ("tex", "LaTeX 文档"),
    ("eml", "邮件文件"),
    ("license", "许可证文件"),
    ("copying", "许可证文件"),
];

/// 表的 ASCII 折叠二分索引（OnceLock 建表一次；排序比较器热路径零分配，
/// 2026-11-01 纪律）
fn type_group_map() -> &'static Vec<(String, &'static str)> {
    static MAP: OnceLock<Vec<(String, &'static str)>> = OnceLock::new();
    MAP.get_or_init(|| {
        let mut v: Vec<(String, &'static str)> = TYPE_GROUPS
            .iter()
            .map(|(e, l)| ((*e).to_ascii_lowercase(), *l))
            .collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    })
}

/// ASCII 大小写折叠比较（扩展名/回退键专用，免 to_lowercase 的比较器分配）
fn cmp_ext_lower(a: &str, b: &str) -> Ordering {
    let mut ia = a.bytes();
    let mut ib = b.bytes();
    loop {
        match (ia.next(), ib.next()) {
            (Some(x), Some(y)) => {
                let o = x.to_ascii_lowercase().cmp(&y.to_ascii_lowercase());
                if o != Ordering::Equal {
                    return o;
                }
            }
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
        }
    }
}

/// 扩展名（ASCII 大小写折叠）查分组类型名；未知扩展名 None
fn type_group_of_ext(ext: &str) -> Option<&'static str> {
    type_group_map()
        .binary_search_by(|(e, _)| cmp_ext_lower(e, ext))
        .ok()
        .map(|i| type_group_map()[i].1)
}

/// 类型排序键：文件夹 = 空（dirs-first 已分离，组内名称序）；已知扩展名 =
/// 分组类型名；未知 = 扩展名切片借用（零分配）
fn type_group(name: &str, is_dir: bool) -> &str {
    if is_dir {
        return "";
    }
    let ext = ext_of(name);
    type_group_of_ext(ext).unwrap_or(ext)
}

/// 分组键比较：西文段恒在中文段前（资源管理器口径，2026-12-28 全盘搜索同款），
/// 组名经 natural_cmp（中文系统 = 拼音序）；空键（文件夹）恒最先
fn cmp_type_group(a: &str, b: &str) -> Ordering {
    match (a.is_empty(), b.is_empty()) {
        (true, true) => return Ordering::Equal,
        (true, false) => return Ordering::Less,
        (false, true) => return Ordering::Greater,
        (false, false) => {}
    }
    let aa = a.as_bytes()[0].is_ascii();
    let ab = b.as_bytes()[0].is_ascii();
    if aa != ab {
        return if aa {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }
    natural_cmp(a, b)
}

/// 名字编码为 UTF-16+NUL 写入栈缓冲，返回含 NUL 的前缀切片；名字超出
/// 缓冲容量（>510 单元；NTFS 文件名上限 255 字符恒走不到）返回 Err 由
/// 调用方回落堆分配
#[cfg(windows)]
fn utf16_z<'a>(s: &str, buf: &'a mut [u16; 512]) -> Result<&'a [u16], ()> {
    let mut n = 0usize;
    for u in s.encode_utf16() {
        if n + 1 >= buf.len() {
            return Err(());
        }
        buf[n] = u;
        n += 1;
    }
    buf[n] = 0;
    Ok(&buf[..n + 1])
}

/// 自然排序：与资源管理器一致（StrCmpLogicalW，按数字值比较、大小写不敏感）。
/// 比较器在全量排序中被调用 N·logN 次，旧实现每次比较堆分配两个 Vec<u16>
/// ——10 万条目录一次翻页 ≈ 340 万次分配（2026-11-01 改栈缓冲，超长名回落堆）
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Shell::StrCmpLogicalW;
        use windows::core::PCWSTR;
        let mut ba = [0u16; 512];
        let mut bb = [0u16; 512];
        match (utf16_z(a, &mut ba), utf16_z(b, &mut bb)) {
            (Ok(wa), Ok(wb)) => unsafe {
                StrCmpLogicalW(PCWSTR::from_raw(wa.as_ptr()), PCWSTR::from_raw(wb.as_ptr()))
            }
            .cmp(&0),
            _ => {
                let wa: Vec<u16> = a.encode_utf16().chain(std::iter::once(0)).collect();
                let wb: Vec<u16> = b.encode_utf16().chain(std::iter::once(0)).collect();
                unsafe {
                    StrCmpLogicalW(PCWSTR::from_raw(wa.as_ptr()), PCWSTR::from_raw(wb.as_ptr()))
                }
                .cmp(&0)
            }
        }
    }
    #[cfg(not(windows))]
    {
        a.to_lowercase().cmp(&b.to_lowercase())
    }
}

/// 文件夹恒在前，再按 key 排序（§7.5）。Size/Mtime 平局追加名称自然序
/// 兜底——总序确定（同一快照多次分页结果一致），也允许上层用
/// sort_unstable（2026-11-01：原平局返回 Equal 依赖稳定排序维持扫描序）
pub fn cmp_entries(a: &FileEntry, b: &FileEntry, sort: &SortSpec) -> Ordering {
    if a.is_dir != b.is_dir {
        return if a.is_dir {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }
    let ord = match sort.key {
        SortKey::Name => natural_cmp(&a.name, &b.name),
        SortKey::Size => a
            .size
            .cmp(&b.size)
            .then_with(|| natural_cmp(&a.name, &b.name)),
        SortKey::Mtime => a
            .mtime_ms
            .cmp(&b.mtime_ms)
            .then_with(|| natural_cmp(&a.name, &b.name)),
        // 类型列排序键 = 显示类型名（2026-12-28 第三批，用户定案与全盘搜索
        // 统一，取代 2026-11-28 的纯扩展名分组——「图片文件」等组按扩展名排
        // 会被打散夹进别的类型）：已知扩展名按分组类型名归组（西文组名恒在
        // 中文组名前 + 中文组名拼音序，资源管理器口径），组内扩展名、再名称；
        // 未知扩展名按扩展名自身作组（显示「{ext} 文件」同组语义，「报告.初稿」
        // 按 .初稿 成组与 Explorer 一致）。文件夹 = 空键（dirs-first 已分离，
        // 组内名称序；ext_of 会把「2.收子公司附件」的点后段当扩展名，空键避免
        // 多点位文件夹在组内散开——2026-11-28 二轮审查结论保留）
        SortKey::Type => {
            cmp_type_group(type_group(&a.name, a.is_dir), type_group(&b.name, b.is_dir))
                .then_with(|| cmp_ext_lower(ext_of(&a.name), ext_of(&b.name)))
                .then_with(|| natural_cmp(&a.name, &b.name))
        }
    };
    match sort.dir {
        SortDir::Asc => ord,
        SortDir::Desc => ord.reverse(),
    }
}

/// 名称过滤词（视图内过滤）：空格分隔多词 = AND，逐词大小写不敏感子串；
/// ASCII 词对含汉字条目追加拼音首字母串匹配（列表随条目下发的 py 字段，
/// 与首字母跳转同源——"凭证汇总" 敲 "pzhz" 或 "hz" 都能留在视图里）
pub fn name_filter_terms(query: &str) -> Vec<String> {
    query.split_whitespace().map(|t| t.to_lowercase()).collect()
}

pub fn entry_matches_terms(e: &FileEntry, terms: &[String]) -> bool {
    terms.iter().all(|t| {
        e.name.to_lowercase().contains(t)
            || e.py
                .as_ref()
                .is_some_and(|ps| ps.iter().any(|py| py.contains(t)))
    })
}

/// 构建视图（过滤 + 置顶优先 + [日期分组] + 排序，输出 = DirView，§4.3）：
/// 大目录分页记忆化的基座（2026-12-16）——10 万条目录深滚翻 200 页的旧路径
/// 每页全量重排（≈78 万次 StrCmpLogicalW/页 ×200），视图索引按
/// (排序, 过滤, 置顶, 隐藏位, 日期分组) 键记忆化后排序只做一次，翻页退化为
/// 下标切片。`pinned` = 全局置顶路径（小写归一，调用方从 AppState 缓存取）：
/// 命中条目恒排最前，组内按 `pinned` 数组序排列（2026-12-12 用户需求「置顶后
/// 能自己随意调整置顶文件间的顺序」——前端拖拽重排写入 settings.pinnedFiles
/// 数组，顺序即用户指定序），未命中条目组内沿用既有比较器；纯应用内虚拟排序
/// 不改磁盘——排序在 Rust 端完成，分页切片视图才与置顶序一致（前端分页协议
/// 无需感知）。`date_group` = 日期分组桶为主排序键（2027-01-01，置顶仍最前、
/// 组内沿用既有比较器；桶序见 date_group_of，修改时间升序时桶序倒转 =
/// Explorer 口径）；分组桶随视图返回（与 order 对齐），翻页切片随 DirPage 下发
#[allow(clippy::too_many_arguments)] // 参数表 = 分页切片视图契约，与调用方逐字对齐
pub fn build_view(
    entries: &[FileEntry],
    sort: &SortSpec,
    pinned: &[String],
    ext_filter: Option<&[String]>,
    name_filter: Option<&str>,
    show_hidden: bool,
    date_group: bool,
    now: time::OffsetDateTime,
) -> DirView {
    // 置顶位次预计算（数组下标 = 用户指定序）：pinned 已由调用方小写归一，
    // 此处键 = 条目完整路径小写；usize::MAX = 未置顶（恒排置顶组之后）。
    // 位次/过滤词表全部构建期算一次——比较器热路径零分配（10 万条一次排序
    // ≈340 万次比较，任何比较器内分配都是 2026-11-01 同款倒退）
    let pinned_rank: std::collections::HashMap<&str, usize> = pinned
        .iter()
        .enumerate()
        .map(|(i, s)| (s.as_str(), i))
        .collect();
    let terms = name_filter.map(name_filter_terms).unwrap_or_default();
    let has_terms = !terms.is_empty();
    // 日期分桶一次算定（桶界只依赖调用方注入的 now，不依赖比较次序）；
    // 关闭分组时桶恒 0 不参与比较、也不随视图下发
    let flip = sort.key == SortKey::Mtime && sort.dir == SortDir::Asc;
    let buckets: Vec<u8> = if date_group {
        entries
            .iter()
            .map(|e| date_group_of(e.mtime_ms, now))
            .collect()
    } else {
        Vec::new()
    };
    let bucket_at = |i: u32| -> u8 { if date_group { buckets[i as usize] } else { 0 } };
    let mut view: Vec<(usize, u8, u32)> = Vec::with_capacity(entries.len());
    for (i, e) in entries.iter().enumerate() {
        if !show_hidden && (e.attrs.hidden || e.attrs.system) {
            continue;
        }
        if has_terms && !entry_matches_terms(e, &terms) {
            continue;
        }
        if let Some(exts) = ext_filter
            && !exts.is_empty()
            && !(e.is_dir || exts.iter().any(|x| x.eq_ignore_ascii_case(ext_of(&e.name))))
        {
            continue;
        }
        let rank = pinned_rank
            .get(e.path.to_lowercase().as_str())
            .copied()
            .unwrap_or(usize::MAX);
        view.push((rank, group_rank(bucket_at(i as u32), flip), i as u32));
    }
    // 置顶位次升序（usize::MAX = 未置顶恒在后）→ 桶序升序（新桶在前 / 升序
    // 时间倒转、无时间沉底）→ 组内沿用既有比较器
    view.sort_unstable_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| cmp_entries(&entries[a.2 as usize], &entries[b.2 as usize], sort))
    });
    let groups = if date_group {
        Some(view.iter().map(|&(_, _, i)| buckets[i as usize]).collect())
    } else {
        None
    };
    DirView {
        order: view.into_iter().map(|(_, _, i)| i).collect(),
        groups,
    }
}

/// 从视图切片一页（翻页热路径：无过滤重跑、无排序，只有条目克隆）。
/// `view` 必须构建于同一 `entries`（快照缓存层保证：视图随快照一体失效）。
/// 启用日期分组时 groups 与 entries 逐条对齐下发（前端只做桶号 → 组头文案映射）
pub fn page_from_view(
    entries: &[FileEntry],
    view: &DirView,
    offset: usize,
    limit: usize,
) -> DirPage {
    let total = view.order.len();
    let start = offset.min(total);
    let end = offset.saturating_add(limit).min(total);
    let slice = &view.order[start..end];
    DirPage {
        total,
        entries: slice.iter().map(|&i| entries[i as usize].clone()).collect(),
        // groups 与 order 同按视图位次对齐，切片同区间即可
        groups: view.groups.as_ref().map(|g| g[start..end].to_vec()),
    }
}

/// 目标条目在视图中的序号（= 分页序号；前端据此把未加载页的目标滚进可视窗，
/// 2026-12-27「大目录定位靠后条目丢选中」修复）。名称大小写折叠匹配（§6.11，
/// `same_name_ci`）；不在视图（不存在 / 被过滤或隐藏位挡住）= None
pub fn view_index_of(entries: &[FileEntry], view: &DirView, target_name: &str) -> Option<usize> {
    view.order
        .iter()
        .position(|&i| super::path::same_name_ci(&entries[i as usize].name, target_name))
}

/// 导航树：仅保留目录名（可选含隐藏/系统项），自然排序。
/// 输入 = list_dir 共用的目录缓存条目，不做额外 IO。
pub fn dir_names(entries: &[FileEntry], show_hidden: bool) -> Vec<String> {
    let mut names: Vec<String> = entries
        .iter()
        .filter(|e| e.is_dir && (show_hidden || !(e.attrs.hidden || e.attrs.system)))
        .map(|e| e.name.clone())
        .collect();
    names.sort_by(|a, b| natural_cmp(a, b));
    names
}

#[cfg(test)]
mod tests {
    use super::super::entry::FileAttrs;
    use super::*;

    /// 真机首屏链路探针（10 万条小文件数据集）：scan_dir / build_view /
    /// page_from_view 分阶段计时，定位首屏 780ms 的构成。
    /// 需要数据集：`cargo test --release bench_first_page_100k -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bench_first_page_100k() {
        let dir = r"E:\_benchdata\small100k";
        if !std::path::Path::new(dir).exists() {
            panic!("无真实数据集（先跑 _bench/gen_datasets.py small）");
        }
        let t0 = std::time::Instant::now();
        let entries = super::super::entry::scan_dir(dir).unwrap();
        let t_scan = t0.elapsed();

        let sort = SortSpec {
            key: SortKey::Name,
            dir: SortDir::Asc,
        };
        let t1 = std::time::Instant::now();
        let view = build_view(&entries, &sort, &[], None, None, true, false, now());
        let t_view = t1.elapsed();

        let t2 = std::time::Instant::now();
        let page = page_from_view(&entries, &view, 0, 200);
        let t_page = t2.elapsed();

        println!(
            "scan_dir({} 条): {:?}\nbuild_view 排序: {:?}\npage_from_view: {:?}（{} 行）",
            entries.len(),
            t_scan,
            t_view,
            t_page,
            page.entries.len()
        );
        assert!(!page.entries.is_empty());
    }

    /// 一次性组合（记忆化路径 = build_view + page_from_view 经
    /// SnapshotCache::with_page 组装，见 fs/cache.rs）；测试沿用旧签名
    /// 覆盖过滤/置顶/排序/分页全语义
    #[allow(clippy::too_many_arguments)]
    fn build_page(
        entries: &[FileEntry],
        sort: &SortSpec,
        pinned: &[String],
        ext_filter: Option<&[String]>,
        name_filter: Option<&str>,
        show_hidden: bool,
        offset: usize,
        limit: usize,
    ) -> DirPage {
        let view = build_view(
            entries,
            sort,
            pinned,
            ext_filter,
            name_filter,
            show_hidden,
            false,
            now(),
        );
        page_from_view(entries, &view, offset, limit)
    }

    fn e(name: &str, is_dir: bool, size: u64) -> FileEntry {
        FileEntry {
            path: format!("C:\\t\\{name}"),
            name: name.to_string(),
            is_dir,
            size,
            mtime_ms: 1000,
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

    /// 分页序号 = 视图序号（前端未加载页定位据此滚到目标页）：序号取到的条目
    /// 必须正是 list_dir 同 offset 翻出来的那一页里的条目；大小写折叠命中；
    /// 被过滤 / 隐藏位挡住 / 不存在 = None
    #[test]
    fn view_index_matches_paging_and_filters() {
        let mut entries: Vec<FileEntry> = (0..30)
            .map(|i| e(&format!("f{i:02}.txt"), false, 1))
            .collect();
        entries.push(e("hidden.txt", false, 1));
        entries.last_mut().unwrap().attrs.hidden = true;
        let sort = asc(SortKey::Name);
        let view = build_view(&entries, &sort, &[], None, None, false, false, now());
        let idx = view_index_of(&entries, &view, "f17.txt").unwrap();
        assert_eq!(idx, 17);
        // 同序号翻页：第 idx 页偏移处正是目标
        let page = page_from_view(&entries, &view, idx, 1);
        assert_eq!(page.entries[0].name, "f17.txt");
        assert_eq!(
            view_index_of(&entries, &view, "F17.TXT"),
            Some(17),
            "大小写折叠"
        );
        assert_eq!(
            view_index_of(&entries, &view, "hidden.txt"),
            None,
            "隐藏位挡住"
        );
        assert_eq!(view_index_of(&entries, &view, "nope.txt"), None);
        // 过滤视图里的序号随过滤结果走（不是全量序号）
        let view = build_view(&entries, &sort, &[], None, Some("f1"), false, false, now());
        assert_eq!(view_index_of(&entries, &view, "f17.txt"), Some(7));
        assert_eq!(
            view_index_of(&entries, &view, "f25.txt"),
            None,
            "不匹配过滤词"
        );
    }

    fn asc(key: SortKey) -> SortSpec {
        SortSpec {
            key,
            dir: SortDir::Asc,
        }
    }

    #[test]
    fn natural_order_matches_explorer() {
        assert_eq!(natural_cmp("a2", "a10"), Ordering::Less);
        assert_eq!(natural_cmp("A", "a"), Ordering::Equal);
        assert_eq!(natural_cmp("b", "a10"), Ordering::Greater);
    }

    /// 类型列按显示类型名归组（2026-12-28 第三批）：同组相邻、组内扩展名序、
    /// 异组不插入、未知扩展名自成组。只断言分组拓扑（相邻/不插入），不断言
    /// 中文组名之间的跨组先后——StrCmpLogicalW 的组名序随系统 locale，测试
    /// 保持 locale 无关
    #[test]
    fn type_sort_groups_by_display_type_name() {
        let entries = [
            e("z.png", false, 1),  // 图片文件
            e("a.jpg", false, 1),  // 图片文件（同组，组内 ext 序 jpg < png）
            e("m.mp3", false, 1),  // 音频文件（异组）
            e("t.txt", false, 1),  // 文本文件（异组）
            e("q.xyzq", false, 1), // 未知扩展名 → 组 = xyzq
            e("r.abcq", false, 1), // 未知扩展名 → 组 = abcq
            e("dir", true, 0),
        ];
        let page = build_page(&entries, &asc(SortKey::Type), &[], None, None, true, 0, 100);
        let names: Vec<&str> = page.entries.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names[0], "dir", "文件夹恒在前");
        let ipng = names.iter().position(|&n| n == "z.png").unwrap();
        let ijpg = names.iter().position(|&n| n == "a.jpg").unwrap();
        assert_eq!(ijpg.abs_diff(ipng), 1, "同组相邻: {names:?}");
        assert!(ijpg < ipng, "组内扩展名序 jpg < png: {names:?}");
        let ixyz = names.iter().position(|&n| n == "q.xyzq").unwrap();
        assert!(
            ixyz < ijpg || ixyz > ipng,
            "异组（未知扩展名组）不得插进同组中间: {names:?}"
        );
    }

    /// 镜像表抽查（与 src/lib/fileIcons.ts TYPE_GROUPS 同源）：大小写折叠命中、
    /// 未知回落 None、表内扩展名无重复（JS 对象字面量靠后键覆盖前键消重，
    /// Rust 表必须显式无重复才语义等价）
    #[test]
    fn type_group_table_lookup() {
        assert_eq!(type_group_of_ext("png"), Some("图片文件"));
        assert_eq!(type_group_of_ext("PNG"), Some("图片文件"));
        assert_eq!(type_group_of_ext("DocX"), Some("Word 文档"));
        assert_eq!(type_group_of_ext(""), None);
        assert_eq!(type_group_of_ext("unknownext"), None);
        assert_eq!(type_group("报告.初稿", false), "初稿");
        assert_eq!(type_group("文件夹", true), "");
        let mut exts: Vec<&str> = TYPE_GROUPS.iter().map(|(e, _)| *e).collect();
        exts.sort();
        let n = exts.len();
        exts.dedup();
        assert_eq!(exts.len(), n, "TYPE_GROUPS 存在重复扩展名");
    }

    #[test]
    fn dirs_first_regardless_of_sort() {
        let dir = e("zzz", true, 0);
        let file = e("aaa.txt", false, 1);
        let desc = SortSpec {
            key: SortKey::Name,
            dir: SortDir::Desc,
        };
        assert_eq!(
            cmp_entries(&dir, &file, &asc(SortKey::Name)),
            Ordering::Less
        );
        assert_eq!(cmp_entries(&dir, &file, &desc), Ordering::Less);
    }

    #[test]
    fn hidden_and_ext_filter() {
        let mut hidden = e("h.txt", false, 1);
        hidden.attrs.hidden = true;
        let entries = [
            hidden,
            e("a.pdf", false, 1),
            e("b.docx", false, 1),
            e("d", true, 0),
        ];
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            None,
            None,
            false,
            0,
            100,
        );
        assert_eq!(page.total, 3); // 隐藏项被过滤

        let exts = vec!["PDF".to_string()];
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            Some(&exts),
            None,
            true,
            0,
            100,
        );
        // 文件夹不受扩展名过滤影响
        assert_eq!(page.total, 2);
        assert!(page.entries.iter().any(|e| e.is_dir));
    }

    #[test]
    fn name_filter_substring_and_pinyin() {
        let mut zh = e("凭证汇总.xlsx", false, 1);
        zh.py = Some(vec!["pzhz".to_string()]);
        let entries = [zh, e("report.pdf", false, 1), e("docs", true, 0)];

        // 单词子串：命中名称或拼音首字母串
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            None,
            Some("pzh"),
            false,
            0,
            100,
        );
        assert_eq!(page.total, 1);
        assert_eq!(page.entries[0].name, "凭证汇总.xlsx");
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            None,
            Some("Port"),
            false,
            0,
            100,
        );
        assert_eq!(page.total, 1);
        assert_eq!(page.entries[0].name, "report.pdf");
        // 文件夹同名一样被过滤（与 ext_filter 不同：视图过滤按名称一视同仁）
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            None,
            Some("docs"),
            false,
            0,
            100,
        );
        assert_eq!(page.total, 1);
        assert_eq!(page.entries[0].name, "docs");

        // 多词 = AND
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            None,
            Some("port pzh"),
            false,
            0,
            100,
        );
        assert_eq!(page.total, 0);
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            None,
            Some("report pdf"),
            false,
            0,
            100,
        );
        assert_eq!(page.total, 1);

        // 空串 / 纯空白 = 不过滤
        for q in ["", "   "] {
            let page = build_page(
                &entries,
                &asc(SortKey::Name),
                &[],
                None,
                Some(q),
                false,
                0,
                100,
            );
            assert_eq!(page.total, 3);
        }
        // None = 不过滤
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &[],
            None,
            None,
            false,
            0,
            100,
        );
        assert_eq!(page.total, 3);
    }

    #[test]
    fn dir_names_filters_hidden_and_natural_sorts() {
        let mut hidden_dir = e("zzz", true, 0);
        hidden_dir.attrs.hidden = true;
        let entries = [
            e("b2", true, 0),
            e("a10", true, 0),
            e("a2", true, 0),
            e("f.txt", false, 1),
            hidden_dir,
        ];
        // 只留目录；自然排序（a2 < a10）；隐藏目录默认剔除
        assert_eq!(dir_names(&entries, false), vec!["a2", "a10", "b2"]);
        // show_hidden = true 时隐藏目录回归并参与排序
        assert_eq!(dir_names(&entries, true), vec!["a2", "a10", "b2", "zzz"]);
    }

    #[test]
    fn pagination_slices_sorted_view() {
        let entries: Vec<FileEntry> = (0..100)
            .map(|i| e(&format!("f{:03}", i), false, i))
            .collect();
        let page = build_page(&entries, &asc(SortKey::Name), &[], None, None, true, 10, 5);
        assert_eq!(page.total, 100);
        assert_eq!(page.entries.len(), 5);
        assert_eq!(page.entries[0].name, "f010");
        let tail = build_page(&entries, &asc(SortKey::Size), &[], None, None, true, 98, 5);
        assert_eq!(tail.entries.len(), 2);
    }

    #[test]
    fn pinned_entries_lead_the_page() {
        // 置顶 = 全局虚拟置顶（2026-12-08 用户需求）：命中条目恒排最前，
        // 组内按 pinned 数组序（2026-12-12 用户需求「置顶后随意调整顺序」，
        // 本例数组序与名称序同向）；大小写不敏感命中
        let entries = [
            e("zzz.txt", false, 3),
            e("Beta.txt", false, 2),
            e("aaa", true, 0),
            e("alpha.txt", false, 1),
        ];
        let pinned = vec![
            "c:\\t\\ALPHA.TXT".to_lowercase(),
            "c:\\t\\zzz.txt".to_string(),
        ];
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &pinned,
            None,
            None,
            true,
            0,
            100,
        );
        let names: Vec<&str> = page.entries.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, vec!["alpha.txt", "zzz.txt", "aaa", "Beta.txt"]);

        // 置顶也参与分页（总序一致，翻页视图稳定）
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &pinned,
            None,
            None,
            true,
            1,
            2,
        );
        let names: Vec<&str> = page.entries.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, vec!["zzz.txt", "aaa"]);

        // 未命中路径不影响排序
        let none = build_page(&entries, &asc(SortKey::Name), &[], None, None, true, 0, 100);
        let names: Vec<&str> = none.entries.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, vec!["aaa", "alpha.txt", "Beta.txt", "zzz.txt"]);
    }

    #[test]
    fn pinned_order_follows_array() {
        // 2026-12-12 用户需求「置顶后能自己随意调整置顶文件间的顺序」：
        // 置顶组内顺序 = pinned 数组序（用户拖拽指定），与名称/大小排序无关
        let entries = [
            e("alpha.txt", false, 1),
            e("Beta.txt", false, 2),
            e("zzz.txt", false, 3),
            e("aaa", true, 0),
        ];
        let pinned = vec![
            "c:\\t\\zzz.txt".to_string(),
            "c:\\t\\beta.txt".to_lowercase(),
            "c:\\t\\alpha.txt".to_string(),
        ];
        let page = build_page(
            &entries,
            &asc(SortKey::Name),
            &pinned,
            None,
            None,
            true,
            0,
            100,
        );
        let names: Vec<&str> = page.entries.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, vec!["zzz.txt", "Beta.txt", "alpha.txt", "aaa"]);
    }

    /* ── 日期分组（2027-01-01）────────────────────────────────── */

    use time::macros::{date, offset};

    /// 固定「今天」= 2027-01-01（周五，本地 +08:00）——与需求截图同一现场：
    /// 周一 = 2026-12-28、上周一 = 2026-12-21、本月 1 日 = 2027-01-01、上月 1 日 = 2026-12-01
    fn now() -> time::OffsetDateTime {
        date!(2027 - 01 - 01)
            .with_hms(10, 0, 0)
            .unwrap()
            .assume_offset(offset!(+8))
    }

    fn e_at(name: &str, mtime_ms: u64) -> FileEntry {
        let mut x = e(name, false, 1);
        x.mtime_ms = mtime_ms;
        x
    }

    fn ms(d: time::Date, h: u8) -> u64 {
        (d.with_hms(h, 0, 0)
            .unwrap()
            .assume_offset(offset!(+8))
            .unix_timestamp()
            * 1000) as u64
    }

    /// 七桶边界（资源管理器同款，桶序 = 显示序）：今天/昨天/本周早些时候/
    /// 上周/本月早些时候/上月/很早以前；mtime_ms = 0 = 无时间沉底
    #[test]
    fn date_group_matches_explorer_buckets() {
        let n = now();
        assert_eq!(date_group_of(u64::MAX, n), 0, "未来时间也归今天");
        assert_eq!(date_group_of(ms(date!(2027 - 01 - 01), 9), n), 0, "今天");
        assert_eq!(date_group_of(ms(date!(2026 - 12 - 31), 23), n), 1, "昨天");
        assert_eq!(
            date_group_of(ms(date!(2026 - 12 - 28), 12), n),
            2,
            "本周一 = 本周早些时候"
        );
        assert_eq!(
            date_group_of(ms(date!(2026 - 12 - 30), 12), n),
            2,
            "本周早些时候"
        );
        assert_eq!(date_group_of(ms(date!(2026 - 12 - 27), 23), n), 3, "上周日");
        assert_eq!(date_group_of(ms(date!(2026 - 12 - 21), 0), n), 3, "上周一");
        assert_eq!(
            date_group_of(ms(date!(2026 - 12 - 20), 23), n),
            5,
            "本月早些时候桶在 1 日当天为空 → 12 月中下旬直接落上月（需求截图同现场）"
        );
        // 周日是一周最后一天（周一起始）：本周一之前的周日恒落上周
        let n2 = date!(2027 - 01 - 06) // 周三
            .with_hms(10, 0, 0)
            .unwrap()
            .assume_offset(offset!(+8));
        assert_eq!(
            date_group_of(ms(date!(2027 - 01 - 03), 12), n2),
            3,
            "上周日（本周一 1/4 之前）"
        );
        assert_eq!(
            date_group_of(ms(date!(2027 - 01 - 04), 0), n2),
            2,
            "本周一 = 本周早些时候"
        );
        assert_eq!(
            date_group_of(ms(date!(2027 - 01 - 02), 23), n2),
            3,
            "上周六"
        );
        // 中旬现场（1 月 15 日）：本月早些时候 / 上月（自然月）/ 很早以前 全部就位
        let n3 = date!(2027 - 01 - 15)
            .with_hms(10, 0, 0)
            .unwrap()
            .assume_offset(offset!(+8));
        assert_eq!(
            date_group_of(ms(date!(2027 - 01 - 03), 12), n3),
            4,
            "本月早些时候"
        );
        assert_eq!(
            date_group_of(ms(date!(2026 - 12 - 31), 12), n3),
            5,
            "上月（自然月）"
        );
        assert_eq!(
            date_group_of(ms(date!(2026 - 12 - 01), 0), n3),
            5,
            "上月 1 日"
        );
        assert_eq!(
            date_group_of(ms(date!(2026 - 11 - 30), 23), n3),
            6,
            "很早以前"
        );
        // 跨年：1 月的上月 = 去年 12 月
        assert_eq!(
            date_group_of(ms(date!(2026 - 12 - 15), 12), n),
            5,
            "上月（跨年 12 月）"
        );
        assert_eq!(date_group_of(0, n), DG_NONE, "无时间恒沉底");
    }

    /// 分组视图：桶为主键（新桶在前）、组内沿用名称序；修改时间升序时桶序
    /// 倒转（很早以前置顶）；置顶仍最前；分组桶随分页切片逐条对齐下发
    #[test]
    fn grouped_view_orders_by_bucket_then_sort() {
        let n = now();
        let entries = vec![
            e_at("old.txt", ms(date!(2026 - 12 - 10), 12)), // 上月
            e_at("monday.txt", ms(date!(2026 - 12 - 28), 12)), // 本周早些时候
            e_at("today.txt", ms(date!(2027 - 01 - 01), 9)), // 今天
            e_at("sunday.txt", ms(date!(2026 - 12 - 27), 12)), // 上周
            e_at("yesterday.txt", ms(date!(2026 - 12 - 31), 12)), // 昨天
            e_at("no_time.txt", 0),                         // 无时间沉底
            e_at("Monday2.txt", ms(date!(2026 - 12 - 28), 13)), // 本周早些时候（组内名称序 Monday < Monday2）
        ];
        let sort = asc(SortKey::Name);
        let view = build_view(&entries, &sort, &[], None, None, true, true, now());
        let names: Vec<&str> = view
            .order
            .iter()
            .map(|&i| entries[i as usize].name.as_str())
            .collect();
        assert_eq!(
            names,
            vec![
                "today.txt",     // 今天
                "yesterday.txt", // 昨天
                "monday.txt",
                "Monday2.txt", // 本周早些时候（组内名称自然序）
                "sunday.txt",  // 上周
                "old.txt",     // 上月
                "no_time.txt", // 无时间沉底
            ]
        );
        // groups 与 order 对齐
        let groups = view.groups.clone().unwrap();
        let want: Vec<u8> = view
            .order
            .iter()
            .map(|&i| date_group_of(entries[i as usize].mtime_ms, n))
            .collect();
        assert_eq!(groups, want);
        // 修改时间升序 = 桶序倒转（很早以前组在前、今天组在末），无时间仍沉底
        let view_asc = build_view(
            &entries,
            &SortSpec {
                key: SortKey::Mtime,
                dir: SortDir::Asc,
            },
            &[],
            None,
            None,
            true,
            true,
            now(),
        );
        let names_asc: Vec<&str> = view_asc
            .order
            .iter()
            .map(|&i| entries[i as usize].name.as_str())
            .collect();
        assert_eq!(
            names_asc,
            vec![
                "old.txt",
                "sunday.txt",
                "monday.txt",
                "Monday2.txt",
                "yesterday.txt",
                "today.txt",
                "no_time.txt"
            ]
        );
        // 组内按修改时间升序（monday 12 点 < Monday2 13 点）
        // 置顶仍最前（分组主键之上）
        let pinned = vec!["c:\\t\\old.txt".to_string()];
        let view_pin = build_view(&entries, &sort, &pinned, None, None, true, true, now());
        assert_eq!(entries[view_pin.order[0] as usize].name, "old.txt");
        // 关闭分组：原名称序、无 groups
        let view_off = build_view(&entries, &sort, &[], None, None, true, false, now());
        assert!(view_off.groups.is_none());
        let page = page_from_view(&entries, &view_off, 0, 100);
        assert!(page.groups.is_none(), "未启用分组时 DirPage 不带 groups");
        // 分页切片：groups 与该页 entries 逐条对齐
        let page = page_from_view(&entries, &view, 1, 2);
        assert_eq!(page.entries.len(), 2);
        assert_eq!(page.groups.as_ref().unwrap().len(), 2);
        assert_eq!(page.entries[0].name, "yesterday.txt");
        assert_eq!(page.groups.as_ref().unwrap()[0], 1);
        // 名称排序下不翻转桶序（分组轴独立于排序字段）
        let sort_desc = SortSpec {
            key: SortKey::Name,
            dir: SortDir::Desc,
        };
        let view_nd = build_view(&entries, &sort_desc, &[], None, None, true, true, now());
        assert_eq!(
            entries[view_nd.order[0] as usize].name, "today.txt",
            "名称降序仍今天桶在前"
        );
    }
}
