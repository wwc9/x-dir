//! 目录监控（§6.8）：仅可见窗格挂 watcher（引用计数），事件 150ms 窗口聚合 +
//! 400ms 冷却后作为"脏标记"回调，不携带元数据。watcher 丢弃后事件线程自然退出。
//! （2026-11-09 调优：300/700 → 150/400——Windows ReadDirectoryChangesW 连发
//! 事件间隔通常 <10ms，150ms 聚合仍然充分，跨窗格拖放防闪烁由前端 250ms
//! 合并窗（BUMP_AFFECTED_WINDOW_MS）兜底；X-Dir 内改名另有主动 bump 零防抖直达）

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};

use crate::fs::path::{norm_key, to_extended};

const MAX_WATCHES: usize = 24;
const DEBOUNCE_MS: u64 = 150;
const COOLDOWN_MS: u64 = 400;
/// 持续变更下防抖窗口的硬上限：解压/拷贝大文件时事件间隔可小于单次窗口，
/// 不设上限会让刷新无限推迟
const DEBOUNCE_MAX_MS: u64 = 2_000;

pub struct WatchManager {
    entries: Mutex<HashMap<String, WatchEntry>>,
}

struct WatchEntry {
    count: u32,
    /// 保活：watcher 存活期间事件通道才不会关闭
    _watcher: RecommendedWatcher,
}

