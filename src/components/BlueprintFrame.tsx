// 蓝图皮肤图框（2026-12-26 科技主题比选定案 F「蓝图」）：主窗四周的双线图框，
// 纯装饰（aria-hidden、不拦事件）。样式单源 index.css「界面风格皮肤 · 蓝图」段；
// 仅皮肤为 blueprint 时渲染（切走即卸载）。整页视图（定制/全盘搜索/日历/统计）
// 同样落在图框之内。首版带上下 1–8 / 左右 A–F 坐标标尺带，上线当日用户反馈
// 「蓝图不需要四周的列标和行标」移除，图框与图框带保留
import { useSettings } from "../stores/settings";

export function BlueprintFrame() {
  const on = useSettings((s) => s.skin === "blueprint");
  if (!on) return null;
  return <div className="np-bp-frame" aria-hidden="true" />;
}
