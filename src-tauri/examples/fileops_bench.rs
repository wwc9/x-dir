//! 文件基本操作基准：XDir 当前实现路径 vs 资源管理器等价路径（IFileOperation 批量）。
//! 用法：`cargo run --release --example fileops_bench`
//! 数据目录 %TEMP%\xdir-bench 自动生成/销毁；回收站测试结束后由外部清空。
//!
//! 对拍口径：
//! - 「XDir 现状」= jobs/mod.rs 同款调用（逐项 trash::delete、clear_readonly_tree+remove_dir_all、
//!   ≥8MiB 走 1MiB 分块循环、其余 std::fs::copy、同卷移动 rename）
//! - 「Explorer 等价」= IFileOperation 批量（FOF_NO_UI 抑制 UI），即资源管理器内部引擎；
//!   trash::delete_all 同为单次批量 IFileOperation
#![cfg(windows)]

use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Instant;

use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};
use windows::Win32::UI::Shell::{
    FOF_ALLOWUNDO, FOF_NO_UI, FileOperation, IFileOperation, IShellItem,
    SHCreateItemFromParsingName,
};
use windows::core::PCWSTR;

const GIB: u64 = 1024 * 1024 * 1024;
const MIB: u64 = 1024 * 1024;

fn main() {
    let root = std::env::temp_dir().join("xdir-bench");
    cleanup(&root);
    std::fs::create_dir_all(&root).unwrap();
    println!("数据目录：{}", root.display());

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok();
    }

    let big = gen_big(&root);
    let med = gen_med(&root);
    let tree = gen_tree(&root);

    println!("\n==== 复制 ====");
    bench_copy_big(&big, &root);
    bench_copy_med(&med, &root);
    bench_copy_tree(&tree, &root);

    println!("\n==== 同卷移动（2GiB 单文件）====");
    bench_move_big(&big);

    println!("\n==== 回收站删除 ====");
    bench_recycle_many(&root);
    bench_recycle_big_folder(&big);
    // 回收站清空，避免占用磁盘（Shell 命令，静默）
    let _ = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Clear-RecycleBin -DriveLetter C -Force -ErrorAction SilentlyContinue",
        ])
        .output();

    println!("\n==== 永久删除（60 目录 × 50 文件 = 3000 小文件树）====");
    bench_permanent(&root);

    unsafe {
        CoUninitialize();
    }
    cleanup(&root);
    println!("\n完成，测试数据已清理。");
}

// ---------- 数据生成 ----------

fn gen_big(root: &Path) -> PathBuf {
    let dir = root.join("big");
    std::fs::create_dir_all(&dir).unwrap();
    for name in ["f1.bin", "f2.bin"] {
        let p = dir.join(name);
        if p.exists() {
            continue;
        }
        let mut f = File::create(&p).unwrap();
        let chunk = vec![0xA5u8; 4 * MIB as usize];
        for _ in 0..(2 * GIB / (4 * MIB)) {
            f.write_all(&chunk).unwrap();
        }
    }
    dir
}

fn gen_med(root: &Path) -> PathBuf {
    let dir = root.join("med");
    std::fs::create_dir_all(&dir).unwrap();
    let chunk = vec![0x5Au8; MIB as usize];
    for i in 0..100 {
        let p = dir.join(format!("m{:03}.bin", i));
        if p.exists() {
            continue;
        }
        let mut f = File::create(&p).unwrap();
        for _ in 0..8 {
            f.write_all(&chunk).unwrap();
        }
    }
    dir
}

fn gen_many(root: &Path) -> PathBuf {
    let dir = root.join("many");
    std::fs::create_dir_all(&dir).unwrap();
    let data = vec![0x11u8; 64 * 1024];
    for i in 0..1000 {
        let p = dir.join(format!("n{:04}.dat", i));
        if !p.exists() {
            std::fs::write(&p, &data).unwrap();
        }
    }
    dir
}

