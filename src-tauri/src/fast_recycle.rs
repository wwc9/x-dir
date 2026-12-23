//! 回收站快速通道（2026-12-23 §2.20，借鉴 Arke 的思路自行实现，零第三方代码）。
//!
//! 同卷「移入回收站」的本质 = 把项重命名进 `X:\$Recycle.Bin\<SID>\` 并在旁边
//! 写一条 Windows 同格式的 `$I` 记录（还原信息全在记录里，$R 名无所谓）。
//! 外壳引擎（IFileOperation）逐项过 shell 且要访问每个文件（实时杀软逐个
//! 扫描、为进度先枚举全树），万项散文件删除 36s；快速通道整文件夹一次
//! rename 完成、散文件每项一次 rename + 一条记录，绕开全部逐文件开销。
//!
//! 准入（全部满足才走，否则原样回落 64 分片批量引擎——语义与 Explorer 一致）：
//! - Windows、本地固定盘、NTFS
//! - 当前用户 SID 回收站目录已存在（Windows 首次使用回收站时以正确 ACL 创建；
//!   不存在说明该盘回收站从未用过，交回引擎）且非 reparse（防联接劫持落点）
//! - 无 NukeOnDelete / NoRecycleFiles 策略；项大小 ≤ 该卷回收站配额
//!   （注册表 MaxCapacity，缺省按卷总容量 10%；配额满时的「淘汰最旧」
//!   语义本通道不做——宁超配额也不静默永久删旧项，交给引擎路径）
//! - 项自身非 reparse；目录树内无任何 reparse（联接环防穿越；云占位符
//!   改名出同步根会触发下载，都不进本通道）
//! - rename 失败（占用/只读树/名称异常）= 原子未动，逐项回落引擎
//!
//! $I 记录 v2 版式（Windows 10+ 同款，逐字节对齐；还原经 shell 枚举读 $I，
//! trash crate 的 list/restore 双向兼容）：
//!
//! | 偏移 | 长度 | 值 |
//! |---|---|---|
//! | 0 | 8 | 版本 = 2（u64 LE）|
//! | 8 | 8 | 项大小（目录 = 文件字节合计，不含目录条目）（u64 LE）|
//! | 16 | 8 | 删除时间 FILETIME（u64 LE）|
//! | 24 | 4 | 原路径 UTF-16 单元数（含终止符）（u32 LE）|
//! | 28 | .. | 原完整路径（UTF-16，NUL 结尾）|
//!
//! $I/$R 共享同一随机后缀：文件 `$I<rand>.<ext>` + `$R<rand>.<ext>`，
//! 目录不带扩展名。

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FastRecycle {
    /// 已移入回收站（含 $I 记录）
    Done,
    /// 未准入或执行失败（文件未动），调用方回落分片批量引擎
    Skip,
}

pub(crate) fn recycle_item(src: &str) -> FastRecycle {
    #[cfg(windows)]
    {
        win::recycle_item_windows(src)
    }
    #[cfg(not(windows))]
    {
        let _ = src;
        FastRecycle::Skip
    }
}

/// 卷根提取：`E:\a\b` → `E:\`；UNC/无盘符路径 → None（快速通道只接盘符路径）
#[cfg(any(windows, test))]
fn volume_root_of(path: &str) -> Option<String> {
    let b = path.as_bytes();
    if b.len() >= 3 && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/') {
        Some(format!("{}:\\", (b[0] as char).to_ascii_uppercase()))
    } else {
        None
    }
}

#[cfg(test)]
mod pure_tests {
    use super::*;

    #[test]
    fn volume_root_of_cases() {
        assert_eq!(volume_root_of("E:\\a\\b"), Some("E:\\".into()));
        assert_eq!(volume_root_of("E:\\"), Some("E:\\".into()));
        assert_eq!(volume_root_of("e:/x/y"), Some("E:\\".into()));
        assert_eq!(volume_root_of("\\\\srv\\share\\f"), None);
        assert_eq!(volume_root_of("relative\\path"), None);
        assert_eq!(volume_root_of(""), None);
    }

    /// 不存在的路径 = 未准入且零副作用（确定性；非 live）
    #[test]
    fn missing_path_skips() {
        let p = std::env::temp_dir()
            .join(format!("xdir_fr_missing_{}", std::process::id()))
            .to_string_lossy()
            .to_string();
        assert_eq!(recycle_item(&p), FastRecycle::Skip);
    }
}

