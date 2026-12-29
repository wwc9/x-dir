// 预览独立窗口入口（preview.html，2026-12-18 独立窗口模式复活）：pv-* 窗按需
// 建窗加载本页，不加载完整文件管理器 bundle（App + 窗格/列表），但保留
// PreviewBody 渲染核心与其依赖（Blueprint/pdfjs 等）；样式与主界面共用
// index.css。主窗口仍走 index.html。
import ReactDOM from "react-dom/client";

// Blueprint 结构样式必须先于 index.css（与 main.tsx 同序）——2026-12-19 用户
// 报告「表格预览的参数选择样式有点奇怪」根因：本入口漏引 blueprint.css，预览
// 窗缺全部 Blueprint 结构规则（.bp6-button-group{display:inline-flex} 等），
// np-seg 分段退化为 block 布局、chips 每行一个竖排堆叠 + 滑块层错位成蓝色圆
// 团。index.css 的 np-* 覆写全部按「Blueprint 在场」编写——浮层（主窗，有
// Blueprint）与预览窗（无）同一 PreviewBody 两副面孔即此根因
import "@blueprintjs/core/lib/css/blueprint.css";
import { suppressDefaultContextMenu } from "../lib/contextMenu";
import { warmPdfPreview } from "../components/preview/PreviewBody";
import "../index.css";
import { PvWindowApp } from "./PvWindowApp";

// WebView2 默认右键菜单屏蔽（2026-11-11，文本框保留原生编辑菜单）
suppressDefaultContextMenu();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <PvWindowApp />,
);

// pdf.js 空闲预热（2026-12-29 预览性能批）：首屏渲染让路——装载 1.5s 后且主线程
// 空闲才起（首个文件即 PDF 时与按需加载路径共用同一 Promise，不重复）
window.setTimeout(() => {
  window.requestIdleCallback(() => {
    void warmPdfPreview();
  }, { timeout: 8000 });
}, 1500);
