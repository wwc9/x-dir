// 预览独立窗口入口（preview.html，2026-12-12 pvMode=window）：pv-* 窗按需
// 建窗加载本页，不加载完整文件管理器 bundle（App + 窗格/列表），但保留
// PreviewBody 渲染核心与其依赖（Blueprint/pdfjs 等）；样式与主界面共用
// index.css。主窗口仍走 index.html。
import ReactDOM from "react-dom/client";

import { suppressDefaultContextMenu } from "../lib/contextMenu";
import "../index.css";
import { PvWindowApp } from "./PvWindowApp";

// WebView2 默认右键菜单屏蔽（2026-11-11，文本框保留原生编辑菜单）
suppressDefaultContextMenu();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <PvWindowApp />,
);
