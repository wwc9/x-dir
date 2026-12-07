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
