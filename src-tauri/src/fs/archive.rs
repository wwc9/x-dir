//! 压缩包解压（2026-11-08 三次扩展；2026-12-16 用户反馈解压问题集中修复）：
//! zip / 7z / tar / tar.gz / tgz / gz 进程内解压，rar（含分卷）/ xz / bz2 经
//! 内嵌 7-Zip 兜底引擎（fs::sevenzip）。多文件包解到 `<dest>/<包名>/` 子目录
//! （多包互不覆盖、不散落），单文件流（gz / xz / bz2）旁写内层名到 dest（重名
//! 自动 (2)）。逐条目落盘：进度按字节（解压前预扫清单求分母）、支持取消（含
//! 单大条目内分块取消点）、拒绝 zip-slip 穿越条目、解压总量硬闸防高压缩比炸弹；
//! 非法条目不再静默——跳过数经 JobProgress.note 回执。加密包带密码解压
//! （zip AES/ZipCrypto 经 by_index_decrypt；7z -p 通道），密码缺失/错误以
//! FailReason::Password 结构化回执驱动前端弹密码框重试。
//!
//! 2026-12-16 修复批（用户实测反馈「解压有问题」）：①加密 zip 此前完全不可解
//! （引擎不带密码、错误不分类 = 不弹密码框），现支持 AES-256/ZipCrypto 解密；
//! ②.tar.xz/.txz/.tar.bz2/.tbz2 单流旁写名此前按剥全链 stem 猜测与 7z.exe
//! 实际产物名（x.tar）错位必败，改为解包后探测产物名；③Linux/macOS 打包的
//! Windows 非法字符条目（`? * " < > |`、段尾点空格、保留设备名）此前整包失败，
//! 现 7-Zip 同语义净化；④解压产物 mtime 还原（zip/tar/7z 进程内三引擎，
//! 目录后置按创建逆序回写）；⑤解压进度此前从未上报（引擎未接 EmitterState，
//! 前端进度恒 0），现按节流真发；⑥解压结果路径经 JobDone.items 回传
//! （from=压缩包 to=产物），驱动前端「完成后窗格定位结果文件」。

use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime};

use super::filetools::ProgressSink;
use super::path::{file_name_of, join_name, split_ext, to_extended};
use super::sevenzip::{SevenZipError, SevenZipOutcome, password_arg, run_7z};
use crate::jobs::pick::available_name;
use crate::jobs::{FailItem, FailReason, JobProgress, TransferPair};

/// 解压总量上限（所有引擎共用）：恶意高压缩比包可谎报条目尺寸——进程内按
/// 实际解出字节硬闸、7z.exe 路径按清单声明尺寸预闸，超限中止防填满磁盘
const EXTRACT_TOTAL_MAX: u64 = 10 << 30;

/// 解压单包错误：人话 + 是否为密码缺失/错误（驱动前端密码重试）
type ExtractErr = (String, bool);

fn is_cancelled(c: &AtomicBool) -> bool {
    c.load(Ordering::SeqCst)
}

/// Windows 保留设备名（不可作文件名主干，含带扩展名形态）
const RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// 条目名安全化 + Windows 净化（纯函数）：剥前导/尾斜杠（尾斜杠 = 目录条目
/// 惯例，目录语义由调用方 is_dir/entry_type 判定）、反斜杠归一；含 `..` 段
/// 判为穿越（zip-slip）返回 None 由调用方跳过计数回执。其余做 Windows 净化
/// （7-Zip/资源管理器同语义）：`<>:"|?*` 与控制字符替换 `_`、段尾点/空格剥离、
/// 保留设备名加 `_` 前缀、盘符冒号内联——Linux/macOS 打的包合法含这些字符，
/// 净化落盘而非跳过/整包失败（2026-12-16 用户反馈修复）。净化后不为 `..`：
/// 全点/全空段已提前判空退出
fn safe_entry_rel(name: &str) -> Option<String> {
    let s = name
        .trim_start_matches('/')
        .trim_end_matches('/')
        .replace('\\', "/");
    if s.is_empty() || s.split('/').any(|seg| seg == "..") {
        return None;
    }
    let mut segs: Vec<String> = Vec::new();
    for seg in s.split('/') {
        let cleaned: String = seg
            .chars()
            .map(|c| {
                if matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') || (c as u32) < 0x20 {
                    '_'
                } else {
                    c
                }
            })
            .collect();
        let trimmed = cleaned.trim_end_matches(['.', ' ']);
        if trimmed.is_empty() {
            return None;
        }
        let stem = trimmed.split('.').next().unwrap_or("");
        segs.push(
            if RESERVED_NAMES.contains(&stem.to_ascii_uppercase().as_str()) {
                format!("_{trimmed}")
            } else {
                trimmed.to_string()
            },
        );
    }
    Some(segs.join("/"))
}

/// 解压产物 mtime 还原：zip/tar 头自带、7z 条目 FILETIME 自带，全部落盘后
/// 回写（与 Explorer/7-Zip/WinRAR 行为对齐；2026-12-16 前产物时间恒为解压时刻）
fn restore_mtime(target: &str, sys: Option<SystemTime>) {
    if let Some(t) = sys {
        let _ =
            filetime::set_file_mtime(to_extended(target), filetime::FileTime::from_system_time(t));
    }
}

/// zip 条目 mtime（DOS/扩展时间 → SystemTime；缺省/畸形 = None 保持现状）
fn zip_entry_mtime(entry: &zip::read::ZipFile) -> Option<SystemTime> {
    let dt = entry.last_modified()?;
    let od: time::OffsetDateTime = dt.try_into().ok()?;
    Some(od.into())
}

/// tar 条目 mtime（Unix 秒；读取失败 None）
fn tar_entry_mtime(header: &tar::Header) -> Option<SystemTime> {
    SystemTime::UNIX_EPOCH.checked_add(Duration::from_secs(header.mtime().ok()?))
}

/// Windows FILETIME（1601 纪元 100ns 刻度）→ SystemTime；1970 前越界 = None
fn nt_time_to_sys(raw: u64) -> Option<SystemTime> {
    const EPOCH_DIFF_SECS: u64 = 11_644_473_600;
    let secs = raw / 10_000_000;
    let nanos = (raw % 10_000_000) * 100;
    SystemTime::UNIX_EPOCH
        .checked_add(Duration::from_secs(secs.checked_sub(EPOCH_DIFF_SECS)?))
        .and_then(|t| t.checked_add(Duration::from_nanos(nanos)))
}

/// 分块拷贝停止原因：完成（字节数）/ 取消 / 触及总量硬闸 / IO 错误
enum CopyStop {
    Done(u64),
    Cancelled,
    OverLimit,
    Io(std::io::Error),
}

/// 分块拷贝一个条目（64KB 块）：单大条目内可取消（每块检查取消旗标，此前
/// 只在条目边界检查，巨条目解压无法停下）、字节级进度、limit 到量即报超限
/// （解压总量硬闸语义与旧 io::copy+take 一致）。不 flush（调用方负责收尾）
fn copy_chunked<R: Read, W: Write, S: ProgressSink>(
    r: &mut R,
    out: &mut W,
    limit: u64,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut S,
) -> CopyStop {
    let mut buf = [0u8; 64 * 1024];
    let mut copied: u64 = 0;
    loop {
        if is_cancelled(cancel) {
            return CopyStop::Cancelled;
        }
        let want = buf.len().min((limit - copied) as usize);
        if want == 0 {
            return CopyStop::OverLimit;
        }
        match r.read(&mut buf[..want]) {
            Ok(0) => return CopyStop::Done(copied),
            Ok(n) => {
                if let Err(e) = out.write_all(&buf[..n]) {
                    return CopyStop::Io(e);
                }
                copied += n as u64;
                prog.done_bytes += n as u64;
                em.progress(prog);
            }
            Err(e) => return CopyStop::Io(e),
        }
    }
}

/// 包名 → 包装子目录名（纯函数）：双扩展剥全链（x.tar.gz → x；x.part1.rar →
/// x——分卷首包的包装目录不带卷序号）
fn archive_stem(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    let chain = [
        ".tar.gz", ".tgz", ".tar.xz", ".txz", ".tar.bz2", ".tbz2", ".tar",
    ]
    .iter()
    .find(|suf| lower.ends_with(*suf))
    .map(|suf| name[..name.len() - suf.len()].to_string())
    .unwrap_or_else(|| split_ext(name).0.to_string());
    let mut stem = chain;
    if let Some(i) = stem.rfind(".part") {
        let n = &stem[i + 5..];
        if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) {
            stem.truncate(i);
        }
    }
    stem
}

