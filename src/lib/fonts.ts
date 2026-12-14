// 字体族取值（2026-12-14 界面友好度批，同日增强「直接加载电脑已有字体」）：
// settings.fontFace = "default"（不覆盖，index.css body 回退链字面量）或
// 字体家族名（DirectWrite 枚举 list_system_fonts 的 name 字段，CSS font-family
// 直用）。applier 内联写 --np-font-face-user 一个用户变量，body 走 var() 回退
// 链消费（同 accent 预设口径）。预设四档保留为快速选择位；全量字体经设置行
// 的 FontPicker 可搜索选择（每项以自身字体预览）。family name 缺字体时
// font-family 链静默回落，不会出现「选了没反应」之外的副作用。

export interface FontPreset {
  id: string;
  label: string;
  /** 家族名（CSS font-family 主名）；null = 系统默认（不覆盖） */
  family: string | null;
}

export const DEFAULT_FONT_FACE = "default";

/** 预设（FontPicker「常用」区快速选择位；family 与系统枚举 name 对齐） */
export const FONT_PRESETS: FontPreset[] = [
  { id: "default", label: "系统默认", family: null },
  { id: "yahei", label: "微软雅黑", family: "Microsoft YaHei" },
  { id: "segoe", label: "Segoe UI", family: "Segoe UI" },
  { id: "siyuan", label: "思源黑体", family: "Source Han Sans SC" },
  { id: "simsun", label: "宋体", family: "SimSun" },
];

/** 旧档预设 id → 家族名（fontFace 曾以预设 id 存档，同日改家族名语义的迁移；
 *  index.css body 回退链字面量 = default 档，改一处必须改另一处） */
const LEGACY_FONT_IDS: Record<string, string> = {
  yahei: "Microsoft YaHei",
  segoe: "Segoe UI",
  siyuan: "Source Han Sans SC",
  simsun: "SimSun",
};

/** 持久值清洗（settings.load 守卫）：旧 id 迁移为家族名；其余值原样透传
 *  （未安装字体在 font-family 链静默回落系统默认）；空/非法回落 default；
 *  显式引号剥离（CSS 字符串注入面）；超长截断（真实家族名 ≤80 足够） */
export function sanitizeFontFace(v: unknown): string {
  if (typeof v !== "string") return DEFAULT_FONT_FACE;
  const legacy = LEGACY_FONT_IDS[v];
  const trimmed = (legacy ?? v)
    .replace(/["']/g, "")
    .trim()
    .slice(0, 80);
  return trimmed ? trimmed : DEFAULT_FONT_FACE;
}

/** font-family 栈构造：所选字体主名 + 雅黑（CJK 兜底——纯 Latin 字体也能渲染
 *  中文）+ 系统兜底链 */
export function buildFontStack(family: string): string {
  return `"${family}", "Microsoft YaHei", system-ui, sans-serif`;
}

export function isDefaultFontFace(v: string): boolean {
  return v === DEFAULT_FONT_FACE;
}
