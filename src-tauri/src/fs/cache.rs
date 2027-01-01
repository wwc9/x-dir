//! 目录快照缓存：按 path 缓存全量扫描结果，LRU 淘汰（§6.4）。
//! 锁持有期间执行回调——回调必须纯（只做切片/克隆），不得做 IO。
//! 扫描一律由调用方在**锁外**完成（needs_scan 判定 → 锁外 scan_dir →
//! insert 回填，2026-11-01 审查修复：旧 with_entries 在全局锁内做整目录
//! 扫描，冷/网络目录扫数秒期间所有窗格的列目录、watcher 失效、任务收尾
//! 的缓存失效全部排队等这一把锁）。
//!
//! 视图记忆化（2026-12-16 大目录分页优化）：过滤 + 置顶 + 排序的产物按
//! ViewKey（排序/过滤/隐藏位/置顶全参）记忆化为快照下标位次表，翻页切片
//! 直接复用——旧路径 10 万条目录深滚 200 页每页全量重排（每页 ≈78 万次
//! 比较器调用）。视图与快照一体失效（insert/invalidate 连带清空），索引
//! 永远对得上当前条目集；单目录视图条数受 VIEWS_PER_DIR 约束。

use std::collections::{HashMap, VecDeque};

use super::entry::FileEntry;
use super::path::norm_key;
use super::sort::{DirView, SortDir, SortKey, SortSpec};

/// 单目录视图记忆化条数上限（排序/过滤/置顶的常见组合远用不满；LRU 淘汰）
const VIEWS_PER_DIR: usize = 6;

/// 视图键 = 影响过滤 + 排序结果的全部参数（2026-12-16；2027-01-01 增日期
/// 分组位——分组改变视图序，同参不同分组必须是两个视图）。ext/name 归一小写
/// 并集（大小写不同的同词同视图）；pinned 全量拷贝——条目少（用户置顶清单），
/// 拷贝成本远小于排序，语义优先于指针技巧
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ViewKey {
    sort_key: SortKey,
    sort_dir: SortDir,
    show_hidden: bool,
    ext: Option<String>,
    name: Option<String>,
    pinned: Vec<String>,
    date_group: bool,
}

impl ViewKey {
    pub fn new(
        sort: &SortSpec,
        show_hidden: bool,
        ext_filter: Option<&[String]>,
        name_filter: Option<&str>,
        pinned: &[String],
        date_group: bool,
    ) -> Self {
        let ext = ext_filter.map(|exts| {
            let mut lower: Vec<String> = exts.iter().map(|x| x.to_lowercase()).collect();
            lower.sort();
            lower.join("|")
        });
        // 与 fs::sort::name_filter_terms 同口径：首尾空白与大小写不影响过滤结果
        let name = name_filter
            .map(|q| q.trim().to_lowercase())
            .filter(|q| !q.is_empty());
        Self {
            sort_key: sort.key,
            sort_dir: sort.dir,
            show_hidden,
            ext,
            name,
            pinned: pinned.to_vec(),
            date_group,
        }
    }
}

struct DirState {
    entries: Vec<FileEntry>,
    /// 已构建视图（过滤 + 置顶 + [日期分组] + 排序后的位次表）。随快照
    /// insert/invalidate 一体失效——索引恒对应当前条目集，无需长度校验
    views: HashMap<ViewKey, std::sync::Arc<DirView>>,
    view_order: VecDeque<ViewKey>,
}

impl DirState {
    fn new(entries: Vec<FileEntry>) -> Self {
        Self {
            entries,
            views: HashMap::new(),
            view_order: VecDeque::new(),
        }
    }
}

pub struct SnapshotCache {
    max: usize,
    map: HashMap<String, DirState>,
    order: VecDeque<String>,
}

