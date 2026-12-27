//! 配置与工作区命令（§6.9）：settings.json + workspaces/*.json。

use serde_json::Value;

use crate::config::{
    atomic_write_json, config_root, load_settings_doc, load_settings_doc_at, sanitize_name,
    workspaces_dir, write_settings_doc, write_settings_doc_at,
};

/// 启动参数（--bench <dir> 内存基准模式等）
#[tauri::command]
pub fn get_launch_args() -> Vec<String> {
    crate::LAUNCH_ARGS.get().cloned().unwrap_or_default()
}

/// 主档缺失/损坏自动从 .bak 自愈（config::load_settings_doc）；两边都不可用
/// 返回 Null（IPC 契约：前端以 DEFAULT_SETTINGS 兜底）
#[tauri::command]
pub fn get_settings() -> Value {
    load_settings_doc().unwrap_or(Value::Null)
}

/// 全局置顶路径清单（2026-12-08 用户需求）：读 settings.json `pinnedFiles`
/// 数组（字符串项过滤，小写归一 + 去重，上限 200 尾部保留）。启动时填
/// AppState.pinned 的初始值；磁盘档缺失/损坏 = 空清单
pub fn load_pinned_from_disk() -> Vec<String> {
    pinned_from_value(&load_settings_doc().unwrap_or(Value::Null))
}

fn pinned_from_value(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(arr) = v.get("pinnedFiles").and_then(|x| x.as_array()) {
        for item in arr {
            if let Some(p) = item.as_str() {
                let k = p.to_lowercase();
                if !out.contains(&k) {
                    out.push(k);
                }
            }
        }
    }
    if out.len() > 200 {
        out.drain(..out.len() - 200);
    }
    out
}

/// 置顶缓存刷新（save_settings / import_config 落盘后调用）：以磁盘最新档
/// 覆盖进程内缓存。save_settings 命令在返回前刷新——前端置顶动作「先冲刷
/// 落盘再刷新列表」的时序契约依赖此点（列表刷新的 list_dir 必读到新序）
pub fn refresh_pinned_cache(app: &tauri::AppHandle) {
    use tauri::Manager;
    let state = app.state::<crate::AppState>();
    let next = pinned_from_value(&load_settings_doc().unwrap_or(Value::Null));
    *state.pinned.lock().unwrap_or_else(|p| p.into_inner()) = next;
}

/// 截图标注偏好：白名单键补丁式 read-modify-write——轻量截图页拿不到主窗
/// 完整设置对象，整对象回写会覆盖掉其他键；只写传入且在白名单内的键。
/// 键 = 阴影/边框装饰三键 + 滚轮调节持久化的逐类型宽度五键
/// （shotStrokeW 线形/shotTextFont 字号/shotStepW 序号圈/shotMosaicW
/// 马赛克格/shotBlurAlpha 模糊不透明度，2026-10-30「滚轮记忆」定案）。
/// async + blocking：settings.json 可达上百 KB（含菜单布局），读改写整段
/// 在主线程会卡标注滚轮调节的收尾（2026-11-01 响应速度优化）
#[tauri::command]
pub async fn shot_save_prefs(prefs: Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || shot_save_prefs_blocking(prefs))
        .await
        .map_err(|e| format!("保存线程失败：{e}"))?
}

fn shot_save_prefs_blocking(prefs: Value) -> Result<(), String> {
    const ALLOWED: &[&str] = &[
        "shotShadowW",
        "shotBorderW",
        "shotBorderColor",
        "shotStrokeW",
        "shotTextFont",
        "shotStepW",
        "shotMosaicW",
        "shotBlurAlpha",
    ];
    let Some(map) = prefs.as_object() else {
        return Err("prefs 必须是键值对象".into());
    };
    let mut v = load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or("settings.json 结构异常")?;
    for (k, val) in map {
        if ALLOWED.contains(&k.as_str()) {
            obj.insert(k.clone(), val.clone());
        }
    }
    write_settings_doc(&v)
}

/// 剪贴板浮窗尺寸持久化（§3.7，2026-10-31 边缘拖拽调宽高）：白名单补丁
/// cliphistWinW/H（逻辑 px），与 shot_save_prefs 同法 RMW——浮窗页拿不到
/// 主窗完整设置对象，防覆盖；同因走 blocking 线程
#[tauri::command]
pub async fn cliphist_save_size(width: f64, height: f64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || cliphist_save_size_blocking(width, height))
        .await
        .map_err(|e| format!("保存线程失败：{e}"))?
}

