//! 诊断日志命令（设置 → 诊断日志 页）：读环形缓冲 / 前端批量写入 / 用户
//! 标记 / 清空 / 详细模式 / 导出报告 / 打开日志目录。内核见 diag.rs 模块注释。
//! 报告 = 单份纯文本（设置页经原生保存框 + save_text_file 落盘，带 BOM 记事本
//! 直开），用户把它发回开发者即可离线分析。

use serde::Serialize;

use crate::diag::{self, Level, Rec};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagLine {
    pub seq: u64,
    pub ms: u64,
    /// "debug" | "info" | "warn" | "error" | "mark"
    pub level: String,
    /// "be" = Rust / "fe" = 前端
    pub src: String,
    pub cat: String,
    pub msg: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagPage {
    pub lines: Vec<DiagLine>,
    /// 当前最新 seq（前端下次轮询的 sinceSeq）
    pub last_seq: u64,
    /// 环形缓冲累计淘汰条数（非 0 = 早期记录已被覆盖）
    pub dropped: u64,
    /// 按天日志目录完整路径（未 init 落盘 = None）
    pub dir: Option<String>,
    pub verbose: bool,
}

fn dto(r: &Rec) -> DiagLine {
    DiagLine {
        seq: r.seq,
        ms: r.ms,
        level: r.level.name().into(),
        src: r.src.into(),
        cat: r.cat.clone(),
        msg: r.msg.clone(),
    }
}

fn dir_text() -> Option<String> {
    diag::diag_dir().map(|d| d.to_string_lossy().into_owned())
}

/// 增量读取：seq > sinceSeq 的条目（缺省从头），至多 limit 条（缺省 4000）
#[tauri::command]
pub fn diag_read(since_seq: Option<u64>, limit: Option<usize>) -> DiagPage {
    let (recs, last_seq, dropped) = diag::read(since_seq, limit.unwrap_or(4000));
    DiagPage {
        lines: recs.iter().map(dto).collect(),
        last_seq,
        dropped,
        dir: dir_text(),
        verbose: diag::verbose(),
    }
}

/// 日志目录占用统计（诊断页「保存期限」旁展示）：字节数 / 文件数 / 最早日期 /
/// 当前保留天数
#[tauri::command]
pub fn diag_storage() -> diag::Storage {
    diag::storage()
}

/// 保存期限变更（天）：写线程更新跨天清理天数 + 同步按新期限清理，返回清理后
/// 的占用统计。期限本体由前端设置 store 落 settings.json（`diagKeepDays`），
/// Rust 启动时自读
#[tauri::command]
pub fn diag_set_keep_days(days: u32) -> Result<diag::Storage, String> {
    diag::set_keep_days(days)?;
    Ok(diag::storage())
}

/// 前端事件批量写入（lib/diag.ts 200ms / 40 行批量冲刷）：行格式
/// `<unix_ms> <L> <cat> <msg…>`
#[tauri::command]
pub fn diag_log(lines: Vec<String>) {
    diag::log_fe(lines);
}

/// 用户标记（「标记问题位置」）：在时间线上钉一条 Mark，返回 seq
#[tauri::command]
pub fn diag_mark(note: Option<String>) -> u64 {
    diag::mark(note.as_deref().unwrap_or(""))
}

/// 清空环形缓冲 + 落盘文件
#[tauri::command]
pub fn diag_clear() {
    diag::clear();
}

/// 详细模式（Debug 级入缓冲）
#[tauri::command]
pub fn diag_verbose(on: bool) {
    diag::set_verbose(on);
}

/// 资源管理器打开按天日志目录 logs/diag（opener 插件 Rust 侧直调，不经 JS
/// 通道）；目录缺失先建。返回目录路径
#[tauri::command]
pub fn diag_open_folder() -> Result<String, String> {
    let Some(dir) = diag::diag_dir() else {
        return Err("诊断日志未初始化".into());
    };
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建日志目录失败：{e}"))?;
    tauri_plugin_opener::open_path(&dir, None::<&str>).map_err(|e| format!("打开失败：{e}"))?;
    Ok(dir.to_string_lossy().into_owned())
}

/// 组装诊断报告（纯文本）。mask_user = 遮蔽路径中的系统用户名；fe_env = 前端
/// 环境与关键设置（设置页组装的 pretty JSON，原样嵌入）
#[tauri::command]
pub fn diag_report(mask_user: bool, fe_env: Option<String>) -> Result<String, String> {
    let mut out = String::with_capacity(64 * 1024);
    let now = diag::stamp(diag::now_ms());
    let build = if cfg!(debug_assertions) {
        "debug"
    } else {
        "release"
    };
    out.push_str("X-Dir 诊断报告 / diagnostic report\n");
    out.push_str("======================================================================\n");
    out.push_str(&format!("生成时间     : {now}\n"));
    out.push_str(&format!(
        "版本 / 构建  : {} ({build})  pid={}\n",
        env!("CARGO_PKG_VERSION"),
        std::process::id()
    ));
    out.push_str(&format!(
        "操作系统     : {}\n",
        super::system_info::os_version()
    ));
    if let Ok(exe) = std::env::current_exe() {
        out.push_str(&format!("程序路径     : {}\n", exe.display()));
    }
    out.push_str(&format!(
        "配置目录     : {}\n",
        crate::config::config_root().display()
    ));
    match diag::dir() {
        Some(d) => {
            out.push_str(&format!("日志目录     : {}\n", d.display()));
            let st = diag::storage();
            out.push_str(&format!(
                "诊断日志保留 : {} 天（按天分文件 diag/YYYY-MM-DD.log，每日 ≤ {}MB；现存 {} 个文件 {} MB，最早 {}）\n",
                st.keep_days,
                diag::FILE_MAX_BYTES * diag::SEG_MAX as u64 / 1_000_000,
                st.files,
                st.bytes / 1_000_000,
                st.oldest.as_deref().unwrap_or("-")
            ));
        }
        None => out.push_str("日志目录     : (未初始化，仅内存缓冲)\n"),
    }
    out.push_str(&format!(
        "用户名遮蔽   : {}\n",
        if mask_user {
            "开（\\Users\\<name> → \\Users\\<user>）"
        } else {
            "关"
        }
    ));
    // 云同步根：来源链原始清单（含提供商）+ 宽限合并后的下发清单——状态列
    // 门控（前端 cloudDir）与分页补全门控（Rust cloud_provider_of）都读它
    out.push_str("云同步根     :\n");
    for (provider, display, folder, custom) in super::drives::cloud_roots_with_provider() {
        let mut extra = String::new();
        if let Some(d) = display {
            extra.push_str(&format!("  display=\"{d}\""));
        }
        if custom {
            extra.push_str("  自选同步文件夹");
        }
        out.push_str(&format!(
            "  - {:<8} {}  [{}]{extra}\n",
            provider,
            folder,
            if std::path::Path::new(&folder).is_dir() {
                "存在"
            } else {
                "不存在"
            }
        ));
    }
    let roots = super::drives::cloud_roots();
    out.push_str(&format!("  下发清单（宽限合并后）{} 个\n", roots.len()));
    for r in &roots {
        out.push_str(&format!("    · {} = {}\n", r.name, r.path));
    }

    // 事件 + 标记同源于环形缓冲：一次读取，标记行单独摘出置顶
    let (recs, _, dropped) = diag::read(None, usize::MAX);
    out.push_str("\n== 用户标记 / user marks ==\n");
    let marks: Vec<&Rec> = recs.iter().filter(|r| r.level == Level::Mark).collect();
    if marks.is_empty() {
        out.push_str("(无)\n");
    }
    for r in marks {
        out.push_str(&format!("[{}] {}\n", diag::stamp(r.ms), r.msg));
    }
    out.push_str(&format!(
        "\n== 诊断事件 / events（{} 条{}）==\n",
        recs.len(),
        if dropped > 0 {
            format!("，早期 {dropped} 条已被环形缓冲淘汰，完整记录见日志目录")
        } else {
            String::new()
        }
    ));
    for r in &recs {
        out.push_str(&diag::line_of(r));
        out.push('\n');
    }

    out.push_str("\n== 前端环境 / frontend environment ==\n");
    // 前端环境 defensively 封顶 64KB（正常几 KB；防异常输入撑大报告）
    match fe_env.as_deref() {
        Some(env) => out.push_str(diag::tail_bytes(env, 64 * 1024)),
        None => out.push_str("(未提供)"),
    }
    out.push('\n');

    let tail = diag::main_log_tail();
    if !tail.is_empty() {
        out.push_str("\n== 主日志尾部 / main log tail（x-dir.log 最后 256KB）==\n");
        out.push_str(&tail);
        out.push('\n');
    }
    if mask_user {
        Ok(diag::mask_user(&out, diag::user()))
    } else {
        Ok(out)
    }
}
