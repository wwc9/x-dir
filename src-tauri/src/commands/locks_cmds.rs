//! 解除占用命令（2026-11-01）：查询占用进程 / 远程关闭句柄。
//! spawn_blocking：全系统句柄枚举十万级 syscall，数百 ms 起，不占主线程。
//! 2026-12-25 占用查询提速：批量共享一次句柄表快照 + 路径间并发 + 逐路径
//! 流式 `locks-progress` 事件（解锁弹窗渐进上屏，不再整批干等 5s 预算）。

use super::files::AppError;
use crate::locks::{self, FileLocks, LocksProgress, ReleaseLocksResult};
use tauri::{AppHandle, Emitter};

#[tauri::command]
pub async fn find_file_locks(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<Vec<FileLocks>, AppError> {
    eprintln!("[locks] find_file_locks enter: {} paths", paths.len());
    let r = tauri::async_runtime::spawn_blocking(move || {
        locks::find_locks_streamed(&paths, &mut |idx: usize, fl: &FileLocks| {
            let _ = app.emit(
                "locks-progress",
                LocksProgress {
                    index: idx,
                    file: fl.clone(),
                },
            );
        })
    })
    .await
    .map_err(|e| AppError::new("E_LOCKS", format!("查询占用线程失败：{e}")))?;
    Ok(r)
}

#[tauri::command]
pub async fn release_file_locks(path: String) -> Result<ReleaseLocksResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || Ok(locks::release_locks(&path)))
        .await
        .map_err(|e| AppError::new("E_LOCKS", format!("解除占用线程失败：{e}")))?
}
