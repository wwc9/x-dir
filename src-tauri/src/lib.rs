mod cli;
mod cli_check;
mod cli_instance;
mod cli_quicker;
mod clip;
mod cliphist;
mod cloud_backup;
mod commands;
mod config;
mod config_backup;
mod diag;
mod fast_recycle;
mod fs;
mod icons;
mod img;
mod index;
mod jobs;
mod locks;
mod native_menu;
mod native_ops;
mod office;
mod ole_dnd;
mod pdf;
mod recyclebin;
mod sheet_fmt;
mod stats;
mod telemetry;
mod watch;
mod winstate;
mod worklog;

use fs::cache::SnapshotCache;
use icons::IconStore;
use jobs::JobManager;
use std::sync::{Mutex, OnceLock};
use watch::WatchManager;

pub struct AppState {
    pub cache: Mutex<SnapshotCache>,
    /// 全局置顶路径清单（2026-12-08 用户需求，小写归一键）：settings.json
    /// `pinnedFiles` 的进程内缓存——list_dir 每页排序都要读，直读磁盘 JSON
    /// 太重；由 启动 / save_settings / import_config 三处刷新（与磁盘档保持
    /// 最终一致），读侧仅锁内 clone 小数组
    pub pinned: Mutex<Vec<String>>,
    pub jobs: JobManager,
    pub watches: WatchManager,
    /// V2 真实图标/缩略图 LRU 缓存（铁律 2：缩略图上限 200）
    pub icons: Mutex<IconStore>,
    /// 剪贴板历史（§3.7）：SQLite + 监听控制 + 写回 guard（磁盘库失败降级内存库）
    pub cliphist: cliphist::ClipHistState,
}

/// 启动参数（供 --bench 内存基准模式等使用）
pub static LAUNCH_ARGS: OnceLock<Vec<String>> = OnceLock::new();

