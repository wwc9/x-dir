// 设置页搜索（2026-11-25 用户需求「设置页搜索框」）：跨分类行索引 + 过滤
// 纯函数（配 vitest）。行是内联 JSX 无法自动导出，索引为手维护清单——与
// SettingsPanel 各 SetRow 标题逐字对齐，新增设置行时在此补一行。
import type { SettingsTabId } from "../components/SettingsPanel";

export interface SettingsIndexEntry {
  tab: SettingsTabId;
  /** 行标题（与 SetRow label 逐字一致） */
  title: string;
}

export const SETTINGS_INDEX: SettingsIndexEntry[] = [
  // ── 外观 ──
  { tab: "appearance", title: "主题方案" },
  { tab: "appearance", title: "明暗模式" },
  { tab: "appearance", title: "语言" },
  { tab: "appearance", title: "界面缩放" },
  { tab: "appearance", title: "字体大小" },
  { tab: "appearance", title: "字体族" },
  { tab: "appearance", title: "强调色" },
  { tab: "appearance", title: "真实文件图标" },
  { tab: "appearance", title: "文件角标（同步/共享/加密）" },
  { tab: "appearance", title: "面板圆角" },
  { tab: "appearance", title: "组件间隔" },
  { tab: "appearance", title: "毛玻璃参数" },
  { tab: "appearance", title: "背景图片" },
  { tab: "appearance", title: "蒙版浓度" },
  { tab: "appearance", title: "模糊强度" },
  { tab: "appearance", title: "霜面浓度" },
  { tab: "appearance", title: "弹层模糊" },
  { tab: "appearance", title: "弹层浓度" },
  // ── 性能 ──
  { tab: "perf", title: "性能模式" },
  // ── 浏览 ──
  { tab: "browse", title: "新标签默认视图" },
  { tab: "browse", title: "新标签默认排序" },
  { tab: "browse", title: "「在终端打开」使用的 shell" },
  { tab: "browse", title: "显示隐藏文件" },
  { tab: "browse", title: "云状态显示文字" },
  { tab: "browse", title: "是否展示文件夹的大小" },
  { tab: "browse", title: "记忆目录选中集" },
  { tab: "browse", title: "启动时恢复上次会话" },
  // ── 文件操作 ──
  { tab: "ops", title: "删除前确认" },
  { tab: "ops", title: "关闭窗格前确认" },
  { tab: "ops", title: "系统进度与冲突框" },
  { tab: "ops", title: "覆盖前旧文件移入回收站" },
  // ── 全盘搜索 ──
  { tab: "search", title: "呼出热键（自定义）" },
  { tab: "search", title: "预览面板" },
  // ── 截图 ──
  { tab: "shot", title: "启用截图" },
  { tab: "shot", title: "截图快捷键" },
  { tab: "shot", title: "立即试一次" },
  { tab: "shot", title: "十字辅助线" },
  // ── 剪贴板 ──
  { tab: "clip", title: "启用剪贴板历史" },
  { tab: "clip", title: "呼出热键（自定义）" },
  { tab: "clip", title: "选中后直接粘贴" },
  { tab: "clip", title: "历史容量" },
  { tab: "clip", title: "清理历史条目" },
  { tab: "clip", title: "排除应用" },
  { tab: "clip", title: "富文本保真" },
  { tab: "clip", title: "保留天数" },
  { tab: "clip", title: "备份导出" },
  { tab: "clip", title: "备份导入" },
  // ── 日历 ──
  { tab: "calendar", title: "启用工作日历" },
  { tab: "calendar", title: "呼出热键（自定义）" },
  { tab: "calendar", title: "显示农历与节气" },
  { tab: "calendar", title: "格子着色维度" },
  // ── 着色规则 ──
  { tab: "rules", title: "着色规则" },
  // ── 快捷键 ──
  { tab: "keys", title: "快捷键清单" },
  // ── 配置 ──
  { tab: "config", title: "开机自启" },
  { tab: "config", title: "打开配置保存位置" },
  { tab: "config", title: "导出配置文件" },
  { tab: "config", title: "导入配置文件" },
  { tab: "config", title: "通用备份设置" },
  { tab: "config", title: "备份保留上限" },
  { tab: "config", title: "配置备份" },
  { tab: "config", title: "自动备份" },
  { tab: "config", title: "自动备份间隔" },
  { tab: "config", title: "云端备份" },
  { tab: "config", title: "云端自动备份" },
  { tab: "config", title: "云端自动备份间隔" },
  { tab: "config", title: "服务器地址" },
  { tab: "config", title: "账号" },
  { tab: "config", title: "应用密码" },
  { tab: "config", title: "远程文件夹" },
  { tab: "config", title: "测试连接" },
  { tab: "config", title: "云端备份管理" },
  { tab: "config", title: "欢迎引导" },
  // ── 命令参数（2026-12-07 CLI v1.2，标题 = 参数名形，与 cliArgs.ts 逐字对齐）──
  // ── Quicker 接入（2026-12-22 quicker.fileManager 协议 v1，独立分组置顶；同日
  //    二次定案：Quicker 区只摆协议本体（入口 + 协议操作），直调命令归回通用分类）──
  { tab: "cli", title: "Quicker 接入（协议操作）" },
  { tab: "cli", title: "openFolder" },
  { tab: "cli", title: "reveal" },
  { tab: "cli", title: "context" },
  { tab: "cli", title: "views" },
  { tab: "cli", title: "--quicker-fm describe" },
  { tab: "cli", title: "--quicker-fm call --request-file <请求文件>" },
  { tab: "cli", title: "<路径> [路径]" },
  { tab: "cli", title: "--locate <路径>…" },
  { tab: "cli", title: "--select <路径>…" },
  { tab: "cli", title: "--set-selection <名称|路径>…" },
  { tab: "cli", title: "--goto <目录>" },
  { tab: "cli", title: "--new" },
  { tab: "cli", title: "--minimized" },
  { tab: "cli", title: "--config <目录>" },
  { tab: "cli", title: "--get-selection" },
  { tab: "cli", title: "--get-cwd" },
  { tab: "cli", title: "--get-recent-files [N]" },
  { tab: "cli", title: "--get-recent-folders [N]" },
  { tab: "cli", title: "--get-open-dirs" },
  { tab: "cli", title: "--json" },
  { tab: "cli", title: "--help、-h" },
  { tab: "cli", title: "--version" },
  { tab: "cli", title: "--check-updates" },
  // ── 更新历史（2026-12-07）：版本清单页无 SetRow，索引入口供分类名/关键词直达 ──
  { tab: "uhist", title: "更新历史" },
  { tab: "uhist", title: "版本发布记录" },
  // ── 诊断日志（2026-12-29）：日志页无 SetRow，索引入口供分类名 / 动作名直达 ──
  { tab: "diag", title: "诊断日志" },
  { tab: "diag", title: "导出诊断报告" },
  { tab: "diag", title: "标记问题位置" },
  { tab: "diag", title: "打开日志目录" },
  { tab: "diag", title: "清空日志" },
  { tab: "diag", title: "详细模式" },
  { tab: "diag", title: "保存期限" },
];

/** 过滤：标题/分类名的子串匹配（大小写不敏感；空查询 = 全部）。 */
export function searchSettings(
  query: string,
  tabLabels: Record<string, string>,
): SettingsIndexEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return SETTINGS_INDEX.filter(
    (e) =>
      e.title.toLowerCase().includes(q) ||
      (tabLabels[e.tab] ?? "").toLowerCase().includes(q),
  );
}