#[cfg(not(windows))]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_windows_always_skips() {
        assert_eq!(recycle_item("C:\\x\\y.txt"), FastRecycle::Skip);
    }
}

// ─────────────────────────────── Windows 实现 ───────────────────────────────

#[cfg(windows)]
mod win {
    use super::{FastRecycle, volume_root_of};
    use crate::fs::path::{file_name_of, split_ext, to_extended};
    use std::collections::HashMap;
    use std::os::windows::fs::MetadataExt;
    use std::path::Path;
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicU64, Ordering};
    use windows::Win32::Foundation::{ERROR_SUCCESS, HANDLE, HLOCAL, LocalFree, WIN32_ERROR};
    use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows::Win32::Security::{GetTokenInformation, PSID, TOKEN_QUERY, TOKEN_USER, TokenUser};
    use windows::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, GetDiskFreeSpaceExW, GetDriveTypeW,
        GetFileAttributesW, GetVolumeInformationW, GetVolumeNameForVolumeMountPointW,
        INVALID_FILE_ATTRIBUTES, MOVE_FILE_FLAGS, MoveFileExW,
    };
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RegGetValueW,
    };
    use windows::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::core::{PCWSTR, PWSTR};

    /// DRIVE_FIXED（Win32::System::WindowsProgramming，SDK 值 3）：本地固定盘
    const DRIVE_FIXED: u32 = 3;

    const BITBUCKET_VOL_KEY: &str =
        "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume";
    const POLICY_EXPLORER_KEY: &str =
        "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer";
    /// 随机后缀重试上限：8 位字母数字空间 36^8 ≈ 2.8 万亿，8 次全撞即视作异常
    const RAND_TRIES: usize = 8;
    /// 目录树准入走查的深度上限（防异常深树）：超过视作未准入，回落引擎
    const WALK_MAX_DEPTH: u32 = 64;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// PCWSTR 与其背后的缓冲成对存活（裸指针借用临时 Vec 的悬垂陷阱）
    fn pcw(s: &str) -> (Vec<u16>, PCWSTR) {
        let v = wide(s);
        let p = PCWSTR::from_raw(v.as_ptr());
        (v, p)
    }

    // ── 卷信息（进程内缓存：卷属性不变）──

    struct VolInfo {
        fixed: bool,
        ntfs: bool,
        guid: Option<String>,
        total_bytes: u64,
    }

    impl VolInfo {
        fn clone_of(&self) -> Self {
            Self {
                fixed: self.fixed,
                ntfs: self.ntfs,
                guid: self.guid.clone(),
                total_bytes: self.total_bytes,
            }
        }
    }

    fn vol_cache() -> &'static std::sync::Mutex<HashMap<String, VolInfo>> {
        static VOL: OnceLock<std::sync::Mutex<HashMap<String, VolInfo>>> = OnceLock::new();
        VOL.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
    }

    fn volume_info(root: &str) -> Option<VolInfo> {
        if let Ok(m) = vol_cache().lock()
            && let Some(v) = m.get(root)
        {
            return Some(v.clone_of());
        }
        let (root_buf, root_ptr) = pcw(root);
        let (root_buf2, root_ptr2) = pcw(root);
        let _ = (&root_buf, &root_buf2);
        unsafe {
            let fixed = GetDriveTypeW(root_ptr2) == DRIVE_FIXED;
            let mut fs = [0u16; 32];
            let ntfs = GetVolumeInformationW(root_ptr, None, None, None, None, Some(&mut fs))
                .is_ok()
                && String::from_utf16_lossy(&fs)
                    .trim_end_matches('\0')
                    .eq_ignore_ascii_case("NTFS");
            let mut guid_buf = [0u16; 80];
            let guid = GetVolumeNameForVolumeMountPointW(root_ptr, &mut guid_buf)
                .ok()
                .and_then(|_| {
                    let s = String::from_utf16_lossy(&guid_buf);
                    let a = s.find('{')?;
                    let b = s.find('}')?;
                    (b > a).then(|| s[a..=b].to_string())
                });
            let mut total = 0u64;
            let _ = GetDiskFreeSpaceExW(root_ptr, None, Some(&mut total), None);
            let info = VolInfo {
                fixed,
                ntfs,
                guid,
                total_bytes: total,
            };
            if let Ok(mut m) = vol_cache().lock() {
                m.insert(root.to_string(), info.clone_of());
            }
            Some(info)
        }
    }

    fn reg_dword(hkey: HKEY, subkey: &str, value: &str) -> Option<u32> {
        let (sk_buf, sk) = pcw(subkey);
        let (vl_buf, vl) = pcw(value);
        let _ = (&sk_buf, &vl_buf);
        let mut out = 0u32;
        let mut size = 4u32;
        let err = unsafe {
            RegGetValueW(
                hkey,
                sk,
                vl,
                RRF_RT_REG_DWORD,
                None,
                Some(&mut out as *mut u32 as *mut _),
                Some(&mut size),
            )
        };
        (err == WIN32_ERROR(ERROR_SUCCESS.0)).then_some(out)
    }

    /// 组策略/每卷开关阻断：NukeOnDelete（此卷不进回收站）或 NoRecycleFiles
    /// （回收站整体停用）置位 = 引擎路径自行处理（其语义里可能直接永久删）
    fn policy_blocks(vi: &VolInfo) -> bool {
        if reg_dword(HKEY_CURRENT_USER, POLICY_EXPLORER_KEY, "NoRecycleFiles")
            .is_some_and(|v| v != 0)
            || reg_dword(HKEY_LOCAL_MACHINE, POLICY_EXPLORER_KEY, "NoRecycleFiles")
                .is_some_and(|v| v != 0)
        {
            return true;
        }
        if let Some(g) = &vi.guid {
            let key = format!("{BITBUCKET_VOL_KEY}\\{g}");
            if reg_dword(HKEY_CURRENT_USER, &key, "NukeOnDelete").is_some_and(|v| v != 0) {
                return true;
            }
        }
        false
    }

    /// 回收站配额（字节）：注册表 MaxCapacity（MB）优先，缺省按卷总容量 10%
    fn bin_capacity_bytes(vi: &VolInfo) -> u64 {
        if let Some(g) = &vi.guid {
            let key = format!("{BITBUCKET_VOL_KEY}\\{g}");
            if let Some(mb) = reg_dword(HKEY_CURRENT_USER, &key, "MaxCapacity") {
                return u64::from(mb) * 1024 * 1024;
            }
        }
        vi.total_bytes / 10
    }

    // ── 当前用户 SID（进程内恒定）──

    fn sid_string() -> Option<String> {
        static SID: OnceLock<Option<String>> = OnceLock::new();
        SID.get_or_init(|| unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).ok()?;
            // 先探长度再取（两段式 GetTokenInformation）
            let mut len = 0u32;
            let _ = GetTokenInformation(token, TokenUser, None, 0, &mut len);
            if len == 0 {
                return None;
            }
            let mut buf = vec![0u8; len as usize];
            GetTokenInformation(
                token,
                TokenUser,
                Some(buf.as_mut_ptr().cast()),
                len,
                &mut len,
            )
            .ok()?;
            let tu = &*(buf.as_ptr() as *const TOKEN_USER);
            let sid: PSID = tu.User.Sid;
            let mut pwstr = PWSTR::null();
            ConvertSidToStringSidW(sid, &mut pwstr).ok()?;
            let s = pwstr.to_string().ok();
            let _ = LocalFree(Some(HLOCAL(pwstr.as_ptr().cast())));
            s
        })
        .clone()
    }

    // ── 随机后缀（xorshift64，纳秒时钟 + 进程号播种；仅命名字段，非加密用途）──

    fn rand_u64() -> u64 {
        static STATE: AtomicU64 = AtomicU64::new(0);
        let mut x = STATE.load(Ordering::Relaxed);
        if x == 0 {
            x = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(0x9E3779B97F4A7C15)
                ^ u64::from(std::process::id());
            if x == 0 {
                x = 0x9E3779B97F4A7C15;
            }
        }
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        STATE.store(x, Ordering::Relaxed);
        x
    }

    const RAND_CHARS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

    fn rand_suffix() -> String {
        (0..8)
            .map(|_| RAND_CHARS[(rand_u64() % RAND_CHARS.len() as u64) as usize] as char)
            .collect()
    }

    /// $I/$R 对名（同后缀）：文件带原扩展名，目录不带
    fn format_pair(bin: &str, ext: &str, rand: &str) -> (String, String) {
        let (i_tail, r_tail) = if ext.is_empty() {
            (format!("$I{rand}"), format!("$R{rand}"))
        } else {
            (format!("$I{rand}.{ext}"), format!("$R{rand}.{ext}"))
        };
        (format!("{bin}\\{i_tail}"), format!("{bin}\\{r_tail}"))
    }

    fn name_free(p: &str) -> bool {
        let (buf, ptr) = pcw(p);
        let _ = &buf;
        unsafe { GetFileAttributesW(ptr) == INVALID_FILE_ATTRIBUTES }
    }

    /// 探重选名：$I 与 $R 均不存在才可用
    fn pick_pair(bin: &str, ext: &str) -> Option<(String, String)> {
        (0..RAND_TRIES).find_map(|_| {
            let cand = format_pair(bin, ext, &rand_suffix());
            (name_free(&cand.0) && name_free(&cand.1)).then_some(cand)
        })
    }

    // ── 目录树走查：合计文件字节；树内任何 reparse（含文件符号链接）即放弃 ──

    fn tree_size_no_reparse(dir: &Path, depth: u32) -> Option<u64> {
        if depth > WALK_MAX_DEPTH {
            return None;
        }
        let rd = std::fs::read_dir(dir).ok()?;
        let mut sum = 0u64;
        for entry in rd.flatten() {
            let Ok(md) = entry.metadata() else {
                return None;
            };
            if md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
                return None;
            }
            if md.is_dir() {
                sum += tree_size_no_reparse(&entry.path(), depth + 1)?;
            } else {
                sum += md.len();
            }
        }
        Some(sum)
    }

    // ── $I 记录 v2 ──

    fn filetime_now() -> u64 {
        let ft = unsafe { GetSystemTimeAsFileTime() };
        (u64::from(ft.dwHighDateTime) << 32) | u64::from(ft.dwLowDateTime)
    }

    pub(super) fn build_record_v2(size: u64, filetime: u64, display_path: &str) -> Vec<u8> {
        let mut units: Vec<u16> = display_path.encode_utf16().collect();
        units.push(0); // NUL 终止符
        let mut rec = Vec::with_capacity(28 + units.len() * 2);
        rec.extend_from_slice(&2u64.to_le_bytes()); // 版本 2
        rec.extend_from_slice(&size.to_le_bytes());
        rec.extend_from_slice(&filetime.to_le_bytes());
        rec.extend_from_slice(&(units.len() as u32).to_le_bytes());
        for u in units {
            rec.extend_from_slice(&u.to_le_bytes());
        }
        rec
    }

    fn bin_dir_ok(bin: &str) -> bool {
        let (buf, ptr) = pcw(bin);
        let _ = &buf;
        let attrs = unsafe { GetFileAttributesW(ptr) };
        attrs != INVALID_FILE_ATTRIBUTES
            && attrs & FILE_ATTRIBUTE_DIRECTORY.0 != 0
            && attrs & FILE_ATTRIBUTE_REPARSE_POINT.0 == 0
    }

    pub(super) fn recycle_item_windows(src: &str) -> FastRecycle {
        let Some(root) = volume_root_of(src) else {
            return FastRecycle::Skip;
        };
        let Some(vi) = volume_info(&root) else {
            return FastRecycle::Skip;
        };
        if !vi.fixed || !vi.ntfs || policy_blocks(&vi) {
            return FastRecycle::Skip;
        }
        let name = file_name_of(src);
        if name.is_empty() {
            return FastRecycle::Skip; // 盘符根等无名称项
        }
        let Some(sid) = sid_string() else {
            return FastRecycle::Skip;
        };
        let bin = format!("{root}$Recycle.Bin\\{sid}");
        if !bin_dir_ok(&bin) {
            return FastRecycle::Skip;
        }
        let src_ext = to_extended(src);
        let Ok(md) = std::fs::symlink_metadata(&src_ext) else {
            return FastRecycle::Skip;
        };
        let attrs = md.file_attributes();
        if attrs & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
            return FastRecycle::Skip;
        }
        let is_dir = attrs & FILE_ATTRIBUTE_DIRECTORY.0 != 0;
        let size = if is_dir {
            match tree_size_no_reparse(&src_ext, 0) {
                Some(s) => s,
                None => return FastRecycle::Skip, // 走查失败/树内有 reparse → 引擎
            }
        } else {
            md.len()
        };
        if size > bin_capacity_bytes(&vi) {
            return FastRecycle::Skip; // 超配额：引擎路径会问询/淘汰，本通道不承担
        }
        let ext = if is_dir {
            String::new()
        } else {
            split_ext(&name).1.to_string()
        };
        let Some((i_path, r_path)) = pick_pair(&bin, &ext) else {
            return FastRecycle::Skip;
        };
        // rename 进回收站（0 旗标：目标已探空、同卷已核实；跨卷/覆盖一律失败）
        // 失败 = 原子未动（占用/只读树/名称异常），文件安全，回落引擎
        let (src_buf, src_ptr) = pcw(&src_ext.to_string_lossy());
        let (dst_buf, dst_ptr) = pcw(&to_extended(&r_path).to_string_lossy());
        if unsafe { MoveFileExW(src_ptr, dst_ptr, MOVE_FILE_FLAGS(0)) }.is_err() {
            return FastRecycle::Skip;
        }
        // $I 记录：写失败则回滚 rename（项回到原位），回落引擎
        let record = build_record_v2(size, filetime_now(), src);
        if std::fs::write(to_extended(&i_path), &record).is_err() {
            let (back_src, back_src_ptr) = pcw(&to_extended(&r_path).to_string_lossy());
            let (back_dst, back_dst_ptr) = pcw(&src_ext.to_string_lossy());
            let _ = unsafe { MoveFileExW(back_src_ptr, back_dst_ptr, MOVE_FILE_FLAGS(0)) };
            let _ = (&back_src, &back_dst, &src_buf, &dst_buf);
            return FastRecycle::Skip;
        }
        FastRecycle::Done
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn u16_from_pairs(bytes: &[u8]) -> impl Iterator<Item = u16> + '_ {
            bytes
                .as_chunks::<2>()
                .0
                .iter()
                .map(|c| u16::from_le_bytes(*c))
        }

        #[test]
        fn record_layout_matches_windows_v2() {
            let path = "C:\\a\\b.txt";
            let rec = build_record_v2(1234, 0x11_22_33_44_55_66_77_88, path);
            // 28 字节头 + "C:\a\b.txt"(10 单元) + NUL = 28 + 22
            assert_eq!(rec.len(), 28 + 22);
            assert_eq!(&rec[0..8], &2u64.to_le_bytes());
            assert_eq!(&rec[8..16], &1234u64.to_le_bytes());
            assert_eq!(&rec[16..24], &0x11_22_33_44_55_66_77_88u64.to_le_bytes());
            assert_eq!(&rec[24..28], &11u32.to_le_bytes()); // 含终止符
            let units: Vec<u16> = u16_from_pairs(&rec[28..]).collect();
            let s = String::from_utf16(&units).unwrap();
            assert_eq!(s, format!("{path}\0")); // NUL 结尾
        }

        #[test]
        fn record_layout_cjk_and_empty_size() {
            let path = "E:\\资料\\截图.png";
            let rec = build_record_v2(0, 1, path);
            let n_units = path.encode_utf16().count() + 1; // + NUL
            assert_eq!(rec.len(), 28 + n_units * 2);
            assert_eq!(&rec[8..16], &0u64.to_le_bytes());
            let units: Vec<u16> = u16_from_pairs(&rec[28..]).collect();
            assert_eq!(String::from_utf16_lossy(&units), format!("{path}\0"));
        }

        #[test]
        fn pair_names_extension_rules() {
            let (i, r) = format_pair("E:\\$Recycle.Bin\\S-1-5", "txt", "AB12CD34");
            assert_eq!(i, "E:\\$Recycle.Bin\\S-1-5\\$IAB12CD34.txt");
            assert_eq!(r, "E:\\$Recycle.Bin\\S-1-5\\$RAB12CD34.txt");
            // 目录：不带扩展名
            let (i, r) = format_pair("E:\\$Recycle.Bin\\S-1-5", "", "AB12CD34");
            assert_eq!(i, "E:\\$Recycle.Bin\\S-1-5\\$IAB12CD34");
            assert_eq!(r, "E:\\$Recycle.Bin\\S-1-5\\$RAB12CD34");
        }

        #[test]
        fn rand_suffix_shape() {
            let s = rand_suffix();
            assert_eq!(s.len(), 8);
            assert!(s.chars().all(|c| RAND_CHARS.contains(&(c as u8))));
        }

        /// live 测试（需本地固定 NTFS 盘 + 回收站已用过；`cargo test -- --ignored`）：
        /// 建文件夹 + 2 文件 → 快速通道 → 源消失 + shell 能枚举到 → trash 还原成功
        #[test]
        #[ignore = "live：依赖真实回收站（本地固定 NTFS 卷）"]
        fn live_recycle_and_restore() {
            let tmp = std::env::temp_dir().join(format!("xdir_fr_live_{}", std::process::id()));
            std::fs::create_dir_all(&tmp).unwrap();
            let sub = tmp.join("sub");
            std::fs::create_dir_all(&sub).unwrap();
            let fa = tmp.join("a.txt");
            let fb = sub.join("b.txt");
            std::fs::write(&fa, b"alpha").unwrap();
            std::fs::write(&fb, b"beta-beta").unwrap();
            let src = tmp.to_string_lossy().to_string();
            let r = super::super::recycle_item(&src);
            if r != FastRecycle::Done {
                // 卷不满足准入（非常见配置）：live 断言只对标准 NTFS 环境有效
                eprintln!("skip: fast recycle not eligible here ({r:?})");
                let _ = std::fs::remove_dir_all(&tmp);
                return;
            }
            assert!(!tmp.exists(), "源目录应已消失");
            // shell 枚举可见（$I 记录被外壳接受）
            let listed = trash::os_limited::list().expect("shell 枚举回收站");
            let hit = listed.iter().find(|it| {
                it.original_path()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&src)
            });
            assert!(hit.is_some(), "shell 应能看到刚移入的项");
            // 还原（undo 链路同款 API）
            trash::os_limited::restore_all(vec![hit.unwrap().clone()]).expect("还原");
            assert!(
                tmp.exists() && fa.exists() && fb.exists(),
                "还原后应回到原位"
            );
            let _ = std::fs::remove_dir_all(&tmp);
        }

        /// live 性能复测（`cargo test --release fast_recycle -- --ignored --nocapture`）：
        /// 1000 散文件 × 64KiB 快速通道逐项回收，对照 §2.17 分片批量 365.8 项/秒；
        /// 结束后按 $I 记录前缀精确清理本测试写入的回收站对
        #[test]
        #[ignore = "live：依赖真实回收站（本地固定 NTFS 卷）"]
        fn live_bench_loose_files() {
            use std::time::Instant;
            let tmp = std::env::temp_dir().join(format!("xdir_fr_bench_{}", std::process::id()));
            std::fs::create_dir_all(&tmp).unwrap();
            let data = vec![0x11u8; 64 * 1024];
            let n = 1000usize;
            for i in 0..n {
                std::fs::write(tmp.join(format!("n{:04}.dat", i)), &data).unwrap();
            }
            let paths: Vec<String> = (0..n)
                .map(|i| {
                    tmp.join(format!("n{:04}.dat", i))
                        .to_string_lossy()
                        .to_string()
                })
                .collect();
            let t = Instant::now();
            let mut done = 0usize;
            for p in &paths {
                if super::super::recycle_item(p) == FastRecycle::Done {
                    done += 1;
                }
            }
            let ms = t.elapsed().as_secs_f64() * 1000.0;
            println!(
                "快速通道：{done}/{n} 项，{ms:.0} ms，{:.1} 项/秒",
                n as f64 / ms * 1000.0
            );
            assert_eq!(done, n, "全部应走快速通道");
            assert_eq!(
                std::fs::read_dir(&tmp).unwrap().count(),
                0,
                "源目录应已清空"
            );
            // 精确清理：读 SID bin 目录，$I 原路径命中本测试前缀 → 删 $I+$R 对
            if let Some(sid) = sid_string() {
                let bin = format!(
                    "{}$Recycle.Bin\\{sid}",
                    volume_root_of(&tmp.to_string_lossy()).unwrap()
                );
                let prefix = format!("{}", tmp.to_string_lossy());
                for entry in std::fs::read_dir(&bin).unwrap().flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !name.starts_with("$I") {
                        continue;
                    }
                    let Ok(bytes) = std::fs::read(entry.path()) else {
                        continue;
                    };
                    if bytes.len() < 28 {
                        continue;
                    }
                    let plen = u32::from_le_bytes(bytes[24..28].try_into().unwrap()) as usize;
                    let units: Vec<u16> = bytes[28..]
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|c| u16::from_le_bytes(*c))
                        .take(plen.saturating_sub(1))
                        .collect();
                    let orig = String::from_utf16_lossy(&units);
                    if orig.eq_ignore_ascii_case(&prefix)
                        || orig
                            .to_ascii_lowercase()
                            .starts_with(&prefix.to_ascii_lowercase())
                    {
                        let r_path = entry
                            .path()
                            .to_string_lossy()
                            .replacen("$I", "$R", 1)
                            .to_string();
                        let _ = std::fs::remove_file(entry.path());
                        let _ = std::fs::remove_file(r_path);
                    }
                }
            }
            let _ = std::fs::remove_dir_all(&tmp);
        }
    }
}