/// 索引守护进程入口（独立 bin `x-dir-daemon`，2026-11-27 从主程序副本拆分）：
/// 无条件 windows 子系统——计划任务登录拉起与 UAC 拉起都永不弹控制台黑窗
/// （主程序 bin 保留 debug 控制台用于开发日志）；不创建 WebView，永驻至
/// stop 文件（§全盘索引）
pub fn daemon_main() -> ! {
    index::daemon::run()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri::Manager;
    let _ = LAUNCH_ARGS.set(std::env::args().skip(1).collect::<Vec<_>>());
    // CLI v1.2（docs/cli-interface.md）：解析 → 即时类（help/version/查询/更新
    // 检查）当场输出退出；打开类先试转发已运行实例（成功即退 0），否则本进程
    // 成为实例（互斥量 + 管道端点）继续建窗。--config 注入必须先于一切
    // config_root() 读取——转发目标与管道名都按配置根隔离
    let cli_args = LAUNCH_ARGS.get().cloned().unwrap_or_default();
    let cli_cwd = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    // §3.2 内部保留参数（--bench 系 / --self-update-test）不进解析层：LAUNCH_ARGS
    // 保持全量（bench/自测消费方读原样），仅解析输入剥离
    let cli_args = cli::strip_internal_args(&cli_args);
    match cli::parse(&cli_args, &cli_cwd) {
        Err(e) => {
            cli_instance::print_err_ln(&e.message());
            std::process::exit(1);
        }
        Ok(plan) => match plan.command {
            cli::CliCommand::Help => {
                cli_instance::print_out(cli::HELP_TEXT);
                std::process::exit(0);
            }
            cli::CliCommand::Version => {
                // Cargo.toml version（tauri.conf.json 同值，bump-version.mjs 五处
                // 同 bump 保证一致，§8.8）
                cli_instance::print_out(&format!("X-Dir {}\n", env!("CARGO_PKG_VERSION")));
                std::process::exit(0);
            }
            cli::CliCommand::CheckUpdates { json } => {
                // --config 同样作用于独立执行的检查（§3.5「仅对本次启动的进程生效」：
                // 读取覆盖后配置根的更新偏好）
                if let Some(dir) = plan.config_dir.clone() {
                    config::set_config_override(dir);
                }
                std::process::exit(cli_check::run(json));
            }
            cli::CliCommand::Query(q) => {
                // 查询类同样按 --config 覆盖后的配置根定位实例（§3.5 管道/互斥量
                // 名按配置根哈希隔离；不注入会查到默认配置域的实例）
                if let Some(dir) = plan.config_dir.clone() {
                    config::set_config_override(dir);
                }
                std::process::exit(cli_instance::run_query_client(&q))
            }
            cli::CliCommand::Open(inst) => {
                if let Some(dir) = plan.config_dir {
                    config::set_config_override(dir);
                }
                if !inst.new_instance && cli_instance::forward_open(&inst) {
                    std::process::exit(0);
                }
                // false = 互斥量忙（基础实例活但端点不可达），已直连 base 管道
                // 转发成功，本进程让位退出；true = 本进程成为实例
                if !cli_instance::become_instance(inst) {
                    std::process::exit(0);
                }
            }
            // Quicker 接入协议（quicker.fileManager v1，§3.6）：describe 静态
            // 声明、call 按需转发/冷启动；--config 同样先注入（协议调用按覆盖
            // 后配置根定位实例域，与查询类同口径）
            cli::CliCommand::QuickerDescribe => {
                if let Some(dir) = plan.config_dir {
                    config::set_config_override(dir);
                }
                std::process::exit(cli_quicker::run_describe());
            }
            cli::CliCommand::QuickerCall { request_file } => {
                if let Some(dir) = plan.config_dir.clone() {
                    config::set_config_override(dir);
                }
                std::process::exit(cli_quicker::run_call(
                    &request_file,
                    plan.config_dir.as_deref(),
                ));
            }
        },
    }
    // 诊断日志（2026-12-29 用户需求「增加一个日志功能，记录用户出错的
    // 问题，方便把记录返回给开发者分析」）：常开结构化事件日志，环形缓冲 +
    // 后台落盘 logs/diag.log（与主日志同目录）。必须早于下方一切初始化——
    // 升级备份 / 自启回放 / 云根枚举等启动期事件从这里起入时间线
    diag::init(
        config::config_root()
            .parent()
            .map(|p| p.join("logs"))
            .unwrap_or_else(|| std::path::PathBuf::from("logs")),
    );
    diag::log(
        diag::Level::Mark,
        "be",
        "session",
        format!(
            "=== session start v{} ({}) pid={} {} ===",
            env!("CARGO_PKG_VERSION"),
            if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            },
            std::process::id(),
            commands::system_info::os_version()
        ),
    );
    // 升级配置备份（2026-12-09 用户需求「安装新版本不要覆盖掉原有用户的已有
    // 设置……安装新版本之前给旧版本的配置文件保留一个备份，最多保留 20 份」）：
    // 版本变更首启 = 升级落位后、任何配置写入前（此刻磁盘配置与安装前逐字节
    // 一致），整份快照 config/ 到 config/backups/ 自动轮换；必须先于下方一切
    // 初始化（任何组件首写配置之前完成快照）。best-effort，失败不阻断启动
    config_backup::run_on_startup(
        &config::config_root(),
        env!("CARGO_PKG_VERSION"),
        config_backup::max_keep_pref(),
    );
    // 本地+云端自动备份调度器（2026-12-12 用户需求「支持设置启动 xdir 后每
    // 隔多久备份一次」+ 2026-12-13「云端备份也要支持设置自动备份和间隔时间」）：
    // 常驻线程 30s 切片读偏好，两组独立计时器——本地按 autoBackupMinutes 间
    // 隔定时产出 auto 备份（计入同一轮换），云端按 cloudAutoBackupMinutes 间
    // 隔定时产出并上传（默认均关闭）
    config_backup::spawn_auto_backup_scheduler(config::config_root());
    // 便携化：WebView2 用户数据目录指向程序本地（必须先于 WebView2 环境创建，§6.9）
    if let Some(dir) = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
    {
        let wv = dir.join("WebView2");
        if std::fs::create_dir_all(&wv).is_ok() {
            // edition 2024 中 set_var 为 unsafe；此处仍在单线程启动阶段，无并发读
            unsafe {
                std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &wv);
            }
        }
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // 应用内覆盖更新（2026-11-11）：检查 latest.json → 下载签名安装包 →
        // 静默安装同路径 → 自动重启（无卸载界面，配置/固定任务栏图标保留）。
        // 公钥/清单端点在 tauri.conf.json plugins.updater；签名私钥 tools/keys/
        // （gitignored，绝不入库）
        .plugin(tauri_plugin_updater::Builder::new().build())
        // 自动重启（更新安装完成后 relaunch）
        .plugin(tauri_plugin_process::init())
        // 开机自启（2026-11-15）：Windows 写 HKCU Run 键；偏好以 settings.json
        // 为单一事实源（setup 内 apply_autostart_pref 回放），注册表为派生态
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // 截图（§3.6）：全局热键 + 位图剪贴板（注册时机由前端设置驱动，
        // 见 commands/shot.rs 的 shot_register_hotkey）
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        // 日志：exe 旁 logs/，5MB 滚动（§6.9/§6.10；release=info / dev=debug）
        .plugin(
            tauri_plugin_log::Builder::new()
                .max_file_size(5_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .level(if cfg!(debug_assertions) {
                    log::LevelFilter::Debug
                } else {
                    log::LevelFilter::Info
                })
                .targets(vec![tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Folder {
                        path: config::config_root()
                            .parent()
                            .map(|p| p.join("logs"))
                            .unwrap_or_else(|| std::path::PathBuf::from("logs")),
                        file_name: Some("x-dir".into()),
                    },
                )])
                .build(),
        )
        // panic 落盘（附版本号与 Windows 版本，§6.10）；同步入诊断时间线
        // （诊断报告把 panic 与其前后的刷新事件排在一起）
        .setup(|_app| {
            std::panic::set_hook(Box::new(|info| {
                log::error!("panic: {info}");
                diag::error(
                    "panic",
                    format!(
                        "{info} at {}",
                        info.location().map(|l| l.to_string()).unwrap_or_default()
                    ),
                );
            }));
            // 上次会话/贴图残留的临时 PNG 清理（截图会话文件随收场即删，
            // 崩溃/强杀残留由此兜底）
            commands::shot::cleanup_stale();
            // 主窗几何还原（2026-11-25 窗口持久化）：settings.json windowState
            // → 物理坐标落位 + 最大化回放后 show（主窗 visible:false 建窗，
            // 几何就绪再显示防默认位置闪现）；保存走关窗 CloseRequested +
            // 退出 ExitRequested 双钩子
            winstate::restore(_app.handle());
            // CLI 单实例常驻监听（§8.2）：承载打开类转发与查询类应答
            cli_instance::start_server(_app.handle().clone());
            // 静默更新完成感知（2026-11-12 用户反馈「更新后没有提示」）：
            // 启动对比上次运行版本，变化即发 app-updated（前端灵动岛回执「已更新到」）
            commands::update::check_app_updated(_app.handle());
            // 一键更新全链路自测（--self-update-test 启动参数才触发，
            // 常规启动零开销；tools/update-selftest.ps1 回归「更新后自动重开」）
            commands::update::maybe_self_update_test(_app.handle());
            // 开机自启偏好回放（settings.json 单一事实源 → HKCU Run 键；
            // 幂等，手动删键/清理工具的漂移在每次启动拉齐）
            commands::config_cmds::apply_autostart_pref(_app.handle());
            // 使用量遥测（2026-12-08，docs/telemetry-api.md）：opt-in 后每日
            // 一次匿名心跳（随机安装 ID + 版本 + 平台）；后台线程延迟错峰，
            // 未询问/关闭时零网络请求
            telemetry::spawn();
            // 盘符插拔感知（2026-11-27 审查修复）：message-only 窗收
            // WM_DEVICECHANGE，事件驱动前端重拉盘符清单（导航树/收藏/面包屑）
            commands::drive_watch::spawn_drive_watch(_app.handle().clone());
            // 截图覆盖窗预热（§3.6 性能，2026-10-27）：常驻隐藏窗在启动
            // 2.5s 后后台建好、页面 idle 待命，热键按下只剩捕获+贴图，首按
            // 即达百毫秒级（PixPin 口径）。预热失败不致命，热键路径会现场补建
            let shot_prewarm = _app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(2500));
                let h = shot_prewarm.clone();
                let _ = shot_prewarm.run_on_main_thread(move || {
                    if let Err(e) = commands::shot::ensure_shot_window(&h) {
                        log::warn!("截图覆盖窗预热失败：{e}");
                    }
                    // 伴生会话窗（遮罩/控制条/长图预览）同批预热：首场 GIF/
                    // 长截图不再冷建直显（2026-11-21 低配闪屏修复）；已错开
                    // 主线程批次，与上方覆盖窗各占一段主循环呼吸间隙
                    commands::shot::ensure_session_windows(&h);
                });
                // 剪贴板浮窗（§3.7）错后 1s 单独建（2026-11-01 启动速度优化）：
                // WebView 建窗各耗数百 ms 且必须落在主线程，同一闭包连续建
                // 两窗会把停顿叠加成一个长卡顿；分批后中间主循环可呼吸。
                // 常驻停靠屏幕外，热键呼出只是一次原子移动；失败不致命
                // Win11 系统级窗口圆角：主窗立即刷（shot 覆盖层窗排除）
                commands::native::apply_rounded_corners(&shot_prewarm);
                std::thread::sleep(std::time::Duration::from_millis(1000));
                let h2 = shot_prewarm.clone();
                let _ = shot_prewarm.run_on_main_thread(move || {
                    if let Err(e) = cliphist::ensure_clip_window(&h2) {
                        log::warn!("剪贴板浮窗预热失败：{e}");
                    }
                    // clip 窗就绪，补刷系统级圆角（helper 遍历全窗幂等）
                    commands::native::apply_rounded_corners(&h2);
                });
                // DXGI 复制会话保活预热（感知延迟二期）：哑捕获一帧把设备/
                // 驱动/首帧合成全部热好，消掉首按 380ms 初始化罚金
                commands::shot_dxgi::prewarm();
            });
            // 原生右键菜单预热（2026-11-25 呼出提速）：启动空闲 3s 后对 exe
            // 自身跑一次 QueryContextMenu 即弃——第三方 shell 扩展 DLL 的首载
            // 成本移出用户第一次「更多系统选项」的关键路径（常驻 STA 工作线程
            // native_menu 上执行，不影响主线程）。fire-and-forget，失败静默
            std::thread::spawn(|| {
                std::thread::sleep(std::time::Duration::from_secs(3));
                if let Ok(exe) = std::env::current_exe() {
                    crate::native_menu::warm(&exe.to_string_lossy());
                }
            });
            // 索引模式预热：后台把已建索引 mmap prefault 进文件缓存，消除首次查询冷映射
            crate::index::warm_views_async();
            // 升级自愈：守护副本还是旧版本且仍在运行 → 写停止请求，界面转入
            // 「守护离线 · 重新启用索引」；否则新程序读不了旧格式索引，静默退回
            // 遍历且永不重建（2026-12-27 v0.10.0 私包验收发现，FORMAT_VERSION 首次升版）
            crate::index::stop_stale_daemon_async();
            // 无边框窗口带阴影时，tao 在 Win11 顶部留 1px 非客户区（WM_NCCALCSIZE
            // insets，WebView 之外由系统绘制）。该区颜色由 DWMWA_BORDER_COLOR 决定：
            // 系统默认 = 强调色蓝线（弹层抢焦点后还会被重置回来），COLOR_NONE =
            // 露出窗口背景亮条——都会形成可见横线（2026-10-17 三次定位）。正确做法
            // 是填成画布色融入背景，且主题切换时由前端 set_border_color 同步深浅值
            #[cfg(windows)]
            {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::Graphics::Dwm::{DWMWA_BORDER_COLOR, DwmSetWindowAttribute};
                let clear_border = |hwnd: HWND| {
                    // COLORREF = 0x00BBGGRR，默认浅色画布 --np-bg #e9ecf1
                    let c =
                        commands::native::BORDER_COLOR.load(std::sync::atomic::Ordering::Relaxed);
                    unsafe {
                        let _ = DwmSetWindowAttribute(
                            hwnd,
                            DWMWA_BORDER_COLOR,
                            &c as *const u32 as *const std::ffi::c_void,
                            std::mem::size_of::<u32>() as u32,
                        );
                    }
                };
                if let Some(w) = _app.get_webview_window("main")
                    && let Ok(hwnd) = w.hwnd()
                {
                    // HWND 非 Send：闭包里存原始数值，事件触发时重建
                    let hwnd_raw = hwnd.0 as isize;
                    clear_border(HWND(hwnd.0));
                    w.on_window_event(move |e| {
                        // 聚焦切换（含弹层抢焦点）与缩放都会让 DWM 重置边框，逐一压回
                        if matches!(
                            e,
                            tauri::WindowEvent::Focused(_) | tauri::WindowEvent::Resized(_)
                        ) {
                            clear_border(HWND(hwnd_raw as *mut std::ffi::c_void));
                        }
                    });
                }
            }
            // 关闭主窗即持久化几何（最大化/最小化态由 save_current 读恢复
            // 矩形）；app.exit/更新静默重启等不经窗口 close 的退出路径由
            // run 回调的 ExitRequested 兜底
            if let Some(w) = _app.get_webview_window("main") {
                let ws_app = _app.handle().clone();
                // 主窗销毁 = 整进程退出（2026-12-10 用户需求「主窗口关闭之后，
                // 其他的截图、剪贴板进程也要一起关闭，不能有残留」）：截图覆盖
                // 窗/伴生会话窗/剪贴板浮窗全是同进程常驻隐藏窗，主窗关闭后
                // Tauri「全窗关净才退」的默认语义永远不满足——进程带着管道
                // 服务与单实例互斥量变成无头实例，后续 CLI 打开类参数转发到
                // 僵尸实例有去无回（冷启动正常、关窗后再调失败，用户实机报告）。
                // exit(0) 销毁全部窗口与线程，互斥量/端点文件随进程消亡，下次
                // 启动自然成为全新实例。更新链路不受影响（插件安装器路径走
                // std::process::exit(0)，不经窗口事件）；ExitRequested 兜底
                // 仍会再跑一次几何保存（幂等）
                static MAIN_GONE_EXIT: std::sync::atomic::AtomicBool =
                    std::sync::atomic::AtomicBool::new(false);
                w.on_window_event(move |e| {
                    if matches!(e, tauri::WindowEvent::CloseRequested { .. }) {
                        winstate::save_current(&ws_app);
                    } else if matches!(e, tauri::WindowEvent::Destroyed)
                        && !MAIN_GONE_EXIT.swap(true, std::sync::atomic::Ordering::SeqCst)
                    {
                        ws_app.exit(0);
                    }
                });
            }
            // 关闭 WebView2 浏览器加速键（F5/Ctrl+R 重载、Ctrl+F 查找栏、Ctrl+P
            // 打印、Ctrl+±缩放）：全局快捷键由前端 lib/keyboard.ts 全权路由，否则
            // 输入框聚焦/弹窗打开时这些键漏给 WebView2 造成整页重载（内存态全丢）
            // 或弹系统 UI。仅 release 构建：dev 构建保留 F12 DevTools 原生入口，
            // 危险键泄漏由 keyboard.ts 顶部的拦截网兜住。微软文档口径：编辑/移动
            // 类按键（Ctrl+C/V/X/A/Z、Home/End/PgUp/PgDn）不受此设置影响
            #[cfg(all(windows, not(debug_assertions)))]
            if let Some(w) = _app.get_webview_window("main") {
                let _ = w.with_webview(|webview| unsafe {
                    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                    use windows_core::Interface;
                    if let Ok(core) = webview.controller().CoreWebView2()
                        && let Ok(settings) = core.Settings()
                        && let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>()
                    {
                        let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                    }
                });
            }
            Ok(())
        })
        .manage(AppState {
            // LRU 64（2026-12-16 大目录调优，原 20）：多窗格 + 导航树 list_dirs
            // 共用此缓存，20 个互挤频繁触发全量重扫；条目为轻量字符串结构，
            // 64 个快照的内存上限仍受 LRU 约束在可控量级
            cache: Mutex::new(SnapshotCache::new(64)),
            pinned: Mutex::new(commands::config_cmds::load_pinned_from_disk()),
            jobs: JobManager::new(),
            watches: WatchManager::new(),
            icons: Mutex::new(IconStore::new()),
            cliphist: cliphist::ClipHistState::new().unwrap_or_else(|e| {
                log::error!("剪贴板历史库初始化失败（本次会话降级内存库）：{e}");
                cliphist::ClipHistState::in_memory()
            }),
        })
        .invoke_handler(tauri::generate_handler![
            commands::files::list_dir,
            commands::files::locate_in_dir,
            commands::files::list_dirs,
            commands::files::probe_occupied,
            commands::files::check_conflicts,
            commands::files::stat_paths,
            commands::files::cloud_set_pin,
            commands::files::lnk_target,
            commands::files::rename_item,
            commands::files::rename_items,
            commands::files::create_dir,
            commands::files::create_file,
            commands::files::create_dirs,
            commands::files::open_item,
            commands::jobs_cmds::copy_items,
            commands::jobs_cmds::move_items,
            commands::jobs_cmds::delete_items,
            commands::jobs_cmds::restore_trash,
            commands::jobs_cmds::cancel_job,
            commands::jobs_cmds::pause_job,
            commands::jobs_cmds::resume_job,
            commands::locks_cmds::find_file_locks,
            commands::locks_cmds::release_file_locks,
            commands::drives::get_drives,
            commands::drives::get_volume,
            commands::drives::get_known_folder,
            commands::drives::get_cloud_roots,
            commands::drives::get_quick_access,
            commands::img_cmds::img_compress,
            commands::img_cmds::img_watermark,
            commands::img_cmds::img_convert,
            commands::img_cmds::img_resize,
            commands::img_cmds::img_montage,
            commands::pdf_cmds::pdf_page_count,
            commands::pdf_cmds::pdf_merge,
            commands::pdf_cmds::pdf_split,
            commands::pdf_cmds::pdf_watermark,
            commands::pdf_cmds::pdf_extract_pages,
            commands::pdf_cmds::pdf_remove_pages,
            commands::pdf_cmds::pdf_rotate,
            commands::pdf_cmds::pdf_compress,
            commands::pdf_cmds::pdf_insert_blank,
            commands::pdf_cmds::pdf_encrypt,
            commands::pdf_cmds::pdf_decrypt,
            commands::pdf_cmds::ensure_available_dir,
            commands::pdf_cmds::write_png_b64,
            commands::office_cmds::office_to_pdf,
            commands::office_cmds::clean_office_meta,
            commands::office_cmds::office_to_text,
            commands::text_cmds::convert_encoding,
            commands::text_cmds::merge_csv,
            commands::text_cmds::merge_texts,
            commands::text_cmds::merge_xlsx,
            commands::text_cmds::split_xlsx,
            commands::text_cmds::xlsx_sheet_info,
            commands::text_cmds::zip_files,
            commands::text_cmds::save_text_file,
            commands::worklog_cmds::worklog_get_month,
            commands::worklog_cmds::worklog_set_day,
            commands::worklog_cmds::worklog_search,
            commands::worklog_cmds::worklog_export_xlsx,
            commands::clipboard::set_clipboard_text,
            commands::text_cmds::export_listing,
            commands::archive_cmds::extract_archives,
            commands::filetools_cmds::hash_files,
            commands::filetools_cmds::verify_sums_file,
            commands::filetools_cmds::set_file_meta,
            commands::filetools_cmds::create_link,
            commands::filetools_cmds::split_file,
            commands::filetools_cmds::combine_parts,
            commands::filetools_cmds::convert_eol,
            commands::filetools_cmds::save_sums_file,
            commands::analyze_cmds::find_duplicates,
            commands::analyze_cmds::scan_empty,
            commands::analyze_cmds::dir_sizes,
            commands::analyze_cmds::compare_dirs,
            commands::config_cmds::get_settings,
            commands::config_cmds::save_settings,
            commands::config_cmds::shot_save_prefs,
            commands::system_info::system_info,
            commands::system_info::is_remote_session,
            commands::system_info::double_click_time,
            commands::fonts::list_system_fonts,
            commands::config_cmds::cliphist_save_size,
            commands::config_cmds::get_launch_args,
            commands::cli_cmds::cli_take_open,
            commands::cli_cmds::cli_open_ack,
            commands::cli_cmds::cli_query_reply,
            commands::cli_cmds::cli_exe_path,
            commands::cli_cmds::cli_open_terminal,
            commands::config_cmds::list_workspaces,
            commands::config_cmds::load_workspace,
            commands::config_cmds::save_workspace,
            commands::config_cmds::delete_workspace,
            commands::config_cmds::rename_workspace,
            commands::config_cmds::export_config,
            commands::config_cmds::import_config,
            commands::config_cmds::config_backup_list,
            commands::config_cmds::config_backup_create,
            commands::config_cmds::config_backup_restore,
            commands::config_cmds::config_backup_delete,
            commands::config_cmds::cloud_backup_status,
            commands::config_cmds::cloud_backup_password_set,
            commands::config_cmds::cloud_backup_test,
            commands::config_cmds::cloud_backup_list,
            commands::config_cmds::cloud_backup_upload,
            commands::config_cmds::cloud_backup_restore,
            commands::config_cmds::cloud_backup_delete,
            // 开机自启开关 + 在资源管理器定位集中配置（设置 → 配置，2026-11-15）
            commands::config_cmds::autostart_set,
            commands::config_cmds::open_config_folder,
            // 诊断日志（设置 → 诊断日志，2026-12-29）
            commands::diag_cmds::diag_read,
            commands::diag_cmds::diag_log,
            commands::diag_cmds::diag_mark,
            commands::diag_cmds::diag_clear,
            commands::diag_cmds::diag_verbose,
            commands::diag_cmds::diag_open_folder,
            commands::diag_cmds::diag_storage,
            commands::diag_cmds::diag_set_keep_days,
            commands::diag_cmds::diag_report,
            // 工具使用统计（settings.json toolStats 字段，Rust 端独有写权）
            commands::config_cmds::stats_bump,
            commands::config_cmds::stats_get,
            commands::config_cmds::stats_reset,
            commands::update::fetch_update_manifest,
            commands::update::spawn_update_watchdog,
            commands::terminal::open_terminal,
            commands::watch::watch_dir,
            commands::watch::unwatch_dir,
            commands::search::search_dir,
            commands::search::search_all,
            commands::search::suggest_paths,
            commands::search::cancel_search,
            commands::index::index_status,
            commands::index::enable_index_mode,
            commands::index::disable_index_mode,
            commands::clipboard::set_clipboard_files,
            commands::clipboard::get_clipboard_files,
            commands::clipboard::clear_clipboard,
            commands::icons::get_file_icons,
            commands::icons::get_thumbnails,
            commands::icons::get_overlay_handlers,
            commands::icons::get_overlay_badges,
            commands::drives::get_sync_root_status,
            commands::preview::preview_read_text,
            commands::preview::preview_extract_office,
            commands::preview::preview_list_archive,
            commands::preview::preview_tiff_data_url,
            commands::preview::preview_doc_pdf,
            commands::preview_win::pv_open,
            commands::preview_win::pv_take_init,
            commands::preview_win::pv_ready,
            commands::preview_win::pv_close,
            commands::preview_win::pv_recede,
            commands::preview_win::pv_save_layout,
            commands::native::show_context_menu,
            commands::native::start_drag,
            commands::native::set_border_color,
            commands::shot::shot_begin,
            commands::shot::shot_close,
            commands::shot::shot_copy,
            commands::shot::shot_copy_crop,
            commands::shot::shot_copy_raw,
            commands::shot::shot_frame,
            commands::shot_gif::shot_gif_begin,
            commands::shot_gif::shot_bar_resize,
            commands::shot_gif::shot_gif_control,
            commands::shot_gif::shot_gif_launch,
            commands::shot::shot_nudge_cursor,
            commands::shot::shot_ocr,
            commands::shot::shot_pin_drag_start,
            commands::shot::shot_pin_drag_stop,
            commands::shot::shot_ready,
            commands::shot::shot_page_ready,
            commands::shot::shot_pin,
            commands::shot::shot_pin_crop,
            commands::shot::shot_pin_raw,
            commands::shot::shot_save_data,
            commands::shot::shot_save_raw,
            commands::shot::shot_stage_crop,
            commands::shot::shot_stage_raw,
            commands::hotkeys::hotkeys_sync,
            commands::recyclebin::recyclebin_list,
            commands::recyclebin::recyclebin_restore,
            commands::recyclebin::recyclebin_delete,
            commands::cliphist::cliphist_configure,
            commands::cliphist::cliphist_list,
            commands::cliphist::cliphist_sources,
            commands::cliphist::cliphist_write_back,
            commands::cliphist::cliphist_set_pin,
            commands::cliphist::cliphist_delete,
            commands::cliphist::cliphist_clear_recent,
            commands::cliphist::cliphist_hide,
            commands::cliphist::cliphist_toggle,
            commands::cliphist::cliphist_set_pinned,
            commands::cliphist::cliphist_debug_state,
            commands::cliphist::cliphist_set_maximized,
            commands::cliphist::cliphist_open_settings,
            commands::cliphist::cliphist_paste_to_pane,
            commands::cliphist::cliphist_merge_paste,
            commands::cliphist::cliphist_get_image,
            commands::cliphist::cliphist_ocr,
            commands::cliphist::cliphist_set_fav,
            commands::cliphist::cliphist_export,
            commands::cliphist::cliphist_import,
            commands::shot_scroll::shot_scroll_begin,
            commands::shot_scroll::shot_scroll_launch,
            commands::shot_scroll::shot_scroll_chunk,
            commands::shot_scroll::shot_scroll_control,
            commands::shot_scroll::shot_result_copy,
            commands::shot_scroll::shot_result_reveal,
            commands::shot_scroll::shot_result_save,
            commands::shot_scroll::shot_pin_file,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    app.run(|_app, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
            winstate::save_current(_app);
            diag::info("session", "exit");
        }
    });
}
