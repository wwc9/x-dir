//! 压缩真机基准（#[ignore] 手跑，不入 CI）：x-dir 进程内 zip 引擎 vs 内嵌
//! 7z.exe（-tzip deflate 与 -t7z LZMA2 同源对拍）。2026-12-17 用户反馈
//! 「E:\BaiduNetdiskDownload 4.2G/15533 文件 x-dir 压缩数分钟、7z 仅 40 余秒」
//! 驱动；源数据不自动生成（对拍真实用户负载），由环境变量指定后手跑。
//!
//! 运行（单目录）：
//! `XDIR_ZIP_BENCH_SRC="E:\BaiduNetdiskDownload" cargo test --lib zip_bench --release -- --ignored --nocapture`
//! 多源用 `;` 分隔（与 zip_files 命令的 sources 数组同语义）。
//! 产物写 %TEMP%\xdir-zip-bench\，跑完即清；不触碰源数据。

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;

use crate::fs::filetools::ProgressSink;
use crate::fs::sevenzip::{SevenZipOutcome, run_7z, sevenzip_exe_dev};
use crate::fs::textops::{run_zip, run_zip_targz};
use crate::jobs::{FailItem, JobProgress};

/// 进度事件计数（只统计不发事件，另验证事件风暴成本上限 = 节流器口径）
struct CountingSink(Arc<AtomicU64>);
impl ProgressSink for CountingSink {
    fn progress(&mut self, _p: &JobProgress) {
        self.0.fetch_add(1, Ordering::Relaxed);
    }
}

fn prog() -> JobProgress {
    JobProgress {
        job_id: 0,
        phase: "running",
        total_files: 0,
        done_files: 0,
        total_bytes: 0,
        done_bytes: 0,
        current_path: String::new(),
        note: None,
    }
}

fn temp_out() -> PathBuf {
    let d = std::env::temp_dir().join("xdir-zip-bench");
    let _ = std::fs::create_dir_all(&d);
    d
}

fn fmt_ms(ms: f64) -> String {
    if ms >= 1000.0 {
        format!("{:.1} s", ms / 1000.0)
    } else {
        format!("{:.0} ms", ms)
    }
}

fn mb_s(bytes: u64, ms: f64) -> String {
    if ms <= 0.0 {
        return "-".into();
    }
    format!("{:.0} MiB/s", bytes as f64 / 1048576.0 / (ms / 1000.0))
}

fn humans(bytes: u64) -> String {
    let units = ["B", "KiB", "MiB", "GiB"];
    let mut v = bytes as f64;
    let mut u = 0;
    while v >= 1024.0 && u + 1 < units.len() {
        v /= 1024.0;
        u += 1;
    }
    format!("{v:.0} {}", units[u])
}

fn zip_len(path: &std::path::Path) -> (usize, u64) {
    let f = std::fs::File::open(path).unwrap();
    let mut ar = zip::ZipArchive::new(f).unwrap();
    let n = ar.len();
    let mut total = 0u64;
    for i in 0..n {
        if let Ok(e) = ar.by_index_raw(i) {
            total += e.size();
        }
    }
    (n, total)
}

