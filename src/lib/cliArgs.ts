// 命令行参数清单（设置「命令参数」页渲染唯一来源；权威定义 = docs/cli-interface.md，
// 改参数须同一提交同步文档 + src-tauri/src/cli.rs + 本清单）。
// 说明文案保持简洁通俗，实现细节（记录点/钳制/互斥细则）以文档为准。
// 中文串直接作数据值、渲染端 t() 间接键——i18nCoverage.test ③ 收录审计。
// Quicker 接入相关命令集中摆放在页面顶部三个分组（2026-12-22 用户需求）：协议入口
// （quicker.fileManager v1 describe/call）+ 协议操作（openFolder/reveal/context/views，
// 与直调一一对应）+ 自定义动作直调映射（docs/cli-interface.md §9 Quicker 对接表
// 全量 8 条）；通用分组只保留其余命令。
export interface CliArgItem {
  id: string;
  /** 参数名/用法形（与 SetRow label 一致，settingsSearch 索引对齐） */
  name: string;
  desc: string;
  example?: string;
  /** true = 说明文字直接显示在行内（不藏问号悬停）；协议操作行用 */
  showDesc?: boolean;
}
export interface CliArgGroup {
  title: string;
  items: CliArgItem[];
}

export const CLI_ARG_GROUPS: CliArgGroup[] = [
  {
    title: "Quicker 接入",
    items: [
      {
        id: "quicker-describe",
        name: "--quicker-fm describe",
        desc: "Quicker 接入协议（quicker.fileManager v1）能力声明：输出软件标识与支持操作（openFolder / reveal / context / views，等级 L2），供 Quicker 自动识别接入；不启动界面、不依赖实例运行",
        example: "X-Dir.exe --quicker-fm describe",
      },
      {
        id: "quicker-call",
        name: "--quicker-fm call --request-file <请求文件>",
        desc: "Quicker 协议调用入口：请求 JSON 由 Quicker 写入临时文件传入，回执 JSON 输出到 stdout。openFolder 打开文件夹、reveal 打开所在目录并选中、context 读取窗口当前目录与选中项、views 列出全部窗口与窗格（传入窗口句柄时定向读取）",
        example: 'X-Dir.exe --quicker-fm call --request-file "C:\\Temp\\quicker-request.json"',
      },
    ],
  },
  {
    title: "Quicker 接入（协议操作）",
    items: [
      {
        id: "op-open-folder",
        name: "openFolder",
        desc: "打开文件夹：进入指定目录（绝对路径，根目录允许）。对应直调：位置路径 <路径>",
        showDesc: true,
      },
      {
        id: "op-reveal",
        name: "reveal",
        desc: "打开所在目录并选中：新开标签定位（仅收单个路径，根目录不可定位）。对应直调：--select",
        showDesc: true,
      },
      {
        id: "op-context",
        name: "context",
        desc: "读取窗口状态：按 fields 返回焦点窗格活动标签的当前目录与选中项（target 传主窗句柄时定向）。对应直调：--get-selection / --get-cwd",
        showDesc: true,
      },
      {
        id: "op-views",
        name: "views",
        desc: "枚举全部窗口×窗格：一次返回各窗格的窗格/标签标识、当前目录与焦点标记。对应直调：--get-open-dirs（views 为超集）",
        showDesc: true,
      },
    ],
  },
  {
    title: "Quicker 接入（自定义动作直调）",
    items: [
      {
        id: "get-selection",
        name: "--get-selection",
        desc: "获取选中的文件(夹)列表：输出焦点窗格当前选中的文件(夹)路径，每行一个",
        example: "X-Dir.exe --get-selection",
      },
      {
        id: "set-selection",
        name: "--set-selection <名称|路径>…",
        desc: "选中当前窗口中的文件：在焦点窗格当前标签已显示的文件夹内，把目标设为选中；不导航、不开新标签。输入 = 文件名（或当前文件夹内的路径）",
        example: "X-Dir.exe --set-selection settings.json",
      },
      {
        id: "get-cwd",
        name: "--get-cwd",
        desc: "获取当前焦点窗口路径：输出焦点窗格当前标签所在的目录",
        example: "X-Dir.exe --get-cwd",
      },
      {
        id: "get-open-dirs",
        name: "--get-open-dirs",
        desc: "获取所有窗口打开的路径列表：输出所有窗格当前所在的目录（每窗格一行）",
        example: "X-Dir.exe --get-open-dirs",
      },
      {
        id: "get-recent-folders",
        name: "--get-recent-folders [N]",
        desc: "获取最近打开的窗口路径：输出最近浏览过的文件夹路径（默认 10 个，上限 50）",
        example: "X-Dir.exe --get-recent-folders 5",
      },
      {
        id: "goto",
        name: "--goto <目录>",
        desc: "当前窗口跳转目标目录：焦点窗格当前标签原地切换到目标文件夹；不选中条目、不开新标签。输入 = 文件夹路径",
        example: 'X-Dir.exe --goto "{dir}\\config"',
      },
      {
        id: "select",
        name: "--select <路径>…",
        desc: "打开文件所在目录并选中：新开标签打开目标所在目录并选中；当前标签不动。输入 = 文件或文件夹的完整路径",
        example: 'X-Dir.exe --select "{dir}\\config\\settings.json"',
      },
      {
        id: "locate",
        name: "--locate <路径>…",
        desc: "定位到文件(夹)（补充）：焦点窗格当前标签导航到目标并选中；不开新标签。输入 = 文件或文件夹的完整路径",
        example: 'X-Dir.exe --locate "{dir}\\config\\settings.json"',
      },
    ],
  },
  {
    title: "打开类",
    items: [
      {
        id: "positional",
        name: "<路径> [路径]",
        desc: "打开目录：第 1 个路径在焦点窗格新开标签，第 2 个路径开到右窗格；输入文件则转为 --select 语义",
        // {dir} = 当前程序目录（渲染/复制时替换为真实路径）
        example: 'X-Dir.exe "{dir}" "{dir}\\config"',
      },
      {
        id: "new",
        name: "--new",
        desc: "启动新实例：不复用现有实例，强制开新进程；可与路径组合",
        example: "X-Dir.exe --new",
      },
      {
        id: "minimized",
        name: "--minimized",
        desc: "启动形态：窗口最小化、不抢焦点；供开机自启使用",
      },
      {
        id: "config",
        name: "--config <目录>",
        desc: "配置隔离：本次启动改用指定配置根（settings / 工作区整体切换）",
        example: 'X-Dir.exe --config "{dir}\\config"',
      },
    ],
  },
  {
    title: "查询类（只读）",
    items: [
      {
        id: "get-recent-files",
        name: "--get-recent-files [N]",
        desc: "输出最近打开的文件路径（默认 10 个，上限 50）",
        example: "X-Dir.exe --get-recent-files",
      },
      {
        id: "json",
        name: "--json",
        desc: "查询结果以 JSON 格式输出（含全部窗格 / 标签 / 选中项）",
        example: "X-Dir.exe --get-selection --json",
      },
    ],
  },
  {
    title: "工具类",
    items: [
      {
        id: "help",
        name: "--help、-h",
        desc: "输出用法说明后退出",
      },
      {
        id: "version",
        name: "--version",
        desc: "输出版本号后退出",
      },
      {
        id: "check-updates",
        name: "--check-updates",
        desc: "检查是否有新版本并输出结果（只查询，不下载安装）",
        example: "X-Dir.exe --check-updates",
      },
    ],
  },
];

/** 示例 → 实参串：剥掉文档用可执行名前缀（X-Dir.exe），并把 {dir} 占位替换为
 *  当前程序目录（Rust cli_exe_path 的父目录），供「复制完整命令」拼出可直跑的
 *  命令；dir 未就绪时保留 {dir} 原样 */
export function cliExampleArgs(example: string, dir?: string): string {
  const stripped = example.replace(/^"?X-Dir\.exe"?\s+/i, "");
  return dir ? stripped.split("{dir}").join(dir) : stripped;
}
