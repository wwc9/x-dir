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

/// 设置「命令参数」页示例「运行」：在新可见 cmd 窗口执行 "<exe> <args>"，/K
/// 保留窗口看输出（查询类结果、退出码直接可见）。外层 cmd 以 CREATE_NO_WINDOW
/// 隐藏防闪窗，start 弹出可见窗口；raw_arg 绕过 std 自动引号包裹——cmd /K 的
/// 嵌套引号规则靠首尾成对引号剥离（""exe" args"）
#[tauri::command]
pub fn cli_example_run(args: String) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let exe = std::env::current_exe().map_err(|e| format!("无法获取程序路径（{e}）"))?;
    let inner = format!("\"{}\" {}", exe.to_string_lossy(), args);
    std::process::Command::new("cmd")
        .raw_arg("/C")
        .raw_arg(format!("start \"X-Dir CLI\" cmd /K \"{inner}\""))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("无法启动 cmd（{e}）"))?;
    Ok(())
}