/// 解压一批压缩包到 dest_root：按扩展名分流引擎。sz_exe = 内嵌 7z.exe 路径
/// （rar/xz/bz2 必需，None 时对应包报「未就绪」）。em = 进度节流上报（此前
/// 解压引擎从未接 em，进度事件全零——2026-12-16 修复）。items = 成功产物路径
/// 回传（from=压缩包 to=产物目录/文件），驱动前端完成后窗格定位
#[allow(clippy::too_many_arguments)] // 引擎参数表 = 任务语义完整口径，不宜拆
pub(crate) fn run_extract(
    sources: &[String],
    dest_root: &str,
    sz_exe: Option<&Path>,
    password: Option<&str>,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
    failed: &mut Vec<FailItem>,
    items: &mut Vec<TransferPair>,
) {
    prog.total_files = sources.len() as u64;
    let mut skipped = 0u64;
    for src in sources {
        if is_cancelled(cancel) {
            if skipped > 0 {
                prog.note = Some(format!("已取消；累计跳过 {skipped} 项非法条目"));
            }
            return;
        }
        prog.current_path = src.clone();
        em.progress(prog);
        let name = file_name_of(src);
        let lower = name.to_ascii_lowercase();
        let r = if lower.ends_with(".zip") {
            extract_zip(src, dest_root, password, cancel, prog, em, &mut skipped)
        } else if lower.ends_with(".7z") {
            extract_7z(src, dest_root, password, cancel, prog, em, &mut skipped)
        } else if lower.ends_with(".tar") {
            extract_tar(src, dest_root, cancel, prog, em, &mut skipped)
        } else if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
            extract_targz(src, dest_root, cancel, prog, em, &mut skipped)
        } else if lower.ends_with(".gz") {
            extract_gz(src, dest_root, cancel, prog, em)
        } else if lower.ends_with(".rar") || lower.ends_with(".xz") || lower.ends_with(".bz2") {
            extract_via_7z(
                sz_exe,
                src,
                dest_root,
                password,
                cancel,
                prog,
                em,
                lower.ends_with(".rar"),
            )
        } else {
            Err((
                "不支持的压缩格式（zip / 7z / rar / tar / tar.gz / gz / xz / bz2）".into(),
                false,
            ))
        };
        match r {
            Ok(Some(out)) => items.push(TransferPair {
                from: src.clone(),
                to: out,
            }),
            Ok(None) => {}
            Err((msg, need_pw)) => failed.push(FailItem {
                path: src.clone(),
                message: msg,
                reason: if need_pw {
                    Some(FailReason::Password)
                } else {
                    None
                },
            }),
        }
        prog.done_files += 1;
        em.progress(prog);
    }
    if skipped > 0 {
        prog.note = Some(format!("已跳过 {skipped} 项非法条目（路径穿越/无法解码）"));
    }
}

/// 取消：静默收尾（已落盘条目保留，与复制引擎同语义）；累计跳过数写回执
fn cancelled_exit(skipped: u64, prog: &mut JobProgress) {
    if skipped > 0 {
        prog.note = Some(format!("已取消；解压前累计跳过 {skipped} 项非法条目"));
    }
}

// ────────────────────────── zip（进程内） ──────────────────────────

/// zip 解压错误分类：密码相关（InvalidPassword / 需要密码）→ 带密码重试回执；
/// 带密码仍 CRC 失败 = 密码错误或数据损坏（同归密码档，前端弹框重试）
fn classify_zip_err(e: zip::result::ZipError) -> ExtractErr {
    let lower = e.to_string().to_ascii_lowercase();
    if lower.contains("password") || lower.contains("encrypted") {
        ("需要密码".into(), true)
    } else if lower.contains("crc") {
        ("解密或校验失败（密码错误或文件损坏）".into(), true)
    } else {
        (e.to_string(), false)
    }
}

/// zip：逐条目落盘；central directory 预扫求总解压字节（进度分母）。
/// password = AES-256/ZipCrypto 解密口令（加密包不带密码在首个加密条目即以
/// 「需要密码」回执——2026-12-16 前加密 zip 完全不可解且不弹密码框）。
/// 返回 Ok(Some(产物目录))，取消 = Ok(None)
fn extract_zip(
    src: &str,
    dest_root: &str,
    password: Option<&str>,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
    skipped: &mut u64,
) -> Result<Option<String>, ExtractErr> {
    let f = std::fs::File::open(to_extended(src)).map_err(|e| (format!("打开失败：{e}"), false))?;
    let mut ar = zip::ZipArchive::new(f).map_err(|e| (format!("zip 解析失败：{e}"), false))?;
    // 预扫 central directory：声明尺寸求和（进度分母；实际闸仍按拷贝字节）
    let mut declared: u64 = 0;
    for i in 0..ar.len() {
        if let Ok(e) = ar.by_index_raw(i) {
            declared += e.size();
        }
    }
    prog.total_bytes = prog.total_bytes.saturating_add(declared);
    let out_dir = available_name(&join_name(dest_root, &archive_stem(&file_name_of(src))));
    std::fs::create_dir_all(to_extended(&out_dir))
        .map_err(|e| (format!("创建目录失败：{e}"), false))?;
    let mut total: u64 = 0;
    // 显式目录条目 mtime 后置回写（文件写完后再设目录时间，防子项写入覆盖）
    let mut dir_times: Vec<(String, Option<SystemTime>)> = Vec::new();
    for i in 0..ar.len() {
        if is_cancelled(cancel) {
            cancelled_exit(*skipped, prog);
            return Ok(None);
        }
        // 密码通道恒走 by_index_decrypt（未加密条目自动忽略密码）：一次开档
        // 即可解混合加密/明文包；无密码走 by_index，加密条目报「需要密码」
        let mut entry = match password {
            Some(pw) => ar
                .by_index_decrypt(i, pw.as_bytes())
                .map_err(classify_zip_err)?,
            None => ar.by_index(i).map_err(classify_zip_err)?,
        };
        let mtime = zip_entry_mtime(&entry);
        // 名字解码复用预览管线（GBK 包不乱码）；非法条目跳过计数回执
        let Some(rel) = safe_entry_rel(&crate::commands::preview::decode_entry_name(
            entry.name_raw(),
        )) else {
            *skipped += 1;
            continue;
        };
        let target = join_name(&out_dir, &rel);
        if entry.is_dir() {
            std::fs::create_dir_all(to_extended(&target))
                .map_err(|e| (format!("{rel}：{e}"), false))?;
            dir_times.push((target, mtime));
            continue;
        }
        // 父目录从 rel 自身的 '/' 结构推导（条目名恒 '/' 分隔；target 混合
        // 分隔符会让 parent_of 按反斜杠错位——无显式目录条目的包必失败）
        if let Some(idx) = rel.rfind('/') {
            let par = join_name(&out_dir, &rel[..idx]);
            std::fs::create_dir_all(to_extended(&par))
                .map_err(|e| (format!("{rel}：{e}"), false))?;
        }
        let mut out = std::io::BufWriter::with_capacity(
            256 * 1024,
            std::fs::File::create(to_extended(&target))
                .map_err(|e| (format!("{rel}：{e}"), false))?,
        );
        // 解压总量硬闸：条目可谎报尺寸，按实际拷贝字节计（64KB 分块 = 单大
        // 条目内可取消 + 字节级进度，此前 io::copy 一锤子中途不可停）
        let limit = EXTRACT_TOTAL_MAX - total;
        let stop = copy_chunked(&mut entry, &mut out, limit, cancel, prog, em);
        let flushed = out.flush().map_err(|e| (format!("{rel}：{e}"), false));
        match (stop, flushed) {
            (CopyStop::Done(copied), Ok(())) => total += copied,
            (CopyStop::Cancelled, _) => {
                cancelled_exit(*skipped, prog);
                return Ok(None);
            }
            (CopyStop::OverLimit, _) => {
                return Err((
                    format!("解压总量超出上限（{} GiB）", EXTRACT_TOTAL_MAX >> 30),
                    false,
                ));
            }
            // 拷贝期 "Invalid checksum" = ZipCrypto 错密码读完全量后 CRC 落空
            // （AES 错密码在开档即 InvalidPassword）——同归密码档驱动弹框重试
            (CopyStop::Io(e), _) => {
                let low = e.to_string().to_ascii_lowercase();
                if low.contains("checksum") || low.contains("crc") {
                    return Err(("解密或校验失败（密码错误或文件损坏）".into(), true));
                }
                return Err((format!("{rel}：{e}"), false));
            }
            (CopyStop::Done(_), Err(fail)) => return Err(fail),
        }
        restore_mtime(&target, mtime);
    }
    for (dir, t) in dir_times.iter().rev() {
        restore_mtime(dir, *t);
    }
    Ok(Some(out_dir))
}

// ────────────────────────── 7z（进程内） ──────────────────────────

/// sevenz-rust 错误 → 解压错误：密码/加密关键词分类为「需要密码」（前端凭
/// reason 码弹密码框重试）
fn classify_7zlib_err(msg: String) -> ExtractErr {
    let lower = msg.to_ascii_lowercase();
    if lower.contains("password") || lower.contains("encrypted") {
        ("需要密码".into(), true)
    } else {
        (format!("7z 解析失败：{msg}"), false)
    }
}

