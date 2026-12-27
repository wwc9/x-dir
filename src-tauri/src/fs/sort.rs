//! 排序 / 过滤 / 分页（§6.4 分页与快照协议、§7.5 视图细节）。

use serde::Deserialize;
use serde::Serialize;
use std::cmp::Ordering;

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
}

pub fn ext_of(name: &str) -> &str {
    match name.rfind('.') {
        Some(i) if i + 1 < name.len() => &name[i + 1..],
        _ => "",
    }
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
        // 文件夹的类型恒按「文件夹」分组（Explorer 口径）：ext_of 会把
        // 「2.收子公司附件」的点后段当扩展名，组内多点位文件夹彼此散开
        // （2026-11-28 二轮审查）；文件侧「报告.初稿」按 .初稿 分组与
        // Explorer 一致不动
        SortKey::Type => {
            let ea = if a.is_dir { "" } else { ext_of(&a.name) };
            let eb = if b.is_dir { "" } else { ext_of(&b.name) };
            ea.to_lowercase()
                .cmp(&eb.to_lowercase())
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

/// 构建视图索引（过滤 + 置顶优先 + 排序先行，输出 = 快照下标的位次，§4.3）：
/// 大目录分页记忆化的基座（2026-12-16）——10 万条目录深滚翻 200 页的旧路径
/// 每页全量重排（≈78 万次 StrCmpLogicalW/页 ×200），视图索引按
/// (排序, 过滤, 置顶, 隐藏位) 键记忆化后排序只做一次，翻页退化为下标切片。
/// `pinned` = 全局置顶路径（小写归一，调用方从 AppState 缓存取）：命中条目
/// 恒排最前，组内按 `pinned` 数组序排列（2026-12-12 用户需求「置顶后能自己
/// 随意调整置顶文件间的顺序」——前端拖拽重排写入 settings.pinnedFiles 数组，
/// 顺序即用户指定序），未命中条目组内沿用既有比较器；纯应用内虚拟排序不改
/// 磁盘——排序在 Rust 端完成，分页切片视图才与置顶序一致（前端分页协议无需
/// 感知）
#[allow(clippy::too_many_arguments)] // 参数表 = 分页切片视图契约，与调用方逐字对齐
pub fn build_view(
    entries: &[FileEntry],
    sort: &SortSpec,
    pinned: &[String],
    ext_filter: Option<&[String]>,
    name_filter: Option<&str>,
    show_hidden: bool,
) -> Vec<u32> {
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
    let mut view: Vec<(usize, u32)> = Vec::with_capacity(entries.len());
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
        view.push((rank, i as u32));
    }
    // 置顶位次升序（usize::MAX = 未置顶恒在后），未置顶组内沿用既有比较器
    view.sort_unstable_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| cmp_entries(&entries[a.1 as usize], &entries[b.1 as usize], sort))
    });
    view.into_iter().map(|(_, i)| i).collect()
}

/// 从视图索引切片一页（翻页热路径：无过滤重跑、无排序，只有条目克隆）。
/// `view` 必须构建于同一 `entries`（快照缓存层保证：视图随快照一体失效）
pub fn page_from_view(entries: &[FileEntry], view: &[u32], offset: usize, limit: usize) -> DirPage {
    let total = view.len();
    let start = offset.min(total);
    let end = offset.saturating_add(limit).min(total);
    DirPage {
        total,
        entries: view[start..end]
            .iter()
            .map(|&i| entries[i as usize].clone())
            .collect(),
    }
}

/// 目标条目在视图中的序号（= 分页序号；前端据此把未加载页的目标滚进可视窗，
/// 2026-12-27「大目录定位靠后条目丢选中」修复）。名称大小写折叠匹配（§6.11，
/// `same_name_ci`）；不在视图（不存在 / 被过滤或隐藏位挡住）= None
pub fn view_index_of(entries: &[FileEntry], view: &[u32], target_name: &str) -> Option<usize> {
    view.iter()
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
        let view = build_view(&entries, &sort, &[], None, None, true);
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
        let view = build_view(entries, sort, pinned, ext_filter, name_filter, show_hidden);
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
        let view = build_view(&entries, &sort, &[], None, None, false);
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
        let view = build_view(&entries, &sort, &[], None, Some("f1"), false);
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
}