/// pub(crate)：呼出安全钳制（cliphist::toggle_clip_window）就地回写自愈毒值
pub(crate) fn cliphist_save_size_blocking(width: f64, height: f64) -> Result<(), String> {
    let mut v = load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or("settings.json 结构异常")?;
    obj.insert(
        "cliphistWinW".into(),
        Value::from(width.round().clamp(360.0, 1200.0)),
    );
    obj.insert(
        "cliphistWinH".into(),
        Value::from(height.round().clamp(300.0, 1500.0)),
    );
    write_settings_doc(&v)
}

/// 由轻量窗口补丁命令/退出钩子直写 settings.json 的键（shot_save_prefs 八键 +
/// cliphist_save_size 两键 + winstate::save_current 退出落盘的 windowState）。
/// save_settings 落盘时**保留磁盘值**——主窗
/// store 启动时加载、此后不再重读，整对象覆盖会把这些键回滚到启动时的旧值
/// （2026-11-01 审查修复：截图滚轮调节 → 主窗任意设置变更，调节即被回滚）
const PATCH_OWNED_KEYS: &[&str] = &[
    "shotShadowW",
    "shotBorderW",
    "shotBorderColor",
    "shotStrokeW",
    "shotTextFont",
    "shotStepW",
    "shotMosaicW",
    "shotBlurAlpha",
    "cliphistWinW",
    "cliphistWinH",
    // 主窗几何（winstate.rs 关窗/退出钩子直写）：前端 store 持有启动时副本，
    // 整对象覆盖会把上次会话的尺寸位置回滚——与 cliphistWinW/H 同理
    "windowState",
    // 工具使用统计数据（stats.rs record 读改写，前端/截图窗/剪贴板线程多端
    // 写入）：前端 store 只经 stats_get 读、永不写，save_settings 保磁盘值
    crate::stats::FIELD,
    // 使用量遥测（telemetry.rs 后台线程直写，2026-12-08）：安装 ID 与上次
    // 上报日期为 Rust 独有写权，防前端整对象保存回滚（enabled 键归前端所有）
    crate::telemetry::ID_KEY,
    crate::telemetry::LAST_DAY_KEY,
    // 预览独立窗几何/布局形状（preview_win.rs pv_save_geometry/pv_save_layout
    // 直写，Rust 独有写权；2026-12-19 起前端 payload 不再携带这两键——store
    // 陈旧副本经 save_settings 竞态顶掉磁盘新值实测复现。此兜底仅防御未来
    // payload 误带）
    "pvWindowGeom",
    "pvWindowLayout",
];

#[tauri::command]
pub async fn save_settings(app: tauri::AppHandle, json: Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (r, look_changed) = save_settings_blocking(json);
        // 置顶缓存随写盘刷新（返回前完成，前端「冲刷 → 刷新列表」的时序
        // 契约依赖此点；刷新失败不阻断保存结果）
        refresh_pinned_cache(&app);
        // 预览界面窗 / 剪贴板浮窗设置实时跟随（预览窗 2026-12-19；剪贴板
        // 2026-12-27 用户需求「剪贴板的主题也要适应主题变化」——此前浮窗只在
        // 启动与导入配置时读设置，主窗换明暗 / 皮肤 / 毛玻璃后要重开才生效）：
        // 主窗保存设置落盘后定点广播，两窗各自防抖重读（读磁盘，故必须在
        // write_settings_doc 之后发）；无窗在场时 emit 无接收者静默，零成本。
        // 仅当 LOOK_KEYS 中有键真的变了才发——主窗 update 逐次全量落盘（翻
        // 文件夹、滚动列表都触发），不过滤则两窗随每次导航空转一轮重载
        if r.is_ok() && look_changed {
            use tauri::Emitter;
            let _ = app.emit_to(
                crate::commands::preview_win::PV_LABEL,
                "settings-changed",
                (),
            );
            let _ = app.emit_to(crate::cliphist::CLIPHIST_LABEL, "settings-changed", ());
        }
        r
    })
    .await
    .map_err(|e| format!("保存线程失败：{e}"))?
}

/// 决定子窗口外观的设置键（settings-changed 定点广播的触发面）：明暗 / 皮肤 /
/// 语言 / 缩放 / 字体 / 度量 / 强调色 / 性能动效 / 毛玻璃开关·图案·参数。
/// 与预览界面窗 load 重放项、剪贴板浮窗 rehydrate 消费项同口径，改一处须同步
const LOOK_KEYS: &[&str] = &[
    "theme",
    "skin",
    "lang",
    "uiZoom",
    "fontUi",
    "fontFace",
    "uiRadius",
    "uiGap",
    "accent",
    "fxGlass",
    "fxAnim",
    "windowGlass",
    "glassBg",
    "glassBgCustom",
    "glassBgVeil",
    "glassBlur",
    "glassFrost",
    "glassPopBlur",
    "glassPopFrost",
];

