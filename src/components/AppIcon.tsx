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
