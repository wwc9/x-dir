// 前端密度常量：与 index.css 的 --np-* 变量保持一致（AGENTS.md：密度只在这里和 tokens 改）

export const DENSITY = {
  rowH: 28,
  cellWList: 190,
  // 缩略图视图（2026-11-25 第三视图模式）：单元格宽 / 行高（缩略图 72 + 名
  // 标签 + 留白），与 index.css .np-thumbbox 尺寸同值条款
  cellWGrid: 100,
  rowHGrid: 104,
  thumbBox: 72,
  overscan: 6,
  // 表格预览多行档行高基线（与 index.css --np-sheet-line-h 同名同值）：
  // 换行/宽松档的行高估算 = 行数 × 此值 + 上下留白（lib/sheetGrid.ts）
  sheetLineH: 20,
  // 图标四档（AGENTS §4.5）：xs=行内小动作 sm=按钮内图标 md=文件类型/标题示意 lg=空态示意
  iconXs: 12,
  iconSm: 14,
  iconMd: 16,
  iconLg: 20,
  // 右键菜单定位钳制安全边距（纯 JS 启发式，无 CSS 同名 token）：菜单落点
  // 四周保底边距 + 超高菜单限高滚动的上下余量（lib/contextMenu.clampMenuPos，
  // 尺寸用渲染后实测值——2026-12-04 起行高/宽度估算常量已退役删除）
  menuEdge: 24,
  // 布局方案缩略图（描线 SVG）三档，与 index.css 的 .np-side-thumb* 选择器同值：
  // 折叠态 np-side-mini=18 / 方案列表 np-side-item=24 / 预设瓷砖 np-layouttile=28
  sideThumbSm: 18,
  sideThumbMd: 24,
  sideThumbLg: 28,
  // 快速预览文本直读上限（纯 JS 启发式，无同名 CSS token）：超过即截断提示"用默认程序打开"
  previewTextMaxBytes: 2_000_000,
  // 首字母跳转缓冲超时（纯 JS 启发式，无同名 CSS token）：停顿超过即清空缓冲重新累积。
  // 2000ms（2026-11-05 调整，原 1000ms）：多字母拼音首字母串（如 sjbg 四键）对
  // 非盲打用户节奏偏紧，超时过短会把后续输入误当新检索起点
  typeAheadMs: 2000,
  // 功能库目录 scrollspy（纯 JS 启发式，无同名 CSS token）：滚动容器视口顶部
  // 触发高亮切换的下探阈值（px）；目录点击平滑跳转期间挂起 spy 的解锁时长（ms）
  libSpyThreshold: 24,
  libJumpLockMs: 600,
  // 顶栏灵动岛（纯 JS 启发式，无同名 CSS token）：事件回执驻留时长
  islandReceiptMs: 4_000,
  // 定制页拖拽幽灵（纯 JS 启发式，无同名 CSS token）：拖拽浮标相对光标的右/下偏移
  dragGhostDx: 10,
  dragGhostDy: 8,
  // 顶栏弹层按钮悬浮打开（纯 JS 启发式，无同名 CSS token）：指针离开按钮/弹层后
  // 延迟关闭的宽限——横穿按钮与弹层间的缝隙、或短暂滑出时弹层不闪跳
  hoverCloseMs: 180,
} as const;