/// 合并落盘，返回（结果，外观键是否有变化）：外观变化 = 写盘文档与写前磁盘
/// 档在 LOOK_KEYS 任一键上取值不同
fn save_settings_blocking(json: Value) -> (Result<(), String>, bool) {
    // 合并落盘：以磁盘现档为底（损坏时自动从 .bak 自愈）、incoming 覆盖，
    // 补丁键回填磁盘值；原子写 + 写前快照 .bak。RMW 互斥：与 pv_save_geometry
    // /pv_save_layout 同锁，防「读盘早于对方写盘」窗口把新几何整段顶掉
    let run = || -> Result<bool, String> {
        let _rmw = crate::config::settings_rmw_lock()
            .lock()
            .map_err(|e| e.to_string())?;
        let disk = load_settings_doc().unwrap_or_else(|| serde_json::json!({}));
        let mut merged = disk.clone();
        if let (Some(m), Some(n)) = (merged.as_object_mut(), json.as_object()) {
            for (k, v) in n {
                m.insert(k.clone(), v.clone());
            }
        } else {
            merged = json;
        }
        if let Some(m) = merged.as_object_mut() {
            for k in PATCH_OWNED_KEYS {
                if let Some(v) = disk.get(k) {
                    m.insert((*k).to_string(), v.clone());
                }
            }
        }
        let look_changed = LOOK_KEYS.iter().any(|k| merged.get(k) != disk.get(k));
        write_settings_doc(&merged)?;
        Ok(look_changed)
    };
    match run() {
        Ok(look_changed) => (Ok(()), look_changed),
        Err(e) => (Err(e), false),
    }
}

/// 工具使用统计上报一次（2026-12-03 用户需求）：键与口径单一来源
/// lib/toolStats.ts；写入 = stats::record 读改写（开关/保留天数读档裁决，
/// 与 save_settings 并发窗口同补丁键口径）。失败静默——统计永不影响主流程
#[tauri::command]
pub async fn stats_bump(
    app: tauri::AppHandle,
    key: String,
    files: Option<i64>,
    bytes: Option<i64>,
) -> Result<(), String> {
    let files = files.unwrap_or(0);
    let bytes = bytes.unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || crate::stats::record(&key, files, bytes))
        .await
        .map_err(|e| format!("统计写入线程失败：{e}"))?;
    // 统计页实时刷新：任何写入后广播最新快照（无监听窗口时空操作）
    crate::stats::notify(&app);
    Ok(())
}

/// 读取统计快照（统计整页挂载时拉取；含缺字段归一化，不落盘）
#[tauri::command]
pub async fn stats_get() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(crate::stats::snapshot(
            &load_settings_doc().unwrap_or_else(|| serde_json::json!({})),
            &crate::stats::today_str(),
        ))
    })
    .await
    .map_err(|e| format!("统计读取线程失败：{e}"))?
}

/// 清空统计数据（统计页「清空」钮，confirmDialog 二次确认后调用）
#[tauri::command]
pub async fn stats_reset() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(crate::stats::reset)
        .await
        .map_err(|e| format!("统计清空线程失败：{e}"))?
}

