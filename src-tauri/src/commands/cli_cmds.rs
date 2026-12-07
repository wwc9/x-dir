//! CLI 命令（docs/cli-interface.md §8）：冷启动打开指令拉取 + 热转发暂存确认 +
//! 查询应答回传。转发/查询客户端与服务端本体在 cli_instance.rs，这里只做 tauri
//! 命令壳。

/// 前端就绪后拉取打开指令（冷启动暂存 / 热转发暂存二选一，消费即清除）：实例
/// 服务端早于前端就绪，cli-open 事件在启动窗口期会丢，暂存 + 拉取兜底；载荷与
/// 事件同形（热转发带 fid，前端按 fid 去重）
#[tauri::command]
pub fn cli_take_open() -> Option<serde_json::Value> {
    crate::cli_instance::take_open_forward()
}

/// 前端确认已应用 cli-open 事件载荷：按 fid 清除热转发暂存，防拉取兜底重复应用
#[tauri::command]
pub fn cli_open_ack(fid: u64) -> bool {
    crate::cli_instance::ack_open_forward(fid)
}

/// 前端按 cli-query 事件里的 id 回传选中项/目录快照（管道线程 mpsc 一对一）
#[tauri::command]
pub fn cli_query_reply(id: String, data: serde_json::Value) -> bool {
    crate::cli_instance::deliver_query_reply(&id, data)
}

/// 当前主程序 exe 路径（设置「命令参数」页示例命令按它生成）
#[tauri::command]
pub fn cli_exe_path() -> Result<String, String> {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("无法获取程序路径（{e}）"))
}

/// 设置「命令参数」页「打开终端」：新控制台 cmd /K，先 cd 到 exe 目录——页面
/// 里的简写示例（X-Dir.exe …）在该目录下可直接运行。不经 start 中转（start 会
/// 重构命令行吃掉嵌套引号，2026-12-07 实测）；CREATE_NEW_CONSOLE 直接建新控制台。
/// 引号形态：cmd /K 首尾引号成对剥离 → `cd /d "目录" && echo 提示`
#[tauri::command]
pub fn cli_open_terminal() -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    let exe = std::env::current_exe().map_err(|e| format!("无法获取程序路径（{e}）"))?;
    let dir = exe
        .parent()
        .map(|d| d.to_string_lossy().into_owned())
        .ok_or_else(|| "无法获取程序目录".to_string())?;
    let line = format!(
        "cd /d \"{dir}\" && title X-Dir CLI && echo X-Dir 命令行已就绪：设置页的简写示例可直接粘贴运行。"
    );
    // System32 绝对路径：裸名经 PATH 搜索，父进程 cwd 同名 exe 可劫持
    std::process::Command::new(crate::commands::update::system32_exe("cmd.exe"))
        .raw_arg("/K")
        .raw_arg(format!("\"{line}\""))
        .creation_flags(CREATE_NEW_CONSOLE)
        .spawn()
        .map_err(|e| format!("无法启动 cmd（{e}）"))?;
    Ok(())
}