impl SnapshotCache {
    pub fn new(max: usize) -> Self {
        Self {
            max,
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn touch(&mut self, path: &str) {
        let key = norm_key(path);
        self.order.retain(|p| *p != key);
        self.order.push_back(key);
        while self.map.len() > self.max {
            if let Some(evict) = self.order.pop_front() {
                self.map.remove(&evict);
            } else {
                break; // 两集合失配（理论不可达）：让出而非空转
            }
        }
    }

    pub fn invalidate(&mut self, path: &str) {
        let key = norm_key(path);
        self.map.remove(&key);
        self.order.retain(|p| *p != key);
    }

    /// 是否需要（重）扫描：未缓存或调用方强制。配合 insert 构成锁外两阶段
    pub fn needs_scan(&self, dir: &str, force_rescan: bool) -> bool {
        force_rescan || !self.map.contains_key(&norm_key(dir))
    }

    /// 锁外扫描结果回填（LRU 触达 + 超限淘汰）。并发扫描同一目录时后写
    /// 覆盖先写——内容相同，无害。条目集已变，连带清空该目录全部视图
    pub fn insert(&mut self, dir: &str, entries: Vec<FileEntry>) {
        self.map.insert(norm_key(dir), DirState::new(entries));
        self.touch(dir);
    }

    /// 对快照切片执行回调（重排/过滤不重扫盘；未缓存时回调收到空切片，
    /// 正常路径总是先经 needs_scan/insert）
    pub fn with_entries<T>(&mut self, dir: &str, f: impl FnOnce(&[FileEntry]) -> T) -> T {
        self.touch(dir);
        f(self
            .map
            .get(&norm_key(dir))
            .map(|st| st.entries.as_slice())
            .unwrap_or(&[]))
    }

    /// 视图记忆化取页（2026-12-16）：回调收到快照切片 + 命中的已建视图
    /// （None = 需构建）。回调返回 `(视图, 结果)`——视图仅在未命中时被存入
    /// （命中时返回的视图丢弃，回调可直接还给 `Vec::new()`）。锁内回调必须
    /// 纯：build_view/page_from_view（fs/sort.rs）只做切片与克隆
    pub fn with_page<T>(
        &mut self,
        dir: &str,
        key: ViewKey,
        f: impl FnOnce(&[FileEntry], Option<&DirView>) -> (DirView, T),
    ) -> T {
        self.touch(dir);
        let key_norm = norm_key(dir);
        let Some(st) = self.map.get_mut(&key_norm) else {
            // 未缓存快照：空切片走 None 分支（与 with_entries 同口径），视图丢弃
            let (_view, r) = f(&[], None);
            return r;
        };
        let cached: Option<std::sync::Arc<DirView>> = st.views.get(&key).cloned();
        let (view, r) = f(st.entries.as_slice(), cached.as_deref());
        if cached.is_none() {
            st.views.insert(key.clone(), std::sync::Arc::new(view));
            st.view_order.push_back(key);
            // 重复命中置尾（LRU）；超限淘汰最旧
            st.view_order.retain(|k| st.views.contains_key(k));
            while st.view_order.len() > VIEWS_PER_DIR {
                if let Some(old) = st.view_order.pop_front() {
                    st.views.remove(&old);
                } else {
                    break;
                }
            }
        } else {
            st.view_order.retain(|k| k != &key);
            st.view_order.push_back(key);
        }
        r
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake(dir: &str) -> Vec<FileEntry> {
        vec![FileEntry {
            path: format!("{dir}\\x"),
            name: "x".into(),
            is_dir: false,
            size: 0,
            mtime_ms: 0,
            ctime_ms: 0,
            attrs: super::super::entry::FileAttrs {
                hidden: false,
                system: false,
                readonly: false,
                cloud_state: None,
                occupied: None,
                shared: false,
            },
            py: None,
        }]
    }

    #[test]
    fn lru_evicts_oldest() {
        let mut c = SnapshotCache::new(2);
        for d in ["a", "b", "c"] {
            c.insert(d, fake(d));
        }
        assert_eq!(c.map.len(), 2);
        assert!(!c.map.contains_key("a")); // 最旧的被淘汰
        assert!(c.map.contains_key("c"));
    }

    #[test]
    fn invalidate_removes_entry() {
        let mut c = SnapshotCache::new(2);
        c.insert("a", fake("a"));
        c.invalidate("a");
        assert!(!c.map.contains_key("a"));
        assert!(!c.order.contains(&"a".to_string()));
    }

    #[test]
    fn keys_are_case_and_slash_normalized() {
        // 大小写/尾反斜杠不同的同一目录必须命中同一键（watcher 失效与快照键一致）
        let mut c = SnapshotCache::new(2);
        c.insert("C:\\Data", fake("C:\\Data"));
        c.invalidate("c:\\data\\");
        assert!(c.map.is_empty());
        c.insert("C:\\Data", fake("C:\\Data"));
        c.touch("c:\\data");
        // touch 不应把归一化后的同键挤出去
        assert_eq!(c.map.len(), 1);
    }

    #[test]
    fn needs_scan_and_insert_two_phase() {
        // 两阶段协议：needs_scan 判定 → 锁外扫描 → insert 回填 → with_entries 命中
        let mut c = SnapshotCache::new(4);
        assert!(c.needs_scan("C:\\d", false));
        assert!(c.needs_scan("C:\\d", true)); // force 恒需扫描
        c.insert("C:\\d", fake("C:\\d"));
        assert!(!c.needs_scan("c:\\d\\", false));
        let n = c.with_entries("C:\\d", |es| es.len());
        assert_eq!(n, 1);
    }

    use super::super::sort::{SortDir, SortKey, SortSpec};

    fn name_asc() -> SortSpec {
        SortSpec {
            key: SortKey::Name,
            dir: SortDir::Asc,
        }
    }

    fn view_key(sort: &SortSpec) -> ViewKey {
        ViewKey::new(sort, true, None, None, &[], false)
    }

    #[test]
    fn view_memoizes_across_page_requests() {
        // 同键第二次请求必须命中（构建次数 = 1），翻页切片直接复用视图
        let mut c = SnapshotCache::new(4);
        let mut entries = fake("C:\\d");
        for i in 0..5 {
            let mut e = fake("C:\\d").remove(0);
            e.name = format!("f{i}");
            e.path = format!("C:\\d\\f{i}");
            entries.push(e);
        }
        c.insert("C:\\d", entries);
        let mut builds = 0;
        for offset in [0usize, 2, 4] {
            let page = c.with_page("C:\\d", view_key(&name_asc()), |es, v| {
                if v.is_none() {
                    builds += 1;
                }
                let view = super::super::sort::build_view(
                    es,
                    &name_asc(),
                    &[],
                    None,
                    None,
                    true,
                    false,
                    super::super::sort::test_now(),
                );
                let page = super::super::sort::page_from_view(es, &view, offset, 2);
                (view, page)
            });
            assert_eq!(page.total, 6);
            assert_eq!(page.entries.len(), 2);
        }
        assert_eq!(builds, 1);
    }

    #[test]
    fn view_invalidated_on_rescan() {
        // 快照回填（目录变更）连带清空视图：键相同也必须重建
        let mut c = SnapshotCache::new(4);
        c.insert("C:\\d", fake("C:\\d"));
        let mut builds = 0;
        c.with_page("C:\\d", view_key(&name_asc()), |es, _v| {
            let view = super::super::sort::build_view(
                es,
                &name_asc(),
                &[],
                None,
                None,
                true,
                false,
                super::super::sort::test_now(),
            );
            builds += 1;
            (view, ())
        });
        c.insert("C:\\d", fake("C:\\d")); // 重扫 = insert
        c.with_page("C:\\d", view_key(&name_asc()), |es, v| {
            assert!(v.is_none()); // 旧视图不得复活
            let view = super::super::sort::build_view(
                es,
                &name_asc(),
                &[],
                None,
                None,
                true,
                false,
                super::super::sort::test_now(),
            );
            builds += 1;
            (view, ())
        });
        assert_eq!(builds, 2);
    }

    #[test]
    fn view_key_normalizes_case_and_whitespace() {
        let a = ViewKey::new(
            &name_asc(),
            true,
            Some(&["PDF".to_string()]),
            Some(" 报告 "),
            &[],
            false,
        );
        let b = ViewKey::new(
            &name_asc(),
            true,
            Some(&["pdf".to_string()]),
            Some("报告"),
            &[],
            false,
        );
        assert_eq!(a, b);
        let c = ViewKey::new(&name_asc(), false, None, None, &[], false);
        // 日期分组位参与键（同参不同分组 = 不同视图，2027-01-01）
        let g = ViewKey::new(&name_asc(), true, None, None, &[], true);
        assert_ne!(c, g);
        assert_ne!(a, c);
    }

    #[test]
    fn view_lru_per_dir_capped() {
        // 超过 VIEWS_PER_DIR 的旧视图被淘汰，快照本体不受影响
        let mut c = SnapshotCache::new(4);
        c.insert("C:\\d", fake("C:\\d"));
        for key_dir in [SortDir::Asc, SortDir::Desc] {
            for k in [SortKey::Name, SortKey::Size, SortKey::Mtime, SortKey::Type] {
                let spec = SortSpec {
                    key: k,
                    dir: key_dir,
                };
                c.with_page("C:\\d", view_key(&spec), |es, _v| {
                    let view = super::super::sort::build_view(
                        es,
                        &spec,
                        &[],
                        None,
                        None,
                        true,
                        false,
                        super::super::sort::test_now(),
                    );
                    (view, ())
                });
            }
        }
        let st = c.map.get(&norm_key("C:\\d")).unwrap();
        assert_eq!(st.views.len(), VIEWS_PER_DIR);
    }
}