#[test]
#[ignore = "真机压缩基准（环境变量指定源，手跑不入 CI）"]
fn bench_zip_real_sources() {
    let Some(spec) = std::env::var("XDIR_ZIP_BENCH_SRC")
        .ok()
        .filter(|s| !s.is_empty())
    else {
        panic!("请设置 XDIR_ZIP_BENCH_SRC（源目录/文件，多源 ; 分隔）");
    };
    let sources: Vec<String> = spec
        .split(';')
        .map(|s| s.trim().trim_matches('"').to_string())
        .filter(|s| !s.is_empty())
        .collect();
    assert!(!sources.is_empty(), "无有效源");
    for s in &sources {
        assert!(std::path::Path::new(s).exists(), "源不存在：{s}");
    }
    let out_dir = std::env::var("XDIR_ZIP_BENCH_OUT")
        .ok()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(temp_out);
    let _ = std::fs::create_dir_all(&out_dir);
    let events = Arc::new(AtomicU64::new(0));
    let cancel = AtomicBool::new(false);

    println!("\n==== 压缩基准（{} 源）====", sources.len());

    // ── x-dir 进程内 zip ──
    let out = out_dir.join("xdir.zip");
    let _ = std::fs::remove_file(&out);
    // 产物体积看门狗（2s 采样）：观察「进度 100% 但产物不再增长」的停滞形态
    let watch = {
        let tmp = out.with_extension("zip.tmp");
        let stop = Arc::new(AtomicBool::new(false));
        let stop2 = stop.clone();
        std::thread::spawn(move || {
            while !stop2.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_secs(2));
                let sz = std::fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
                println!("    [watch] tmp = {}", humans(sz));
            }
        });
        stop
    };
    let mut p = prog();
    let mut failed: Vec<FailItem> = Vec::new();
    let t = Instant::now();
    run_zip(
        &sources,
        &out.to_string_lossy(),
        None,
        &cancel,
        &mut p,
        &mut CountingSink(events.clone()),
        &mut failed,
    );
    watch.store(true, Ordering::Relaxed);
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    let (entries, total) = zip_len(&out);
    let zip_sz = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    println!(
        "  x-dir run_zip        {:>10}  {:>12}  条目 {}  源字节 {}  失败 {}  进度事件 {}  产物 {}",
        fmt_ms(ms),
        mb_s(total, ms),
        entries,
        total,
        failed.len(),
        events.load(Ordering::Relaxed),
        humans(zip_sz),
    );
    std::fs::remove_file(&out).ok();

    // ── x-dir 进程内 tar.gz（flate2 同后端）──
    let out = out_dir.join("xdir.tar.gz");
    let _ = std::fs::remove_file(&out);
    let mut p = prog();
    let mut failed: Vec<FailItem> = Vec::new();
    let t = Instant::now();
    run_zip_targz(
        &sources,
        &out.to_string_lossy(),
        &cancel,
        &mut p,
        &mut CountingSink(events.clone()),
        &mut failed,
    );
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    let size = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    println!(
        "  x-dir run_zip_targz  {:>10}  {:>12}  产物 {}  失败 {}",
        fmt_ms(ms),
        mb_s(total, ms),
        size,
        failed.len(),
    );
    std::fs::remove_file(&out).ok();

    // ── 内嵌 7z.exe：-tzip（deflate 对拍）与 -t7z（LZMA2 = 7-Zip GUI 默认）──
    let Some(exe) = sevenzip_exe_dev() else {
        println!("  （内嵌 7-Zip 未下载，跳过 7z 对拍：tools/get-7zip.ps1）");
        cleanup(&out_dir);
        return;
    };
    for (fmt, label) in [("-tzip", "7z.exe -tzip"), ("-t7z", "7z.exe -t7z ")] {
        let out = out_dir.join(format!(
            "sevenz.{}",
            if fmt == "-tzip" { "zip" } else { "7z" }
        ));
        let _ = std::fs::remove_file(&out);
        let args: Vec<String> = vec![
            "a".into(),
            fmt.into(),
            "-bso0".into(),
            out.to_string_lossy().into_owned(),
        ]
        .into_iter()
        .chain(sources.iter().cloned())
        .collect();
        let t = Instant::now();
        let r = run_7z(&exe, &args, &cancel, |_| {});
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        let ok = matches!(r, Ok((SevenZipOutcome::Ok, _)));
        let sz = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
        println!(
            "  {:<20} {:>10}  {:>12}  ok={}  产物 {}",
            label,
            fmt_ms(ms),
            mb_s(total, ms),
            ok,
            humans(sz),
        );
        std::fs::remove_file(&out).ok();
    }

    cleanup(&out_dir);
}

fn cleanup(d: &std::path::Path) {
    let _ = std::fs::remove_dir_all(d);
}
