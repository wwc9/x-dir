// 字体族预设（2026-12-14 界面友好度批，对标 Files/常见编辑器的字体下拉）：
// applier 只内联写 --np-font-face-user 一个用户变量，index.css body 的
// font-family 走 var() 回退链消费——default = 回落 CSS 字面量（首帧无跳变，
// 同 accent 预设口径）。中文用户对雅黑/思源/宋体的观感差异敏感，预设四档
// 覆盖高频诉求；自定义任意字体族不做（白名单外字体未安装时静默回落系统
// 默认，暴露字体名输入框只会制造「选了没反应」的困惑）。
export interface FontPreset {
  id: string;
  label: string;
  /** font-family 取值（--np-font-face-user） */
  stack: string;
}

export const DEFAULT_FONT_ID = "default";

/** default.stack = index.css body 回退链字面量（改一处必须改另一处） */
export const FONT_PRESETS: FontPreset[] = [
  { id: "default", label: "系统默认", stack: 'system-ui, "Segoe UI", "Microsoft YaHei", sans-serif' },
  { id: "yahei", label: "微软雅黑", stack: '"Microsoft YaHei", "Segoe UI", system-ui, sans-serif' },
  { id: "segoe", label: "Segoe UI", stack: '"Segoe UI", system-ui, "Microsoft YaHei", sans-serif' },
  { id: "siyuan", label: "思源黑体", stack: '"Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif' },
  { id: "simsun", label: "宋体", stack: "SimSun, serif" },
];

export function resolveFont(id: string): FontPreset {
  return FONT_PRESETS.find((p) => p.id === id) ?? FONT_PRESETS[0];
}