fn gen_tree(root: &Path) -> PathBuf {
    let dir = root.join("tree");
    let data = vec![0x77u8; 4 * 1024];
    for d in 0..60 {
        let sub = dir.join(format!("d{:02}", d));
        std::fs::create_dir_all(&sub).unwrap();
        for i in 0..50 {
            let p = sub.join(format!("t{:02}.txt", i));
            if !p.exists() {
                std::fs::write(&p, &data).unwrap();
            }
        }
    }
    dir
}

// ---------- 计时工具 ----------

struct Named(Instant);
fn t0(name: &str) -> Named {
    print!("  {:<52}", name);
    std::io::Write::flush(&mut std::io::stdout()).ok();
    Named(Instant::now())
}
impl Named {
    fn done(&self) -> f64 {
        self.0.elapsed().as_secs_f64() * 1000.0
    }
}

fn mb_s(bytes: u64, ms: f64) -> f64 {
    bytes as f64 / MIB as f64 / (ms / 1000.0)
}

fn dir_size(p: &Path) -> u64 {
    walk_stats(&p.to_string_lossy(), &mut 0, &mut 0)
}

/// jobs::walk_stats 同款递归统计
fn walk_stats(path: &str, files: &mut u64, bytes: &mut u64) -> u64 {
    let md = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(_) => return 0,
    };
    walk_stats_with(Path::new(path), &md, files, bytes);
    *bytes
}

fn walk_stats_with(p: &Path, md: &std::fs::Metadata, files: &mut u64, bytes: &mut u64) {
    if md.is_dir() {
        if let Ok(rd) = std::fs::read_dir(p) {
            for e in rd.flatten() {
                if let Ok(emd) = e.metadata() {
                    walk_stats_with(&e.path(), &emd, files, bytes);
                }
            }
        }
    } else if md.is_file() {
        *files += 1;
        *bytes += md.len();
    }
}

fn rmrf(p: &Path) {
    let _ = std::fs::remove_dir_all(p);
    let _ = std::fs::remove_file(p);
}

fn cleanup(root: &Path) {
    let _ = std::fs::remove_dir_all(root);
}

// ---------- 复制 ----------

/// XDir ≥8MiB 分块循环（copy_file_chunked 同款：1MiB 块 + 权限/时间对齐）
fn copy_chunked(src: &Path, dst: &Path) -> std::io::Result<()> {
    use std::io::Read;
    let meta = std::fs::metadata(src)?;
    let mut sf = File::open(src)?;
    let mut df = File::create(dst)?;
    let mut buf = vec![0u8; MIB as usize];
    loop {
        let n = sf.read(&mut buf)?;
        if n == 0 {
            break;
        }
        df.write_all(&buf[..n])?;
    }
    df.flush()?;
    drop(df);
    std::fs::set_permissions(dst, meta.permissions())?;
    Ok(())
}

fn bench_copy_big(big: &Path, root: &Path) {
    let src = big.join("f1.bin");
    let bytes = 2 * GIB;
    let dst = root.join("dst-big.bin");
    let n = t0("XDir 现状：1MiB 分块循环");
    copy_chunked(&src, &dst).unwrap();
    let d = n.done();
    println!("      {:.0} MiB/s", mb_s(bytes, d));
    rmrf(&dst);

    let n = t0("std::fs::copy（CopyFileExW）");
    std::fs::copy(&src, &dst).unwrap();
    let d = n.done();
    println!("      {:.0} MiB/s", mb_s(bytes, d));
    rmrf(&dst);

    let n = t0("Explorer 等价：IFileOperation 批量");
    ifo_copy(std::slice::from_ref(&src), root);
    let d = n.done();
    println!("      {:.0} MiB/s", mb_s(bytes, d));
    rmrf(&dst);
}

fn bench_copy_med(med: &Path, root: &Path) {
    let bytes = dir_size(med);
    let dst = root.join("dst-med");

    let n = t0("XDir 现状：逐文件分块循环（100×8MiB）");
    std::fs::create_dir_all(&dst).unwrap();
    for e in std::fs::read_dir(med).unwrap().flatten() {
        copy_chunked(&e.path(), &dst.join(e.file_name())).unwrap();
    }
    let d = n.done();
    println!("      {:.0} MiB/s", mb_s(bytes, d));
    rmrf(&dst);

    let n = t0("Explorer 等价：IFileOperation 批量");
    let sources: Vec<PathBuf> = std::fs::read_dir(med)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .collect();
    std::fs::create_dir_all(&dst).unwrap();
    ifo_copy(&sources, &dst);
    let d = n.done();
    println!("      {:.0} MiB/s", mb_s(bytes, d));
    rmrf(&dst);
}