#[tauri::command]
pub fn list_workspaces() -> Vec<String> {
    let dir = workspaces_dir();
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| {
                    let p = e.path();
                    if p.extension().is_some_and(|x| x == "json") {
                        p.file_stem().map(|s| s.to_string_lossy().into_owned())
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

#[tauri::command]
pub fn load_workspace(name: String) -> Result<Value, String> {
    let p = workspaces_dir().join(format!("{}.json", sanitize_name(&name)));
    let s = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_workspace(name: String, tree: Value) -> Result<(), String> {
    let p = workspaces_dir().join(format!("{}.json", sanitize_name(&name)));
    let doc = serde_json::json!({ "name": sanitize_name(&name), "tree": tree });
    // 原子写：临时文件 + rename（§6.9）
    let tmp = p.with_extension("json.tmp");
    serde_json::to_string_pretty(&doc)
        .map_err(|e| e.to_string())
        .and_then(|s| std::fs::write(&tmp, s).map_err(|e| e.to_string()))?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_workspace(name: String) -> Result<(), String> {
    let p = workspaces_dir().join(format!("{}.json", sanitize_name(&name)));
    std::fs::remove_file(p).map_err(|e| e.to_string())
}

/// 重命名前置校验（纯函数，cargo test 锁定冲突口径）：旧档必须存在、
/// 新名不得与现有档同名（重命名绝不静默覆盖，与 save_workspace 的
/// 「保存即覆盖」语义区分）
fn rename_check(src_exists: bool, dst_exists: bool, old: &str, new: &str) -> Result<(), String> {
    if !src_exists {
        return Err(format!("方案“{old}”不存在"));
    }
    if dst_exists {
        return Err(format!("方案“{new}”已存在，请换一个名字"));
    }
    Ok(())
}

/// 重命名布局方案（2026-11-11）：文档内 name 字段同步改写后落新档、删旧档。
/// 先写新档（临时文件 + rename 原子落盘）再删旧档——中途崩溃最多残留双档，
/// 不会丢方案
#[tauri::command]
pub fn rename_workspace(old: String, new: String) -> Result<(), String> {
    let new = sanitize_name(&new);
    if new == "未命名" {
        return Err("方案名不能为空".into());
    }
    let dir = workspaces_dir();
    let src = dir.join(format!("{}.json", sanitize_name(&old)));
    let dst = dir.join(format!("{new}.json"));
    rename_check(
        src.exists(),
        dst.exists(),
        sanitize_name(&old).as_str(),
        new.as_str(),
    )?;
    let mut v: Value =
        serde_json::from_str(&std::fs::read_to_string(&src).map_err(|e| e.to_string())?)
            .map_err(|e| format!("方案档损坏：{e}"))?;
    if let Some(obj) = v.as_object_mut() {
        obj.insert("name".into(), Value::from(new.clone()));
    }
    let tmp = dst.with_extension("json.tmp");
    serde_json::to_string_pretty(&v)
        .map_err(|e| e.to_string())
        .and_then(|s| std::fs::write(&tmp, s).map_err(|e| e.to_string()))?;
    std::fs::rename(&tmp, &dst).map_err(|e| format!("写入失败：{e}"))?;
    std::fs::remove_file(&src).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::rename_check;

    #[test]
    fn rename_rejects_missing_src_and_collision() {
        assert!(rename_check(true, false, "a", "b").is_ok());
        assert_eq!(
            rename_check(false, false, "a", "b").unwrap_err(),
            "方案“a”不存在"
        );
        assert_eq!(
            rename_check(true, true, "a", "b").unwrap_err(),
            "方案“b”已存在，请换一个名字"
        );
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub workspaces: usize,
    pub source_settings_path: String,
}

/// 组装配置包（root 可注入供 cargo test）：settings.json（损坏时 .bak 自愈）
/// + 全部工作区 + 工作日历日志；返回 (包, 方案数)。坏档方案跳过不阻断
fn build_bundle(root: &std::path::Path) -> (Value, usize) {
    let settings = load_settings_doc_at(root).unwrap_or_else(|| serde_json::json!({}));

    let dir = root.join("workspaces");
    let mut workspaces = serde_json::Map::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.extension().is_some_and(|x| x == "json") {
                let name = p.file_stem().map(|s| s.to_string_lossy().into_owned());
                if let Some(name) = name
                    && let Ok(content) = std::fs::read_to_string(&p)
                    && let Ok(v) = serde_json::from_str::<Value>(&content)
                {
                    workspaces.insert(name, v);
                }
            }
        }
    }
    let ws_count = workspaces.len();

    let exported_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // 工作日历日志（2026-11-13 新功能）随配置包导出：无文件/损坏 → null 不阻断
    let worklog = std::fs::read_to_string(root.join("worklog.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let bundle = serde_json::json!({
        "app": "x-dir",
        "version": 1,
        "exportedAt": exported_at,
        "settings": settings,
        "workspaces": workspaces,
        "worklog": worklog,
    });
    (bundle, ws_count)
}

/// 导出配置：settings.json + 全部工作区打包为单个 JSON（version 字段供后续导入对齐）。
#[tauri::command]
pub fn export_config(path: String) -> Result<ExportSummary, String> {
    let root = config_root();
    let (bundle, ws_count) = build_bundle(&root);
    // 原子写：临时文件 + rename
    let tmp = std::path::Path::new(&path).with_extension("json.tmp");
    serde_json::to_string_pretty(&bundle)
        .map_err(|e| e.to_string())
        .and_then(|s| std::fs::write(&tmp, s).map_err(|e| e.to_string()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("写入失败：{e}"))?;

    Ok(ExportSummary {
        workspaces: ws_count,
        source_settings_path: root.join("settings.json").to_string_lossy().into_owned(),
    })
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub workspaces: usize,
    pub imported_settings: bool,
}

/// 开机自启开关（2026-11-15）：单一事实源 = settings.json 的 autostart 字段
/// （随「配置 → 导出/导入」迁移），注册表 HKCU Run 键是派生态——本命令只
/// 负责把事实源当前值刷进注册表；启动与导入后由 apply_autostart_pref 回放
#[tauri::command]
pub fn autostart_set(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let m = app.autolaunch();
    let r = if enabled { m.enable() } else { m.disable() };
    r.map_err(|e| format!("开机自启写入失败：{e}"))
}

/// 读取 settings.json 的 autostart 偏好（纯函数，缺键/损坏回落 false；
/// 损坏时经 load_settings_doc_at 从 .bak 自愈——否则启动回放会把注册表
/// 键误抹成 false，重启一次就丢一项偏好）
fn autostart_pref(root: &std::path::Path) -> bool {
    load_settings_doc_at(root)
        .and_then(|v| v.get("autostart").and_then(|x| x.as_bool()))
        .unwrap_or(false)
}

/// 启动/导入配置后回放开机自启注册表（幂等：enable 覆写当前 exe 路径，
/// disable 删不存在的键亦无害）——注册表可能被用户/清理工具手动删键，
/// 每次启动按事实源拉齐一次
pub fn apply_autostart_pref(app: &tauri::AppHandle) {
    let on = autostart_pref(&config_root());
    use tauri_plugin_autostart::ManagerExt;
    let m = app.autolaunch();
    let r = if on { m.enable() } else { m.disable() };
    if let Err(e) = r {
        log::warn!("开机自启偏好回放失败：{e}");
    }
}

#[cfg(test)]
mod autostart_tests {
    use super::autostart_pref;

    #[test]
    fn autostart_pref_reads_bool_and_tolerates_missing_or_broken() {
        let dir = std::env::temp_dir().join(format!("xdir_cfgtest_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // 缺文件 → false
        assert!(!autostart_pref(&dir));
        // 布尔正常读取
        std::fs::write(
            dir.join("settings.json"),
            r#"{"autostart":true,"theme":"dark"}"#,
        )
        .unwrap();
        assert!(autostart_pref(&dir));
        // 非布尔值/坏 JSON → false
        std::fs::write(dir.join("settings.json"), r#"{"autostart":"yes"}"#).unwrap();
        assert!(!autostart_pref(&dir));
        std::fs::write(dir.join("settings.json"), "not json").unwrap();
        assert!(!autostart_pref(&dir));
        std::fs::remove_dir_all(&dir).ok();
    }
}

#[cfg(test)]
mod bundle_tests {
    use super::{apply_bundle, build_bundle};
    use crate::config::write_settings_doc_at;
    use serde_json::{Value, json};

    fn tmp_root(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("xdir_bundle_{tag}_{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn write_ws(root: &std::path::Path, name: &str, v: &Value) {
        let dir = root.join("workspaces");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{name}.json")), v.to_string()).unwrap();
    }

    fn read_json(p: &std::path::Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
    }

    #[test]
    fn build_bundle_roundtrips_settings_workspaces_worklog() {
        let root = tmp_root("build");
        write_settings_doc_at(&root, &json!({"theme": "dark"})).unwrap();
        write_ws(&root, "方案A", &json!({"name": "方案A", "tree": {"x": 1}}));
        // 坏档方案跳过不阻断
        std::fs::write(root.join("workspaces").join("broken.json"), "{bad").unwrap();
        std::fs::write(root.join("worklog.json"), r#"{"days":[]}"#).unwrap();

        let (bundle, count) = build_bundle(&root);
        assert_eq!(count, 1);
        assert_eq!(bundle.get("app"), Some(&json!("x-dir")));
        assert_eq!(bundle.get("version"), Some(&json!(1)));
        assert_eq!(bundle.get("settings"), Some(&json!({"theme": "dark"})));
        assert_eq!(bundle.get("worklog"), Some(&json!({"days":[]})));
        let wss = bundle.get("workspaces").unwrap().as_object().unwrap();
        assert_eq!(wss.len(), 1);
        assert!(wss.contains_key("方案A"));
        assert!(!wss.contains_key("broken"));
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn apply_bundle_writes_workspaces_then_settings_and_counts() {
        let root = tmp_root("apply");
        let bundle = json!({
            "app": "x-dir",
            "version": 1,
            "settings": {"theme": "light", "uiZoom": 1.2},
            "workspaces": {
                "方案A": {"name": "方案A", "tree": {}},
                "b": {"name": "b", "tree": {}}
            },
            "worklog": {"days": [{"date": "2026-11-26"}]}
        });
        let summary = apply_bundle(&root, &bundle).unwrap();
        assert_eq!(summary.workspaces, 2);
        assert!(summary.imported_settings);
        let ws_dir = root.join("workspaces");
        assert_eq!(
            read_json(&ws_dir.join("方案A.json")),
            json!({"name": "方案A", "tree": {}})
        );
        assert!(ws_dir.join("b.json").exists());
        assert_eq!(
            read_json(&root.join("worklog.json")),
            json!({"days": [{"date": "2026-11-26"}]})
        );
        // settings 走 write_settings_doc_at（内容一致）
        assert_eq!(
            read_json(&root.join("settings.json")),
            json!({"theme": "light", "uiZoom": 1.2})
        );
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn apply_bundle_rejects_wrong_app_newer_version_and_bad_settings() {
        let root = tmp_root("reject");
        let wrong_app = json!({"app": "other", "version": 1, "settings": {}});
        assert!(
            apply_bundle(&root, &wrong_app)
                .unwrap_err()
                .contains("不是 x-dir")
        );
        let newer = json!({"app": "x-dir", "version": 2, "settings": {}});
        assert!(
            apply_bundle(&root, &newer)
                .unwrap_err()
                .contains("版本过新")
        );
        let bad_settings = json!({"app": "x-dir", "version": 1, "settings": 123});
        assert!(
            apply_bundle(&root, &bad_settings)
                .unwrap_err()
                .contains("settings 字段")
        );
        // 三种拒绝都不得动磁盘
        assert!(!root.join("settings.json").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn apply_bundle_rejects_sanitized_name_collision_without_touching_disk() {
        let root = tmp_root("collision");
        let bundle = json!({
            "app": "x-dir",
            "version": 1,
            "settings": {"theme": "dark"},
            "workspaces": {"a/b": {"name": "a/b"}, "a:b": {"name": "a:b"}}
        });
        let err = apply_bundle(&root, &bundle).unwrap_err();
        assert!(err.contains("a/b") && err.contains("a:b"));
        // 碰撞拒绝 = 整包不落地（方案与主档都未写入）
        assert!(!root.join("workspaces").exists());
        assert!(!root.join("settings.json").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn apply_bundle_skips_unnamed_and_allows_missing_settings() {
        let root = tmp_root("skip");
        let bundle = json!({
            "app": "x-dir",
            "version": 1,
            "workspaces": {"未命名": {"name": "未命名"}, "keep": {"name": "keep"}}
        });
        let summary = apply_bundle(&root, &bundle).unwrap();
        assert_eq!(summary.workspaces, 1);
        assert!(!summary.imported_settings);
        assert!(root.join("workspaces").join("keep.json").exists());
        assert!(!root.join("workspaces").join("未命名.json").exists());
        assert!(!root.join("settings.json").exists());
        std::fs::remove_dir_all(&root).ok();
    }
}

/// 在资源管理器中定位集中配置文件（settings.json）：配置域的「打开位置」入口
/// （设置 → 配置）。Rust 侧直调 opener 插件 API，不经前端 revealItemInDir
/// 的 ACL/JS 通道；返回完整路径供前端回执
#[tauri::command]
pub fn open_config_folder() -> Result<String, String> {
    let p = config_root().join("settings.json");
    tauri_plugin_opener::reveal_item_in_dir(&p).map_err(|e| format!("打开失败：{e}"))?;
    Ok(p.to_string_lossy().into_owned())
}

/// 应用配置包到指定配置根（root 可注入供 cargo test；export 的逆向）。
/// 写入顺序 = 方案 → worklog → **settings 最后（提交点）**：方案/日志写失败时
/// 主档不动，前端不会 load 到半包状态、也不会拿旧态把半包覆盖回磁盘（旧序
/// settings 先落，中途失败即设置已换、方案缺失的不一致态）。仅接受
/// app == "x-dir" 的导出；version 高于当前实现时拒绝（防未知结构静默破坏）；
/// 方案名清洗后碰撞（手改包才可能出现）直接拒绝，不静默后者覆盖前者
fn apply_bundle(root: &std::path::Path, v: &Value) -> Result<ImportSummary, String> {
    if v.get("app").and_then(|x| x.as_str()) != Some("x-dir") {
        return Err("不是 x-dir 导出的配置文件".into());
    }
    let ver = v.get("version").and_then(|x| x.as_u64()).unwrap_or(1);
    if ver > 1 {
        return Err(format!("配置版本过新（v{ver}），请升级程序后再导入"));
    }
    if let Some(settings) = v.get("settings")
        && !settings.is_object()
    {
        return Err("配置包缺少有效的 settings 字段".into());
    }
    let mut ws_count = 0usize;
    if let Some(wss) = v.get("workspaces").and_then(|x| x.as_object()) {
        // 清洗碰撞预检：两个不同原名清洗出同一文件名时拒绝整包导入
        // （serde_json 解析后键必唯一，命中即意味着跨名碰撞）
        let mut seen: std::collections::HashMap<String, String> = std::collections::HashMap::new();
        for name in wss.keys() {
            let safe = sanitize_name(name);
            if safe == "未命名" {
                continue;
            }
            if let Some(prev) = seen.get(&safe) {
                return Err(format!(
                    "配置包内方案名「{prev}」与「{name}」处理后同名，请修正后再导入"
                ));
            }
            seen.insert(safe, name.clone());
        }
        let dir = root.join("workspaces");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建目录失败：{e}"))?;
        for (name, tree) in wss {
            let safe = sanitize_name(name);
            if safe == "未命名" {
                continue;
            }
            atomic_write_json(&dir.join(format!("{safe}.json")), tree)?;
            ws_count += 1;
        }
    }
    // 工作日历日志可选恢复：包内无 worklog 键（旧版导出）时不动现有日志
    if let Some(wl) = v.get("worklog").filter(|wl| wl.is_object()) {
        atomic_write_json(&root.join("worklog.json"), wl)?;
    }
    // settings 最后写 = 提交点（带 .bak 快照的原子写）。机器本地键剥离
    // （2026-12-08 审计）：windowState 跨机恢复可能越屏；telemetryId 跨机
    // 导入会让遥测安装 ID 归属混叠——导入机按缺键自愈（窗口默认尺寸 /
    // 遥测重建 ID），export 侧保留原值以便同机重装恢复
    if let Some(settings) = v.get("settings") {
        if let Some(obj) = settings.as_object() {
            let mut cleaned = obj.clone();
            cleaned.remove("windowState");
            cleaned.remove("telemetryId");
            write_settings_doc_at(root, &Value::Object(cleaned))?;
        } else {
            write_settings_doc_at(root, settings)?;
        }
    }
    Ok(ImportSummary {
        workspaces: ws_count,
        imported_settings: v.get("settings").is_some(),
    })
}

/// 导入配置包：校验后整体覆盖 settings.json 与 workspaces/*.json。
/// 成功后广播 config-imported（2026-11-11 审计补）：常驻剪贴板浮窗是独立
/// WebView、不随主窗设置热重载——导入含主题/直接粘贴偏好变更时由本事件
/// 触发浮窗重读 settings 立即跟随
#[tauri::command]
pub fn import_config(app: tauri::AppHandle, path: String) -> Result<ImportSummary, String> {
    use tauri::Emitter;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("读取失败：{e}"))?;
    let v: Value = serde_json::from_str(&text).map_err(|e| format!("不是有效的 JSON：{e}"))?;
    let summary = apply_bundle(&config_root(), &v)?;
    // 置顶缓存随导入刷新（导入整体覆盖 settings.json，缓存可能整体换档）
    refresh_pinned_cache(&app);
    let _ = app.emit("config-imported", ());
    Ok(summary)
}

// ── 配置备份清单/手动备份/恢复（2026-12-09 用户需求「设置里面要支持手动
// 备份配置文件……备份记录要支持在设置中查看备份清单，并选择其中一个恢复」；
// 升级自动备份同日已在 config_backup.rs 落地，三者共用 backups/ 与 20 份轮换） ──

use crate::config_backup::{self, BackupMeta};

/// 备份清单（设置 → 配置页拉取）：按内嵌时间戳新到旧
#[tauri::command]
pub fn config_backup_list() -> Vec<BackupMeta> {
    config_backup::list_backups(&config_root())
}

/// 手动备份一次（设置 → 配置「立即备份」）：整份快照 config/。保留上限读
/// settings.json `backupMaxKeep`（钳制 1–100，默认 20）。目录复制可能上百
/// 文件，blocking 线程执行防卡 UI
#[tauri::command]
pub async fn config_backup_create() -> Result<BackupMeta, String> {
    tauri::async_runtime::spawn_blocking(|| {
        config_backup::create_backup(
            &config_root(),
            config_backup::BackupKind::Manual,
            None,
            env!("CARGO_PKG_VERSION"),
            config_backup::max_keep_pref(),
        )
    })
    .await
    .map_err(|e| format!("备份线程失败：{e}"))?
}

/// 恢复备份（设置 → 配置清单行「恢复」）：当前配置先自动快照一份
/// prerestore 安全备份（恢复可逆）→ 备份回灌（同名覆盖、多余保留）→
/// 置顶缓存刷新 + 广播 config-imported（主窗热重载设置、剪贴板浮窗跟随）
#[tauri::command]
pub async fn config_backup_restore(app: tauri::AppHandle, name: String) -> Result<(), String> {
    use tauri::Emitter;
    tauri::async_runtime::spawn_blocking(move || {
        config_backup::restore_backup(
            &config_root(),
            &name,
            env!("CARGO_PKG_VERSION"),
            config_backup::max_keep_pref(),
        )?;
        refresh_pinned_cache(&app);
        let _ = app.emit("config-imported", ());
        Ok(())
    })
    .await
    .map_err(|e| format!("恢复线程失败：{e}"))?
}

/// 删除一份备份（备份管理界面「删除」）：zip/旧版文件夹双格式按形态删除
#[tauri::command]
pub async fn config_backup_delete(name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::config_backup::delete_backup(&config_root(), &name)
    })
    .await
    .map_err(|e| format!("删除线程失败：{e}"))?
}

// ── WebDAV 云端备份（2026-12-12 用户需求「参考 Cherry Studio 做一个通用的
// WebDAV 云端备份的功能」；协议与流程在 cloud_backup.rs，此处 IPC 形状适配）──

/// 云端凭据状态（设置页回显「已保存」态）：密码只回有无，永不回明文
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudBackupStatus {
    pub has_password: bool,
}

#[tauri::command]
pub fn cloud_backup_status() -> CloudBackupStatus {
    CloudBackupStatus {
        has_password: crate::cloud_backup::load_secret().is_some(),
    }
}

/// 保存/清除云端凭据（设置页密码输入失焦提交；None/空串 = 清除）
#[tauri::command]
pub async fn cloud_backup_password_set(password: Option<String>) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || match password {
        Some(p) if !p.trim().is_empty() => {
            crate::cloud_backup::save_secret(p.trim())?;
            Ok(true)
        }
        _ => {
            crate::cloud_backup::clear_secret();
            Ok(false)
        }
    })
    .await
    .map_err(|e| format!("凭据线程失败：{e}"))?
}

/// 连接测试（设置页「测试连接」）：密码用表单现值，留空回落已存凭据
#[tauri::command]
pub async fn cloud_backup_test(
    url: String,
    user: String,
    password: String,
    dir: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::cloud_backup::test_connection(&url, &user, &password, &dir)
    })
    .await
    .map_err(|e| format!("测试线程失败：{e}"))?
}

/// 云端备份清单（云端备份管理对话框）：PROPFIND 远端目录 + 本地同名法解析
#[tauri::command]
pub async fn cloud_backup_list() -> Result<Vec<BackupMeta>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::cloud_backup::list_cloud(&config_root()))
        .await
        .map_err(|e| format!("清单线程失败：{e}"))?
}

/// 上传一份本地备份到云端（「立即备份」云同步 + 云端管理对话框补传）
#[tauri::command]
pub async fn cloud_backup_upload(name: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::cloud_backup::upload_backup(&config_root(), &name)
    })
    .await
    .map_err(|e| format!("上传线程失败：{e}"))?
}

/// 云端备份恢复：下载 zip → 复用本地恢复链（prerestore 快照 + 原子提交）
/// → 置顶缓存刷新 + 广播 config-imported（与本地恢复同链热重载）
#[tauri::command]
pub async fn cloud_backup_restore(app: tauri::AppHandle, name: String) -> Result<(), String> {
    use tauri::Emitter;
    tauri::async_runtime::spawn_blocking(move || {
        crate::cloud_backup::restore_cloud(
            &config_root(),
            &name,
            env!("CARGO_PKG_VERSION"),
            config_backup::max_keep_pref(),
        )?;
        refresh_pinned_cache(&app);
        let _ = app.emit("config-imported", ());
        Ok(())
    })
    .await
    .map_err(|e| format!("恢复线程失败：{e}"))?
}

/// 删除云端备份副本（DELETE 远端文件；本地副本不受影响）
#[tauri::command]
pub async fn cloud_backup_delete(name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::cloud_backup::delete_cloud(&config_root(), &name)
    })
    .await
    .map_err(|e| format!("删除线程失败：{e}"))?
}
