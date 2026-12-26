// 蓝图皮肤图框与坐标标尺（2026-12-26 科技主题比选定案 F「蓝图」）：主窗四周
// 的双线图框 + 上下 1–8 / 左右 A–F 坐标标尺带，纯装饰（aria-hidden、不拦事件）。
// 样式单源 index.css「界面风格皮肤 · 蓝图」段；仅皮肤为 blueprint 时渲染
//（切走即卸载）。整页视图（定制/全盘搜索/日历/统计）同样落在图框之内
import { useSettings } from "../stores/settings";

const COLS = ["1", "2", "3", "4", "5", "6", "7", "8"];
const ROWS = ["A", "B", "C", "D", "E", "F"];

export function BlueprintFrame() {
  const on = useSettings((s) => s.skin === "blueprint");
  if (!on) return null;
  return (
    <div className="np-bp-frame" aria-hidden="true">
      <i className="np-bp-ruler np-bp-rt">
        {COLS.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </i>
      <i className="np-bp-ruler np-bp-rb">
        {COLS.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </i>
      <i className="np-bp-ruler np-bp-rl">
        {ROWS.map((r) => (
          <span key={r}>{r}</span>
        ))}
      </i>
      <i className="np-bp-ruler np-bp-rr">
        {ROWS.map((r) => (
          <span key={r}>{r}</span>
        ))}
      </i>
    </div>
  );
}
