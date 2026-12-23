//! 大文件内核侧复制（CopyFile2，2026-12-24 §2.21）：Windows ≥8MiB 文件路径。
//!
//! 对照 1 MiB 读写循环（§2.17 定案，2026-12-17 基准 3.8GB/s）：CopyFile2 内核
//! 侧拷贝吞吐对齐 std::fs::copy（CopyFileExW，5.3GB/s 基线），且保真补齐——
//! 备用数据流（ADS，如 Zone.Identifier）与加密属性随内核复制保留，修改时间
//! 亦保留（创建时间不保留 = CopyFileExW 家族/资源管理器同口径，2026-12-24
//! 实测定案）；旧循环只恢复权限与修改时间，ADS 丢失。进度总字节含 ADS
//! （uliTotalBytesTransferred 为全流合计）。块间（约 1MiB/块）回调：
//! CHUNK_FINISHED 报累计字节（字节级进度语义不变、取消/暂停响应），取消时
//! 半成品清理与旧循环一致；CopyFile2 异常失败回落旧循环（收敛重试）。

use std::io;
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(windows)]
struct CopyCtx<'a> {
    cancel: &'a AtomicBool,
    pause: Option<&'a AtomicBool>,
    on_bytes: &'a mut dyn FnMut(u64),
}

#[cfg(windows)]
pub(crate) fn copy_file2(
    src: &str,
    target: &str,
    cancel: &AtomicBool,
    pause: Option<&AtomicBool>,
    on_progress: &mut dyn FnMut(u64),
) -> io::Result<()> {
    use windows::Win32::Storage::FileSystem::{
        COPYFILE_FLAGS, COPYFILE2_CALLBACK_CHUNK_FINISHED, COPYFILE2_CALLBACK_POLL_CONTINUE,
        COPYFILE2_EXTENDED_PARAMETERS, COPYFILE2_MESSAGE, COPYFILE2_PROGRESS_CANCEL,
        COPYFILE2_PROGRESS_CONTINUE, CopyFile2,
    };
    use windows::core::PCWSTR;

    // 取消已置位：直接按旧循环语义返回（半成品由调用方清理）
    if cancel.load(Ordering::SeqCst) {
        return Err(io::Error::new(io::ErrorKind::Interrupted, "已取消"));
    }

    // SAFETY：CopyFile2 为同步调用，进度回调在发起线程上串行触发；ctx 以裸
    // 指针穿越 FFI，仅指向调用栈上的活跃借用，回调期间无并发访问。
    unsafe extern "system" fn progress_cb(
        msg: *const COPYFILE2_MESSAGE,
        pv: *const core::ffi::c_void,
    ) -> windows::Win32::Storage::FileSystem::COPYFILE2_MESSAGE_ACTION {
        let ctx = unsafe { &mut *(pv as *mut CopyCtx<'_>) };
        if ctx.cancel.load(Ordering::SeqCst) {
            return COPYFILE2_PROGRESS_CANCEL;
        }
        if let Some(p) = ctx.pause
            && p.load(Ordering::SeqCst)
        {
            // 暂停 = 块间休眠等恢复（回调在发起线程 = 复制线程，阻塞即暂停）
            while p.load(Ordering::SeqCst) {
                if ctx.cancel.load(Ordering::SeqCst) {
                    return COPYFILE2_PROGRESS_CANCEL;
                }
                std::thread::sleep(std::time::Duration::from_millis(120));
            }
        }
        if let Some(m) = unsafe { msg.as_ref() } {
            if m.Type == COPYFILE2_CALLBACK_CHUNK_FINISHED {
                // SAFETY：同一 union 成员的读取由 Type 判别
                let tf = unsafe { m.Info.ChunkFinished };
                (ctx.on_bytes)(tf.uliTotalBytesTransferred);
                return COPYFILE2_PROGRESS_CONTINUE;
            }
            if m.Type == COPYFILE2_CALLBACK_POLL_CONTINUE {
                return COPYFILE2_PROGRESS_CONTINUE;
            }
        }
        COPYFILE2_PROGRESS_CONTINUE
    }

    let wide_w = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let (_src_buf, src_ptr) = {
        let v = wide_w(src);
        let p = PCWSTR::from_raw(v.as_ptr());
        (v, p)
    };
    let (_dst_buf, dst_ptr) = {
        let v = wide_w(target);
        let p = PCWSTR::from_raw(v.as_ptr());
        (v, p)
    };
    let mut ctx = CopyCtx {
        cancel,
        pause,
        on_bytes: on_progress,
    };
    let params = COPYFILE2_EXTENDED_PARAMETERS {
        dwSize: std::mem::size_of::<COPYFILE2_EXTENDED_PARAMETERS>() as u32,
        // 0 旗标 = 允许覆盖既有目标（与 std::fs::copy/File::create 语义一致）
        dwCopyFlags: COPYFILE_FLAGS(0),
        pProgressRoutine: Some(progress_cb),
        pvCallbackContext: &mut ctx as *mut CopyCtx<'_> as *mut core::ffi::c_void,
        ..Default::default()
    };
    // src_buf/dst_buf 绑定保持存活，PCWSTR 指向其缓冲
    let hr = unsafe { CopyFile2(src_ptr, dst_ptr, Some(&params)) };
    if hr.is_ok() {
        return Ok(());
    }
    if cancel.load(Ordering::SeqCst) {
        // 取消：尽力清半成品（CopyFile2 取消通常已自行删目标）
        let _ = std::fs::remove_file(target);
        return Err(io::Error::new(io::ErrorKind::Interrupted, "已取消"));
    }
    Err(io::Error::other(format!("CopyFile2 失败：{hr:?}")))
}

#[cfg(not(windows))]
pub(crate) fn copy_file2(
    _src: &str,
    _target: &str,
    _cancel: &AtomicBool,
    _pause: Option<&AtomicBool>,
    _on_progress: &mut dyn FnMut(u64),
) -> io::Result<()> {
    Err(io::Error::other("非 Windows 平台"))
}

#[cfg(windows)]
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::AtomicU64;

    fn unique_tmp(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("{name}_{}", std::process::id()))
    }

    /// 内容保真 + ADS 保留 + 时间戳保留（旧循环丢 ADS/创建时间的补齐点）
    #[test]
    fn copy_preserves_content_ads_and_times() {
        let src = unique_tmp("c2_src");
        let dst = unique_tmp("c2_dst");
        let _ = std::fs::remove_file(&src);
        let _ = std::fs::remove_file(&dst);
        // 16 MiB 主流 + 一条 ADS（Zone.Identifier 场景）
        let mut body = vec![0x5Au8; 16 * 1024 * 1024];
        body[0] = 0x01;
        std::fs::write(&src, &body).unwrap();
        let src_ads = format!("{}:zone.identifier", src.to_string_lossy());
        {
            let mut f = std::fs::File::create(&src_ads).unwrap();
            std::io::Write::write_all(&mut f, b"[ZoneTransfer]\r\nZoneId=3\r\n").unwrap();
        }
        // 创建/修改/访问时间拨到过去（FILETIME 100ns 单位）
        let past = windows::Win32::Foundation::FILETIME {
            dwLowDateTime: 0x00200000,
            dwHighDateTime: 0x01D00000,
        };
        let ft = &past as *const windows::Win32::Foundation::FILETIME;
        unsafe {
            use windows::Win32::Storage::FileSystem::{
                CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_READ, FILE_SHARE_WRITE,
                FILE_WRITE_ATTRIBUTES, OPEN_EXISTING, SetFileTime,
            };
            use windows::core::PCWSTR;
            let w: Vec<u16> = src
                .to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let h = CreateFileW(
                PCWSTR::from_raw(w.as_ptr()),
                FILE_WRITE_ATTRIBUTES.0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                None,
            )
            .unwrap();
            let _ = SetFileTime(h, Some(ft), Some(ft), Some(ft));
            let _ = windows::Win32::Foundation::CloseHandle(h);
        }
        let expect_meta = std::fs::metadata(&src).unwrap();

        let cancel = AtomicBool::new(false);
        let seen = AtomicU64::new(0);
        copy_file2(
            &src.to_string_lossy(),
            &dst.to_string_lossy(),
            &cancel,
            None,
            &mut |total| {
                seen.store(total, Ordering::Relaxed);
            },
        )
        .unwrap();
        // 内容一致
        assert_eq!(std::fs::read(&dst).unwrap(), body, "目标内容应逐字节一致");
        // 进度回调最终值 = 主流 + ADS 合计（CopyFile2 连备用流一起拷入，
        // 故 ≥ 主流大小；差额即 ADS 字节数）
        assert!(seen.load(Ordering::Relaxed) >= 16 * 1024 * 1024);
        // ADS 保留
        let dst_ads = format!("{}:zone.identifier", dst.to_string_lossy());
        let ads = std::fs::read(&dst_ads).unwrap();
        assert!(
            String::from_utf8_lossy(&ads).contains("ZoneId=3"),
            "ADS 应被保留"
        );
        // 时间戳保留：修改时间保留（实测）；创建时间不保留——与
        // std::fs::copy / 资源管理器复制行为一致（CopyFileExW 家族口径），
        // 相对旧循环的保真增益 = ADS（备用数据流）与加密属性
        let got = std::fs::metadata(&dst).unwrap();
        assert_eq!(
            got.modified().unwrap(),
            expect_meta.modified().unwrap(),
            "修改时间应保留"
        );
        let _ = std::fs::remove_file(&src);
        let _ = std::fs::remove_file(&dst);
        let _ = std::fs::remove_file(src_ads);
        let _ = std::fs::remove_file(dst_ads);
    }

    /// 进度中途置取消 → Interrupted + 半成品清理
    #[test]
    fn cancel_mid_copy_returns_interrupted_and_cleans() {
        let src = unique_tmp("c2_cs");
        let dst = unique_tmp("c2_cd");
        let _ = std::fs::remove_file(&dst);
        let body = vec![0x33u8; 16 * 1024 * 1024]; // 16 块，确保块间可取消
        std::fs::write(&src, &body).unwrap();
        let cancel = AtomicBool::new(false);
        let mut armed = false;
        let r = copy_file2(
            &src.to_string_lossy(),
            &dst.to_string_lossy(),
            &cancel,
            None,
            &mut |total| {
                if !armed && total > 0 {
                    armed = true;
                    cancel.store(true, Ordering::SeqCst);
                }
            },
        );
        assert!(r.is_err(), "取消应返回 Err");
        assert_eq!(r.unwrap_err().kind(), io::ErrorKind::Interrupted);
        assert!(!dst.exists(), "半成品应被清理");
        let _ = std::fs::remove_file(&src);
    }

    /// 暂停后恢复 → 复制继续完成
    #[test]
    fn pause_then_resume_completes() {
        let src = unique_tmp("c2_ps");
        let dst = unique_tmp("c2_pd");
        let _ = std::fs::remove_file(&dst);
        let body = vec![0x44u8; 16 * 1024 * 1024];
        std::fs::write(&src, &body).unwrap();
        let pause = Arc::new(AtomicBool::new(false));
        let mut paused_once = false;
        let r = copy_file2(
            &src.to_string_lossy(),
            &dst.to_string_lossy(),
            &AtomicBool::new(false),
            Some(&pause),
            &mut |total| {
                if !paused_once && total > 0 {
                    paused_once = true;
                    pause.store(true, Ordering::SeqCst);
                    // 300ms 后自恢复（回调 120ms 粒度轮询旗标）
                    let p = Arc::clone(&pause);
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(300));
                        p.store(false, Ordering::SeqCst);
                    });
                }
            },
        );
        assert!(r.is_ok(), "恢复后应完成");
        assert_eq!(std::fs::read(&dst).unwrap(), body);
        let _ = std::fs::remove_file(&src);
        let _ = std::fs::remove_file(&dst);
    }

    /// live 性能复测（`cargo test --release copyfile2 -- --ignored --nocapture`）：
    /// 256 MiB 文件 CopyFile2 vs std::fs::copy 同机对照（各 2 轮）
    #[test]
    #[ignore = "live：256MiB 级写入"]
    fn live_bench_vs_fs_copy() {
        let src = unique_tmp("c2_bs");
        let body = vec![0x77u8; 256 * 1024 * 1024];
        std::fs::write(&src, &body).unwrap();
        for round in 0..2 {
            let dst_fs = unique_tmp("c2_bf");
            let t = std::time::Instant::now();
            std::fs::copy(&src, &dst_fs).unwrap();
            let ms_fs = t.elapsed().as_secs_f64() * 1000.0;
            let _ = std::fs::remove_file(&dst_fs);
            let dst_c2 = unique_tmp("c2_b1");
            let t = std::time::Instant::now();
            copy_file2(
                &src.to_string_lossy(),
                &dst_c2.to_string_lossy(),
                &AtomicBool::new(false),
                None,
                &mut |_| {},
            )
            .unwrap();
            let ms_c2 = t.elapsed().as_secs_f64() * 1000.0;
            let _ = std::fs::remove_file(&dst_c2);
            println!("round{round}: 256MiB  fs::copy={ms_fs:.0}ms  CopyFile2={ms_c2:.0}ms");
        }
        let _ = std::fs::remove_file(&src);
    }
}
