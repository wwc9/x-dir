// 最近打开的文件（CLI --get-recent-files 数据源，2026-12-07 v1.5）：全局一份、
// 最新在前、去重、上限 50，集中存 settings.recentFiles（与 recentFolders 同款
// 口径）。记录点 = api.openItem 的各调用方（双击/Enter/预览/搜索结果打开文件）。
// 模块只依赖 settings store，不得反向依赖 ipc（api.openItem 侧避免环）。
import { useSettings } from "../stores/settings";

const MAX = 50;

export function recordRecentFile(path: string): void {
  const cur = useSettings.getState().recentFiles ?? [];
  if (cur[0] === path) return; // 连续重复不落盘
  const next = [path, ...cur.filter((p) => p !== path)].slice(0, MAX);
  useSettings.getState().update({ recentFiles: next });
}
