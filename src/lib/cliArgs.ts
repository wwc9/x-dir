// 命令行参数清单（设置「命令参数」页渲染唯一来源；权威定义 = docs/cli-interface.md，
// 改参数须同一提交同步文档 + src-tauri/src/cli.rs + 本清单）。
// 中文串直接作数据值、渲染端 t() 间接键——i18nCoverage.test ③ 收录审计。
export interface CliArgItem {
  id: string;
  /** 参数名/用法形（与 SetRow label 一致，settingsSearch 索引对齐） */
  name: string;
  desc: string;
  example?: string;
}
export interface CliArgGroup {
  title: string;
  items: CliArgItem[];
}

/** 示例 → 实参串：剥掉文档用可执行名前缀（X-Dir.exe），供设置页「运行」拼上
 *  当前真实 exe 路径（Rust cli_exe_path）；无前缀则原样返回 */
export function cliExampleArgs(example: string): string {
  return example.replace(/^"?X-Dir\.exe"?\s+/i, "");
}

export const CLI_ARG_GROUPS: CliArgGroup[] = [
  {
    title: "打开类",
    items: [
      {
        id: "positional",
        name: "<路径> [路径]",
        desc: "打开目录（焦点窗格新标签）；两个路径依次开到左、右窗格；文件路径自动按「新标签定位」处理",
        example: 'X-Dir.exe "C:\\Photos" "D:\\Docs"',
      },
      {
        id: "locate",
        name: "--locate <路径>…",
        desc: "在焦点窗格的焦点标签定位文件或文件夹：当前标签导航到目标所在目录并选中（文件夹目标直接进入该目录），不新开标签",
        example: 'X-Dir.exe --locate "D:\\Photos\\a.jpg"',
      },
      {
        id: "select",
        name: "--select <路径>…",
        desc: "在焦点窗格的新标签页定位文件或文件夹（同父目录合并为一个标签多选）",
        example: 'X-Dir.exe --select "D:\\a.jpg" "D:\\b.jpg"',
      },
      {
        id: "set-selection",
        name: "--set-selection <名称|路径>…",
        desc: "在焦点窗格焦点标签的当前文件夹中把指定条目设为选中状态（多选，替换现有选中；不导航不新开标签）；输入文件名或完整路径（路径取文件名与当前目录匹配）",
        example: "X-Dir.exe --set-selection a.jpg b.jpg",
      },
      {
        id: "goto",
        name: "--goto <目录>",
        desc: "焦点窗格焦点标签跳转到指定文件夹（替换当前标签内容，不新开标签；不存在/非文件夹目标在实例内提示）",
        example: 'X-Dir.exe --goto "D:\\Photos"',
      },
      {
        id: "new",
        name: "--new",
        desc: "忽略已有实例，强制启动新进程（可与路径参数组合）；此后新调用转发到最新实例",
        example: 'X-Dir.exe --new "C:\\Photos"',
      },
      {
        id: "minimized",
        name: "--minimized",
        desc: "最小化启动且不抢焦点（开机自启场景）；已有实例时被忽略",
      },
      {
        id: "config",
        name: "--config <目录>",
        desc: "覆盖配置根目录（settings.json / 工作区整体切换，多份配置 = 独立单实例域）；仅对本次启动生效",
        example: 'X-Dir.exe --config "D:\\xdir-cfg2"',
      },
    ],
  },
  {
    title: "查询类（只读、无副作用）",
    items: [
      {
        id: "get-selection",
        name: "--get-selection",
        desc: "输出焦点窗格选中项（每行一个绝对路径）；不激活窗口，无运行实例时报错退出（2）不拉起",
        example: "X-Dir.exe --get-selection",
      },
      {
        id: "get-cwd",
        name: "--get-cwd",
        desc: "输出焦点窗格当前目录（最近操作窗格的活动标签）",
        example: "X-Dir.exe --get-cwd",
      },
      {
        id: "get-recent-files",
        name: "--get-recent-files [N]",
        desc: "输出最近打开的文件路径（默认 10 个，钳制 1..=50；记录点 = 在 X-Dir 内打开文件，双击/Enter/预览/搜索结果打开）",
        example: "X-Dir.exe --get-recent-files",
      },
      {
        id: "get-recent-folders",
        name: "--get-recent-folders [N]",
        desc: "输出最近访问的文件夹路径（默认 10 个，钳制 1..=50；与顶栏「最近文件夹」同源）",
        example: "X-Dir.exe --get-recent-folders 5",
      },
      {
        id: "get-open-dirs",
        name: "--get-open-dirs",
        desc: "输出全部窗格当前打开的目录（每窗格一行，视觉左→右）",
        example: "X-Dir.exe --get-open-dirs",
      },
      {
        id: "json",
        name: "--json",
        desc: "与查询参数或 --check-updates 组合：改以 JSON 快照输出（schema xdir.query/1，含全部窗格/标签/选中项）",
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
        desc: "输出用法说明后退出（优先级最高，忽略其余参数）",
      },
      {
        id: "version",
        name: "--version",
        desc: "输出版本号后退出（与设置、构建、更新器同源）",
      },
      {
        id: "check-updates",
        name: "--check-updates",
        desc: "检查更新并输出结果（当前/最新版本、下载地址；独立执行不经运行实例；只报告不下载不安装）",
        example: "X-Dir.exe --check-updates --json",
      },
    ],
  },
];