impl WatchManager {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// 同一路径重复 watch 引用计数 +1，**且 watcher 必须换新**：被监控目录
    /// 删除时表项不注销（watcher 变僵尸但仍占键），同路径重建后旧 watcher
    /// 永远收不到事件——只计数不换新会让重建目录的外部变更静默失联，前端
    /// 停在陈旧快照（2026-11-17 用户实测：删文件夹→资源管理器复制同名文件夹
    /// 进来，列表不自动刷新且软刷新无效）。换新即旧 watcher 连同事件通道
    /// 丢弃，旧事件线程随 rx.recv() 出错自然退场。
    /// 键经 norm_key 归一（大小写/尾反斜杠），与快照缓存键保持同一语义，
    /// 否则 invalidate 打不到真实键。
    /// 回调第二参 = 本轮聚合到的原始事件数（诊断日志 2026-12-29：OneDrive
    /// 等同步客户端的事件风暴规模是「界面自动刷新」问题的第一手证据）
    pub fn watch<F>(&self, path: &str, on_change: F) -> Result<(), String>
    where
        F: Fn(&str, u32) + Send + 'static,
    {
        let key = norm_key(path);
        {
            let map = self.entries.lock().unwrap();
            if map.len() >= MAX_WATCHES && !map.contains_key(&key) {
                return Err("监控数量已达上限".to_string());
            }
        }
        // watcher 创建在锁外（Windows 侧 = 开目录句柄注册
        // ReadDirectoryChangesW，属慢操作，不占全局表锁）
        let (tx, rx) = std::sync::mpsc::channel();
        let mut watcher =
            RecommendedWatcher::new(tx, Config::default()).map_err(|e| e.to_string())?;
        watcher
            .watch(Path::new(&to_extended(path)), RecursiveMode::NonRecursive)
            .map_err(|e| e.to_string())?;
        let mut map = self.entries.lock().unwrap();
        match map.get_mut(&key) {
            Some(e) => {
                e.count += 1;
                e._watcher = watcher;
            }
            None => {
                map.insert(
                    key,
                    WatchEntry {
                        count: 1,
                        _watcher: watcher,
                    },
                );
            }
        }
        drop(map);

        // 回调收到原始显示路径（dir-changed 事件前端按原始路径匹配窗格）；
        // 引用计数与 map 键用归一化形式。
        // 冷却不丢事件（2026-11-06 修订）：旧实现冷却期后 try_recv 清空积压——
        // 冷却窗口（COOLDOWN_MS）内到达的变更被静默丢弃，极端时序（上一轮触发刚
        // 过、用户随即放入新文件）下该变更永远不产生 dir-changed，前端列表不刷。
        // 现冷却结束检查积压：有则开新一轮聚合再触发一次，变更必达
        let p = path.to_string();
        std::thread::spawn(move || {
            // n = 本轮聚合的原始事件数（首条 + 聚合窗内消费的后续条），回调
            // 带出供诊断日志记录事件规模
            let mut n: u32;
            'outer: while rx.recv().is_ok() {
                n = 1;
                'burst: loop {
                    let deadline = Instant::now() + Duration::from_millis(DEBOUNCE_MAX_MS);
                    while Instant::now() < deadline
                        && rx.recv_timeout(Duration::from_millis(DEBOUNCE_MS)).is_ok()
                    {
                        n += 1;
                    }
                    on_change(&p, n);
                    std::thread::sleep(Duration::from_millis(COOLDOWN_MS));
                    // 冷却结束：无积压回外层阻塞等新事件；有积压（消费一条
                    // 作信号）进入下一轮聚合——事件不丢、聚合仍防抖
                    if rx.try_recv().is_err() {
                        continue 'outer;
                    }
                    n = 1; // try_recv 消费的那一条计入下一轮
                    continue 'burst;
                }
            }
        });
        Ok(())
    }

    pub fn unwatch(&self, path: &str) {
        let key = norm_key(path);
        let mut map = self.entries.lock().unwrap();
        if let Some(e) = map.get_mut(&key) {
            e.count -= 1;
            if e.count == 0 {
                map.remove(&key);
            }
        }
    }

    pub fn count(&self, path: &str) -> u32 {
        self.entries
            .lock()
            .unwrap()
            .get(&norm_key(path))
            .map(|e| e.count)
            .unwrap_or(0)
    }

    /// 在册 watcher 数（诊断日志：排查挂载泄漏 / 触顶 MAX_WATCHES）
    pub fn total(&self) -> usize {
        self.entries.lock().unwrap().len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tempdir(tag: &str) -> String {
        let d = std::env::temp_dir().join(format!("xdir-watch-{}-{tag}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d.to_string_lossy().into_owned()
    }

    #[test]
    fn refcount_and_events() {
        let m = WatchManager::new();
        let dir = tempdir("rc");
        let (tx, rx) = std::sync::mpsc::channel();

        // 重复 watch = 引用计数 +1 且换新 watcher：事件只达最新回调
        //（应用内同目录多窗格的回调行为一致，仅最新存活无功能损失）
        m.watch(&dir, |_, _| {}).unwrap();
        m.watch(&dir, move |_, _| {
            let _ = tx.send(());
        })
        .unwrap();
        assert_eq!(m.count(&dir), 2);

        // 触发一次文件变更 → 聚合后回调
        std::fs::write(std::path::Path::new(&dir).join("a.txt"), "x").unwrap();
        rx.recv_timeout(Duration::from_secs(3))
            .expect("应收到脏标记回调");

        m.unwatch(&dir);
        assert_eq!(m.count(&dir), 1);
        m.unwatch(&dir);
        assert_eq!(m.count(&dir), 0);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn watch_key_case_normalized() {
        let m = WatchManager::new();
        let dir = tempdir("case");
        let upper = dir.to_ascii_uppercase();
        m.watch(&dir, |_, _| {}).unwrap();
        // 大小写/尾反斜杠不同的同一目录视为同一引用
        assert_eq!(m.count(&upper), 1);
        assert_eq!(m.count(&format!("{dir}\\")), 1);
        m.unwatch(&upper);
        assert_eq!(m.count(&dir), 0);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 冷却期内到达的变更不得丢弃（2026-11-06 修订回归）：首轮触发后的
    /// 700ms 冷却窗口内再写入，必须还有第二次回调——旧实现 try_recv 清空
    /// 积压把这类变更静默吞掉，前端列表永不刷新
    #[test]
    fn event_during_cooldown_still_fires() {
        let m = WatchManager::new();
        let dir = tempdir("cool");
        let (tx, rx) = std::sync::mpsc::channel();
        m.watch(&dir, move |_, _| {
            let _ = tx.send(());
        })
        .unwrap();
        let f = std::path::Path::new(&dir).join("a.txt");
        std::fs::write(&f, "1").unwrap();
        rx.recv_timeout(Duration::from_secs(3)).expect("首轮回调");
        // 冷却中段（首轮触发后约 200ms < 400ms 冷却）再写
        std::fs::write(&f, "2").unwrap();
        let second = rx.recv_timeout(Duration::from_secs(3));
        assert!(second.is_ok(), "冷却期内的变更必须再触发一次回调");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 被监控目录删除→同路径重建→重新 watch：换新 watcher 后新目录内的
    /// 事件必须可达。旧实现只加引用计数不换新，僵尸 watcher 让重建目录
    /// 的外部变更永远失联（2026-11-17 用户实测事故回归）
    #[test]
    fn rewatch_after_recreate_receives_events() {
        let m = WatchManager::new();
        let dir = tempdir("rearm");
        let (tx, rx) = std::sync::mpsc::channel();
        m.watch(&dir, |_, _| {}).unwrap();
        // 删除被监控目录（表项留存为僵尸），同路径重建后重新 watch
        //（前端导航进入该目录的调用形态）
        std::fs::remove_dir(&dir).unwrap();
        std::thread::sleep(Duration::from_millis(150));
        std::fs::create_dir(&dir).unwrap();
        m.watch(&dir, move |_, _| {
            let _ = tx.send(());
        })
        .unwrap();
        assert_eq!(m.count(&dir), 2);
        // 新 watcher 必须能收到重建目录内的变更
        std::fs::write(std::path::Path::new(&dir).join("b.txt"), "x").unwrap();
        rx.recv_timeout(Duration::from_secs(3))
            .expect("重建目录内的事件必须经换新 watcher 达到回调");
        m.unwatch(&dir);
        m.unwatch(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