/// 7z：逐条目落盘（与 zip 同一净化与限额口径）。绝不整包 `decompress_file`：
/// sevenz-rust 0.6 的默认落盘是裸 `dest.join(entry.name())`，`..\` 或绝对路径
/// 条目可写到 out_dir 之外任意位置（zip-slip，2026-11-01 审查修复）。
/// 两遍开包：第一遍仅读头求总字节（回调不读 reader 即不解码），第二遍解压。
/// 取消以 Err 中止（0.6.1 的 folder 循环忽略回调 Ok(false)，无法温和停止），
/// 闭包标志位区分「取消」与「真失败」，出口翻译回静默取消。
/// 返回 Ok(Some(产物目录))，取消 = Ok(None)
fn extract_7z(
    src: &str,
    dest_root: &str,
    password: Option<&str>,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
    skipped: &mut u64,
) -> Result<Option<String>, ExtractErr> {
    let pw = sevenz_rust::Password::from(password.unwrap_or(""));
    // 第一遍：清单预扫（进度分母；头加密包开包即失败 → 需要密码）
    let mut declared: u64 = 0;
    {
        let mut r = sevenz_rust::SevenZReader::open(to_extended(src), pw.clone())
            .map_err(|e| classify_7zlib_err(e.to_string()))?;
        r.for_each_entries(|entry, _reader| {
            declared += entry.size();
            Ok(true)
        })
        .map_err(|e| classify_7zlib_err(e.to_string()))?;
    }
    prog.total_bytes = prog.total_bytes.saturating_add(declared);
    let out_dir = available_name(&join_name(dest_root, &archive_stem(&file_name_of(src))));
    std::fs::create_dir_all(to_extended(&out_dir))
        .map_err(|e| (format!("创建目录失败：{e}"), false))?;
    let mut total: u64 = 0;
    let mut cancelled_out = false;
    let mut buf = [0u8; 64 * 1024];
    // 显式目录条目 mtime 后置回写（同 zip：防子项写入覆盖）
    let mut dir_times: Vec<(String, Option<SystemTime>)> = Vec::new();
    let mut r = sevenz_rust::SevenZReader::open(to_extended(src), pw)
        .map_err(|e| classify_7zlib_err(e.to_string()))?;
    let result = r
        .for_each_entries(|entry, reader| {
            if is_cancelled(cancel) {
                cancelled_out = true;
                return Err(sevenz_rust::Error::other("cancelled"));
            }
            // 与 zip 同源的净化：穿越/非法条目跳过计数回执
            let Some(rel) = safe_entry_rel(entry.name()) else {
                *skipped += 1;
                return Ok(true);
            };
            let target = join_name(&out_dir, &rel);
            if entry.is_directory() {
                std::fs::create_dir_all(to_extended(&target))
                    .map_err(|e| sevenz_rust::Error::other(format!("{rel}：{e}")))?;
                dir_times.push((
                    target,
                    entry
                        .has_last_modified_date
                        .then(|| nt_time_to_sys(entry.last_modified_date.to_raw()))
                        .flatten(),
                ));
                return Ok(true);
            }
            // 父目录从 rel 自身的 '/' 结构推导（同 extract_zip：target 混合
            // 分隔符会让 parent_of 错位）
            if let Some(idx) = rel.rfind('/') {
                let par = join_name(&out_dir, &rel[..idx]);
                std::fs::create_dir_all(to_extended(&par))
                    .map_err(|e| sevenz_rust::Error::other(format!("{rel}：{e}")))?;
            }
            let mut out = std::io::BufWriter::with_capacity(
                256 * 1024,
                std::fs::File::create(to_extended(&target))
                    .map_err(|e| sevenz_rust::Error::other(format!("{rel}：{e}")))?,
            );
            loop {
                let n = reader.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])?;
                total += n as u64;
                if total > EXTRACT_TOTAL_MAX {
                    return Err(sevenz_rust::Error::other(format!(
                        "解压总量超出上限（{} GiB）",
                        EXTRACT_TOTAL_MAX >> 30
                    )));
                }
                prog.done_bytes += n as u64;
                em.progress(prog);
            }
            out.flush()?;
            if entry.has_last_modified_date {
                restore_mtime(&target, nt_time_to_sys(entry.last_modified_date.to_raw()));
            }
            Ok(true)
        })
        .map_err(|e| e.to_string());
    match result {
        Ok(()) => {
            for (dir, t) in dir_times.iter().rev() {
                restore_mtime(dir, *t);
            }
            Ok(Some(out_dir))
        }
        // 取消 = 静默返回（与 zip 路径同语义，已落盘条目保留）
        Err(_) if cancelled_out => {
            cancelled_exit(*skipped, prog);
            Ok(None)
        }
        Err(msg) => {
            let lower = msg.to_ascii_lowercase();
            if lower.contains("password") || lower.contains("encrypted") {
                Err(("需要密码".into(), true))
            } else if lower.contains("上限") {
                Err((msg, false))
            } else {
                Err((format!("7z 解压失败：{msg}"), false))
            }
        }
    }
}

// ────────────────────────── tar / tar.gz（进程内） ──────────────────────────

/// tar 流解包（tar 与 tar.gz 共用主体）：逐条目净化落盘；符号/硬链接条目跳过
/// （Windows 解压场景无意义，计数回执）；流式无分母（进度按 done_bytes 增长）。
/// 返回 Ok(Some(产物目录))，取消 = Ok(None)
fn extract_tar_stream<R: Read>(
    src: &str,
    reader: R,
    dest_root: &str,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
    skipped: &mut u64,
) -> Result<Option<String>, ExtractErr> {
    let out_dir = available_name(&join_name(dest_root, &archive_stem(&file_name_of(src))));
    std::fs::create_dir_all(to_extended(&out_dir))
        .map_err(|e| (format!("创建目录失败：{e}"), false))?;
    let mut ar = tar::Archive::new(reader);
    let entries = ar
        .entries()
        .map_err(|e| (format!("tar 解析失败：{e}"), false))?;
    let mut total: u64 = 0;
    let mut dir_times: Vec<(String, Option<SystemTime>)> = Vec::new();
    for entry in entries {
        if is_cancelled(cancel) {
            cancelled_exit(*skipped, prog);
            return Ok(None);
        }
        let mut entry = entry.map_err(|e| (format!("tar 条目读取失败：{e}"), false))?;
        let mtime = tar_entry_mtime(entry.header());
        let raw_path = entry
            .path()
            .map_err(|e| (format!("tar 条目名读取失败：{e}"), false))?
            .to_string_lossy()
            .into_owned();
        let Some(rel) = safe_entry_rel(&raw_path) else {
            *skipped += 1;
            continue;
        };
        let target = join_name(&out_dir, &rel);
        match entry.header().entry_type() {
            tar::EntryType::Directory => {
                std::fs::create_dir_all(to_extended(&target))
                    .map_err(|e| (format!("{rel}：{e}"), false))?;
                dir_times.push((target, mtime));
            }
            tar::EntryType::Regular => {
                // 父目录从 rel 自身的 '/' 结构推导（同 extract_zip：target 混合
                // 分隔符会让 parent_of 错位）
                if let Some(idx) = rel.rfind('/') {
                    let par = join_name(&out_dir, &rel[..idx]);
                    std::fs::create_dir_all(to_extended(&par))
                        .map_err(|e| (format!("{rel}：{e}"), false))?;
                }
                let mut out = std::io::BufWriter::with_capacity(
                    256 * 1024,
                    std::fs::File::create(to_extended(&target))
                        .map_err(|e| (format!("{rel}：{e}"), false))?,
                );
                let limit = EXTRACT_TOTAL_MAX - total;
                let stop = copy_chunked(&mut entry, &mut out, limit, cancel, prog, em);
                let flushed = out.flush().map_err(|e| (format!("{rel}：{e}"), false));
                match (stop, flushed) {
                    (CopyStop::Done(copied), Ok(())) => total += copied,
                    (CopyStop::Cancelled, _) => {
                        cancelled_exit(*skipped, prog);
                        return Ok(None);
                    }
                    (CopyStop::OverLimit, _) => {
                        return Err((
                            format!("解压总量超出上限（{} GiB）", EXTRACT_TOTAL_MAX >> 30),
                            false,
                        ));
                    }
                    (CopyStop::Io(e), _) => return Err((format!("{rel}：{e}"), false)),
                    (CopyStop::Done(_), Err(fail)) => return Err(fail),
                }
                em.progress(prog);
                restore_mtime(&target, mtime);
            }
            // symlink / hardlink / pax 等不落盘（Windows 语义弱），计数回执
            _ => *skipped += 1,
        }
    }
    for (dir, t) in dir_times.iter().rev() {
        restore_mtime(dir, *t);
    }
    Ok(Some(out_dir))
}

fn extract_tar(
    src: &str,
    dest_root: &str,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
    skipped: &mut u64,
) -> Result<Option<String>, ExtractErr> {
    let f = std::fs::File::open(to_extended(src)).map_err(|e| (format!("打开失败：{e}"), false))?;
    extract_tar_stream(
        src,
        std::io::BufReader::new(f),
        dest_root,
        cancel,
        prog,
        em,
        skipped,
    )
}

pub(crate) fn extract_targz(
    src: &str,
    dest_root: &str,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
    skipped: &mut u64,
) -> Result<Option<String>, ExtractErr> {
    let f = std::fs::File::open(to_extended(src)).map_err(|e| (format!("打开失败：{e}"), false))?;
    let dec = flate2::read::GzDecoder::new(std::io::BufReader::new(f));
    extract_tar_stream(src, dec, dest_root, cancel, prog, em, skipped)
}

// ────────────────────────── gz 单文件（进程内） ──────────────────────────

/// gz 单文件旁写：内层名取 FNAME 头（复用预览管线），旁写到 dest（重名 (2)）；
/// 总字节 = ISIZE（进度分母）。返回 Ok(Some(旁写产物))，取消 = Ok(None)
fn extract_gz(
    src: &str,
    dest_root: &str,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
) -> Result<Option<String>, ExtractErr> {
    let mut f =
        std::fs::File::open(to_extended(src)).map_err(|e| (format!("打开失败：{e}"), false))?;
    let len = f.metadata().map_err(|e| (e.to_string(), false))?.len();
    if len < 18 {
        return Err(("gzip 文件过小".into(), false));
    }
    let mut header = [0u8; 1024];
    let n = f.read(&mut header).map_err(|e| (e.to_string(), false))?;
    use std::io::{Seek, SeekFrom};
    f.seek(SeekFrom::End(-4))
        .map_err(|e| (e.to_string(), false))?;
    let mut tail = [0u8; 4];
    f.read_exact(&mut tail)
        .map_err(|e| (e.to_string(), false))?;
    let (inner, declared) =
        crate::commands::preview::gz_probe(&header[..n], tail, &file_name_of(src))
            .map_err(|e| (e, false))?;
    prog.total_bytes = prog.total_bytes.saturating_add(declared);
    let Some(rel) = safe_entry_rel(&inner) else {
        return Err(("内层文件名非法".into(), false));
    };
    let target = available_name(&join_name(dest_root, &rel));
    let mut out = std::io::BufWriter::with_capacity(
        256 * 1024,
        std::fs::File::create(to_extended(&target)).map_err(|e| (e.to_string(), false))?,
    );
    f.seek(SeekFrom::Start(0))
        .map_err(|e| (e.to_string(), false))?;
    let mut dec = flate2::read::GzDecoder::new(f);
    let mut buf = [0u8; 64 * 1024];
    let mut copied: u64 = 0;
    loop {
        if is_cancelled(cancel) {
            // 半成品删除（旁写单文件无「保留部分」语义）；先 drop 冲刷句柄
            // 防 Windows 删除被占用挡住
            drop(out);
            let _ = std::fs::remove_file(to_extended(&target));
            return Ok(None);
        }
        let n = dec.read(&mut buf).map_err(|e| (e.to_string(), false))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| (e.to_string(), false))?;
        copied += n as u64;
        prog.done_bytes += n as u64;
        em.progress(prog);
        if copied > EXTRACT_TOTAL_MAX {
            drop(out);
            let _ = std::fs::remove_file(to_extended(&target));
            return Err((
                format!("解压总量超出上限（{} GiB）", EXTRACT_TOTAL_MAX >> 30),
                false,
            ));
        }
    }
    out.flush().map_err(|e| (e.to_string(), false))?;
    Ok(Some(target))
}