fn bench_copy_tree(tree: &Path, root: &Path) {
    let dst = root.join("dst-tree");

    let n = t0("walk_stats 预统计（XDir 复制的「准备中」阶段）");
    let bytes = walk_stats(&tree.to_string_lossy(), &mut 0, &mut 0);
    let d = n.done();
    println!("{:>8.0} ms", d);

    let n = t0("XDir 现状：递归逐文件 fs::copy（3000×4KiB）");
    copy_tree_plain(tree, &dst);
    let d = n.done();
    println!("{:>8.0} MiB/s（3000 文件）", mb_s(bytes, d));
    rmrf(&dst);

    let n = t0("Explorer 等价：IFileOperation 批量");
    std::fs::create_dir_all(&dst).unwrap();
    ifo_copy(&[tree.to_path_buf()], &dst);
    let d = n.done();
    println!("      {:.0} MiB/s", mb_s(bytes, d));
    rmrf(&dst);
}

fn copy_tree_plain(src: &Path, dst: &Path) {
    std::fs::create_dir_all(dst).unwrap();
    for e in std::fs::read_dir(src).unwrap().flatten() {
        let md = e.metadata().unwrap();
        if md.is_dir() {
            copy_tree_plain(&e.path(), &dst.join(e.file_name()));
        } else {
            std::fs::copy(e.path(), dst.join(e.file_name())).unwrap();
        }
    }
}

// ---------- 移动 ----------

fn bench_move_big(big: &Path) {
    let a = big.join("f1.bin");
    let b = big.join("m1.bin");
    let n = t0("XDir 现状：std::fs::rename（原子）");
    std::fs::rename(&a, &b).unwrap();
    let d = n.done();
    println!("{:>8.1} ms", d);
    std::fs::rename(&b, &a).unwrap();

    let a = big.join("f2.bin");
    let b = root_join_parent(big).join("movedst");
    std::fs::create_dir_all(&b).unwrap();
    let n = t0("Explorer 等价：IFileOperation MoveItem");
    ifo_move(std::slice::from_ref(&a), &b);
    let d = n.done();
    println!("{:>8.1} ms", d);
    std::fs::rename(b.join("f2.bin"), &a).unwrap();
    std::fs::remove_dir(&b).unwrap();
}

fn root_join_parent(big: &Path) -> PathBuf {
    big.parent().unwrap().to_path_buf()
}

// ---------- 回收站删除 ----------

fn bench_recycle_many(root: &Path) {
    let many = gen_many(root);
    let items: Vec<PathBuf> = std::fs::read_dir(&many)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .collect();
    let n = t0("XDir 旧实现：逐项 trash::delete（现仅残留回退）");
    for p in &items {
        trash::delete(p).unwrap();
    }
    let d = n.done();
    println!("{:>8.1} 项/秒", 1000.0 / (d / 1000.0));

    let many = gen_many(root);
    let items: Vec<PathBuf> = std::fs::read_dir(&many)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .collect();
    let n = t0("Explorer 等价：trash::delete_all 批量（单次 IFileOperation）");
    trash::delete_all(items).unwrap();
    let d = n.done();
    println!("{:>8.1} 项/秒", 1000.0 / (d / 1000.0));

    // 发布版 run_delete 语义：分片批量（64/片）+ 残留校验
    let many = gen_many(root);
    let items: Vec<PathBuf> = std::fs::read_dir(&many)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .collect();
    let n = t0("分片批量 64/片 + 残留校验（发布版语义）");
    for chunk in items.chunks(64) {
        trash::delete_all(chunk.iter()).unwrap();
        for p in chunk {
            if !p.exists() {
                // 残留校验同款存在性检查
                let _ = p.metadata();
            }
        }
    }
    let d = n.done();
    println!("{:>8.1} 项/秒", 1000.0 / (d / 1000.0));

    // 整文件夹回收（1 项）：XDir 与 Explorer 同为单次调用，应无差距
    let many = gen_many(root);
    let n = t0("整文件夹回收（1000 文件，1 项）");
    trash::delete(&many).unwrap();
    let d = n.done();
    println!("{:>8.1} ms", d);
}

