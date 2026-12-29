//! 目录监控命令（§6.8）：watch_dir / unwatch_dir。
//! 回调内做两件事：失效后端快照 + 推送 dir-changed 脏标记事件。
//! 诊断日志（2026-12-29）：挂载 / 失败 / 每次脏标记（含本轮聚合事件数）
//! 全部入时间线——watcher 事件风暴是「界面自动刷新」问题的第一手证据。

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use super::files::AppError;
use crate::AppState;
use crate::diag;
use crate::fs::entry::path_exists;

#[tauri::command]
pub fn watch_dir(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<(), AppError> {
    if !path_exists(&path) {
        diag::warn("watch", format!("attach fail (not found) path={path}"));
        return Err(AppError::new("E_NOT_FOUND", format!("目录不存在：{path}")));
    }
    let app2 = app.clone();
    let log_path = path.clone();
    state
        .watches
        .watch(&path, move |p, n| {
            diag::info("watch", format!("dir-changed path={p} events={n}"));
            let st = app2.state::<AppState>();
            st.cache
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .invalidate(p);
            let _ = app2.emit("dir-changed", json!({ "path": p }));
        })
        .map_err(|e| {
            diag::warn("watch", format!("attach fail path={log_path} err={e}"));
            AppError::new("E_IO", e)
        })?;
    diag::debug("watch", || {
        format!(
            "attach path={path} ref={} watches={}",
            state.watches.count(&path),
            state.watches.total()
        )
    });
    Ok(())
}

#[tauri::command]
pub fn unwatch_dir(state: State<'_, AppState>, path: String) {
    diag::debug("watch", || {
        format!(
            "detach path={path} ref={} watches={}",
            state.watches.count(&path),
            state.watches.total()
        )
    });
    state.watches.unwatch(&path);
}
