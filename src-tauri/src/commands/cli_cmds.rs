//! CLI 命令（docs/cli-interface.md §8）：冷启动打开指令拉取 + 查询应答回传。
//! 转发/查询客户端与服务端本体在 cli_instance.rs，这里只做 tauri 命令壳。

/// 前端启动早期拉取冷启动打开指令（实例本进程带参建窗时 setup 早于前端就绪，
/// 事件会丢，改拉取）；热转发走 cli-open 事件，两条路在前端 cliBridge 汇合
#[tauri::command]
pub fn cli_take_open() -> Option<crate::cli_instance::OpenForward> {
    crate::cli_instance::take_open_forward()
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
    std::process::Command::new("cmd")
        .raw_arg("/K")
        .raw_arg(format!("\"{line}\""))
        .creation_flags(CREATE_NEW_CONSOLE)
        .spawn()
        .map_err(|e| format!("无法启动 cmd（{e}）"))?;
    Ok(())
}