fn bench_recycle_big_folder(big: &Path) {
    let n = t0("整文件夹回收（2×2GiB，1 项）");
    trash::delete(big).unwrap();
    let d = n.done();
    println!("{:>8.1} ms（同卷回收 = 卷内移动，应为瞬时）", d);
}

// ---------- 永久删除 ----------

fn bench_permanent(root: &Path) {
    // XDir 现状：clear_readonly_tree 全树预走 + remove_dir_all
    let tree = gen_tree(root);
    let n = t0("XDir 现状：clear_readonly_tree + remove_dir_all");
    clear_readonly_tree(&tree);
    std::fs::remove_dir_all(&tree).unwrap();
    let d = n.done();
    println!("{:>8.1} ms", d);

    let tree = gen_tree(root);
    let n = t0("纯 remove_dir_all（去掉预走）");
    std::fs::remove_dir_all(&tree).unwrap();
    let d = n.done();
    println!("{:>8.1} ms", d);

    let tree = gen_tree(root);
    let n = t0("Explorer 等价：IFileOperation 永久删除（FOF_NO_UI 无 ALLOWUNDO）");
    ifo_delete(std::slice::from_ref(&tree), false);
    let d = n.done();
    println!("{:>8.1} ms", d);
}

// ---------- IFileOperation 封装 ----------

fn wide(s: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

unsafe fn new_fo(allow_undo: bool) -> IFileOperation {
    unsafe {
        let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL).unwrap();
        let flags = if allow_undo {
            FOF_NO_UI | FOF_ALLOWUNDO
        } else {
            FOF_NO_UI
        };
        op.SetOperationFlags(flags).unwrap();
        op
    }
}

unsafe fn item(path: &Path) -> IShellItem {
    unsafe {
        let w = wide(path);
        SHCreateItemFromParsingName(PCWSTR::from_raw(w.as_ptr()), None).unwrap()
    }
}

fn ifo_copy(sources: &[PathBuf], dest_dir: &Path) {
    unsafe {
        let op = new_fo(true);
        let dest = item(dest_dir);
        for s in sources {
            op.CopyItem(&item(s), &dest, None, None).unwrap();
        }
        op.PerformOperations().unwrap();
    }
}

fn ifo_move(sources: &[PathBuf], dest_dir: &Path) {
    unsafe {
        let op = new_fo(true);
        let dest = item(dest_dir);
        for s in sources {
            op.MoveItem(&item(s), &dest, None, None).unwrap();
        }
        op.PerformOperations().unwrap();
    }
}

/// permanent=false → 回收站（FOF_ALLOWUNDO）；true → 永久
fn ifo_delete(sources: &[PathBuf], permanent: bool) {
    unsafe {
        let op = new_fo(!permanent);
        for s in sources {
            op.DeleteItem(&item(s), None).unwrap();
        }
        op.PerformOperations().unwrap();
    }
}

/// jobs::clear_readonly_tree 同款：全树 symlink_metadata + readonly 位清除
#[allow(clippy::permissions_set_readonly_false)] // Windows readonly 位语义，非 Unix 权限位
fn clear_readonly_tree(root: &Path) {
    let Ok(md) = std::fs::symlink_metadata(root) else {
        return;
    };
    let mut perm = md.permissions();
    if perm.readonly() {
        perm.set_readonly(false);
        let _ = std::fs::set_permissions(root, perm);
    }
    if !md.is_dir() || md.file_type().is_symlink() {
        return;
    }
    if let Ok(rd) = std::fs::read_dir(root) {
        for e in rd.flatten() {
            clear_readonly_tree(&e.path());
        }
    }
}
