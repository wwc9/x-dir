//! 冲突"保留两者"命名：name.ext → name (2).ext → name (3).ext …
//! 同窗格粘贴副本（资源管理器口径）：name.ext → name - 副本.ext → name - 副本 (2).ext …

use crate::fs::entry::path_exists;
use crate::fs::path::{file_name_of, join_name, parent_of, split_ext};

/// 给定一个已存在的目标路径，返回不冲突的邻近路径
pub fn available_name(target: &str) -> String {
    if !path_exists(target) {
        return target.to_string();
    }
    let dir = parent_of(target).unwrap_or_default();
    let name = file_name_of(target);
    let (stem, ext) = split_ext(&name);
    for n in 2..10000u32 {
        let cand = if ext.is_empty() {
            format!("{stem} ({n})")
        } else {
            format!("{stem} ({n}).{ext}")
        };
        let p = join_name(&dir, &cand);
        if !path_exists(&p) {
            return p;
        }
    }
    // 回退名也须查重：9999 个变体并存的极端场景下 "(副本)" 名可能已被占用，
    // 不查重直接返回会被 Rename/Overwrite 策略覆盖既有文件（数据丢失）
    let suffix = ext
        .is_empty()
        .then(String::new)
        .unwrap_or_else(|| format!(".{ext}"));
    let mut cand = join_name(&dir, &format!("{stem} (副本){suffix}"));
    let mut n = 1;
    while path_exists(&cand) {
        n += 1;
        cand = join_name(&dir, &format!("{stem} (副本) ({n}){suffix}"));
    }
    cand
}

/// 同窗格粘贴副本的命名（2026-12-27 用户定案「像 Windows 资源管理器一样，默认
/// 直接生成一个副本，加序号增量」）：`name - 副本.ext` → `name - 副本 (2).ext` …
/// `word` = 界面语言的「副本」一词。目录整名作主干（名中带点不当扩展名拆）；
/// 目标不存在原样返回；万级序号占满回落通用 `(2)` 旁名（再查重）
pub fn available_copy_name(target: &str, word: &str) -> String {
    if !path_exists(target) {
        return target.to_string();
    }
    let dir = parent_of(target).unwrap_or_default();
    let name = file_name_of(target);
    let name: &str = name.as_ref();
    let is_dir = std::fs::metadata(target)
        .map(|m| m.is_dir())
        .unwrap_or(false);
    let (stem, ext) = if is_dir { (name, "") } else { split_ext(name) };
    let variant = |n: Option<u32>| {
        let tail = match (n, ext.is_empty()) {
            (None, true) => format!(" - {word}"),
            (None, false) => format!(" - {word}.{ext}"),
            (Some(n), true) => format!(" - {word} ({n})"),
            (Some(n), false) => format!(" - {word} ({n}).{ext}"),
        };
        join_name(&dir, &format!("{stem}{tail}"))
    };
    let first = variant(None);
    if !path_exists(&first) {
        return first;
    }
    for n in 2..10000u32 {
        let cand = variant(Some(n));
        if !path_exists(&cand) {
            return cand;
        }
    }
    available_name(&first)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static SEQ: AtomicU32 = AtomicU32::new(0);

    fn tempdir() -> String {
        let d = std::env::temp_dir().join(format!(
            "xdir-pick-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(&d).unwrap();
        d.to_string_lossy().into_owned()
    }

    #[test]
    fn picks_incrementing_names() {
        let dir = tempdir();
        let a = join_name(&dir, "a.txt");
        std::fs::write(&a, "x").unwrap();
        assert_eq!(available_name(&a), join_name(&dir, "a (2).txt"));
        std::fs::write(join_name(&dir, "a (2).txt"), "x").unwrap();
        assert_eq!(available_name(&a), join_name(&dir, "a (3).txt"));
        assert_eq!(
            available_name(&join_name(&dir, "b.txt")),
            join_name(&dir, "b.txt")
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn no_ext_and_hidden_files() {
        let dir = tempdir();
        let a = join_name(&dir, "makefile");
        std::fs::write(&a, "x").unwrap();
        assert_eq!(available_name(&a), join_name(&dir, "makefile (2)"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn fallback_name_is_also_collision_checked() {
        // 9999 个变体全占用 → "(副本)" 回退名；回退名也必须查重，
        // 否则 Rename/Overwrite 策略下会覆盖既有 "xxx (副本).txt"
        let dir = tempdir();
        let a = join_name(&dir, "a.txt");
        std::fs::write(&a, "x").unwrap();
        for n in 2..10000u32 {
            std::fs::write(join_name(&dir, &format!("a ({n}).txt")), "x").unwrap();
        }
        assert_eq!(available_name(&a), join_name(&dir, "a (副本).txt"));
        std::fs::write(join_name(&dir, "a (副本).txt"), "x").unwrap();
        assert_eq!(available_name(&a), join_name(&dir, "a (副本) (2).txt"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn copy_names_follow_explorer() {
        // 同窗格粘贴副本：`a - 副本.txt` → `a - 副本 (2).txt`；英文界面 `- Copy`；
        // 目录（名中带点）整名作主干；目标不存在原样返回
        let dir = tempdir();
        let free = join_name(&dir, "free.txt");
        assert_eq!(available_copy_name(&free, "副本"), free);
        let a = join_name(&dir, "a.txt");
        std::fs::write(&a, "x").unwrap();
        assert_eq!(
            available_copy_name(&a, "副本"),
            join_name(&dir, "a - 副本.txt")
        );
        assert_eq!(
            available_copy_name(&a, "Copy"),
            join_name(&dir, "a - Copy.txt")
        );
        std::fs::write(join_name(&dir, "a - 副本.txt"), "x").unwrap();
        assert_eq!(
            available_copy_name(&a, "副本"),
            join_name(&dir, "a - 副本 (2).txt")
        );
        let d = join_name(&dir, "v1.2");
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(
            available_copy_name(&d, "副本"),
            join_name(&dir, "v1.2 - 副本")
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
