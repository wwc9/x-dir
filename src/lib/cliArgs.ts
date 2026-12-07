// 命令行参数清单（设置「命令参数」页渲染唯一来源；权威定义 = docs/cli-interface.md，
// 改参数须同一提交同步文档 + src-tauri/src/cli.rs + 本清单）。
// 说明文案保持简洁通俗，实现细节（记录点/钳制/互斥细则）以文档为准。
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

export const CLI_ARG_GROUPS: CliArgGroup[] = [
  {
    title: "打开类",
    items: [
      {
        id: "positional",
        name: "<路径> [路径]",
        desc: "打开目录（焦点窗格新标签）；两个路径 = 左右窗格；文件路径 = 自动新标签定位",
        // {dir} = 当前程序目录（渲染/复制时替换为真实路径）
        example: 'X-Dir.exe "{dir}" "{dir}\\config"',
      },
      {
        id: "locate",
        name: "--locate <路径>…",
        desc: "焦点窗格当前标签定位：导航过去并选中（文件夹直接进入）",
        example: 'X-Dir.exe --locate "{dir}\\config\\settings.json"',
      },
      {
        id: "select",
        name: "--select <路径>…",
        desc: "新标签定位：打开所在目录并选中（同目录多个合并一个标签）",
        example: 'X-Dir.exe --select "{dir}\\config\\settings.json"',
      },
      {
        id: "set-selection",
        name: "--set-selection <名称|路径>…",
        desc: "当前文件夹内选中指定条目（多选、不导航）；输入文件名或路径均可",
        example: "X-Dir.exe --set-selection settings.json",
      },
      {
        id: "goto",
        name: "--goto <目录>",
        desc: "焦点窗格焦点标签跳转到指定文件夹（原地替换，不开新标签）",
        example: 'X-Dir.exe --goto "{dir}\\config"',
      },
      {
        id: "new",
        name: "--new",
        desc: "强制启动新实例（可与路径组合）",
        example: "X-Dir.exe --new",
      },
      {
        id: "minimized",
        name: "--minimized",
        desc: "最小化启动、不抢焦点（开机自启用）",
      },
      {
        id: "config",
        name: "--config <目录>",
        desc: "指定配置根目录（多份配置隔离；仅本次启动生效）",
        example: 'X-Dir.exe --config "{dir}\\config"',
      },
    ],
  },
  {
    title: "查询类（只读）",
    items: [
      {
        id: "get-selection",
        name: "--get-selection",
        desc: "输出焦点窗格的选中项（每行一个路径）",
        example: "X-Dir.exe --get-selection",
      },
      {
        id: "get-cwd",
        name: "--get-cwd",
        desc: "输出焦点窗格当前目录",
        example: "X-Dir.exe --get-cwd",
      },
      {
        id: "get-recent-files",
        name: "--get-recent-files [N]",
        desc: "输出最近打开的文件（默认 10 个）",
        example: "X-Dir.exe --get-recent-files",
      },
      {
        id: "get-recent-folders",
        name: "--get-recent-folders [N]",
        desc: "输出最近访问的文件夹（默认 10 个）",
        example: "X-Dir.exe --get-recent-folders 5",
      },
      {
        id: "get-open-dirs",
        name: "--get-open-dirs",
        desc: "输出所有窗格当前打开的目录",
        example: "X-Dir.exe --get-open-dirs",
      },
      {
        id: "json",
        name: "--json",
        desc: "查询结果改为 JSON 输出",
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
        desc: "显示用法说明",
      },
      {
        id: "version",
        name: "--version",
        desc: "显示版本号",
      },
      {
        id: "check-updates",
        name: "--check-updates",
        desc: "检查更新（只查询，不下载安装）",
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
