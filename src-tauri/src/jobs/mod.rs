//! 长任务协议（§6.7）：全局串行队列 + 逐文件取消 + 100ms 进度节流 + 终态事件。

mod copyfile2;
mod parallel;
pub mod pick;

use serde::Serialize;
use std::collections::HashMap;
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

use crate::fs::entry::path_exists;
use crate::fs::path::{
    file_name_of, is_reparse_dir, is_same_volume, join_name, parent_of, to_extended,
};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FailItem {
    pub path: String,
    pub message: String,
    /// 结构化失败原因（目前仅删除链路归因）：前端据 inUse 弹「解除占用」
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<FailReason>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JobProgress {
    pub job_id: u32,
    pub phase: &'static str,
    pub total_files: u64,
    pub done_files: u64,
    pub total_bytes: u64,
    pub done_bytes: u64,
    pub current_path: String,
    /// 终态附注（2026-11-08 解压链路）：非法条目跳过数等不构成失败但要让人
    /// 知道的信息，随 JobDone.note 带给前端灵动岛回执
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JobDone {
    pub job_id: u32,
    pub ok: bool,
    pub cancelled: bool,
    pub failed: Vec<FailItem>,
    /// 传输类（copy/move）成功项的精确路径对（2026-11-06 撤销精确化）：
    /// from = 源原路径，to = 实际落点（rename 策略下含 "(2)" 后缀）。
    /// 前端据此建撤销记录——复制撤销删 to（skip 策略下绝不误删目标旧文件）、
    /// 移动撤销把 to 移回 from 父目录。native（IFileOperation）分支由系统 UI
    /// 承担冲突、无逐项回报，保持为空 = 前端不入撤销栈（宁可不可撤销不可错撤销）
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<TransferPair>,
    /// 终态附注（解压非法条目跳过数等；前端并入回执展示）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// 传输成功项的路径对（JobDone.items 元素，camelCase 序列化）
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct TransferPair {
    pub from: String,
    pub to: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum JobKind {
    Copy,
    Move,
    /// permanent = false 移入回收站（trash crate）；true 直接永久删除（Shift+Del）
    Delete {
        permanent: bool,
    },
    /// PDF 合并 → output 输出文件
    PdfMerge {
        output: String,
    },
    /// PDF 合并扩展（2026-10-22）：按文件夹分组合并 + 空白页凑偶数；
    /// output 仅在 merge_by_folder=false 时作为统一输出
    PdfMergeEx {
        merge_by_folder: bool,
        auto_blank: bool,
        blank_first: bool,
        output: String,
    },
    /// PDF 拆分（2026-11-10 参数化）：按页数 N / 按书签层级 + 命名规则 +
    /// 子文件夹选项；out_dir = save_to_folder 时为源文件名子文件夹（执行时创建）
    PdfSplit {
        out_dir: String,
        opts: crate::pdf::SplitOpts,
    },
    /// PDF 文字水印（2026-10-22 参数化：占位符/字体/颜色/位置/透明度/页范围）
    PdfWatermark {
        opts: crate::pdf::stamp::WatermarkOpts,
    },
    /// PDF 提取页（spec 选中的页）→ output 新文件
    PdfExtractPages {
        spec: String,
        output: String,
    },
    /// PDF 删除页（spec 指定的页被移除，保留其余）→ output 新文件
    PdfRemovePages {
        spec: String,
        output: String,
    },
    /// PDF 全部页相对旋转（原地保存，degrees 为 90 的倍数）
    PdfRotate {
        degrees: i64,
    },
    /// PDF 轻压缩（对象去重 + 重压缩），旁写 <stem>_压缩.pdf
    PdfCompress,
    /// PDF 插入空白页（2026-11-11：12 种模式 + 指定页码 + 间隔 N），
    /// 旁写 <stem>_插页.pdf
    PdfInsertBlank {
        opts: crate::pdf::BlankOpts,
    },
    /// PDF AES-128 加密（2026-11-11：开箱口令 + 权限口令 + 三权限位），
    /// 旁写 <stem>_加密.pdf
    PdfEncrypt {
        opts: crate::pdf::EncryptOpts,
    },
    /// PDF 解密（带口令加载解密），旁写 <stem>_解密.pdf
    PdfDecrypt {
        password: String,
    },
    /// Office 文档经 COM 转 PDF（PowerShell 派发，旁写 <stem>.pdf）
    OfficeToPdf,
    /// OOXML 隐私属性清理（docProps 重写），旁写 <stem>_清洁.<ext>
    CleanOfficeMeta,
    /// Office 文档导出文本 TXT（复用预览抽取管线，旁写 <stem>.txt）
    OfficeToText,
    /// 文本/表格编码转换（旁写 <stem><后缀>.<ext>）
    ConvertEncoding {
        target: crate::fs::textops::EncTarget,
    },
    /// CSV/TSV 合并（去重复表头）→ output（UTF-8 BOM）
    MergeCsv {
        output: String,
    },
    /// 文本合并（空行分隔）→ output（UTF-8 BOM）
    MergeTexts {
        output: String,
    },
    /// 压缩（zip / 7z / tar.gz，2026-11-08 格式扩展）→ output；
    /// password/encrypt_header 仅 7z（AES-256 + 加密文件名）
    ZipFiles {
        output: String,
        format: crate::fs::textops::CreateFormat,
        password: Option<String>,
        encrypt_header: bool,
    },
    /// Excel 工作簿合并（calamine 读 → rust_xlsxwriter 写 .xlsx；全部源
    /// xlsx/xlsm 且分表保留时走 umya 保真通道）→ output
    MergeXlsx {
        mode: crate::fs::xlsx::XlsxMergeMode,
        output: String,
        opts: crate::fs::xlsx::MergeOpts,
    },
    /// Excel 拆分（按表/按行数/按列值/均分 N 份）：xlsx/xlsm 按表拆走 umya
    /// 保真通道，输出到 <stem>_拆分 子文件夹
    SplitXlsx {
        opts: crate::fs::xlsx_split::SplitOpts,
    },
    /// 解压 zip/7z/rar/tar 系/gz/xz/bz2：每包解到 <dest>/<包名>/ 子目录
    /// （dest 走 enqueue 的 dest 参数）；password = 加密包解压密码（无则 None，
    /// 密码缺失失败以 FailReason::Password 回执驱动前端弹框重试）
    Extract {
        password: Option<String>,
    },
    /// 文件分割（2026-11-09 功能库「工具」组）：每件 part_bytes 字节 →
    /// <基底>.partNNN + <基底>.crc 清单（各件与总体 SHA-256）
    SplitFile {
        part_bytes: u64,
    },
    /// 分割部件合并：选中项反解基底/序号，.crc 验签后流式重组
    CombineParts,
    /// 行尾转换（字节级 0x0D/0x0A 重写不改编码），旁写 <stem>_crlf|_lf.<ext>
    ConvertEol {
        to: crate::fs::filetools::Eol,
    },
    /// 图片压缩（Auto/JPEG/PNG8/无损优化），旁写 <stem>_压缩.<ext>
    ImgCompress {
        opts: crate::img::CompressOpts,
    },
    /// 图片水印（文字/贴图，平铺或角标），旁写 <stem>_水印.<ext>
    ImgWatermark {
        opts: crate::img::WatermarkOpts,
    },
    /// 图片格式转换，旁写 <stem>_转换.<ext>
    ImgConvert {
        opts: crate::img::ConvertOpts,
    },
    /// 图片尺寸调整，旁写 <stem>_缩放.<ext>
    ImgResize {
        opts: crate::img::ResizeOpts,
    },
    /// 宫格拼图：多图 → 单张网格画布 → output
    ImgMontage {
        opts: crate::img::MontageOpts,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Policy {
    Overwrite,
    Skip,
    Rename,
    /// 同窗格粘贴副本（2026-12-27 用户定案「不需要再弹出选择，像 Windows 资源管理器
    /// 一样，默认直接生成一个副本，加序号增量」）：落 `名 - 副本` / `名 - 副本 (2)`，
    /// 副本一词随界面语言。与 Rename（`名 (2)`，跨目录撞名的「保留两者」）分开：
    /// 两者都是不覆盖另起名，但同窗格复制粘贴的资源管理器口径是 `- 副本`
    CopyRename(CopyWord),
}

/// `- 副本` 一词的界面语言（跟随应用界面语言，与系统资源管理器同款取词）
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum CopyWord {
    Zh,
    En,
}

impl CopyWord {
    fn as_str(self) -> &'static str {
        match self {
            CopyWord::Zh => "副本",
            CopyWord::En => "Copy",
        }
    }
}

impl Policy {
    pub fn parse(s: &str) -> Self {
        match s {
            "overwrite" => Policy::Overwrite,
            "rename" => Policy::Rename,
            "copyRename" => Policy::CopyRename(CopyWord::Zh),
            "copyRename:en" => Policy::CopyRename(CopyWord::En),
            _ => Policy::Skip,
        }
    }
}

pub(crate) struct EmitterState {
    pub(crate) app: AppHandle,
    last: Instant,
}

impl EmitterState {
    fn new(app: AppHandle) -> Self {
        Self {
            app,
            last: Instant::now() - Duration::from_millis(100),
        }
    }
    pub(crate) fn progress(&mut self, p: &JobProgress) {
        if self.last.elapsed() >= Duration::from_millis(100) {
            self.last = Instant::now();
            let _ = self.app.emit("job-progress", p);
        }
    }
}

/// 文件工具 run_*（fs::filetools）的进度上报口径：任务引擎实现 = 节流真事件，
/// 单测实现 = NullSink 静默（2026-11-09）
impl crate::fs::filetools::ProgressSink for EmitterState {
    fn progress(&mut self, p: &JobProgress) {
        EmitterState::progress(self, p);
    }
}

thread_local! {
    /// 本任务线程的暂停旗标（enqueue 时装配，仅 Copy/Move 响应暂停——
    /// 借线程本地免掉把参数穿透 run_transfer → copy_or_move_path → copy_dir 三层）
    static JOB_PAUSED: std::cell::RefCell<Option<Arc<AtomicBool>>> =
        const { std::cell::RefCell::new(None) };
}

/// 取本任务线程的暂停旗标副本（CopyFile2 回调需要显式旗标；并行工作线程
/// 改传自己的 Arc，线程本地在其上为空不影响）
pub(crate) fn job_pause_flag() -> Option<Arc<AtomicBool>> {
    JOB_PAUSED.with(|p| p.borrow().as_ref().map(Arc::clone))
}

/// 暂停则阻塞等待至恢复/取消；进暂停发一次 paused 进度，恢复切回 running
fn maybe_wait_paused(prog: &mut JobProgress, em: &mut EmitterState) {
    let paused = JOB_PAUSED.with(|p| p.borrow().is_some());
    if !paused {
        return;
    }
    let is_paused = || {
        JOB_PAUSED.with(|p| {
            p.borrow()
                .as_ref()
                .is_some_and(|f| f.load(Ordering::SeqCst))
        })
    };
    if !is_paused() {
        return;
    }
    prog.phase = "paused";
    em.progress(prog);
    while is_paused() {
        if is_cancelled_static() {
            break;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    prog.phase = "running";
    em.progress(prog);
}

// 线程级取消旗标镜像：等待暂停期间检查取消（与 JOB_PAUSED 同批装配）
thread_local! {
    static JOB_CANCEL: std::cell::RefCell<Option<Arc<AtomicBool>>> =
        const { std::cell::RefCell::new(None) };
}
fn is_cancelled_static() -> bool {
    JOB_CANCEL.with(|c| {
        c.borrow()
            .as_ref()
            .is_some_and(|f| f.load(Ordering::SeqCst))
    })
}

pub struct JobManager {
    next_id: AtomicU32,
    cancels: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
    pauses: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
    /// 全局串行：持有该锁的任务才执行，其余排队（§6.7）
    slot: Arc<Mutex<()>>,
}

impl JobManager {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU32::new(1),
            cancels: Arc::new(Mutex::new(HashMap::new())),
            pauses: Arc::new(Mutex::new(HashMap::new())),
            slot: Arc::new(Mutex::new(())),
        }
    }

    /// 暂停任务（仅 Copy/Move 生效：传输可中途停，批处理类瞬态任务不支持）
    pub fn pause(&self, job_id: u32) {
        if let Some(f) = self
            .pauses
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&job_id)
        {
            f.store(true, Ordering::SeqCst);
        }
    }

    /// 恢复已暂停的任务
    pub fn resume(&self, job_id: u32) {
        if let Some(f) = self
            .pauses
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&job_id)
        {
            f.store(false, Ordering::SeqCst);
        }
    }

    #[allow(clippy::too_many_arguments)] // 任务上下文贯穿（native/overwrite_trash/取消/进度/回执）
    pub fn enqueue(
        &self,
        kind: JobKind,
        sources: Vec<String>,
        dest: Option<String>,
        policy: Policy,
        native: bool,
        overwrite_trash: bool,
        app: AppHandle,
    ) -> u32 {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let cancel = Arc::new(AtomicBool::new(false));
        self.cancels
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(id, cancel.clone());
        let paused = Arc::new(AtomicBool::new(false));
        self.pauses
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(id, paused.clone());
        let slot = self.slot.clone();
        let cancels = Arc::clone(&self.cancels);
        let pauses = Arc::clone(&self.pauses);
        let app_h = app.clone();
        let cancels_h = Arc::clone(&cancels);
        let pauses_h = Arc::clone(&pauses);
        std::thread::spawn(move || {
            // panic 兜底（2026-11-01）：任务体任何 panic（含 dest.expect）原会让
            // job-done 永不发出——任务卡永久滞留、cancels/pauses 表项泄漏；
            // catch_unwind 后补发失败回执收场（panic 详情已由全局 hook 落日志）
            let body = std::panic::AssertUnwindSafe(move || {
                // 排队态先行上报：等全局串行槽期间，前端任务卡显示「排队中」
                let _ = app.emit(
                    "job-progress",
                    &JobProgress {
                        job_id: id,
                        phase: "queued",
                        total_files: 0,
                        done_files: 0,
                        total_bytes: 0,
                        done_bytes: 0,
                        current_path: String::new(),
                        note: None,
                    },
                );
                // 排队等待可取消（2026-10-22 修复）：此前直接 slot.lock() 阻塞——
                // 全局槽被长任务/暂停任务占用时，排队中的任务连取消旗标都读不到
                //（要等拿到槽才开始读），任务卡永远停在「排队中」且取消无效。
                // 改为 80ms 轮询：排队期间取消 = 直接以 job-done(cancelled) 收尾
                //（无 dirty_dirs，缓存无需失效），前端移除任务卡
                let _guard = loop {
                    if cancel.load(Ordering::SeqCst) {
                        let _ = app.emit(
                            "job-done",
                            &JobDone {
                                job_id: id,
                                ok: true,
                                cancelled: true,
                                failed: vec![],
                                items: vec![],
                                note: None,
                            },
                        );
                        cancels
                            .lock()
                            .unwrap_or_else(|p| p.into_inner())
                            .remove(&id);
                        pauses.lock().unwrap_or_else(|p| p.into_inner()).remove(&id);
                        return;
                    }
                    match try_lock_recover(&slot) {
                        Some(g) => break g,
                        None => std::thread::sleep(std::time::Duration::from_millis(80)),
                    }
                };
                // 暂停旗标装配进线程本地（仅 Copy/Move；批处理类瞬态任务不响应暂停）
                if matches!(kind, JobKind::Copy | JobKind::Move) {
                    JOB_PAUSED.with(|p| *p.borrow_mut() = Some(Arc::clone(&paused)));
                    JOB_CANCEL.with(|c| *c.borrow_mut() = Some(Arc::clone(&cancel)));
                }
                let mut em = EmitterState::new(app.clone());
                let mut prog = JobProgress {
                    job_id: id,
                    phase: "running",
                    total_files: 0,
                    done_files: 0,
                    total_bytes: 0,
                    done_bytes: 0,
                    current_path: String::new(),
                    note: None,
                };
                let mut failed: Vec<FailItem> = Vec::new();
                // 传输类成功项路径对（JobDone.items；见 struct 注释）
                let mut items: Vec<TransferPair> = Vec::new();
                let mut dirty_dirs: Vec<String> = Vec::new();
                match &kind {
                    JobKind::Delete { permanent } => {
                        for p in &sources {
                            if let Some(par) = parent_of(p) {
                                dirty_dirs.push(par);
                            }
                            // 被删项自身的快照一并失效：只失效父目录时，同名
                            // 删除→重建后进入新目录会命中删除前的陈旧快照
                            //（2026-11-17 用户实测：重建目录显示为空/旧内容）
                            dirty_dirs.push(p.clone());
                        }
                        run_delete(
                            &sources,
                            *permanent,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::Copy | JobKind::Move => {
                        let dest = dest.expect("copy/move require dest");
                        dirty_dirs.push(dest.clone());
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        // V2 原生引擎：进度/冲突由系统 UI 承担；失败回退内置引擎（§3.2/§9）。
                        // Perform 有"部分完成"语义：报错但源已全部消失 = 实际已完成，
                        // 只把仍存在的源交给回退，避免对已移走的源二次搬移报假失败。
                        let mut todo: Vec<String> = sources.to_vec();
                        let mut native_done = false;
                        if native {
                            match crate::native_ops::transfer(
                                matches!(kind, JobKind::Move),
                                &sources,
                                &dest,
                            ) {
                                Ok(crate::native_ops::NativeOutcome::Done) => native_done = true,
                                Ok(crate::native_ops::NativeOutcome::Aborted) => {
                                    // 用户在系统对话框点了取消：按取消收尾。
                                    // 回退内置引擎会把用户刚拒绝的传输原样做完；
                                    // 置取消旗标让 job-done 带 cancelled=true
                                    cancel.store(true, Ordering::SeqCst);
                                }
                                Err(_) => {
                                    todo.retain(|s| path_exists(s));
                                    native_done = todo.is_empty();
                                }
                            }
                        }
                        if native_done {
                            prog.total_files = sources.len() as u64;
                            prog.done_files = prog.total_files;
                            em.progress(&prog);
                        } else {
                            run_transfer(
                                matches!(kind, JobKind::Move),
                                &todo,
                                &dest,
                                policy,
                                overwrite_trash,
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                                &mut items,
                            );
                        }
                    }
                    JobKind::PdfMerge { output } => {
                        if let Some(par) = parent_of(output) {
                            dirty_dirs.push(par);
                        }
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::pdf::run_merge(
                            &sources,
                            output,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::PdfMergeEx {
                        merge_by_folder,
                        auto_blank,
                        blank_first,
                        output,
                    } => {
                        // 分组模式的输出写在各组目录（= 选中文件夹自身）内
                        if let Some(par) = parent_of(output) {
                            dirty_dirs.push(par);
                        }
                        for s in &sources {
                            if std::path::Path::new(s).is_dir() {
                                dirty_dirs.push(s.clone());
                            }
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        let opts = crate::pdf::MergeExOpts {
                            merge_by_folder: *merge_by_folder,
                            auto_blank: *auto_blank,
                            blank_first: *blank_first,
                            fallback_output: output.as_str(),
                        };
                        crate::pdf::run_merge_ex(
                            &sources,
                            &opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::PdfSplit { out_dir, opts } => {
                        // 脏目录 = 输出目录及其父（子文件夹模式执行时才创建）
                        if let Some(par) = parent_of(out_dir) {
                            dirty_dirs.push(par);
                        }
                        if opts.save_to_folder {
                            dirty_dirs.push(out_dir.clone());
                        }
                        if let Some(first) = sources.first() {
                            crate::pdf::run_split(
                                first,
                                out_dir,
                                opts,
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                            );
                        }
                    }
                    JobKind::PdfWatermark { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::pdf::run_watermark(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::PdfExtractPages { spec, output }
                    | JobKind::PdfRemovePages { spec, output } => {
                        if let Some(par) = parent_of(output) {
                            dirty_dirs.push(par);
                        }
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        let invert = matches!(kind, JobKind::PdfRemovePages { .. });
                        if let Some(first) = sources.first() {
                            crate::pdf::run_page_select(
                                first,
                                spec,
                                output,
                                invert,
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                            );
                        }
                    }
                    JobKind::PdfRotate { degrees } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        if let Some(first) = sources.first() {
                            crate::pdf::run_rotate(
                                first,
                                *degrees,
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                            );
                        }
                    }
                    JobKind::PdfCompress => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::pdf::run_compress(
                            &sources,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::PdfInsertBlank { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::pdf::run_insert_blank(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::PdfEncrypt { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::pdf::run_encrypt(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::PdfDecrypt { password } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::pdf::run_decrypt(
                            &sources,
                            password,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::OfficeToPdf | JobKind::CleanOfficeMeta | JobKind::OfficeToText => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        match &kind {
                            JobKind::OfficeToPdf => crate::office::run_office_to_pdf(
                                &sources,
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                            ),
                            JobKind::CleanOfficeMeta => crate::office::run_clean_meta(
                                &sources,
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                            ),
                            _ => crate::office::run_extract_text(
                                &sources,
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                            ),
                        }
                    }
                    JobKind::ConvertEncoding { target } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::fs::textops::run_convert_encoding(
                            &sources,
                            *target,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::MergeCsv { output } | JobKind::MergeTexts { output } => {
                        if let Some(par) = parent_of(output) {
                            dirty_dirs.push(par);
                        }
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        let plain = matches!(kind, JobKind::MergeTexts { .. });
                        crate::fs::textops::merge_documents(
                            &sources,
                            output,
                            plain,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::ZipFiles {
                        output,
                        format,
                        password,
                        encrypt_header,
                    } => {
                        if let Some(par) = parent_of(output) {
                            dirty_dirs.push(par);
                        }
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        let sz = crate::fs::sevenzip::sevenzip_exe(&app).ok();
                        crate::fs::textops::run_create(
                            &sources,
                            output,
                            format,
                            password.as_deref(),
                            *encrypt_header,
                            sz.as_deref(),
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                        // 压缩产物路径回传（JobDone.items → 前端完成后窗格定位
                        // 输出包，2026-12-16）：仅零失败回传——7z 失败路径输出
                        // 已删、zip 部分归档交由失败回执交代；取消无产物不回传
                        if failed.is_empty() && !cancel.load(Ordering::SeqCst) {
                            items.push(TransferPair {
                                from: sources.first().cloned().unwrap_or_default(),
                                to: output.clone(),
                            });
                        }
                    }
                    JobKind::MergeXlsx { mode, output, opts } => {
                        if let Some(par) = parent_of(output) {
                            dirty_dirs.push(par);
                        }
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::fs::xlsx::merge_xlsx(
                            &sources,
                            output,
                            *mode,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::SplitXlsx { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par.clone());
                                if opts.sub_folder {
                                    let stem = crate::fs::path::file_name_of(s);
                                    let stem = match stem.rfind('.') {
                                        Some(i) if i > 0 => stem[..i].to_string(),
                                        _ => stem,
                                    };
                                    dirty_dirs.push(crate::fs::path::join_name(
                                        &par,
                                        &format!("{stem}_拆分"),
                                    ));
                                }
                            }
                        }
                        crate::fs::xlsx_split::split_xlsx(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::Extract { password } => {
                        if let Some(dest) = &dest {
                            dirty_dirs.push(dest.clone());
                            for s in &sources {
                                if let Some(par) = parent_of(s) {
                                    dirty_dirs.push(par);
                                }
                            }
                            // 内嵌 7-Zip 路径解析一次（rar/xz/bz2 路由需要；
                            // 未下载 = 对应包报「未就绪」人话，其余引擎不受影响）
                            let sz = crate::fs::sevenzip::sevenzip_exe(&app).ok();
                            crate::fs::archive::run_extract(
                                &sources,
                                dest,
                                sz.as_deref(),
                                password.as_deref(),
                                &cancel,
                                &mut prog,
                                &mut em,
                                &mut failed,
                                &mut items,
                            );
                        }
                    }
                    JobKind::ImgCompress { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::img::run_compress(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::ImgWatermark { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::img::run_watermark(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::ImgConvert { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::img::run_convert(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::ImgResize { opts } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::img::run_resize(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::ImgMontage { opts } => {
                        if let Some(first) = sources.first()
                            && let Some(par) = parent_of(first)
                        {
                            dirty_dirs.push(par);
                        }
                        if let Some(par) = parent_of(&opts.output) {
                            dirty_dirs.push(par);
                        }
                        crate::img::run_montage(
                            &sources,
                            opts,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::SplitFile { part_bytes } => {
                        if let Some(first) = sources.first()
                            && let Some(par) = parent_of(first)
                        {
                            dirty_dirs.push(par);
                        }
                        crate::fs::filetools::run_split_file(
                            &sources[0],
                            *part_bytes,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::CombineParts => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::fs::filetools::run_combine_parts(
                            &sources,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                    JobKind::ConvertEol { to } => {
                        for s in &sources {
                            if let Some(par) = parent_of(s) {
                                dirty_dirs.push(par);
                            }
                        }
                        crate::fs::filetools::run_convert_eol(
                            &sources,
                            *to,
                            &cancel,
                            &mut prog,
                            &mut em,
                            &mut failed,
                        );
                    }
                }
                let cancelled = cancel.load(Ordering::SeqCst);
                let _ = app.emit(
                    "job-done",
                    &JobDone {
                        job_id: id,
                        ok: failed.is_empty(),
                        cancelled,
                        failed,
                        items,
                        note: prog.note.take(),
                    },
                );
                // 后端快照同步失效，前端收到 job-done 后重拉当前页（§6.7）
                let state = app.state::<crate::AppState>();
                let mut cache = state.cache.lock().unwrap_or_else(|p| p.into_inner());
                for d in dirty_dirs {
                    cache.invalidate(d.trim_end_matches('\\'));
                }
                drop(cache);
                cancels
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&id);
                pauses.lock().unwrap_or_else(|p| p.into_inner()).remove(&id);
            });
            if std::panic::catch_unwind(body).is_err() {
                let _ = app_h.emit(
                    "job-done",
                    &JobDone {
                        job_id: id,
                        ok: false,
                        cancelled: false,
                        failed: vec![FailItem {
                            path: String::new(),
                            message: "任务内部错误（panic，详见日志）".into(),
                            reason: None,
                        }],
                        items: vec![],
                        note: None,
                    },
                );
                cancels_h
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&id);
                pauses_h
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&id);
            }
        });
        id
    }

    pub fn cancel(&self, job_id: u32) {
        if let Some(flag) = self
            .cancels
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&job_id)
        {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

pub(crate) fn is_cancelled(cancel: &AtomicBool) -> bool {
    cancel.load(Ordering::SeqCst)
}

/// try_lock + 毒锁恢复：任务体 panic 展开时 drop 掉持有的槽守卫会把 std
/// Mutex 置毒，出队循环若把 Poisoned 与「槽被占用」同等对待（WouldBlock
/// 重试），之后所有任务永久卡在排队轮询——全局串行队列整体瘫痪。此处
/// 主动解一次毒接续执行（任务 panic 本身已有 catch_unwind 兜底收场）
fn try_lock_recover<T>(m: &Mutex<T>) -> Option<std::sync::MutexGuard<'_, T>> {
    match m.try_lock() {
        Ok(g) => Some(g),
        Err(std::sync::TryLockError::Poisoned(p)) => Some(p.into_inner()),
        Err(std::sync::TryLockError::WouldBlock) => None,
    }
}

/// 共享冲突（拖放事务/缩略图缓存等短暂占用源句柄）：可用短重试消解
fn is_sharing_violation(e: &io::Error) -> bool {
    // 32 = ERROR_SHARING_VIOLATION, 33 = ERROR_LOCK_VIOLATION
    matches!(e.raw_os_error(), Some(32) | Some(33))
}

/// 对可能撞上共享冲突的删除/改名做短重试（累计 <1.1s）；
/// 权限不足等永久错误立即返回，不拖慢真实失败的上报
fn with_sharing_retry<T>(mut f: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    const DELAYS_MS: [u64; 4] = [40, 120, 300, 600];
    let mut attempt = 0;
    loop {
        match f() {
            Ok(v) => return Ok(v),
            Err(e) if attempt < DELAYS_MS.len() && is_sharing_violation(&e) => {
                std::thread::sleep(Duration::from_millis(DELAYS_MS[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

fn push_fail(failed: &mut Vec<FailItem>, path: &str, e: &io::Error) {
    failed.push(FailItem {
        path: path.to_string(),
        message: e.to_string(),
        reason: None,
    });
}

// reparse 判定本体在 fs::path::is_reparse_dir（共享工具）：复制引擎不深入——
// 联接可指回祖先目录形成环，递归复制/统计会组合爆炸；处置 = 记为跳过
// 失败项，move 因此不会删源，用户能感知有内容未搬。

/// 目标带只读属性时清除（rename 覆盖前的重试；Explorer 同款行为）。
/// 返回 true = 已清除（值得重试），false = 原本无只读位或清除失败。
/// Windows 专属语义（readonly 位）；Unix 无对应概念，恒 false
#[cfg(windows)]
#[allow(clippy::permissions_set_readonly_false)] // Windows readonly 位语义，非 Unix 权限位
fn clear_readonly_if_set(path: &str) -> bool {
    let p = to_extended(path);
    let Ok(md) = std::fs::metadata(&p) else {
        return false;
    };
    let mut perm = md.permissions();
    if !perm.readonly() {
        return false;
    }
    perm.set_readonly(false);
    std::fs::set_permissions(&p, perm).is_ok()
}

#[cfg(not(windows))]
fn clear_readonly_if_set(_path: &str) -> bool {
    false
}

/// 预统计文件数与字节（复制进度需要总量；目录算 0 字节）；联接目录不深入。
/// 2026-12-16 大批量修复：旧路径每条目 `symlink_metadata(entry.path())` 加
/// is_reparse_dir 内再 stat 一次 = 每条目 2 次独立句柄级 IO（10 万文件树 =
/// 20 万次），改为 DirEntry::metadata（Windows 复用 FindData 零额外系统调用）
/// 与 reparse 位直接读自属性，语义逐位一致（std is_dir 对 reparse 的 symlink
/// 口径、原始属性判定全保留）
pub(crate) fn walk_stats(path: &str, files: &mut u64, bytes: &mut u64) {
    let md = match std::fs::symlink_metadata(to_extended(path)) {
        Ok(m) => m,
        Err(_) => return,
    };
    walk_stats_with(Path::new(&to_extended(path)), &md, files, bytes);
}

/// 带已取元数据的递归体（调用方持 metadata，避免入口再 stat）
fn walk_stats_with(p: &Path, md: &std::fs::Metadata, files: &mut u64, bytes: &mut u64) {
    if md.is_dir() && !md_is_reparse_dir(md) {
        if let Ok(rd) = std::fs::read_dir(p) {
            for entry in rd.flatten() {
                // Windows 下零额外系统调用（FindData 直出）；失败跳过不中断
                let Ok(emd) = entry.metadata() else { continue };
                walk_stats_with(&entry.path(), &emd, files, bytes);
            }
        }
        return;
    }
    if !md.is_dir() {
        *files += 1;
        *bytes += md.len();
    }
}

/// is_reparse_dir 的元数据入参变体（遍历热路径复用已取 metadata，免二次 stat）：
/// reparse 位 + 目录位原始属性判定（语义与 fs::path::is_reparse_dir 逐位一致）
fn md_is_reparse_dir(md: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
        let a = md.file_attributes();
        a & FILE_ATTRIBUTE_REPARSE_POINT != 0 && a & FILE_ATTRIBUTE_DIRECTORY != 0
    }
    #[cfg(not(windows))]
    {
        md.file_type().is_symlink()
    }
}

/// 单项删除：permanent = false 移入回收站（trash），true 直接移除（文件/目录）。
/// Err 携带结构化原因（FailReason）：前端据 InUse 弹「解除占用」跟进
fn delete_one(p: &str, permanent: bool) -> Result<(), DeleteFailure> {
    let extended = to_extended(p);
    let ext = Path::new(&extended);
    if permanent {
        // Windows 删除只读项必须先清 FILE_ATTRIBUTE_READONLY（Explorer 同款）：
        // remove_file 对只读文件必报 ACCESS_DENIED；remove_dir_all 遇只读子项
        // 会先删掉其余内容再报错（部分删除 + 失败，2026-11-01 审查修复）
        clear_readonly_tree(ext);
        let r = if ext.is_dir() {
            std::fs::remove_dir_all(ext)
        } else {
            std::fs::remove_file(ext)
        };
        r.map_err(|e| explain_permanent_failure(p, e))
    } else {
        trash::delete(ext).map_err(|e| explain_trash_failure(p, &e))
    }
}

// ---- 删除失败的友好归因 -------------------------------------------------
// trash 的 Windows 实现（IFileOperation）对占用/权限类失败只回
// Unknown { "Some operations were aborted" }，Display 即英文调试串，
// 用户无从下手（2026-11-01 复现锁定）。归因两步走：先看 trash 变体的
// 确定性错误；再用 DELETE 权限探测还原真实原因——探测 = 以删除权限
// 开句柄，系统拒绝时 Win32 码即真实堵点（32/33 占用、5 拒绝访问、2/3 已消失）。

/// 删除失败：用户可读消息 + 结构化原因（None = 未归因出）
#[derive(Clone, Debug)]
pub struct DeleteFailure {
    pub message: String,
    pub reason: Option<FailReason>,
}

impl DeleteFailure {
    fn new(message: impl Into<String>, reason: Option<FailReason>) -> Self {
        Self {
            message: message.into(),
            reason,
        }
    }
}

/// 删除失败的结构化原因（serde camelCase：inUse/accessDenied/missing）
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FailReason {
    /// 正被其他进程占用（前端弹「解除占用」）
    InUse,
    /// 无权限
    AccessDenied,
    /// 已被移动/删除
    Missing,
    /// 解压/压缩需要密码（前端弹密码框带 -p 重试，2026-11-08）
    Password,
}

/// trash 变体自带明确语义的错误（跨平台）
fn explain_trash_variant(e: &trash::Error) -> Option<DeleteFailure> {
    match e {
        trash::Error::TargetedRoot => Some(DeleteFailure::new("不能删除驱动器根目录", None)),
        trash::Error::CouldNotAccess { .. } => Some(DeleteFailure::new(
            "无法访问该项（可能已被移动或删除，或无权限）",
            None,
        )),
        trash::Error::CanonicalizePath { .. } => Some(DeleteFailure::new(
            "路径无法解析（可能包含非法字符或已不存在）",
            None,
        )),
        _ => None,
    }
}

/// Win32 码 → 删除失败原因（DELETE 探测与永久删除的 io 错误共用）。
/// 文案不带主语（「该项」等）：顶层失败时 toast 前缀已带文件名，树内失败时
/// 由 explain_* 包装「文件夹内的「子项」」前缀
#[cfg(windows)]
fn explain_win32_code(code: u32) -> Option<(&'static str, FailReason)> {
    match code {
        32 | 33 => Some((
            "正被其他程序占用（例如已在 Word/WPS 中打开），请关闭后重试",
            FailReason::InUse,
        )),
        5 => Some((
            "需要管理员权限才能删除（拒绝访问），请以管理员身份重试或修改该项的安全权限",
            FailReason::AccessDenied,
        )),
        2 | 3 => Some(("已被移动或删除，请刷新列表", FailReason::Missing)),
        _ => None,
    }
}

/// 以 DELETE 权限开句柄探测（只读探测，不改文件）。文件/目录通用（目录需
/// FILE_FLAG_BACKUP_SEMANTICS）；返回 None = 句柄能开（系统允许删，堵点不在此项），
/// Some(code) = 被拒绝的 Win32 错误码
#[cfg(windows)]
fn probe_delete_open(raw_path: &str) -> Option<u32> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, DELETE, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows::core::PCWSTR;
    let extended = to_extended(raw_path);
    let wide: Vec<u16> = extended.as_os_str().encode_wide().chain(Some(0)).collect();
    let handle = unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            DELETE.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
    };
    match handle {
        Ok(h) => {
            unsafe {
                let _ = CloseHandle(h);
            }
            None // 句柄能开 = 系统允许删，失败另有原因
        }
        Err(e) => {
            // CreateFileW 的错误 HRESULT 形如 0x8007XXXX（FACILITY_WIN32），
            // 低 16 位即真实 Win32 错误码
            Some((e.code().0 as u32) & 0xFFFF)
        }
    }
}

/// 以 DELETE 权限开句柄探测删除失败的真实原因；返回 None = 探测不出，
/// 交由调用方回退原始错误
#[cfg(windows)]
fn probe_delete_reason(raw_path: &str) -> Option<(&'static str, FailReason)> {
    explain_win32_code(probe_delete_open(raw_path)?)
}

/// 树内归因探测预算：失败回执路径上最多探测这么多个条目，
/// 防超大树（数十万文件）把归因拖成秒级；超出即放弃深探测回退原始错误
#[cfg(windows)]
const DENIAL_PROBE_BUDGET: usize = 500;

/// 顶层 DELETE 探测通过但整树删除仍失败时：逐项 DELETE 探测，定位第一个
/// 被拒的子项。返回 (子项相对路径, 用户可读原因, 结构化原因)；全树都能删 =
/// None（堵点不在 ACL/占用层，调用方回退原始错误）。深度优先 + 预算上限，
/// 跳过 reparse 目录（联接内容不属本树且会引出环）
///（2026-11-17：IFileOperation 对嵌套拒绝只回无语义 aborted，此前用户看到
/// 的是英文调试串；深探测把堵点定位到具体子项并以人话回执）
#[cfg(windows)]
fn probe_tree_denial(root: &str) -> Option<(String, &'static str, FailReason)> {
    fn walk(dir_display: &str, budget: &mut usize) -> Option<(String, &'static str, FailReason)> {
        let rd = std::fs::read_dir(to_extended(dir_display)).ok()?;
        for entry in rd.flatten() {
            if *budget == 0 {
                return None;
            }
            *budget -= 1;
            let name = entry.file_name().to_string_lossy().into_owned();
            let child = join_name(dir_display, &name);
            if let Some(code) = probe_delete_open(&child) {
                return explain_win32_code(code).map(|(m, r)| (child, m, r));
            }
            // 目录（联接除外）递归深入；file_name_of 供相对化
            let child_is_dir =
                entry.file_type().map(|t| t.is_dir()).unwrap_or(false) && !is_reparse_dir(&child);
            if child_is_dir && let Some(hit) = walk(&child, budget) {
                return Some(hit);
            }
        }
        None
    }
    let mut budget = DENIAL_PROBE_BUDGET;
    let hit = walk(root, &mut budget)?;
    // 相对根目录的显示路径（"sub\deeper\f.txt"），比绝对路径短且指向明确
    let rel = hit
        .0
        .strip_prefix(root)
        .map(|s| s.trim_start_matches('\\'))
        .unwrap_or(&hit.0)
        .to_string();
    Some((rel, hit.1, hit.2))
}

/// 移入回收站失败 → 用户可读原因：变体语义 → 顶层 DELETE 探测 → 树内深探测
/// → 原始错误兜底。顶层探测通过（句柄能开）而整树删除仍失败 = 堵点在树内
/// 子项（IFileOperation 只回无语义 aborted），深探测定位具体子项归因
fn explain_trash_failure(raw_path: &str, e: &trash::Error) -> DeleteFailure {
    if let Some(d) = explain_trash_variant(e) {
        return d;
    }
    #[cfg(windows)]
    {
        if let Some((msg, reason)) = probe_delete_reason(raw_path) {
            return DeleteFailure::new(msg, Some(reason));
        }
        if Path::new(&to_extended(raw_path)).is_dir()
            && let Some((rel, msg, reason)) = probe_tree_denial(raw_path)
        {
            return DeleteFailure::new(format!("文件夹内的「{rel}」{msg}"), Some(reason));
        }
    }
    DeleteFailure::new(format!("无法移入回收站：{e}"), None)
}

/// 永久删除失败 → 同源归因（io 错误自带 Win32 码，无需再探顶层）；
/// 目录且为权限/占用类失败时深探测定位具体被堵的子项——remove_dir_all
/// 只回错误码，用户无从知道是树内哪一项不让删（2026-11-17）
fn explain_permanent_failure(raw_path: &str, e: io::Error) -> DeleteFailure {
    #[cfg(windows)]
    {
        if let Some((msg, reason)) = e.raw_os_error().and_then(|c| explain_win32_code(c as u32)) {
            let code = e.raw_os_error().unwrap_or(0) as u32;
            if matches!(code, 5 | 32 | 33)
                && Path::new(&to_extended(raw_path)).is_dir()
                && let Some((rel, nested_msg, nested_reason)) = probe_tree_denial(raw_path)
            {
                return DeleteFailure::new(
                    format!("文件夹内的「{rel}」{nested_msg}"),
                    Some(nested_reason),
                );
            }
            return DeleteFailure::new(msg, Some(reason));
        }
    }
    DeleteFailure::new(format!("无法删除：{e}"), None)
}

/// best-effort 清除树内全部只读属性（删除/覆盖前）。跳过 reparse 目录——
/// 联接不属本树内容且会引出环。失败静默：后续删除自会报出真实原因
#[cfg(windows)]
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

#[cfg(not(windows))]
fn clear_readonly_tree(_root: &Path) {}

/// 回收站路径分片批量删除的每片项数上限。整批一次 Perform 虽最快，但万项
/// 删除全程 0% 且不可取消（正是任务卡「准备中…」僵住的体感）；64 项/片在
/// 批量 431 项/秒的吞吐下约 150ms 一片，进度条与取消旗标保持实时响应
const RECYCLE_BATCH_CHUNK: usize = 64;

fn run_delete(
    paths: &[String],
    permanent: bool,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut EmitterState,
    failed: &mut Vec<FailItem>,
) {
    prog.total_files = paths.len() as u64;
    // 总量就绪即上报：前端立刻切到按项数的实时百分比条
    em.progress(prog);
    if !permanent {
        // 回收站路径（默认）：快速通道（§2.20，借鉴 Arke 思路自行实现）→
        // 准入项直移 $Recycle.Bin\<SID>\ + 写同版式 $I 记录，绕开 shell 逐项
        // COM/杀软逐文件扫描（万散文件 36s → 目标 5s 级，整文件夹一次 rename）。
        // 未准入/失败项回落分片批量 IFileOperation（资源管理器同款引擎，单次
        // Perform 摊薄逐项开销），残留项（占用/权限被系统静默跳过、或批量发起
        // 失败）再回退逐项 trash::delete——精确归因（占用/权限/树内深探测）
        // 只在逐项路径有。三层安全网语义均与 Explorer 一致
        let mut todo: Vec<String> = Vec::with_capacity(paths.len());
        for p in paths {
            if path_exists(p) {
                todo.push(p.clone());
            } else {
                prog.done_files += 1; // 已消失 = 视为完成，不 poisoning 批量
            }
        }
        let mut batch_src: Vec<String> = Vec::new();
        for p in &todo {
            if is_cancelled(cancel) {
                return;
            }
            prog.current_path = p.clone();
            em.progress(prog);
            match crate::fast_recycle::recycle_item(p) {
                crate::fast_recycle::FastRecycle::Done => prog.done_files += 1,
                crate::fast_recycle::FastRecycle::Skip => batch_src.push(p.clone()),
            }
            em.progress(prog);
        }
        let mut retry: Vec<String> = Vec::new();
        for chunk in batch_src.chunks(RECYCLE_BATCH_CHUNK) {
            if is_cancelled(cancel) {
                return;
            }
            prog.current_path = chunk[0].clone();
            em.progress(prog);
            match crate::native_ops::delete_batch(chunk, false) {
                Ok(_) => {
                    // FOF_NO_UI 下个别项失败不报错（Perform 照样 S_OK）：
                    // 残留校验是批量内失败判定的唯一来源
                    for p in chunk {
                        if path_exists(p) {
                            retry.push(p.clone());
                        } else {
                            prog.done_files += 1;
                        }
                    }
                }
                Err(_) => retry.extend(chunk.iter().cloned()),
            }
            em.progress(prog);
        }
        for p in &retry {
            if is_cancelled(cancel) {
                return;
            }
            prog.current_path = p.clone();
            em.progress(prog);
            if let Err(e) = delete_one(p, false) {
                failed.push(FailItem {
                    path: p.clone(),
                    message: e.message,
                    reason: e.reason,
                });
            }
            prog.done_files += 1;
            em.progress(prog);
        }
        return;
    }
    // 永久删除：remove_dir_all/remove_file 实测快于 IFileOperation 永久批
    //（3000 文件树 175ms vs 306ms，2026-12-17 fileops_bench 基准），保持逐项
    for p in paths {
        if is_cancelled(cancel) {
            return;
        }
        prog.current_path = p.clone();
        // 当前项名即时可见：整树删除可持续数秒，此前进度要等项完成才发，
        // 任务卡全程停在「准备中…」（用户截图反馈）
        em.progress(prog);
        if let Err(e) = delete_one(p, permanent) {
            failed.push(FailItem {
                path: p.clone(),
                message: e.message,
                reason: e.reason,
            });
        }
        prog.done_files += 1;
        em.progress(prog);
    }
}

#[allow(clippy::too_many_arguments)] // 任务上下文（进度/事件/失败表/items）贯穿引擎全链路
fn run_transfer(
    is_move: bool,
    sources: &[String],
    dest: &str,
    policy: Policy,
    overwrite_trash: bool,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut EmitterState,
    failed: &mut Vec<FailItem>,
    items: &mut Vec<TransferPair>,
) {
    // 并行快速路径（§2.22）：双侧 SSD 且计划文件 ≥2 时整体规划 + 多线程执行
    //（规划只读不落盘：覆盖安全网回收与 rename 延迟至执行）。2026-12-24 起
    // 进度总量直接取自规划走查（plan_transfer 顺带计数）——并行准入路径免去
    // 下方 walk_stats 的第二次全树遍历（10 万文件树省百毫秒级）
    if parallel::try_run(
        is_move,
        sources,
        dest,
        policy,
        overwrite_trash,
        cancel,
        job_pause_flag().as_deref(),
        prog,
        em,
        failed,
        items,
    ) {
        return;
    }

    // 串行兜底路径：此时才 walk_stats 一次供总量（并行准入时此遍历不发生）
    let mut total_files = 0u64;
    let mut total_bytes = 0u64;
    for s in sources {
        walk_stats(s, &mut total_files, &mut total_bytes);
    }
    prog.total_files = total_files;
    prog.total_bytes = if is_move && sources.iter().all(|s| dest_ok_same_volume(s, dest)) {
        0 // 同卷移动瞬时完成，进度直接 100%（§6.7）
    } else {
        total_bytes
    };
    // 总量就绪即上报：前端立刻从「…」不确定态切到实时百分比条，不等首项完成
    em.progress(prog);

    for src in sources {
        if is_cancelled(cancel) {
            return;
        }
        maybe_wait_paused(prog, em);
        let name = file_name_of(src);
        let target = join_name(dest, &name);
        // 源即目标（原地粘贴/拖放）：Overwrite/Skip 无事可做 no-op 跳过——
        // 且必须先于 resolve_conflict：覆盖安全网开启时其回收会把目标（= 源
        // 本身）移进回收站，随后的 no-op 守卫拦不住已消失的文件（真机 E2E
        // 实测暴露）。Rename（保留两者）例外放行：须先解析出 "(2)" 旁名再
        // 复制（2026-12-18 用户反馈原地粘贴保留两者失效 = 守卫误伤本策略）
        if src.eq_ignore_ascii_case(&target) && same_target_noop(policy) {
            continue;
        }
        let Some(target) = resolve_conflict(&target, policy, overwrite_trash) else {
            continue; // Skip：跳过该冲突项（未产生新物，不记 items）
        };
        if copy_or_move_path(
            is_move,
            src,
            &target,
            policy,
            overwrite_trash,
            cancel,
            prog,
            em,
            failed,
        ) {
            items.push(TransferPair {
                from: src.clone(),
                to: target.clone(),
            });
        }
    }
}

fn dest_ok_same_volume(src: &str, dest: &str) -> bool {
    is_same_volume(src, dest)
}

/// 源即目标（原地粘贴/拖放）时该策略是否无事可做：Overwrite/Skip = no-op；
/// Rename（保留两者）/ CopyRename（同窗格副本）= false，须放行进 resolve_conflict
/// 解析出旁名（2026-12-18 修复：no-op 守卫曾一刀切拦下原地粘贴的保留两者）
fn same_target_noop(policy: Policy) -> bool {
    !matches!(policy, Policy::Rename | Policy::CopyRename(_))
}

/// 目标是否为目录（覆盖安全网只对文件目标生效；目录覆盖 = copy_dir 合并语义）
fn target_is_dir(target: &str) -> bool {
    std::fs::metadata(to_extended(target))
        .map(|m| m.is_dir())
        .unwrap_or(false)
}

/// 冲突判定：返回实际应使用的目标路径；None = 跳过（§6.7 冲突流程）。
/// overwrite_trash（2026-12-16 覆盖安全网）= 设置「覆盖前旧文件移入回收站」：
/// Overwrite 命中已有**文件**目标时先移入回收站再落新文件——覆盖不再不可逆。
/// 仅文件目标（目录 = 合并语义，子项在递归中逐个走本判定；目录/文件类型互撞
/// 保持既有报错路径，绝不误回收整目录）；回收站不可用（组策略禁用等）时
/// 静默回落直接覆盖，不阻断传输。
fn resolve_conflict(target: &str, policy: Policy, overwrite_trash: bool) -> Option<String> {
    if !path_exists(target) {
        return Some(target.to_string());
    }
    match policy {
        Policy::Skip => None,
        Policy::Rename => Some(pick::available_name(target)),
        Policy::CopyRename(word) => Some(pick::available_copy_name(target, word.as_str())),
        Policy::Overwrite => {
            if overwrite_trash && !target_is_dir(target) {
                clear_readonly_if_set(target);
                let _ = trash::delete(to_extended(target));
            }
            Some(target.to_string())
        }
    }
}

/// 单项复制/移动。返回该项是否「完全成功」——完全 = 目标已产生且（移动时）
/// 源已删除；据此决定是否记入 JobDone.items（撤销映射）。no-op / 跳过 / 部分
/// 完成（复制到但删源失败，文件在两处）一律 false：撤销不得凭空删除源。
/// copy_dir 的子项调用忽略返回值——items 只记顶层对
#[allow(clippy::too_many_arguments)] // 同上：任务上下文贯穿
fn copy_or_move_path(
    is_move: bool,
    src: &str,
    target: &str,
    policy: Policy,
    overwrite_trash: bool,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut EmitterState,
    failed: &mut Vec<FailItem>,
) -> bool {
    // 源即目标（粘贴/拖放到原处 + Overwrite）：必须 no-op——
    // 继续执行会先 remove 目标（= 源本身）再改名失败，文件被永久删除
    if src.eq_ignore_ascii_case(target) {
        prog.done_files += 1;
        em.progress(prog);
        return false;
    }
    // 目录联接不搬内容：记为跳过失败项（move 据此不删源，用户可感知）
    if is_reparse_dir(src) {
        failed.push(FailItem {
            path: src.to_string(),
            message: "已跳过目录联接（防止联接环导致无限复制）".to_string(),
            reason: None,
        });
        return false;
    }
    let is_dir = std::fs::metadata(to_extended(src))
        .map(|m| m.is_dir())
        .unwrap_or(false);
    prog.current_path = src.to_string();
    let fail_before = failed.len();

    if is_dir {
        if is_move && is_same_volume(src, target) && !path_exists(target) {
            // 同卷目录移动：原子 rename
            if let Err(e) = std::fs::rename(to_extended(src), to_extended(target)) {
                push_fail(failed, src, &e);
                prog.done_files += 1;
                em.progress(prog);
                return false;
            }
            prog.done_files += 1;
            em.progress(prog);
            return true;
        }
        // 目录复制 / 跨卷移动 / 同卷覆盖合并：递归复制
        copy_dir(
            src,
            target,
            policy,
            overwrite_trash,
            cancel,
            prog,
            em,
            failed,
        );
        if is_move && failed.len() == fail_before && !is_cancelled(cancel) {
            // 删源失败必须报出（2026-11-01：曾被 let _ = 吞掉——用户以为移动
            // 完成，实际源残留，无从感知）
            if let Err(e) = std::fs::remove_dir_all(to_extended(src)) {
                push_fail(failed, src, &e);
            }
        }
        return !is_move && failed.len() == fail_before && !is_cancelled(cancel);
    }

    // 文件
    if is_move && is_same_volume(src, target) {
        // Overwrite = rename 原子替换（std::fs::rename 在 Windows 带
        // MOVEFILE_REPLACE_EXISTING）。绝不「先删目标再改名」——删除成功而
        // rename 失败（源被杀软/拖放事务占用超出重试窗）时目标已丢、源未动
        // = 用户原有文件凭空消失（2026-11-01 审查修复）。目标带只读属性时
        // rename 会被拒，清属性后重试一次（Explorer 同款行为）
        let renamed = with_sharing_retry(|| std::fs::rename(to_extended(src), to_extended(target)))
            .or_else(|first| {
                if clear_readonly_if_set(target) {
                    with_sharing_retry(|| std::fs::rename(to_extended(src), to_extended(target)))
                } else {
                    Err(first)
                }
            });
        let ok = match renamed {
            Ok(()) => {
                prog.done_files += 1;
                true
            }
            Err(e) => {
                push_fail(failed, src, &e);
                false
            }
        };
        em.progress(prog);
        return ok;
    }
    // 大文件分块复制：字节级进度（限频上报），块间可响应取消/暂停——
    // 单个大文件（如数 GB 的 zip）否则全程 0% 直到 100% 跳变
    let size = std::fs::metadata(to_extended(src))
        .map(|m| m.len())
        .unwrap_or(0);
    let copy_result = if size >= CHUNK_COPY_MIN {
        copy_file_chunked(src, target, prog, em, cancel)
    } else {
        match std::fs::copy(to_extended(src), to_extended(target)) {
            Ok(bytes) => {
                prog.done_bytes += bytes;
                Ok(())
            }
            Err(e) => Err(e),
        }
    };
    let mut ok = false;
    match copy_result {
        Ok(()) => {
            prog.done_files += 1;
            ok = true;
            // 复制已成功、删源失败 ≠ 操作失败（文件已到位）：共享冲突短重试；
            // 但移动语义要求源消失——残留时不算完全成功（撤销不得删源）
            if is_move && let Err(e) = with_sharing_retry(|| std::fs::remove_file(to_extended(src)))
            {
                push_fail(failed, src, &e);
                ok = false;
            }
        }
        // 用户取消：半成品已清理，不计失败（取消也是终态，§6.7）
        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
        Err(e) => push_fail(failed, src, &e),
    }
    em.progress(prog);
    ok
}

/// 分块复制的尺寸阈值：低于此值 std::fs::copy 一步到位（调用次数更少）
const CHUNK_COPY_MIN: u64 = 8 * 1024 * 1024;

/// 大文件复制入口（§2.21）：Windows 优先内核侧 CopyFile2（吞吐对齐
/// CopyFileExW，ADS/加密属性/修改时间保留；CHUNK_FINISHED 块间回调报字节
/// 进度、取消/暂停块间响应，取消清理半成品），异常失败回落下方 1 MiB
/// 读写循环（进度计数回滚后重拷，收敛）。非 Windows 走循环主体。
fn copy_file_chunked(
    src: &str,
    target: &str,
    prog: &mut JobProgress,
    em: &mut EmitterState,
    cancel: &AtomicBool,
) -> io::Result<()> {
    let base = prog.done_bytes;
    #[cfg(windows)]
    {
        let r = copyfile2::copy_file2(
            &to_extended(src).to_string_lossy(),
            &to_extended(target).to_string_lossy(),
            cancel,
            job_pause_flag().as_deref(),
            &mut |total| {
                prog.done_bytes = base + total;
                em.progress(prog); // EmitterState 内部 100ms 节流
            },
        );
        match r {
            Ok(()) => {
                // CopyFile2 内核复制保留属性/修改时间/ADS，无需事后恢复
                em.progress(prog);
                return Ok(());
            }
            // 取消：半成品已清理，按取消终态上抛（§6.7）
            Err(e) if e.kind() == io::ErrorKind::Interrupted => return Err(e),
            // 其余失败回落循环（进度回滚防双计；CopyFile2 半成品会被重拷覆盖）
            Err(_) => prog.done_bytes = base,
        }
    }
    copy_file_chunked_loop(src, target, prog, em, cancel)
}

/// 1 MiB 块读写循环体：done_bytes 逐块累计、≥100ms 限频上报；块间响应取消
/// （清理半成品并返回 Interrupted）与暂停。完成后对齐 std::fs::copy 语义：
/// 保留权限与修改时间。
fn copy_file_chunked_loop(
    src: &str,
    target: &str,
    prog: &mut JobProgress,
    em: &mut EmitterState,
    cancel: &AtomicBool,
) -> io::Result<()> {
    use std::io::{Read, Write};
    let meta = std::fs::metadata(to_extended(src))?;
    let mut src_f = std::fs::File::open(to_extended(src))?;
    let mut dst_f = std::fs::File::create(to_extended(target))?;
    let mut buf = vec![0u8; 1024 * 1024];
    let mut last_emit = std::time::Instant::now();
    loop {
        if is_cancelled(cancel) {
            drop(dst_f);
            let _ = std::fs::remove_file(to_extended(target));
            return Err(io::Error::new(io::ErrorKind::Interrupted, "已取消"));
        }
        maybe_wait_paused(prog, em);
        let n = src_f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        dst_f.write_all(&buf[..n])?;
        prog.done_bytes += n as u64;
        if last_emit.elapsed().as_millis() >= 100 {
            last_emit = std::time::Instant::now();
            em.progress(prog);
        }
    }
    dst_f.flush()?;
    drop(dst_f);
    std::fs::set_permissions(to_extended(target), meta.permissions())?;
    if let Ok(m) = meta.modified()
        && let Ok(f) = std::fs::OpenOptions::new()
            .write(true)
            .open(to_extended(target))
    {
        let _ = f.set_modified(m);
    }
    em.progress(prog);
    Ok(())
}

/// 递归复制目录（覆盖 = 合并，逐项应用 policy）。
/// 枚举失败必须计入 failed：move 流程据此判定"未完整复制"，绝不删除源目录。
#[allow(clippy::too_many_arguments)] // 任务上下文贯穿（同 run_transfer）
fn copy_dir(
    src: &str,
    dst: &str,
    policy: Policy,
    overwrite_trash: bool,
    cancel: &AtomicBool,
    prog: &mut JobProgress,
    em: &mut EmitterState,
    failed: &mut Vec<FailItem>,
) {
    if let Err(e) = std::fs::create_dir_all(to_extended(dst)) {
        push_fail(failed, dst, &e);
        return;
    }
    let rd = match std::fs::read_dir(to_extended(src)) {
        Ok(rd) => rd,
        Err(e) => {
            push_fail(failed, src, &e);
            return;
        }
    };
    for entry in rd {
        let entry = match entry {
            Ok(e) => e,
            Err(e) => {
                // 枚举中途出错：后续内容未知，标记失败并停止（move 不删源）
                push_fail(failed, src, &e);
                return;
            }
        };
        if is_cancelled(cancel) {
            return;
        }
        maybe_wait_paused(prog, em);
        let name = entry.file_name().to_string_lossy().into_owned();
        let child_src = join_name(src, &name);
        let child_dst = resolve_conflict(&join_name(dst, &name), policy, overwrite_trash);
        let Some(child_dst) = child_dst else { continue };
        copy_or_move_path(
            false,
            &child_src,
            &child_dst,
            policy,
            overwrite_trash,
            cancel,
            prog,
            em,
            failed,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn policy_parse() {
        assert_eq!(Policy::parse("overwrite"), Policy::Overwrite);
        assert_eq!(Policy::parse("rename"), Policy::Rename);
        assert_eq!(Policy::parse("skip"), Policy::Skip);
        assert_eq!(
            Policy::parse("copyRename"),
            Policy::CopyRename(CopyWord::Zh)
        );
        assert_eq!(
            Policy::parse("copyRename:en"),
            Policy::CopyRename(CopyWord::En)
        );
        assert_eq!(Policy::parse("nonsense"), Policy::Skip);
    }

    #[test]
    fn same_target_paste_rename_must_proceed() {
        // 原地粘贴（源即目标）×策略：Rename（保留两者）必须放行进冲突解析
        // 落 "(2)" 旁名（2026-12-18 用户反馈原地粘贴保留两者失效）；Overwrite/
        // Skip 原地无事可做维持 no-op——Overwrite 的 no-op 尤其必须先于
        // resolve_conflict（覆盖安全网会先把源自己回收掉）
        assert!(!same_target_noop(Policy::Rename));
        assert!(!same_target_noop(Policy::CopyRename(CopyWord::Zh)));
        assert!(same_target_noop(Policy::Overwrite));
        assert!(same_target_noop(Policy::Skip));
    }

    #[test]
    fn try_lock_recovers_poisoned_mutex() {
        // 毒锁恢复回归（2026-11-19）：任务体 panic 毒化全局串行槽后，
        // 出队循环必须拿到守卫继续跑，而不是把 Poisoned 当占用永久轮询
        let m: Arc<Mutex<()>> = Arc::new(Mutex::new(()));
        let m2 = Arc::clone(&m);
        let poisoned = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
            let _g = m2.lock().unwrap();
            panic!("模拟任务体 panic");
        }))
        .is_err();
        assert!(poisoned, "panic 应被捕获且 Mutex 已置毒");
        // 裸 try_lock 对毒锁返回 Err（旧实现由此永久排队）；恢复版必须拿到守卫
        assert!(m.try_lock().is_err());
        let g = try_lock_recover(&m);
        assert!(g.is_some(), "毒锁必须被恢复而非按占用处理");
        drop(g);
        // 未占用 = 正常拿到（毒锁被接管后守卫照常工作）；已占用 = None（走轮询）
        let held = try_lock_recover(&m);
        assert!(held.is_some());
        assert!(try_lock_recover(&m).is_none());
        drop(held);
    }

    #[test]
    fn delete_one_permanent_removes_file_and_dir() {
        let tmp = std::env::temp_dir().join(format!("xdir-delp-{}", std::process::id()));
        let dir = tmp.join("d");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        let file = tmp.join("f.txt");
        std::fs::write(&file, "y").unwrap();
        // 永久删除：目录整棵移除、文件直接移除
        assert!(delete_one(dir.to_str().unwrap(), true).is_ok());
        assert!(!dir.exists());
        assert!(delete_one(file.to_str().unwrap(), true).is_ok());
        assert!(!file.exists());
        // 回收站分支：源位置不再保留（是否进回收站由系统保证）
        let f2 = tmp.join("g.txt");
        std::fs::write(&f2, "z").unwrap();
        assert!(delete_one(f2.to_str().unwrap(), false).is_ok());
        assert!(!f2.exists());
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn walk_stats_counts_files_and_bytes() {
        let tmp = std::env::temp_dir().join(format!("xdir-test-{}", std::process::id()));
        let dir = tmp.join("walk");
        let sub = dir.join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(dir.join("a.txt"), "hello").unwrap(); // 5
        std::fs::write(sub.join("b.txt"), "xy").unwrap(); // 2
        let mut f = 0;
        let mut b = 0;
        walk_stats(dir.to_str().unwrap(), &mut f, &mut b);
        assert_eq!((f, b), (2, 7));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn resolve_conflict_overwrite_and_skip() {
        let tmp = std::env::temp_dir().join(format!("xdir-cfl-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let existing = tmp.join("x.txt");
        std::fs::write(&existing, "old").unwrap();
        let target = existing.to_str().unwrap();
        assert_eq!(
            resolve_conflict(target, Policy::Overwrite, false),
            Some(target.to_string())
        );
        assert_eq!(resolve_conflict(target, Policy::Skip, false), None);
        let renamed = resolve_conflict(target, Policy::Rename, false).unwrap();
        assert!(renamed.ends_with("x (2).txt"));
        assert_eq!(
            resolve_conflict(
                &tmp.join("absent.txt").to_string_lossy(),
                Policy::Skip,
                false
            )
            .unwrap(),
            tmp.join("absent.txt").to_string_lossy()
        );
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn resolve_conflict_copy_rename_uses_explorer_naming() {
        // 同窗格粘贴副本（2026-12-27）：`名 - 副本.ext` → `名 - 副本 (2).ext`
        //（资源管理器口径），英文界面 `- Copy`；目录同款（整名作主干）。
        // 源即目标照常放行，且绝不触发覆盖安全网——源文件必须原样在
        let tmp = std::env::temp_dir().join(format!("xdir-cpre-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let src = tmp.join("a.txt");
        std::fs::write(&src, "x").unwrap();
        let t = src.to_str().unwrap();
        let zh = Policy::CopyRename(CopyWord::Zh);
        assert_eq!(
            resolve_conflict(t, zh, true),
            Some(tmp.join("a - 副本.txt").to_string_lossy().into_owned())
        );
        assert!(src.exists(), "覆盖安全网不得波及 CopyRename");
        std::fs::write(tmp.join("a - 副本.txt"), "x").unwrap();
        assert_eq!(
            resolve_conflict(t, zh, false).unwrap(),
            tmp.join("a - 副本 (2).txt").to_string_lossy().into_owned()
        );
        assert_eq!(
            resolve_conflict(t, Policy::CopyRename(CopyWord::En), false).unwrap(),
            tmp.join("a - Copy.txt").to_string_lossy().into_owned()
        );
        let d = tmp.join("folder");
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(
            resolve_conflict(d.to_str().unwrap(), zh, false).unwrap(),
            tmp.join("folder - 副本").to_string_lossy().into_owned()
        );
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn overwrite_trash_removes_target_file_only() {
        // 覆盖安全网（2026-12-16）：overwrite_trash=true 时 Overwrite 命中已有
        // 文件目标 → 旧文件被移走（进回收站由系统保证，此处断言原位消失），
        // 目标位空出可落新文件；目录目标不回收（合并语义）；Skip/Rename 不受影响
        let tmp = std::env::temp_dir().join(format!("xdir-otrash-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let f = tmp.join("y.txt");
        std::fs::write(&f, "old").unwrap();
        let target = f.to_str().unwrap().to_string();
        assert_eq!(
            resolve_conflict(&target, Policy::Overwrite, true),
            Some(target.clone())
        );
        assert!(!f.exists(), "旧文件应已离开原位（移入回收站）");
        // 目录目标：不回收（返回原路径交 copy_dir 合并）
        let d = tmp.join("sub");
        std::fs::create_dir_all(&d).unwrap();
        let dpath = d.to_str().unwrap().to_string();
        assert_eq!(
            resolve_conflict(&dpath, Policy::Overwrite, true),
            Some(dpath.clone())
        );
        assert!(d.exists(), "目录目标必须保留");
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn sharing_violation_classified() {
        assert!(is_sharing_violation(&io::Error::from_raw_os_error(32)));
        assert!(is_sharing_violation(&io::Error::from_raw_os_error(33)));
        // 权限不足等永久错误不重试
        assert!(!is_sharing_violation(&io::Error::from_raw_os_error(5)));
        assert!(!is_sharing_violation(&io::Error::other("无系统错误码")));
    }

    #[test]
    fn retry_resolves_transient_sharing_conflicts() {
        let calls = AtomicU32::new(0);
        let r = with_sharing_retry(|| {
            let n = calls.fetch_add(1, Ordering::SeqCst);
            if n < 2 {
                Err(io::Error::from_raw_os_error(32))
            } else {
                Ok(n)
            }
        });
        assert_eq!(r.unwrap(), 2);
    }

    #[test]
    fn retry_fails_fast_on_permanent_error() {
        let r = with_sharing_retry(|| Err::<(), _>(io::Error::from_raw_os_error(5)));
        assert_eq!(r.unwrap_err().raw_os_error(), Some(5));
    }

    #[test]
    fn retry_removes_locked_then_released_source() {
        let tmp = std::env::temp_dir().join(format!("xdir-srcrm-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let f = tmp.join("a.txt");
        std::fs::write(&f, "data").unwrap();
        let path = f.to_str().unwrap().to_string();
        let r = with_sharing_retry(|| std::fs::remove_file(to_extended(&path)));
        assert!(r.is_ok());
        assert!(!path_exists(&path));
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn trash_variant_errors_explained_in_plain_words() {
        let root = explain_trash_variant(&trash::Error::TargetedRoot).unwrap();
        assert!(root.message.contains("根目录"), "actual: {}", root.message);
        let access =
            explain_trash_variant(&trash::Error::CouldNotAccess { target: "x".into() }).unwrap();
        assert!(
            access.message.contains("无法访问"),
            "actual: {}",
            access.message
        );
    }

    #[test]
    fn permanent_failure_maps_access_denied_and_keeps_raw_fallback() {
        // 路径不存在：is_dir 探测短路，直接落通用 Win32 文案（不深探测）
        let denied = explain_permanent_failure(
            "Z:\\nonexistent\\x-dir-test",
            io::Error::from_raw_os_error(5),
        );
        assert_eq!(denied.reason, Some(FailReason::AccessDenied));
        assert!(
            denied.message.contains("管理员"),
            "actual: {}",
            denied.message
        );
        let fallback =
            explain_permanent_failure("Z:\\nonexistent\\x-dir-test", io::Error::other("boom"));
        assert_eq!(fallback.reason, None);
        assert!(
            fallback.message.contains("boom"),
            "actual: {}",
            fallback.message
        );
    }

    /// icacls 给 Everyone（*S-1-1-0）加拒绝删除 ACE：deny ACE 对含管理员的
    /// 一切令牌生效，等于模拟「需要管理员权限」的 ACL（allow-only 型目录
    /// 如 Program Files 子目录走同一 Win32 5 错误码）。返回 true = 加拒成功
    #[cfg(windows)]
    fn deny_delete(p: &std::path::Path) -> bool {
        std::process::Command::new("icacls")
            .arg(p)
            .args(["/deny", "*S-1-1-0:(D)"])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    /// icacls /deny 加拒 + assert!(deny_delete(...))；返回防误删目录
    #[cfg(windows)]
    fn make_denied_dir(root: &std::path::Path, name: &str, nested: &[&str]) -> std::path::PathBuf {
        let top = root.join(name);
        let mut dir = top.clone();
        for seg in nested {
            dir = dir.join(seg);
        }
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("f.txt"), "x").unwrap();
        let blocked = if nested.is_empty() { top.clone() } else { dir };
        assert!(deny_delete(&blocked), "icacls deny failed");
        top
    }

    /// 回收站删除对树内嵌套被拒子目录：顶层探测通过，必须深探测归因到
    /// 具体子项并以「需要管理员权限」人话回执（2026-11-17 用户反馈：
    /// 此前只见 trash 的英文调试串 "Some operations were aborted"）
    #[cfg(windows)]
    #[test]
    fn trash_failure_on_deep_denied_dir_names_child() {
        let tmp = std::env::temp_dir().join(format!("xdir-denied-{}", std::process::id()));
        let top = make_denied_dir(&tmp, "t1", &["sub"]);
        let r = delete_one(top.to_str().unwrap(), false);
        let err = r.unwrap_err();
        assert_eq!(err.reason, Some(FailReason::AccessDenied));
        assert!(err.message.contains("管理员"), "actual: {}", err.message);
        assert!(err.message.contains("sub"), "actual: {}", err.message);
        assert!(
            err.message.contains("文件夹内的"),
            "actual: {}",
            err.message
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// 永久删除对树内嵌套被拒子目录：remove_dir_all 只回顶层错误码，
    /// 深探测必须把堵点定位到「sub」而不是让用户对着顶层文件夹猜
    #[cfg(windows)]
    #[test]
    fn permanent_failure_on_deep_denied_dir_names_child() {
        let tmp = std::env::temp_dir().join(format!("xdir-deniedp-{}", std::process::id()));
        let top = make_denied_dir(&tmp, "t2", &["sub", "deeper"]);
        let r = delete_one(top.to_str().unwrap(), true);
        let err = r.unwrap_err();
        assert_eq!(err.reason, Some(FailReason::AccessDenied));
        assert!(err.message.contains("管理员"), "actual: {}", err.message);
        assert!(err.message.contains("sub"), "actual: {}", err.message);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// 顶层目录整体被拒（类 Program Files 子目录）：顶层探测直接命中，
    /// 回执为「需要管理员权限」口径（不带子项前缀）
    #[cfg(windows)]
    #[test]
    fn trash_failure_on_top_denied_dir_is_admin_wording() {
        let tmp = std::env::temp_dir().join(format!("xdir-deniedt-{}", std::process::id()));
        let top = make_denied_dir(&tmp, "t3", &[]);
        let r = delete_one(top.to_str().unwrap(), false);
        let err = r.unwrap_err();
        assert_eq!(err.reason, Some(FailReason::AccessDenied));
        assert!(err.message.contains("管理员"), "actual: {}", err.message);
        assert!(
            !err.message.contains("文件夹内的"),
            "actual: {}",
            err.message
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// IFileOperation 对占用只回无信息的 aborted（2026-11-01 复现），
    /// 锁定场景必须靠 DELETE 探测归因为「正被其他程序占用」
    #[cfg(windows)]
    #[test]
    fn trash_failure_on_locked_file_blames_occupation() {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Foundation::{CloseHandle, GENERIC_READ};
        use windows::Win32::Storage::FileSystem::{
            CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, OPEN_EXISTING,
        };
        use windows::core::PCWSTR;
        let tmp = std::env::temp_dir().join(format!("xdir-lockprobe-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let f = tmp.join("locked.doc");
        std::fs::write(&f, "x").unwrap();
        let path = f.to_str().unwrap().to_string();
        let wide: Vec<u16> = f.as_os_str().encode_wide().chain(Some(0)).collect();
        // Word 同款锁法：只允许他人读（拒绝对它写/删）
        let h = unsafe {
            CreateFileW(
                PCWSTR(wide.as_ptr()),
                GENERIC_READ.0,
                FILE_SHARE_READ,
                None,
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL,
                None,
            )
        }
        .unwrap();
        let aborted = || trash::Error::Unknown {
            description: "Some operations were aborted".into(),
        };
        let msg = explain_trash_failure(&path, &aborted());
        assert_eq!(msg.reason, Some(FailReason::InUse));
        assert!(msg.message.contains("占用"), "actual: {}", msg.message);
        unsafe {
            let _ = CloseHandle(h);
        }
        // 解锁后探测不再命中，回退含原始错误的兜底文案（reason 归因不出）
        assert!(probe_delete_reason(&path).is_none());
        let fallback = explain_trash_failure(&path, &aborted());
        assert_eq!(fallback.reason, None);
        assert!(
            fallback.message.contains("无法移入回收站"),
            "actual: {}",
            fallback.message
        );
        std::fs::remove_file(&f).unwrap();
        std::fs::remove_dir_all(&tmp).unwrap();
    }
}