// ────────────────────────── rar / xz / bz2（内嵌 7z.exe） ──────────────────────────

/// 7z.exe 清单 -ba -slt 块解析（纯函数）：文件条目 Size 求和（目录不计）。
/// lines = `l -ba -slt -p<pwd> <src>` 的 stdout 行集（-ba 只输出条目块，
/// 不含压缩包自身块）。单文件流（xz/bz2）的条目无名，内层名按 7-Zip 落盘
/// 规则取压缩包名去扩展（archive_stem），不依赖清单
fn parse_listing(lines: &[String]) -> u64 {
    let mut total = 0u64;
    let mut is_folder = false;
    for l in lines {
        if let Some(v) = l.strip_prefix("Folder = ") {
            is_folder = v.trim() == "+";
        } else if let Some(v) = l.strip_prefix("Size = ")
            && !is_folder
        {
            total += v.trim().parse::<u64>().unwrap_or(0);
        }
    }
    total
}

/// 内嵌 7-Zip 路径（rar 多文件 / xz / bz2 单文件流）。清单预扫（进度分母 +
/// 密码预检）→ 解包；单文件流解到临时包装目录后按实际产物名旁写（available_name
/// 防覆盖）。取消：多文件包已落盘保留，单文件流清临时目录。
/// 返回 Ok(Some(产物目录/旁写文件))，取消 = Ok(None)
#[allow(clippy::too_many_arguments)] // 引擎参数表 = 任务语义完整口径，不宜拆
fn extract_via_7z(
    sz_exe: Option<&Path>,
    src: &str,
    dest_root: &str,
    password: Option<&str>,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut impl ProgressSink,
    multifile: bool,
) -> Result<Option<String>, ExtractErr> {
    let Some(exe) = sz_exe else {
        return Err((
            "内嵌 7-Zip 未就绪（rar/xz/bz2 解压需要）：运行 tools/get-7zip.ps1 下载".into(),
            false,
        ));
    };
    let pw = password_arg(password);
    // ① 清单预扫：声明总字节（进度分母）+ 密码预检
    let list_args = vec![
        "l".into(),
        "-ba".into(),
        "-slt".into(),
        pw.clone(),
        src.to_string(),
    ];
    let (outcome, lines) = run_7z(exe, &list_args, cancel, |_| {}).map_err(|e| match e {
        SevenZipError::Cancelled => (String::new(), false), // 上层不区分，取消在出口静默
        SevenZipError::Failed(m) => (m, false),
    })?;
    match outcome {
        SevenZipOutcome::Ok | SevenZipOutcome::Warning(_) => {}
        SevenZipOutcome::NeedPassword => return Err(("需要密码".into(), true)),
        SevenZipOutcome::Failed(m) => return Err((format!("7z 清单失败：{m}"), false)),
    }
    let declared = parse_listing(&lines);
    prog.total_bytes = prog.total_bytes.saturating_add(declared);
    if declared > EXTRACT_TOTAL_MAX {
        return Err((
            format!("解压总量超出上限（{} GiB）", EXTRACT_TOTAL_MAX >> 30),
            false,
        ));
    }
    let stem = archive_stem(&file_name_of(src));
    let base = prog.done_bytes;
    // 百分比 → 字节映射（清单无声明尺寸时不映射，done_bytes 维持基线）
    let on_progress = |p: u8| {
        if declared > 0 {
            prog.done_bytes = base + (declared * p as u64) / 100;
            em.progress(prog);
        }
    };
    // ② 解包
    if multifile {
        let out_dir = available_name(&join_name(dest_root, &stem));
        std::fs::create_dir_all(to_extended(&out_dir))
            .map_err(|e| (format!("创建目录失败：{e}"), false))?;
        let xargs = vec![
            "x".into(),
            src.to_string(),
            format!("-o{}", to_extended(&out_dir).display()),
            "-y".into(),
            "-bso0".into(),
            "-bsp1".into(),
            pw,
        ];
        let r = run_7z(exe, &xargs, cancel, on_progress);
        match r {
            // 终值收口：7z 收尾不保证补发 100%，Ok = 全部声明字节已解出
            Ok((SevenZipOutcome::Ok, _)) => {
                prog.done_bytes = base + declared;
                Ok(Some(out_dir))
            }
            Ok((SevenZipOutcome::Warning(m), _)) => Err((format!("部分条目未解出：{m}"), false)),
            Ok((SevenZipOutcome::NeedPassword, _)) => Err(("需要密码".into(), true)),
            Ok((SevenZipOutcome::Failed(m), _)) => Err((m, false)),
            Err(SevenZipError::Cancelled) => Ok(None),
            Err(SevenZipError::Failed(m)) => Err((m, false)),
        }
    } else {
        // 单文件流（xz/bz2）：解到临时包装目录 → 按实际产物名旁写 → 清目录。
        // 产物名不猜测：.xz 产出「去扩展名」、.tar.xz/.txz 产出「stem + .tar」
        // ——旧实现按剥全链 stem 猜（x.tar.xz 猜成 x），与 7-Zip 实际产物
        // x.tar 错位必败（旁写失败，2026-12-16 用户反馈修复）
        let wrapper = available_name(&join_name(dest_root, &format!("{stem}.xdirtmp")));
        std::fs::create_dir_all(to_extended(&wrapper))
            .map_err(|e| (format!("创建目录失败：{e}"), false))?;
        let xargs = vec![
            "x".into(),
            src.to_string(),
            format!("-o{}", to_extended(&wrapper).display()),
            "-y".into(),
            "-bso0".into(),
            "-bsp1".into(),
            pw,
        ];
        let r = run_7z(exe, &xargs, cancel, on_progress);
        let cleanup = |w: &str| {
            std::fs::remove_dir_all(to_extended(w)).ok();
        };
        match r {
            // 终值收口同上（单文件流 Ok）
            Ok((SevenZipOutcome::Ok, _)) => {
                prog.done_bytes = base + declared;
            }
            Ok((SevenZipOutcome::Warning(m), _)) | Ok((SevenZipOutcome::Failed(m), _)) => {
                cleanup(&wrapper);
                return Err((m, false));
            }
            Ok((SevenZipOutcome::NeedPassword, _)) => {
                cleanup(&wrapper);
                return Err(("需要密码".into(), true));
            }
            Err(SevenZipError::Cancelled) => {
                cleanup(&wrapper);
                return Ok(None);
            }
            Err(SevenZipError::Failed(m)) => {
                cleanup(&wrapper);
                return Err((m, false));
            }
        }
        // 探测包装目录里的实际产物（单文件流恒单文件；多文件 = 判定失败防误伤）
        let mut produced: Option<String> = None;
        let rd = match std::fs::read_dir(to_extended(&wrapper)) {
            Ok(rd) => rd,
            Err(e) => {
                cleanup(&wrapper);
                return Err((format!("读取解包产物失败：{e}"), false));
            }
        };
        for e in rd.flatten() {
            if e.file_type().map(|t| t.is_file()).unwrap_or(false) {
                let p = e.path().to_string_lossy().into_owned();
                if produced.replace(p).is_some() {
                    cleanup(&wrapper);
                    return Err(("单文件流解出多个产物，旁写中止".into(), false));
                }
            }
        }
        let Some(src_file) = produced else {
            cleanup(&wrapper);
            return Err(("解包未产出文件".into(), false));
        };
        let inner_name = file_name_of(&src_file);
        let Some(inner_rel) = safe_entry_rel(&inner_name) else {
            cleanup(&wrapper);
            return Err(("内层文件名非法".into(), false));
        };
        let target = available_name(&join_name(dest_root, &inner_rel));
        let renamed = std::fs::rename(to_extended(&src_file), to_extended(&target)).map_err(|e| {
            cleanup(&wrapper);
            (format!("旁写失败：{e}"), false)
        });
        match renamed {
            Ok(()) => {
                cleanup(&wrapper);
                Ok(Some(target))
            }
            Err((msg, need_pw)) => Err((msg, need_pw)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::entry::path_exists;
    use sha2::Digest as _;
    use std::io::Write;
    use std::sync::atomic::AtomicU32;
    use zip::write::SimpleFileOptions;

    static SEQ: AtomicU32 = AtomicU32::new(0);
    fn tempdir() -> String {
        let d = std::env::temp_dir().join(format!(
            "xdir-arch-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        // 先清同名残骸（Windows pid 复用 + 失败测试未走清理 = %TEMP% 残骸，
        // 后续进程撞名会让 available_name 给出 (2)(3) 偏名）
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.to_string_lossy().into_owned()
    }
    /// 进度静默收口（filetools::ProgressSink 单测实现，同 NullSink 口径）
    struct QuietSink;
    impl super::ProgressSink for QuietSink {
        fn progress(&mut self, _p: &JobProgress) {}
    }
    fn em() -> QuietSink {
        QuietSink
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

    /// zip::ZipWriter 造一个含正常条目 + 穿越条目的包
    fn write_probe_zip(path: &str) {
        let buf = std::io::Cursor::new(Vec::new());
        let mut w = zip::ZipWriter::new(buf);
        let opt = SimpleFileOptions::default();
        w.start_file("a.txt", opt).unwrap();
        w.write_all(b"hello").unwrap();
        w.add_directory("sub", opt).unwrap();
        w.start_file("sub/c.txt", opt).unwrap();
        w.write_all(b"world").unwrap();
        w.start_file("../evil.txt", opt).unwrap();
        w.write_all(b"evil").unwrap();
        std::fs::write(path, w.finish().unwrap().into_inner()).unwrap();
    }

    #[test]
    fn safe_entry_rel_blocks_traversal_and_sanitizes() {
        assert_eq!(safe_entry_rel("a/b.txt").as_deref(), Some("a/b.txt"));
        assert_eq!(safe_entry_rel("/abs/x").as_deref(), Some("abs/x"));
        assert_eq!(safe_entry_rel("a\\b.txt").as_deref(), Some("a/b.txt"));
        // 穿越段仍拒绝；尾斜杠目录条目剥斜杠保留（目录语义由 is_dir 判定）
        assert_eq!(safe_entry_rel("../evil"), None);
        assert_eq!(safe_entry_rel("a/../evil"), None);
        assert_eq!(safe_entry_rel("a/../evil/"), None);
        assert_eq!(safe_entry_rel("sub/").as_deref(), Some("sub"));
        assert_eq!(safe_entry_rel("层0/支0/").as_deref(), Some("层0/支0"));
        assert_eq!(safe_entry_rel(""), None);
        assert_eq!(safe_entry_rel("/"), None);
        // Windows 非法字符净化（Linux/macOS 打包合法，7-Zip 同语义）
        assert_eq!(safe_entry_rel("a?b*c.txt").as_deref(), Some("a_b_c.txt"));
        assert_eq!(safe_entry_rel("C:evil").as_deref(), Some("C_evil"));
        assert_eq!(
            safe_entry_rel("x<\"y>|z.txt").as_deref(),
            Some("x__y__z.txt")
        );
        // 段尾点/空格剥离；全点段判非法
        assert_eq!(safe_entry_rel("trail..").as_deref(), Some("trail"));
        assert_eq!(safe_entry_rel("weird ").as_deref(), Some("weird"));
        assert_eq!(safe_entry_rel("x. .txt").as_deref(), Some("x. .txt"));
        assert_eq!(safe_entry_rel("...").map(|_| ()), None);
        // 保留设备名加 _ 前缀
        assert_eq!(safe_entry_rel("con.txt").as_deref(), Some("_con.txt"));
        assert_eq!(safe_entry_rel("COM1").as_deref(), Some("_COM1"));
        assert_eq!(
            safe_entry_rel("NormalCON.txt").as_deref(),
            Some("NormalCON.txt")
        );
    }

    #[test]
    fn archive_stem_strips_full_chains() {
        assert_eq!(archive_stem("x.tar.gz"), "x");
        assert_eq!(archive_stem("x.tgz"), "x");
        assert_eq!(archive_stem("包.tar"), "包");
        assert_eq!(archive_stem("x.part1.rar"), "x");
        assert_eq!(archive_stem("x.part12.rar"), "x");
        assert_eq!(archive_stem("x.rar"), "x");
        assert_eq!(archive_stem("y.zip"), "y");
        assert_eq!(archive_stem("数据.csv.gz"), "数据.csv");
    }

    #[test]
    fn listing_parse_sums_files_skips_dirs() {
        let lines: Vec<String> = [
            "Path = a.txt",
            "Folder = -",
            "Size = 100",
            "",
            "Path = sub",
            "Folder = +",
            "Size = 0",
            "",
            "Path = sub/b.txt",
            "Folder = -",
            "Size = 234",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(parse_listing(&lines), 334);
    }

    /// Windows 非法字符条目净化落盘（2026-12-16 修复回归：此前 File::create
    /// 失败 = 整包报错中断）
    #[test]
    fn extract_zip_sanitizes_windows_illegal_names() {
        let dir = tempdir();
        let zip_path = join_name(&dir, "t.zip");
        let buf = std::io::Cursor::new(Vec::new());
        let mut w = zip::ZipWriter::new(buf);
        let opt = SimpleFileOptions::default();
        for (name, body) in [
            ("a?b.txt", "1"),
            ("x|y<z>.txt", "2"),
            ("sub/con.txt", "3"),
            ("设备:名.txt", "4"),
        ] {
            w.start_file(name, opt).unwrap();
            w.write_all(body.as_bytes()).unwrap();
        }
        w.start_file("../evil.txt", opt).unwrap();
        w.write_all(b"evil").unwrap();
        std::fs::write(&zip_path, w.finish().unwrap().into_inner()).unwrap();
        let mut p = prog();
        let mut skipped = 0u64;
        let out = extract_zip(
            &zip_path,
            &dir,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "a_b.txt"))).unwrap(),
            "1"
        );
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "x_y_z_.txt"))).unwrap(),
            "2"
        );
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "sub/_con.txt"))).unwrap(),
            "3"
        );
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "设备_名.txt"))).unwrap(),
            "4"
        );
        // 穿越条目依旧跳过
        assert_eq!(skipped, 1);
    }

    #[test]
    fn extract_zip_lays_entries_and_skips_evil() {
        let dir = tempdir();
        let zip_path = join_name(&dir, "t.zip");
        write_probe_zip(&zip_path);
        let mut p = prog();
        let mut skipped = 0u64;
        let out_dir = extract_zip(
            &zip_path,
            &dir,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        let out = join_name(&dir, "t");
        assert_eq!(out_dir, out);
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "a.txt"))).unwrap(),
            "hello"
        );
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "sub/c.txt"))).unwrap(),
            "world"
        );
        // 穿越条目既不落在包目录内，也不逃逸到 dest_root（out 的父目录）
        assert!(!path_exists(&join_name(&out, "evil.txt")));
        assert!(!path_exists(&join_name(&dir, "evil.txt")));
        assert_eq!(skipped, 1); // 非法条目计数回执
        // 预扫分母 = 全部声明尺寸（含被跳过的非法条目 4B）
        assert_eq!(p.total_bytes, 14);
    }

    /// 加密 zip 三态（2026-12-16 修复回归：此前加密 zip 完全不可解且不弹密码框）：
    /// 正确密码解密成功；无密码/错误密码 = 结构化「需要密码」驱动前端弹框
    #[test]
    fn extract_zip_password_roundtrip_aes() {
        let dir = tempdir();
        let zip_path = join_name(&dir, "enc.zip");
        let buf = std::io::Cursor::new(Vec::new());
        let mut w = zip::ZipWriter::new(buf);
        let opt = SimpleFileOptions::default().with_aes_encryption(zip::AesMode::Aes256, "pw123");
        w.start_file("机密/a.txt", opt).unwrap();
        w.write_all("秘密数据".as_bytes()).unwrap();
        w.start_file("b.txt", opt).unwrap();
        w.write_all(b"top").unwrap();
        std::fs::write(&zip_path, w.finish().unwrap().into_inner()).unwrap();
        // 正确密码：内容解出（含子目录路径）
        let mut p = prog();
        let mut skipped = 0u64;
        let out = extract_zip(
            &zip_path,
            &dir,
            Some("pw123"),
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "机密/a.txt"))).unwrap(),
            "秘密数据"
        );
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "b.txt"))).unwrap(),
            "top"
        );
        // 无密码：需要密码（此前 need_pw 恒 false，前端永远不弹框）
        let mut p2 = prog();
        let mut skipped2 = 0u64;
        let (msg, need_pw) = extract_zip(
            &zip_path,
            &dir,
            None,
            &AtomicBool::new(false),
            &mut p2,
            &mut em(),
            &mut skipped2,
        )
        .unwrap_err();
        assert!(need_pw, "无密码应归类需要密码：{msg}");
        assert_eq!(msg, "需要密码");
        // 错误密码：AES 密码校验失败 → 同归密码档
        let mut p3 = prog();
        let mut skipped3 = 0u64;
        let (msg3, need_pw3) = extract_zip(
            &zip_path,
            &dir,
            Some("wrong"),
            &AtomicBool::new(false),
            &mut p3,
            &mut em(),
            &mut skipped3,
        )
        .unwrap_err();
        assert!(need_pw3, "错误密码应归类需要密码：{msg3}");
    }

    /// 解压产物 mtime 还原（2026-12-16 修复回归：此前恒为解压时刻）
    #[test]
    fn extract_zip_restores_mtime() {
        let dir = tempdir();
        let src = join_name(&dir, "src.txt");
        std::fs::write(to_extended(&src), b"m").unwrap();
        // 源 mtime 拨回 2020-06-01 12:00:00 UTC
        let want =
            std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_591_015_200);
        let f = std::fs::File::options()
            .write(true)
            .open(to_extended(&src))
            .unwrap();
        filetime::set_file_mtime(
            to_extended(&src),
            filetime::FileTime::from_system_time(want),
        )
        .unwrap();
        drop(f);
        let zip_path = join_name(&dir, "t.zip");
        let buf = std::io::Cursor::new(Vec::new());
        let mut w = zip::ZipWriter::new(buf);
        let dt: zip::DateTime = time::OffsetDateTime::from(want).try_into().unwrap();
        w.start_file(
            "src.txt",
            SimpleFileOptions::default().last_modified_time(dt),
        )
        .unwrap();
        w.write_all(b"m").unwrap();
        std::fs::write(&zip_path, w.finish().unwrap().into_inner()).unwrap();
        let mut p = prog();
        let mut skipped = 0u64;
        let out = extract_zip(
            &zip_path,
            &dir,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        let got = std::fs::metadata(to_extended(&join_name(&out, "src.txt")))
            .unwrap()
            .modified()
            .unwrap();
        assert!(
            got.duration_since(std::time::SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_secs()
                == want
                    .duration_since(std::time::SystemTime::UNIX_EPOCH)
                    .unwrap()
                    .as_secs(),
            "解压产物 mtime 应还原为 {want:?}，实得 {got:?}"
        );
    }

    #[test]
    fn extract_tar_and_gz_roundtrip() {
        let dir = tempdir();
        let src_dir = join_name(&dir, "src");
        std::fs::create_dir_all(to_extended(&join_name(&src_dir, "sub"))).unwrap();
        std::fs::write(to_extended(&join_name(&src_dir, "a.txt")), "t1").unwrap();
        std::fs::write(to_extended(&join_name(&src_dir, "sub/b.txt")), "t2!").unwrap();
        // 打 tar（tar crate 写入）
        let tar_path = join_name(&dir, "t.tar");
        {
            let f = std::fs::File::create(to_extended(&tar_path)).unwrap();
            let mut b = tar::Builder::new(f);
            b.append_dir_all("t", to_extended(&src_dir)).unwrap();
            b.into_inner().unwrap();
        }
        // 打 tar.gz（flate2 包一层）
        let tgz_path = join_name(&dir, "t.tgz");
        {
            let f = std::fs::File::create(to_extended(&tgz_path)).unwrap();
            let enc = flate2::write::GzEncoder::new(f, flate2::Compression::default());
            let mut b = tar::Builder::new(enc);
            b.append_dir_all("t", to_extended(&src_dir)).unwrap();
            b.into_inner().unwrap();
        }
        // 打 gz 单文件
        let gz_path = join_name(&dir, "数据.csv.gz");
        {
            let f = std::fs::File::create(to_extended(&gz_path)).unwrap();
            let mut enc = flate2::write::GzEncoder::new(f, flate2::Compression::default());
            enc.write_all(b"1,2,3").unwrap();
            enc.finish().unwrap();
        }
        let mut p = prog();
        let mut skipped = 0u64;
        extract_tar(
            &tar_path,
            &dir,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&dir, "t/t/a.txt"))).unwrap(),
            "t1"
        );
        let mut p2 = prog();
        extract_targz(
            &tgz_path,
            &dir,
            &AtomicBool::new(false),
            &mut p2,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&dir, "t (2)/t/sub/b.txt"))).unwrap(),
            "t2!"
        );
        // gz 单文件旁写内层名（数据.csv.gz → 数据.csv）
        let mut p3 = prog();
        extract_gz(&gz_path, &dir, &AtomicBool::new(false), &mut p3, &mut em())
            .unwrap()
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&dir, "数据.csv"))).unwrap(),
            "1,2,3"
        );
        assert_eq!(p3.total_bytes, 5); // ISIZE 分母
    }

    /// .tar.xz 单流旁写回归（2026-12-16 修复：旧实现按剥全链 stem 猜内层名
    /// x，与 7-Zip 实际产物 x.tar 错位必败「旁写失败」）；同批 .tbz2 同引擎路径
    #[test]
    fn extract_via_7z_tarxz_side_writes_inner_tar() {
        let Some(exe) = crate::fs::sevenzip::sevenzip_exe_dev() else {
            eprintln!("skip: 内嵌 7-Zip 未下载（tools/get-7zip.ps1）");
            return;
        };
        let dir = tempdir();
        let payload = join_name(&dir, "deep.txt");
        std::fs::write(to_extended(&payload), "tar-in-xz").unwrap();
        let aargs = |v: Vec<&str>| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // 造 x.tar → 7z.exe 分别压成 x.tar.xz / x.tar.bz2
        let tar_path = join_name(&dir, "x.tar");
        {
            let f = std::fs::File::create(to_extended(&tar_path)).unwrap();
            let mut b = tar::Builder::new(f);
            b.append_path_with_name(to_extended(&payload), "x/deep.txt")
                .unwrap();
            b.into_inner().unwrap();
        }
        for (ar_name, fmt) in [("x.tar.xz", "-txz"), ("x.tar.bz2", "-tbzip2")] {
            let ar = join_name(&dir, ar_name);
            run_7z(
                &exe,
                &aargs(vec!["a", fmt, ar.as_str(), tar_path.as_str(), "-bso0"]),
                &AtomicBool::new(false),
                |_| {},
            )
            .unwrap();
            let dest = join_name(&dir, &format!("out_{ar_name}"));
            std::fs::create_dir_all(to_extended(&dest)).unwrap();
            let mut p = prog();
            let out = extract_via_7z(
                Some(&exe),
                ar.as_str(),
                &dest,
                None,
                &AtomicBool::new(false),
                &mut p,
                &mut em(),
                false,
            )
            .unwrap()
            .unwrap();
            let inner = join_name(&dest, "x.tar");
            assert_eq!(out, inner, "旁写产物应为实际内层名 x.tar（{ar_name}）");
            // x.tar 是 tar 归档文件：读归档条目验证双层解包内容完整
            let tf = std::fs::File::open(to_extended(&inner)).unwrap();
            let mut ar = tar::Archive::new(tf);
            let mut entries: Vec<(String, String)> = Vec::new();
            for e in ar.entries().unwrap() {
                let mut e = e.unwrap();
                let mut body = String::new();
                e.read_to_string(&mut body).unwrap();
                let name = e.path().expect("tar path").to_string_lossy().into_owned();
                entries.push((name, body));
            }
            assert_eq!(
                entries,
                vec![("x/deep.txt".to_string(), "tar-in-xz".to_string())],
                "{ar_name} 双层解包内容应完整"
            );
            assert!(
                !path_exists(&join_name(&dest, "x.xdirtmp")),
                "临时包装目录应清理"
            );
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    /// 引擎 E2E（依赖 src-tauri/binaries/7z.exe，缺失时跳过）：rar 路由的
    /// 7z.exe 桥（造 7z 包冒充路由目标不可行——7z.exe 不写 rar；用 xz 单文件
    /// 流与 rar 包装目录语义分别验证：xz 旁写内层名 + 错误密码 NeedPassword）
    #[test]
    fn extract_via_7z_single_stream_and_password() {
        let dir = tempdir();
        let payload = join_name(&dir, "数据.csv");
        std::fs::write(to_extended(&payload), "x,y\n1,2").unwrap();
        let xz_path = join_name(&dir, "数据.csv.xz");
        // xz 编码走 7z.exe（内嵌）；7z.exe 缺失则整测试跳过
        let Some(exe) = crate::fs::sevenzip::sevenzip_exe_dev() else {
            eprintln!("skip: 内嵌 7-Zip 未下载（tools/get-7zip.ps1）");
            return;
        };
        let aargs = |v: Vec<&str>| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        run_7z(
            &exe,
            &aargs(vec!["a", xz_path.as_str(), payload.as_str(), "-bso0"]),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        let mut p = prog();
        let dest = join_name(&dir, "out");
        std::fs::create_dir_all(to_extended(&dest)).unwrap();
        let out = extract_via_7z(
            Some(&exe),
            xz_path.as_str(),
            &dest,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            false,
        )
        .unwrap()
        .unwrap();
        assert_eq!(out, join_name(&dest, "数据.csv"), "旁写产物路径应回传");
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&dest, "数据.csv"))).unwrap(),
            "x,y\n1,2"
        );
        // 清单预扫分母已入账（payload 共 7 字节）
        assert_eq!(p.total_bytes, 7);
        // 错误密码 → NeedPassword（造加密 7z 包再带错密码解压）
        let enc = join_name(&dir, "enc.7z");
        run_7z(
            &exe,
            &aargs(vec![
                "a",
                enc.as_str(),
                payload.as_str(),
                "-psecret",
                "-mhe=on",
                "-bso0",
            ]),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        let mut p4 = prog();
        let r = extract_via_7z(
            Some(&exe),
            enc.as_str(),
            &dir,
            Some("wrongpw"),
            &AtomicBool::new(false),
            &mut p4,
            &mut em(),
            true,
        );
        let (msg, need_pw) = r.unwrap_err();
        assert!(need_pw, "应分类为需要密码：{msg}");
        assert_eq!(msg, "需要密码");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// multifile 分支 E2E（依赖内嵌 7z.exe，缺失跳过）：7z 多文件包经
    /// extract_via_7z 解到 `<stem>/` 包装目录 + 进度分母入账（rar 路由与
    /// 此分支同一引擎路径，本机无法造 rar 样包）
    #[test]
    fn extract_via_7z_multifile_lays_entries() {
        let Some(exe) = crate::fs::sevenzip::sevenzip_exe_dev() else {
            eprintln!("skip: 内嵌 7-Zip 未下载（tools/get-7zip.ps1）");
            return;
        };
        let dir = tempdir();
        let src_dir = join_name(&dir, "payload");
        std::fs::create_dir_all(to_extended(&src_dir)).unwrap();
        std::fs::write(to_extended(&join_name(&src_dir, "a.txt")), b"one").unwrap();
        std::fs::write(to_extended(&join_name(&src_dir, "b.log")), b"two!!").unwrap();
        let ar = join_name(&dir, "multi.7z");
        let args = |v: Vec<&str>| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        run_7z(
            &exe,
            &args(vec!["a", ar.as_str(), src_dir.as_str(), "-bso0"]),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        let dest = join_name(&dir, "out");
        std::fs::create_dir_all(to_extended(&dest)).unwrap();
        let mut p = prog();
        let out_dir = extract_via_7z(
            Some(&exe),
            ar.as_str(),
            &dest,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            true,
        )
        .unwrap()
        .unwrap();
        let out = join_name(&dest, "multi");
        assert_eq!(out_dir, out, "多文件包产物目录应回传");
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "payload/a.txt"))).unwrap(),
            "one"
        );
        assert_eq!(p.total_bytes, 8); // 清单声明尺寸求和：one(3) + two!!(5)
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn run_extract_rejects_unknown_ext() {
        let dir = tempdir();
        let src = join_name(&dir, "x.rar"); // rar 路由但无 7z.exe → 未就绪错误
        std::fs::write(to_extended(&src), b"?").unwrap();
        let mut p = prog();
        let mut failed = Vec::new();
        let mut items = Vec::new();
        run_extract(
            std::slice::from_ref(&src),
            &dir,
            None,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut failed,
            &mut items,
        );
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0].path, src);
        assert!(failed[0].message.contains("内嵌 7-Zip"));
        assert!(items.is_empty());
    }

    #[test]
    fn run_extract_cancel_is_silent() {
        let dir = tempdir();
        let src = join_name(&dir, "t.zip");
        write_probe_zip(&src);
        let mut p = prog();
        let mut failed = Vec::new();
        let mut items = Vec::new();
        let cancel = AtomicBool::new(true);
        run_extract(
            &[src],
            &dir,
            None,
            None,
            &cancel,
            &mut p,
            &mut em(),
            &mut failed,
            &mut items,
        );
        assert!(failed.is_empty());
    }

    /// run_extract 产物回传（2026-12-16：JobDone.items 驱动前端完成后窗格定位）：
    /// 多文件包回传包装目录、gz 单文件流回传旁写文件；取消不回传
    #[test]
    fn run_extract_reports_output_items() {
        let dir = tempdir();
        let zip_path = join_name(&dir, "包.zip");
        write_probe_zip(&zip_path);
        let gz_path = join_name(&dir, "数据.csv.gz");
        {
            let f = std::fs::File::create(to_extended(&gz_path)).unwrap();
            let mut enc = flate2::write::GzEncoder::new(f, flate2::Compression::default());
            enc.write_all(b"1,2,3").unwrap();
            enc.finish().unwrap();
        }
        let dest = join_name(&dir, "out");
        std::fs::create_dir_all(to_extended(&dest)).unwrap();
        let mut p = prog();
        let mut failed = Vec::new();
        let mut items = Vec::new();
        run_extract(
            &[zip_path.clone(), gz_path.clone()],
            &dest,
            None,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut failed,
            &mut items,
        );
        assert!(failed.is_empty(), "全批应成功：{failed:?}");
        assert_eq!(items.len(), 2);
        let zip_out = join_name(&dest, "包");
        assert_eq!(
            items[0],
            TransferPair {
                from: zip_path.clone(),
                to: zip_out.clone()
            }
        );
        assert_eq!(
            items[1],
            TransferPair {
                from: gz_path.clone(),
                to: join_name(&dest, "数据.csv")
            }
        );
        assert!(path_exists(&join_name(&zip_out, "a.txt")));
        assert!(path_exists(&join_name(&dest, "数据.csv")));
        // 取消：静默 + 无回传
        let mut p2 = prog();
        let mut failed2 = Vec::new();
        let mut items2 = Vec::new();
        let cancel = AtomicBool::new(true);
        run_extract(
            &[zip_path],
            &dest,
            None,
            None,
            &cancel,
            &mut p2,
            &mut em(),
            &mut failed2,
            &mut items2,
        );
        assert!(items2.is_empty() && failed2.is_empty());
    }

    /// sevenz writer 造一个含正常条目 + 穿越条目的包（7z zip-slip 回归，
    /// 2026-11-01：旧实现整包 decompress_file 裸 join 条目名）
    #[cfg(not(target_arch = "wasm32"))]
    fn write_probe_7z(path: &std::path::Path, payload: &std::path::Path) {
        let mut w = sevenz_rust::SevenZWriter::create(path).unwrap();
        let entry = sevenz_rust::SevenZArchiveEntry::from_path(payload, "a.txt".to_string());
        w.push_archive_entry(entry, Some(std::fs::File::open(payload).unwrap()))
            .unwrap();
        let evil = sevenz_rust::SevenZArchiveEntry::from_path(payload, "../evil.txt".to_string());
        w.push_archive_entry(evil, Some(std::fs::File::open(payload).unwrap()))
            .unwrap();
        w.finish().unwrap();
    }

    #[test]
    fn extract_7z_lays_entries_and_skips_evil() {
        let dir = tempdir();
        let mk = join_name(&dir, "mk");
        std::fs::create_dir_all(to_extended(&mk)).unwrap();
        let payload = join_name(&mk, "payload.txt");
        std::fs::write(to_extended(&payload), b"seven").unwrap();
        let sz = join_name(&dir, "t.7z");
        write_probe_7z(&to_extended(&sz), &to_extended(&payload));
        let mut p = prog();
        let mut skipped = 0u64;
        let out_dir = extract_7z(
            &sz,
            &dir,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        let out = join_name(&dir, "t");
        assert_eq!(out_dir, out);
        assert_eq!(
            std::fs::read_to_string(to_extended(&join_name(&out, "a.txt"))).unwrap(),
            "seven"
        );
        // 穿越条目既不落在包目录内，也不逃逸到 dest_root
        assert!(!path_exists(&join_name(&out, "evil.txt")));
        assert!(!path_exists(&join_name(&dir, "evil.txt")));
        assert_eq!(skipped, 1);
        assert_eq!(p.total_bytes, 10); // 清单预扫分母 = 全部声明尺寸（含跳过的 evil 5B）
    }

    #[test]
    fn extract_7z_cancel_is_silent() {
        let dir = tempdir();
        let mk = join_name(&dir, "mk");
        std::fs::create_dir_all(to_extended(&mk)).unwrap();
        let payload = join_name(&mk, "payload.txt");
        std::fs::write(to_extended(&payload), b"seven").unwrap();
        let sz = join_name(&dir, "t.7z");
        write_probe_7z(&to_extended(&sz), &to_extended(&payload));
        let mut p = prog();
        let mut skipped = 0u64;
        assert_eq!(
            extract_7z(
                &sz,
                &dir,
                None,
                &AtomicBool::new(true),
                &mut p,
                &mut em(),
                &mut skipped,
            )
            .unwrap(),
            None,
            "取消不回传产物"
        );
    }

    /// 高强度往返基线（2026-12-16 用户要求「大量多层目录文件和大体积文件
    /// 高强度测试」）：①多层深树（3×3×3 分支 + 每层散文件 + 空目录保留 + CJK
    /// 与空格名 + 超长路径 >260 字符）zip 往返逐文件 SHA-256 全等 + 目录集合
    /// 全等 + 大文件 mtime 还原；②大体积不可压数据（48MB 随机）与可压数据
    /// （32MB 全零）往返一致。走完整任务引擎管线（run_zip → run_extract）
    #[test]
    fn zip_extract_roundtrip_stress_deep_tree_and_big_files() {
        let dir = tempdir();
        let src = join_name(&dir, "src");
        // 分支树：3 顶层 × 3 中层 × 3 叶层，每层散 6 文件（CJK/空格/括号名）
        let mut rel_dirs: Vec<String> = vec!["空 目录".to_string()];
        for a in 0..3 {
            let la = format!("分支{a} 壹");
            for b in 0..3 {
                let lb = format!("{la}/子{b} 贰");
                for c in 0..3 {
                    rel_dirs.push(format!("{lb}/孙{c} 叁"));
                }
                rel_dirs.push(lb);
            }
            rel_dirs.push(la);
        }
        for rd in &rel_dirs {
            std::fs::create_dir_all(to_extended(&join_name(&src, rd))).unwrap();
        }
        let mut expect_files = 0u64;
        for rd in &rel_dirs {
            for i in 0..6 {
                let p = join_name(&src, &format!("{rd}/文件 {i} 号.txt"));
                std::fs::write(to_extended(&p), format!("{rd}/{i}/中文内容校验数据")).unwrap();
                expect_files += 1;
            }
        }
        // 超长路径链（总长 >260 字符，靠 \\?\ 扩展前缀落盘）
        let mut lp = String::new();
        for i in 0..7 {
            lp = format!("{lp}/超长路径段{i}-{}", "x".repeat(28));
        }
        let lp_rel = lp.trim_start_matches('/').to_string();
        std::fs::create_dir_all(to_extended(&join_name(&src, &lp_rel))).unwrap();
        let lp_file = format!("{lp_rel}/deep.txt");
        std::fs::write(to_extended(&join_name(&src, &lp_file)), "deep").unwrap();
        expect_files += 1;
        // 大体积：48MB 不可压随机（xorshift 确定性生成）+ 32MB 可压全零
        let mut blob_mtime = None;
        for (name, mb, random) in [
            ("随机 大文件.bin", 48usize, true),
            ("全零 大文件.bin", 32, false),
        ] {
            let p = join_name(&src, name);
            let mut s: u64 = 0x243F_6A88_85A3_08D3;
            let mut buf = vec![0u8; 1 << 20];
            let mut f = std::fs::File::create(to_extended(&p)).unwrap();
            for _ in 0..mb {
                if random {
                    for b in buf.iter_mut() {
                        s ^= s << 13;
                        s ^= s >> 7;
                        s ^= s << 17;
                        *b = s as u8;
                    }
                } else {
                    buf.fill(0);
                }
                f.write_all(&buf).unwrap();
            }
            expect_files += 1;
            if random {
                blob_mtime = Some(
                    std::fs::metadata(to_extended(&p))
                        .unwrap()
                        .modified()
                        .unwrap(),
                );
            }
        }
        std::fs::write(to_extended(&join_name(&src, "根文件.md")), "# root").unwrap();
        expect_files += 1;
        // 长路径文件总长应真超 260（测试本身口径自检）
        assert!(join_name(&src, &lp_file).chars().count() > 260);

        // ── 压缩（完整 run_zip 管线）──
        let zip_path = join_name(&dir, "stress.zip");
        let mut p = prog();
        let mut failed = Vec::new();
        crate::fs::textops::run_zip(
            std::slice::from_ref(&src),
            &zip_path,
            None,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut failed,
        );
        assert!(failed.is_empty(), "压缩应零失败：{failed:?}");
        assert!(
            p.total_bytes >= (48 + 32) << 20,
            "进度分母应含全部大文件字节"
        );
        assert!(path_exists(&zip_path));

        // ── 解压（完整 run_extract 管线）──
        let dest = join_name(&dir, "out");
        std::fs::create_dir_all(to_extended(&dest)).unwrap();
        let mut p2 = prog();
        let mut failed2 = Vec::new();
        let mut items = Vec::new();
        run_extract(
            std::slice::from_ref(&zip_path),
            &dest,
            None,
            None,
            &AtomicBool::new(false),
            &mut p2,
            &mut em(),
            &mut failed2,
            &mut items,
        );
        assert!(failed2.is_empty(), "解压应零失败：{failed2:?}");
        assert_eq!(p2.note, None, "干净包不应有跳过附注（目录条目须全部落盘）");
        let got_root = join_name(&dest, "stress/src");
        assert_eq!(items.len(), 1, "产物路径应回传（前端完成后窗格定位用）");
        assert_eq!(items[0].to, join_name(&dest, "stress"));

        // ── 逐文件 SHA-256 + 目录集合全等比对 ──
        let (src_files, src_dirs) = snap_tree(&src);
        let (got_files, got_dirs) = snap_tree(&got_root);
        assert_eq!(src_files.len() as u64, expect_files);
        assert_eq!(src_files, got_files, "逐文件相对路径+体积+SHA-256 应全等");
        assert_eq!(src_dirs, got_dirs, "目录集合应全等（空目录保留）");
        // 大文件 mtime 还原（秒级）
        let got_blob_mtime =
            std::fs::metadata(to_extended(&join_name(&got_root, "随机 大文件.bin")))
                .unwrap()
                .modified()
                .unwrap();
        let want = blob_mtime.unwrap();
        // DOS 时间 2 秒粒度，写侧取整方向不定 → ±2s 容差
        assert!(
            got_blob_mtime
                .duration_since(std::time::SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_secs()
                .abs_diff(
                    want.duration_since(std::time::SystemTime::UNIX_EPOCH)
                        .unwrap()
                        .as_secs()
                )
                <= 2,
            "大文件 mtime 应还原（±2s DOS 粒度）：want {want:?} got {got_blob_mtime:?}"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    /// tar.gz 往返高强度（run_zip_targz → extract_targz）：多层树逐文件哈希
    /// 全等 + 目录集合全等 + 条目 mtime 保留（tar 头秒级）
    #[test]
    fn targz_roundtrip_stress_filetree() {
        let dir = tempdir();
        let src = join_name(&dir, "src");
        let mut rel_dirs: Vec<String> = vec!["空目录".to_string()];
        for a in 0..4 {
            let la = format!("层{a}");
            for b in 0..5 {
                rel_dirs.push(format!("{la}/支{b}"));
            }
            rel_dirs.push(la);
        }
        for rd in &rel_dirs {
            std::fs::create_dir_all(to_extended(&join_name(&src, rd))).unwrap();
        }
        let mut want_mtime = None;
        let mut expect = 0u64;
        for (i, rd) in rel_dirs.iter().enumerate() {
            let p = join_name(&src, &format!("{rd}/数据{i}.txt"));
            std::fs::write(to_extended(&p), format!("{i}-内容-中文")).unwrap();
            expect += 1;
            if i == 3 {
                want_mtime = Some(
                    std::fs::metadata(to_extended(&p))
                        .unwrap()
                        .modified()
                        .unwrap(),
                );
            }
        }
        std::fs::write(to_extended(&join_name(&src, "big.bin")), vec![7u8; 8 << 20]).unwrap();
        expect += 1;
        let tgz = join_name(&dir, "tree.tgz");
        let mut p = prog();
        let mut failed = Vec::new();
        crate::fs::textops::run_zip_targz(
            std::slice::from_ref(&src),
            &tgz,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut failed,
        );
        assert!(failed.is_empty(), "targz 压缩应零失败：{failed:?}");
        let dest = join_name(&dir, "out");
        std::fs::create_dir_all(to_extended(&dest)).unwrap();
        let mut p2 = prog();
        let mut skipped = 0u64;
        let out_dir = extract_targz(
            &tgz,
            &dest,
            &AtomicBool::new(false),
            &mut p2,
            &mut em(),
            &mut skipped,
        )
        .unwrap()
        .unwrap();
        assert_eq!(skipped, 0);
        assert_eq!(out_dir, join_name(&dest, "tree"));
        let (src_files, src_dirs) = snap_tree(&src);
        let (got_files, got_dirs) = snap_tree(&join_name(&dest, "tree/src"));
        assert_eq!(src_files.len() as u64, expect);
        assert_eq!(src_files, got_files, "targz 往返逐文件应全等");
        assert_eq!(src_dirs, got_dirs);
        if let Some(want) = want_mtime {
            let got = std::fs::metadata(to_extended(&join_name(
                &join_name(&dest, "tree/src"),
                "层0/支2/数据3.txt",
            )))
            .unwrap()
            .modified()
            .unwrap();
            assert_eq!(
                got.duration_since(std::time::SystemTime::UNIX_EPOCH)
                    .unwrap()
                    .as_secs(),
                want.duration_since(std::time::SystemTime::UNIX_EPOCH)
                    .unwrap()
                    .as_secs(),
                "targz 条目 mtime 应保留（秒级）"
            );
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    /// 7z 格式压缩往返 E2E（依赖内嵌 7z.exe，缺失跳过）：run_zip_7z（LZMA2）
    /// → extract_via_7z 多文件分支，逐文件哈希全等 + 大随机文件往返一致
    #[test]
    fn zip7z_roundtrip_via_exe() {
        let Some(exe) = crate::fs::sevenzip::sevenzip_exe_dev() else {
            eprintln!("skip: 内嵌 7-Zip 未下载（tools/get-7zip.ps1）");
            return;
        };
        let dir = tempdir();
        let src = join_name(&dir, "src");
        std::fs::create_dir_all(to_extended(&join_name(&src, "子目录 一"))).unwrap();
        std::fs::write(to_extended(&join_name(&src, "说明.txt")), "中文内容").unwrap();
        std::fs::write(
            to_extended(&join_name(&src, "子目录 一/数据.bin")),
            vec![9u8; 1 << 20],
        )
        .unwrap();
        // 4MB 随机（LZMA2 对随机数据慢，控制体量）
        let mut s: u64 = 0x0123_4567_89AB_CDEF;
        let mut blob = vec![0u8; 4 << 20];
        for b in blob.iter_mut() {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            *b = s as u8;
        }
        std::fs::write(to_extended(&join_name(&src, "随机.bin")), &blob).unwrap();
        let ar = join_name(&dir, "packed.7z");
        let mut p = prog();
        let mut failed = Vec::new();
        crate::fs::textops::run_zip_7z(
            std::slice::from_ref(&src),
            &ar,
            None,
            false,
            &exe,
            &AtomicBool::new(false),
            &mut p,
            &mut em(),
            &mut failed,
        );
        assert!(failed.is_empty(), "7z 压缩应零失败：{failed:?}");
        let dest = join_name(&dir, "out");
        std::fs::create_dir_all(to_extended(&dest)).unwrap();
        let mut p2 = prog();
        let mut failed2 = Vec::new();
        let mut items = Vec::new();
        run_extract(
            &[ar],
            &dest,
            Some(&exe),
            None,
            &AtomicBool::new(false),
            &mut p2,
            &mut em(),
            &mut failed2,
            &mut items,
        );
        assert!(failed2.is_empty(), "7z 解压应零失败：{failed2:?}");
        assert_eq!(items.len(), 1);
        let (src_files, _) = snap_tree(&src);
        let (got_files, _) = snap_tree(&join_name(&dest, "packed/src"));
        assert_eq!(
            src_files, got_files,
            "7z 往返逐文件应全等（含随机大文件哈希）"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    /// 目录树快照：文件表（相对路径+体积+SHA-256）+ 目录相对路径表
    type TreeSnap = (Vec<(String, u64, [u8; 32])>, Vec<String>);

    /// 目录树快照（相对路径 + 体积 + SHA-256；目录集合独立成表，纯测试工具）
    fn snap_tree(root: &str) -> TreeSnap {
        fn walk(
            dir: &str,
            rel: &str,
            files: &mut Vec<(String, u64, [u8; 32])>,
            dirs: &mut Vec<String>,
        ) {
            let rd = std::fs::read_dir(to_extended(dir)).unwrap();
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                let child_rel = if rel.is_empty() {
                    name.clone()
                } else {
                    format!("{rel}/{name}")
                };
                let child = join_name(dir, &name);
                if e.file_type().unwrap().is_dir() {
                    dirs.push(child_rel.clone());
                    walk(&child, &child_rel, files, dirs);
                } else {
                    let len = e.metadata().unwrap().len();
                    let mut hasher = sha2::Sha256::new();
                    let mut f = std::fs::File::open(to_extended(&child)).unwrap();
                    std::io::copy(&mut f, &mut hasher).unwrap();
                    files.push((child_rel, len, hasher.finalize().into()));
                }
            }
        }
        let mut files = Vec::new();
        let mut dirs = Vec::new();
        walk(root, "", &mut files, &mut dirs);
        files.sort();
        dirs.sort();
        (files, dirs)
    }
}
