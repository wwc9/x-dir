// 图标统一入口（AGENTS.md §4.5）：全项目只允许经此组件渲染 Lucide 图标，
// 颜色走 --np-* token；禁止再引入其他图标库。手绘 SVG 的唯一豁免 = 本文件
// 内收编的品牌特例（见下），其余位置仍禁止手绘 SVG（iconRule 审计口径）。
// 尺寸四档（DENSITY.icon*）：默认 sm（按钮内图标），调用点禁写裸数字。
// 品牌特例（2026-12-07）：lucide 已移除全部品牌图形，Gitee/GitHub 官方
// logo 以填充式内联 SVG 收编为本体组件（GiteeIcon/GithubIcon），仍经
// 本文件唯一出口消费（更新历史页仓库跳转按钮）。
import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";

import { DENSITY } from "../lib/tokens";

/** 图标组件统一 props 面：lucide 组件与品牌特例组件都兼容 */
export type IconComponent = ComponentType<{
  size?: number;
  strokeWidth?: number;
  color?: string;
  className?: string;
}>;

export function AppIcon({
  icon: I,
  size = DENSITY.iconSm,
  colorVar,
  strokeWidth = 2,
  className,
}: {
  icon: LucideIcon | IconComponent;
  size?: number;
  /** index.css 的 --np-* 颜色变量名（不含 var() 包装）；缺省继承 currentColor */
  colorVar?: string;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <I
      size={size}
      strokeWidth={strokeWidth}
      color={colorVar ? `var(${colorVar})` : undefined}
      className={className}
      aria-hidden
    />
  );
}

/** Blueprint 控件的 icon 属性（接受 ReactNode）专用快捷封装 */
export function ic(I: LucideIcon | IconComponent, size: number = DENSITY.iconSm) {
  return <AppIcon icon={I} size={size} />;
}

interface BrandIconProps {
  size?: number;
  color?: string;
  className?: string;
}

/** Gitee 官方 logo（品牌特例，填充式；无 lucide 对应图形） */
export function GiteeIcon({ size = DENSITY.iconSm, color, className }: BrandIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      fill={color ?? "currentColor"}
      className={className}
      aria-hidden
    >
      <path d="M512 1024C229.2 1024 0 794.8 0 512S229.2 0 512 0s512 229.2 512 512-229.2 512-512 512zm259.2-569.6H480c-25.6 0-46.4 20.8-46.4 46.4v57.6c0 25.6 20.8 46.4 46.4 46.4h162.4c6.4 0 11.2 4.8 11.2 11.2v11.2c0 34.4-28 62.4-62.4 62.4h-224c-6.4 0-11.2-4.8-11.2-11.2V512c0-83.2 67.2-150.4 150.4-150.4h264.8c6.4 0 11.2-4.8 11.2-11.2v-11.2c0-83.2-67.2-150.4-150.4-150.4H464c-131.2 0-237.6 106.4-237.6 237.6v237.6c0 35.2 28.8 64 64 64h372c88 0 159.2-71.2 159.2-159.2V512c0-31.2-24.8-57.6-56-57.6z" />
    </svg>
  );
}

/** GitHub 官方 octocat 标记（品牌特例，填充式；lucide 已移除品牌图形） */
export function GithubIcon({ size = DENSITY.iconSm, color, className }: BrandIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={color ?? "currentColor"}
      className={className}
      aria-hidden
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.69 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/** 六点竖排窗格拖拽把手（2026-12-19 用户选型「用 VS Code 的 6 点竖排」，对齐
 *  codicon `gripper` 的 2 列×3 行阵形——§4.5「换字形路线并逐个与用户确认」落地
 *  特例；lucide 把手系只有 3×2 横排 6 点 / 9 点 3×3 / 2×4 竖排 8 点，无 2×3 阵形）：
 *  列距/行距各 6、r=1 描边式圆点（点径 4 单位，点间净距 2 单位），供主窗/预览窗
 *  拖拽把手与预览空态示意消费。 */
export function GripDotsIcon({
  size = DENSITY.iconSm,
  strokeWidth = 2,
  color,
  className,
}: BrandIconProps & { strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color ?? "currentColor"}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      className={className}
      aria-hidden
    >
      <circle cx="9" cy="6" r="1" />
      <circle cx="15" cy="6" r="1" />
      <circle cx="9" cy="12" r="1" />
      <circle cx="15" cy="12" r="1" />
      <circle cx="9" cy="18" r="1" />
      <circle cx="15" cy="18" r="1" />
    </svg>
  );
}

