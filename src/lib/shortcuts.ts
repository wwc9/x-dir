// 快捷键清单单一来源：设置面板「快捷键」页与 lib/__tests__/keyboard.test.ts
// 共用（清单与测试用例经 scope=id 对齐，防止单边漂移）。
// keys = 组合键展示串列表（段以 + 分隔，"A / B" 表示同档位多键）；
// scope = global（经 onGlobalKeyDown 全局路由，测试强制逐条覆盖）
//       | component（输入框/浮层控件内部处理，清单展示用）
//       | system（系统级热键/独立窗口内按键，由 Rust 插件或截图/贴图窗自行
//         处理，不经 onGlobalKeyDown；仅清单展示）。

export interface ShortcutItem {
  id: string;
  keys: string[];
  label: string;
  scope: "global" | "component" | "system";
}

export interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "全局",
    items: [
      {
        id: "gsearch-sys-open",
        // 全盘搜索唯一快捷键（2026-11-27 用户定案「全局/应用内留一个」：应用内
        // Ctrl+Shift+F 退役，系统级热键在窗口聚焦时同样直达搜索框，是真超集）；
        // scope 与 ipc.ts DEFAULTS.gsearchHotkey 同源
        keys: ["Ctrl+Alt+F"],
        label: "打开全盘搜索（系统级热键，任意界面生效，光标直达搜索框；键位可在设置 → 全盘搜索自定义录制）",
        scope: "system",
      },
      {
        id: "zoom",
        keys: ["Ctrl+=", "Ctrl+-", "Ctrl+0"],
        label: "界面缩放：放大 / 缩小 / 重置 100%",
        scope: "global",
      },
      {
        // 快捷键速查浮层（2026-12-14 界面友好度批）：设置 → 快捷键页同一份
        // 清单渲染为随时可呼出的浮层——只躺在设置页里的清单等于没有清单
        id: "shortcuts-sheet",
        keys: ["Ctrl+/"],
        label: "快捷键速查浮层（再按 Ctrl+/ 或 Esc 关闭）",
        scope: "global",
      },
      { id: "menu-close", keys: ["Esc"], label: "关闭右键菜单", scope: "global" },
      {
        id: "palette-open",
        // 2026-12-16 用户友好度批：功能库（可搜索执行全部内置功能）全局键——
        // 右键菜单入口外的主入口，面板锚定活动窗格；Esc 关闭
        keys: ["Ctrl+K"],
        label: "功能库面板：搜索并直接执行全部内置功能（Esc 关闭）",
        scope: "global",
      },
      {
        id: "menu-page-close",
        keys: ["Esc"],
        label: "关闭右键菜单编辑页（输入框内先失焦）",
        scope: "global",
      },
      {
        id: "gsearch-page-close",
        keys: ["Esc"],
        label: "关闭全盘搜索页（输入框内亦直接关闭）",
        scope: "global",
      },
      { id: "input-blur", keys: ["Esc"], label: "输入框失焦（退出编辑状态）", scope: "global" },
    ],
  },
  {
    title: "窗格与布局",
    items: [
      { id: "pane-focus-n", keys: ["Ctrl+1 ~ 9"], label: "聚焦第 N 窗格（布局 DFS 序）", scope: "global" },
      {
        id: "pane-focus-dir",
        // 2026-12-07 用户定案「快捷键以 Windows 默认为准」：Alt+←/→/↑ 归还
        // 资源管理器导航（无条件后退/前进/上级，不再被窗格焦点抢占），
        // 窗格方向焦点整体让位 Alt+Shift+方向键（无邻居窗格时焦点不动）
        keys: ["Alt+Shift+← / → / ↑ / ↓"],
        label: "焦点移至该方向最近的窗格（Windows 默认导航键 Alt+← / → / ↑ 已归还后退 / 前进 / 上级目录，不被占用）",
        scope: "global",
      },
      {
        // 2026-12-24 用户定案「分割窗格之类的快捷键换成低频的 Ctrl+Alt 组合」：
        // 低频布局操作整体让出高频修饰位 Ctrl+Shift 给顶栏常用操作。分裂对
        // H（horizontal）/ B（below，纵向 = 新窗格在下方叠放）；V 被 剪贴板历史
        // 系统级热键 Ctrl+Alt+V 占用（系统热键全局吞键，不可撞）
        id: "pane-split",
        keys: ["Ctrl+Alt+H", "Ctrl+Alt+B"],
        label: "活动窗格横向 / 纵向分裂",
        scope: "global",
      },
      {
        // 2026-12-24 新增键盘入口（原仅工具栏/功能库可呼出）：S = swap
        id: "pane-swap",
        keys: ["Ctrl+Alt+S"],
        label: "交换窗格：进入选择模式（点目标窗格完成，Esc 或再按取消）",
        scope: "global",
      },
      {
        id: "pane-close",
        // 2026-12-07 移自 Ctrl+Shift+W（资源管理器 = 关闭窗口，X-Dir 不绑窗口级）；
        // MDI 子窗口关闭惯例，与 Ctrl+W 关标签构成阶梯
        keys: ["Ctrl+F4"],
        label: "关闭活动窗格",
        scope: "global",
      },
      {
        id: "copy-to-pane",
        keys: ["Ctrl+Shift+C"],
        label: "复制选中项到目标窗格（每窗格记忆上次选过的对侧，未记忆 = 首个其他窗格）",
        scope: "global",
      },
      {
        id: "move-to-pane",
        keys: ["Ctrl+Shift+X"],
        label: "移动选中项到目标窗格（同上）",
        scope: "global",
      },
      { id: "swap-cancel", keys: ["Esc"], label: "取消交换窗格的选择模式", scope: "global" },
      {
        id: "pane-zoom-close",
        keys: ["Esc"],
        label: "还原临时放大的窗格（铺满顶层的窗格；双击标签条/抓手或工具钮可再次进入）",
        scope: "global",
      },
      {
        // 2026-12-24 移自 Ctrl+M（布局类并入低频 Ctrl+Alt 家族；Z = zoom 助记，
        // 腾出的 Ctrl+M 归还无主）
        id: "pane-zoom",
        keys: ["Ctrl+Alt+Z"],
        label: "临时放大 / 还原活动窗格（铺满顶层；再按还原）",
        scope: "global",
      },
    ],
  },
  {
    title: "标签页",
    items: [
      { id: "tab-new", keys: ["Ctrl+T"], label: "新建标签", scope: "global" },
      { id: "tab-close", keys: ["Ctrl+W"], label: "关闭当前标签", scope: "global" },
      {
        id: "tab-reopen",
        // 2026-12-16 用户友好度批：浏览器/VS Code 惯例——误关标签一键找回；
        // 关闭标签/关闭其他/关闭右侧/关闭窗格四处统一入栈，Ctrl+Shift+T 逐个恢复
        keys: ["Ctrl+Shift+T"],
        label: "恢复最近关闭的标签（可重复按依次恢复更早关闭的）",
        scope: "global",
      },
      { id: "tab-cycle", keys: ["Ctrl+Tab", "Ctrl+Shift+Tab"], label: "标签右移 / 左移（活动窗格内）", scope: "global" },
    ],
  },
  {
    title: "导航与视图",
    items: [
      {
        id: "addr-focus",
        keys: ["Alt+D", "Ctrl+L"],
        label: "聚焦活动窗格的地址栏（Alt+D = 资源管理器惯例，Ctrl+L = 浏览器惯例）",
        scope: "global",
      },
      { id: "search-pane", keys: ["Ctrl+F"], label: "搜索当前文件夹（递归）", scope: "global" },
      {
        id: "view-filter",
        // 2026-12-07 移自 Ctrl+E（资源管理器 Ctrl+E = 聚焦搜索框；搜索由 Ctrl+F
        // 承担）——应用内全盘搜索 2026-11-27 退役后空出的 Ctrl+Shift+F 回收复用
        keys: ["Ctrl+Shift+F"],
        label: "视图内过滤当前文件夹（名称 / 拼音首字母，不递归；Esc 退出还原）",
        scope: "global",
      },
      {
        id: "nav-back-fwd",
        keys: ["Alt+← / →"],
        label: "后退 / 前进（资源管理器默认键位，作用于活动标签历史）",
        scope: "global",
      },
      {
        id: "nav-up",
        // Alt+↑ = Win11 资源管理器默认上级键（2026-12-07 归还）；Backspace 沿用
        // 经典 Explorer 上级语义（Win11 原生改为后退，此处刻意保留经典行为）
        keys: ["Backspace", "Alt+↑"],
        label: "上级目录",
        scope: "global",
      },
      {
        // 2026-12-24 增补 Ctrl+Shift+R 别名（顶栏常用操作入 Ctrl+Shift 家族；
        // F5 = Windows 惯例保留主位）
        id: "refresh",
        keys: ["F5", "Ctrl+Shift+R"],
        label: "刷新活动窗格",
        scope: "global",
      },
      {
        // 2026-12-24 新增（2026-12-07 移自 F3 的视图键不占此处）：H = hidden
        // 助记，接住 pane-split 让出的 Ctrl+Shift 槽位
        id: "toggle-hidden",
        keys: ["Ctrl+Shift+H"],
        label: "切换显示隐藏文件（视图过滤/搜索结果中同样生效）",
        scope: "global",
      },
      {
        id: "view-mode",
        // 2026-12-07 移自 F3（资源管理器 F3 = 聚焦搜索框）；采用 Windows 视图模式
        // Ctrl+Shift+数字 家族（Win11 Explorer 视图 = Ctrl+Shift+1..8）
        keys: ["Ctrl+Shift+1", "Ctrl+Shift+2", "Ctrl+Shift+3"],
        label: "视图直选：详细信息 / 列表 / 缩略图（导航栏视图下拉点击仍循环）",
        scope: "global",
      },
      { id: "mouse-nav", keys: ["鼠标 X1 / X2"], label: "后退 / 前进（活动标签历史）", scope: "component" },
    ],
  },
  {
    title: "快速预览",
    items: [
      {
        // 2026-12-19 用户定案「空格恒为追加窗格，预览界面不主动关闭；已在
        // 预览中的文件再按 = 关闭该格」
        id: "preview-toggle",
        keys: ["Space"],
        label: "预览：主窗空格打开 / 追加预览窗格（已在预览中的文件再按 = 关闭该格）；停靠 / 浮层模式：开 / 关预览",
        scope: "global",
      },
      {
        // 2026-12-19 用户定案「对着当前聚焦的预览窗格按空格关闭它，仅一个窗
        // 格时连闭整个预览界面」：键在预览窗内由 PvWindowApp 本地处理（scope
        // system 清单展示口径）
        id: "preview-pane-close",
        keys: ["Space"],
        label: "关闭聚焦预览窗格（仅一个窗格时关闭整个预览界面；预览界面激活/聚焦时生效）",
        scope: "system",
      },
      { id: "preview-cycle", keys: ["↑ / ↓"], label: "预览中切换上一个 / 下一个文件", scope: "global" },
      { id: "preview-search", keys: ["Ctrl+F"], label: "预览内查找（PDF / 文本 / 表格 / 文档；Enter / Shift+Enter 跳命中）", scope: "global" },
      { id: "preview-open-file", keys: ["Enter"], label: "预览中用默认程序打开", scope: "global" },
      {
        // 2026-12-19 用户定案「Esc 或者 Ctrl+W 都要支持关闭整个预览界面」：
        // 主窗两键均走 pv_close 一铳关全；预览界面内两键由 PvWindowApp 本地处理
        id: "preview-close",
        keys: ["Esc", "Ctrl+W"],
        label: "关闭快速预览（主窗 / 预览界面内按 Esc 或 Ctrl+W 一铳关全）",
        scope: "global",
      },
      {
        // 2026-12-19 预览界面临时放大单格：键在预览窗内由 PvWindowApp 本地处
        // 理（scope=system 清单展示口径）
        id: "preview-zoom",
        keys: ["Ctrl+M"],
        label: "临时放大 / 还原预览窗格（双击窗格顶栏同效；Esc 还原）",
        scope: "system",
      },
    ],
  },
  {
    title: "列表选择",
    items: [
      { id: "sel-arrow", keys: ["↑ / ↓ / ← / →"], label: "移动选择（配合 Shift 为范围选）", scope: "global" },
      { id: "sel-page", keys: ["PageUp / PageDown"], label: "翻页移动选择（配合 Shift 为范围选）", scope: "global" },
      { id: "sel-homeend", keys: ["Home / End"], label: "跳到首项 / 末项（配合 Shift 为范围选）", scope: "global" },
      { id: "select-all", keys: ["Ctrl+A"], label: "全选", scope: "global" },
      {
        id: "type-ahead",
        keys: ["A-Z / 0-9", "Tab / Shift+Tab", "Backspace"],
        label: "输入字符跳转定位文件（前缀或拼音首字母含名称中段；Tab 在多个命中间循环，Backspace 回删重匹配）",
        scope: "global",
      },
      { id: "sel-clear", keys: ["Esc"], label: "先关闭窗格内搜索，再退视图过滤，最后清空选择", scope: "global" },
    ],
  },
  {
    title: "文件操作",
    items: [
      { id: "open", keys: ["Enter"], label: "打开（文件夹进入 / 文件默认程序打开）", scope: "global" },
      { id: "rename", keys: ["F2"], label: "就地重命名", scope: "global" },
      { id: "delete", keys: ["Delete"], label: "删除到回收站（可设删除前确认）", scope: "global" },
      { id: "delete-permanent", keys: ["Shift+Delete"], label: "永久删除（强制确认，不可恢复）", scope: "global" },
      { id: "clipboard", keys: ["Ctrl+C / Ctrl+X / Ctrl+V"], label: "复制 / 剪切 / 粘贴（预览或对话框中有选中文本时 = 复制该文本；窗格搜索框/全盘搜索页持焦时 = 复制所选结果文件）", scope: "global" },
      {
        // 2026-12-24 新增（顶栏常用操作入 Ctrl+Shift 家族）：P = path，与工具栏
        // 「复制路径」钮同语义（复制当前目录路径，非选中项）
        id: "copy-dir-path",
        keys: ["Ctrl+Shift+P"],
        label: "复制活动窗格当前路径到剪贴板（与工具栏「复制路径」同效）",
        scope: "global",
      },
      { id: "new-folder", keys: ["Ctrl+Shift+N"], label: "新建文件夹", scope: "global" },
      { id: "undo", keys: ["Ctrl+Z"], label: "撤销：回收站删除还原 / 重命名改回 / 移动移回 / 复制删副本 / 新建移入回收站", scope: "global" },
      { id: "redo", keys: ["Ctrl+Y", "Ctrl+Shift+Z"], label: "重做：再执行一遍刚撤销的操作", scope: "global" },
      { id: "properties", keys: ["Alt+Enter"], label: "属性", scope: "global" },
      { id: "context-menu", keys: ["Shift+F10", "菜单键"], label: "呼出选中项右键菜单", scope: "global" },
    ],
  },
  {
    title: "输入框与浮层",
    items: [
      { id: "addr-go", keys: ["Enter"], label: "地址栏：前往", scope: "component" },
      { id: "addr-revert", keys: ["Esc"], label: "地址栏：还原路径并失焦", scope: "component" },
      { id: "addr-sugg", keys: ["↑ / ↓ / Tab"], label: "地址栏补全：选择候选 / 补全", scope: "component" },
      { id: "search-close", keys: ["Esc"], label: "窗格内搜索框：关闭搜索", scope: "component" },
      { id: "search-clipboard", keys: ["Ctrl+C / Ctrl+X"], label: "窗格内搜索框：复制 / 剪切列表选中文件（输入框无选中文本时）", scope: "component" },
      { id: "filter-close", keys: ["Esc"], label: "视图过滤框：退出过滤（列表还原）", scope: "component" },
      { id: "rename-commit", keys: ["Enter / Esc"], label: "就地重命名：提交 / 取消", scope: "component" },
      { id: "gsearch-navigate", keys: ["↑ / ↓ / PgUp / PgDn / Home / End / Enter"], label: "全盘搜索：移动选择 / 翻页 / 打开（搜索框与结果过滤框同效）", scope: "component" },
      { id: "gsearch-clipboard", keys: ["Ctrl+C / Ctrl+X"], label: "全盘搜索：复制 / 剪切选中结果文件到剪贴板（未勾选 = 焦点行；窗格内 Ctrl+V 粘贴）", scope: "component" },
      { id: "gsearch-close", keys: ["Esc"], label: "关闭全盘搜索", scope: "component" },
      { id: "dialog-esc", keys: ["Esc"], label: "对话框：关闭（= 取消）", scope: "component" },
      { id: "zoom-wheel", keys: ["Ctrl+滚轮"], label: "界面缩放（与浏览器习惯一致）", scope: "component" },
      { id: "img-zoom", keys: ["滚轮"], label: "图片预览：缩放图片", scope: "component" },
    ],
  },
  {
    title: "截图与贴图",
    items: [
      {
        id: "shot-open",
        keys: ["Ctrl+Alt+A"],
        label: "截图（系统级热键，X-Dir 运行时任意界面生效；键位可在设置 → 截图自定义录制）",
        scope: "system",
      },
      {
        id: "shot-esc",
        keys: ["Esc / 右键"],
        label: "截图：逐层取消（文字 → 标注 → 工具 → 选区 → 关闭）",
        scope: "system",
      },
      { id: "shot-copy", keys: ["Enter / 双击"], label: "截图：复制到剪贴板", scope: "system" },
      { id: "shot-pin", keys: ["Ctrl+P"], label: "截图：贴图（钉在屏幕上）", scope: "system" },
      {
        id: "shot-ocr",
        keys: ["Ctrl+O"],
        label: "截图：识别选区文字（Windows 系统引擎，结果面板可编辑后复制）",
        scope: "system",
      },
      { id: "shot-undo", keys: ["Ctrl+Z"], label: "截图：撤销标注", scope: "system" },
      {
        id: "shot-nudge",
        keys: ["WASD / 方向键"],
        label: "截图：微调十字准星 / 平移选区框（Shift = 10px 大步）",
        scope: "system",
      },
      {
        id: "shot-scroll-keys",
        keys: ["Enter / Esc"],
        label: "滚动截图浮条：完成出图 / 取消丢弃",
        scope: "system",
      },
      {
        id: "shot-gif-keys",
        keys: ["Enter / Esc"],
        label: "GIF 录制浮条：待命态 Enter=开始录制；录制中 Enter=完成、Esc=取消",
        scope: "system",
      },
      { id: "pin-wheel", keys: ["滚轮 / Alt+滚轮"], label: "贴图：缩放 / 调整不透明度", scope: "system" },
      { id: "pin-move", keys: ["左键拖动"], label: "贴图：移动位置", scope: "system" },
      { id: "pin-close", keys: ["双击 / Esc"], label: "贴图：关闭", scope: "system" },
      {
        id: "shot-mark-move",
        keys: ["左键拖动 / Alt+拖动"],
        label: "截图：拖动已落标记移位 / 克隆（悬停标记上）",
        scope: "system",
      },
      {
        id: "shot-mark-delete",
        keys: ["Del / Backspace"],
        label: "截图：删除悬停标记（右键标记也有菜单）",
        scope: "system",
      },
      {
        id: "shot-mark-color",
        keys: ["1 ~ 8"],
        label: "截图：悬停标记换色（色板位序，兼设新图形默认色）",
        scope: "system",
      },
      {
        id: "shot-mark-props",
        keys: ["滚轮 / Shift+滚轮"],
        label: "截图：悬停标记调线宽·字号·尺寸 / 矩形圆角",
        scope: "system",
      },
      {
        id: "shot-annot-toggle",
        keys: ["按住 Tab"],
        label: "截图：按住隐藏全部标注看原图，松开恢复（仅显示层）",
        scope: "system",
      },
      {
        id: "shot-draw-constraint",
        keys: ["Shift（绘制中）"],
        label: "截图：正方形 / 正圆 / 箭头 45° 吸附",
        scope: "system",
      },
      {
        id: "shot-text-reedit",
        keys: ["双击文字"],
        label: "截图：已落文字回编辑态",
        scope: "system",
      },
    ],
  },
  {
    title: "剪贴板历史",
    items: [
      {
        id: "cliphist-open",
        // 默认键位错开系统级热键家族其他成员（截图 Ctrl+Alt+A / 全盘搜索
        // Ctrl+Alt+F / 日历 Ctrl+Alt+D；窗格纵向分裂 2026-12-24 起为 Ctrl+Alt+B
        // 同样错开——系统级热键会吞掉撞键的组合）；scope 与 ipc.ts
        // DEFAULTS.cliphistHotkey 同源
        keys: ["Ctrl+Alt+V"],
        label: "呼出剪贴板历史浮窗（系统级热键，任意界面生效；键位可在设置 → 剪贴板自定义录制）",
        scope: "system",
      },
      {
        id: "cliphist-nav",
        keys: ["↑ / ↓ / W / S"],
        label: "浮窗内移动选择（W/S 仅在搜索框未聚焦时生效，避免吞输入）",
        scope: "system",
      },
      {
        id: "cliphist-paste",
        keys: ["Enter / Ctrl+Enter"],
        label: "直接粘贴到目标窗口 / 仅复制回剪贴板",
        scope: "system",
      },
      { id: "cliphist-pin", keys: ["Ctrl+P"], label: "置顶 / 取消置顶（豁免清理）", scope: "system" },
      {
        id: "cliphist-pick",
        keys: ["1-9 / Alt+1-9"],
        label: "直接取第 N 条（粘贴；裸数字在搜索框未聚焦时生效，Alt+数字任意时刻）",
        scope: "system",
      },
      {
        id: "cliphist-multi",
        keys: ["Space / Ctrl+点击"],
        label: "勾选条目（多条时 Enter 合并粘贴，Esc 先取消勾选；Space 在搜索框未聚焦时生效）",
        scope: "system",
      },
      { id: "cliphist-delete", keys: ["Del"], label: "删除选中条目", scope: "system" },
      {
        id: "cliphist-tab",
        keys: ["Tab / Shift+Tab"],
        label: "循环切换分类过滤（全部/收藏/文本/链接/路径/图片/文件/文件夹；Shift 反向）",
        scope: "system",
      },
      {
        id: "cliphist-esc",
        keys: ["Esc"],
        label: "收起搜索框 / 关闭浮窗（浮窗失焦亦自动关闭）",
        scope: "system",
      },
    ],
  },
  {
    title: "工作日历",
    items: [
      {
        id: "calendar-open",
        keys: ["Ctrl+Alt+D"],
        label: "打开工作日历（系统级热键，任意界面生效；键位可在设置 → 日历自定义录制）",
        scope: "system",
      },
      {
        id: "calendar-page-close",
        keys: ["Esc"],
        label: "关闭工作日历页（输入框内先失焦）",
        scope: "global",
      },
      {
        id: "calendar-nav",
        keys: ["↑ / ↓ / ← / →"],
        label: "日历页：移动选中日期（跨月自动翻页）",
        scope: "component",
      },
      {
        id: "calendar-new",
        keys: ["Enter"],
        label: "日历页：新增一条工作并聚焦输入",
        scope: "component",
      },
      {
        id: "calendar-today",
        keys: ["T"],
        label: "日历页：回到今天",
        scope: "component",
      },
      {
        id: "calendar-page-turn",
        keys: ["PageUp / PageDown"],
        label: "日历页：上一月 / 下一月",
        scope: "component",
      },
      {
        id: "calendar-copy",
        keys: ["Ctrl+C"],
        label: "日历页：复制选中日期全部条目",
        scope: "component",
      },
      {
        id: "calendar-paste",
        keys: ["Ctrl+V"],
        label: "日历页：粘贴到选中日期",
        scope: "component",
      },
      {
        id: "calendar-del",
        keys: ["Delete"],
        label: "日历页：删除右栏选中的条目",
        scope: "component",
      },
    ],
  },
];

/** scope=global 的全部 id（测试覆盖校验用） */
export const GLOBAL_SHORTCUT_IDS: string[] = SHORTCUT_GROUPS.flatMap((g) =>
  g.items.filter((i) => i.scope === "global").map((i) => i.id),
);
