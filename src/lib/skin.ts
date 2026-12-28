// 界面风格皮肤（2026-12-26 用户比选定案 = 科技主题第二批 F 案「蓝图」，
// design/tech-skin-proposal-f-blueprint.html；2026-12-27 第二批三套 = Agent 社区
// 参考皮肤「终端 / 仓库 / 暖纸」，design/agent-skin-proposals.html）：
// default = 出厂极简现代；blueprint = 工程图纸线框风（深色晒图蓝 / 浅色白图）；
// terminal = 终端 TUI（Tokyo Night：全等宽 + 制表符框线 + 反色状态行）；
// repo = 仓库平铺表（GitHub Primer：取消卡片与沟槽，面板间只剩 1px 细线）；
// paper = 暖纸（Anthropic：米白纸底 + 14px 圆角 + 衬线标题 + 陶土橙点缀）；
// sticker = 草莓贴纸（2026-12-28 用户两轮比选定案，design/kawaii-skin-proposals-v2.html：
//   草莓牛奶色系 × 手账贴纸画法——墨线描边 + 硬糖投影 + 和纸胶带 + 荧光笔标题）。
// 皮肤只切 CSS 作用域类（html + body 双锚点，同 .dark），样式单源 index.css
// 文件末尾各皮肤独立规则段；不改任何交互与布局逻辑，与窗口毛玻璃互斥
// （见 glassEffective）
export type Skin = "default" | "blueprint" | "terminal" | "repo" | "paper" | "sticker";

/** 皮肤名单（2026-12-26 起入口 = 设置 → 外观「主题方案」预览卡，lib/themePreset
 *  经 resolveSkin 派生方案；label 为名单自述，不再直接渲染） */
export const SKINS: { key: Skin; label: string }[] = [
  { key: "default", label: "默认" },
  { key: "blueprint", label: "蓝图" },
  { key: "terminal", label: "终端" },
  { key: "repo", label: "仓库" },
  { key: "paper", label: "暖纸" },
  { key: "sticker", label: "草莓贴纸" },
];

const SKIN_KEYS = new Set<string>(SKINS.map((x) => x.key));

/** 皮肤根类名（default 不挂类；新增皮肤 = 各自独立类名，规则互不叠加） */
export const SKIN_CLASS: Record<Exclude<Skin, "default">, string> = {
  blueprint: "np-skin-blueprint",
  terminal: "np-skin-terminal",
  repo: "np-skin-repo",
  paper: "np-skin-paper",
  sticker: "np-skin-sticker",
};

/** 皮肤下「组件间隔」恒定的名单（设置滑杆值保留，切回默认风格后生效）：
 *  仓库 = 1px 细线平铺表，间隔即分隔线。面板圆角则全部皮肤恒定（蓝图 / 终端 =
 *  直角，仓库 = 面板直角，暖纸 = 14px，草莓贴纸 = 12px），不另设名单 */
export const SKIN_FIXED_GAP: ReadonlySet<Skin> = new Set<Skin>(["repo"]);

/** 皮肤下「字体族」恒定的名单（终端 = 全等宽，--np-font-face-skin 钩子压过用户字体族；
 *  字体族设置值保留，切回默认风格后生效） */
export const SKIN_FIXED_FONT: ReadonlySet<Skin> = new Set<Skin>(["terminal"]);

/** 脏档回落 default（非名单值 / 非串一律出厂风格） */
export function resolveSkin(v: unknown): Skin {
  return typeof v === "string" && SKIN_KEYS.has(v) ? (v as Skin) : "default";
}

/** 毛玻璃与皮肤互斥：各皮肤的画法词典容不下霜面半透明——皮肤在位时毛玻璃
 *  暂停（设置值原样保留，切回默认风格即恢复，不改用户选择） */
export function glassEffective(mode: string, skin: Skin): boolean {
  return mode !== "off" && skin === "default";
}

/** 画布色（RGB 0xRRGGBB，原生窗缘 / 窗口底色取值源，stores/settings.canvasRgb）：
 *  与 index.css 各皮肤块的 --np-bg 同值——默认 = :root / .dark，蓝图 = 白图 /
 *  晒图，终端 = Tokyo Night 底，仓库 = 分隔线色（画布即 1px 细线），暖纸 =
 *  米白纸 / 暖黑，草莓贴纸 = 草莓牛奶粉 / 夜莓深紫；__tests__/skin.test.ts 对 index.css 逐字校验防漂移（不一致 =
 *  原生窗缘与页面画布出现色缝） */
export const CANVAS_RGB: Record<Skin, { light: number; dark: number }> = {
  default: { light: 0xe9ecf1, dark: 0x161616 },
  blueprint: { light: 0xf5f8fc, dark: 0x10417f },
  terminal: { light: 0xe1e2e7, dark: 0x1a1b26 },
  repo: { light: 0xd0d7de, dark: 0x30363d },
  paper: { light: 0xf0eee6, dark: 0x1a1915 },
  sticker: { light: 0xfde8ef, dark: 0x1f151b },
};