/** 状态列三态同框组件组（2026-12-10 用户三案比选定案「方案一 · 同框拉伸」，
 *  ui-standards §4.5「换字形路线并逐个与用户确认」的落地特例）：lucide 各字形
 *  撑格率不一（Cloud 含描边外沿高仅 67% 视框），名义同档仍视觉不齐且不可靠
 *  逐字形放大补偿——本组件组把 viewBox 裁到字形含描边外沿并铺满方框，三态
 *  外框几何完全同形（iconSm 14）。仅供 FileList 状态列消费，不作通用图标形态。 */
export interface StatusIconProps {
  /** 图标边长（DENSITY 档，禁止裸数字）；缺省 sm */
  size?: number;
  /** index.css 的 --np-* 颜色变量名（不含 var() 包装）；缺省继承 currentColor */
  colorVar?: string;
  className?: string;
}

/** 仅联机：lucide Cloud 原字形，viewBox 裁到含描边外沿（1,4 起 22×16），
 *  preserveAspectRatio="none" 渲染为 宽 = 档位整值、高 = 边长 -2（iconSm 下
 *  14×12，aspect 1.17 轻度拉伸——2026-12-10 用户反馈 1:1 满框「胖云有点奇怪，
 *  可以矮一点」定案，回近自然云形）；描边 1.55 视框单位 ≈ 圈环 1.27px 同级观感 */
export function StatusCloudIcon({ size = DENSITY.iconSm, colorVar, className }: StatusIconProps) {
  return (
    <svg viewBox="1 4 22 16" preserveAspectRatio="none" width={size} height={size - 2} className={className} aria-hidden>
      <path
        d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"
        fill="none"
        stroke={colorVar ? `var(${colorVar})` : "currentColor"}
        strokeWidth={1.55}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 本地可用：lucide CircleCheck 原字形（circle r10 + 勾），viewBox 裁到含描边
 *  外沿（1,1 起 22×22）铺满方框——空心圈外沿 ⌀ = 边长整值 */
export function StatusCircleCheckIcon({ size = DENSITY.iconSm, colorVar, className }: StatusIconProps) {
  const stroke = colorVar ? `var(${colorVar})` : "currentColor";
  return (
    <svg viewBox="1 1 22 22" width={size} height={size} className={className} aria-hidden>
      <circle cx="12" cy="12" r="10" fill="none" stroke={stroke} strokeWidth={2} />
      <path
        d="m16 9-5.5 5.5L8 12"
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 始终保留徽章勾线：lucide Check 原字形，viewBox 裁到含描边外沿（3,5 起
 *  18×13）并加粗至 4 视框单位（⌀14 徽章内 ≈1.8px 白勾，对齐 Explorer 徽章
 *  观感）；尺寸由 index.css .np-pin-badge svg 的 57% 规则供给 */
export function StatusPinCheckIcon({ className }: StatusIconProps) {
  return (
    <svg viewBox="3 5 18 13" width="100%" height="100%" className={className} aria-hidden>
      <path
        d="M20 6 9 17l-5-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 占用锁定（2026-12-11 坚果云占用锁定态，Explorer 同款绿勾旁黄锁）：lucide
 *  Lock 原字形（挂锁体 + 锁梁），viewBox 裁到含描边外沿（2,1 起 20×22）
 *  preserveAspectRatio="none" 铺满方框，描边 2 视框单位 ≈1.4px 与圈环同级
 *  观感——状态列同框组件组第四员（iconSm 14 档），仅在条目带云状态图标时
 *  附加渲染（attrs.occupied），仅供 FileList 状态列消费 */
export function StatusLockIcon({ size = DENSITY.iconSm, colorVar, className }: StatusIconProps) {
  const stroke = colorVar ? `var(${colorVar})` : "currentColor";
  return (
    <svg viewBox="2 1 20 22" preserveAspectRatio="none" width={size} height={size} className={className} aria-hidden>
      <rect x="3" y="11" width="18" height="11" rx="2" fill="none" stroke={stroke} strokeWidth={2} />
      <path
        d="M7 11V7a5 5 0 0 1 10 0v4"
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
