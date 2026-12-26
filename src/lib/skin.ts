// 界面风格皮肤（2026-12-26 用户比选定案 = 科技主题第二批 F 案「蓝图」，
// design/tech-skin-proposal-f-blueprint.html）：default = 出厂极简现代；
// blueprint = 工程图纸线框风格（深色晒图蓝 / 浅色白图）。皮肤只切 CSS 作用域
// 类（html + body 双锚点，同 .dark），样式单源 index.css「界面风格皮肤」段；
// 不改任何交互与布局逻辑，与窗口毛玻璃互斥（见 glassEffective）
export type Skin = "default" | "blueprint";

/** 皮肤名单（2026-12-26 起入口 = 设置 → 外观「主题方案」预览卡，lib/themePreset
 *  经 resolveSkin 派生方案；label 为名单自述，不再直接渲染） */
export const SKINS: { key: Skin; label: string }[] = [
  { key: "default", label: "默认" },
  { key: "blueprint", label: "蓝图" },
];

const SKIN_KEYS = new Set<string>(SKINS.map((x) => x.key));

/** 皮肤根类名（default 不挂类；新增皮肤 = 各自独立类名，规则互不叠加） */
export const SKIN_CLASS: Record<Exclude<Skin, "default">, string> = {
  blueprint: "np-skin-blueprint",
};

/** 脏档回落 default（非名单值 / 非串一律出厂风格） */
export function resolveSkin(v: unknown): Skin {
  return typeof v === "string" && SKIN_KEYS.has(v) ? (v as Skin) : "default";
}

/** 毛玻璃与皮肤互斥：线框图纸语言容不下霜面半透明——皮肤在位时毛玻璃
 *  暂停（设置值原样保留，切回默认风格即恢复，不改用户选择） */
export function glassEffective(mode: string, skin: Skin): boolean {
  return mode !== "off" && skin === "default";
}

/** 画布色（RGB 0xRRGGBB，原生窗缘 / 窗口底色取值源，stores/settings.canvasRgb）：
 *  与 index.css 的 --np-bg 同值——默认 = :root / .dark，蓝图 = 皮肤段浅色白图 /
 *  深色晒图；__tests__/skin.test.ts 对 index.css 逐字校验防漂移（不一致 = 原生
 *  窗缘与页面画布出现色缝） */
export const CANVAS_RGB: Record<Skin, { light: number; dark: number }> = {
  default: { light: 0xe9ecf1, dark: 0x161616 },
  blueprint: { light: 0xf5f8fc, dark: 0x10417f },
};
