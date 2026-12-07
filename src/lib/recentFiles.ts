// 最近打开的文件（CLI --get-recent-files 数据源，2026-12-07 v1.5）：全局一份、
// 最新在前、去重、上限 50，集中存 settings.recentFiles（与 recentFolders 同款
// 口径）。记录点 = api.openItem 的各调用方（双击/Enter/预览/搜索结果打开文件）。
// 模块只依赖 settings store，不得反向依赖 ipc（api.openItem 侧避免环）。
import { normKey } from "./path";
import { useSettings } from "../stores/settings";

const MAX = 50;

export function recordRecentFile(path: string): void {
  const cur = useSettings.getState().recentFiles ?? [];
  if (cur[0] === path) return; // 连续重复不落盘
  // 去重大小写不敏感（Windows FS 口径，normKey 同惯例）：D:\a.txt 与 d:\A.TXT
  // 不产生双条目，保留首次记录的原样写法
  const key = normKey(path);
  const next = [path, ...cur.filter((p) => normKey(p) !== key)].slice(0, MAX);
  useSettings.getState().update({ recentFiles: next });
}
