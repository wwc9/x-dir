# UI 标准规范（AGENTS.md 详版拆分）

> 本文档是 AGENTS.md §4 组件标准规范的详版，规则效力等同主文档。
> 新增或修改任何 UI 前必读；与主文档冲突时以主文档为准。
> **读法（2026-12-19 梳理定案）**：各节正文 = 现行规则（直接执行）；行内括号
> 的日期与背景 = 定案日志（说明规则为什么是这样，不另立口径）。动 UI 走
> §4.6 流程，改完按 §4.3 清单自查，二级页面另按 §4.7/§4.9 验收。

### 4.1 设计 Token（唯一取值来源）

- **视觉语言：极简现代 · 便签卡片**——浅灰画布（四周留白）上平铺白色大圆角卡片窗格（卡片圆角默认 10px、无投影），卡片间靠**沟槽**分隔；分隔条 = 隐形沟槽，悬停/拖拽以强调色轻染；**激活卡片 = 3px 强调色实线描边（无底色变化、无投影，圆角粗细恒定）**；填充式输入、pill 标签、内嵌胶囊滚动条、工具栏图标化。**边界清晰度优先于去装饰**（沟槽/边框不足时允许阴影兜底）
- **面板圆角与组件间隔统一规范（2026-11-03 定案）**：面板级圆角一档到底 `--np-radius-pane`（窗格/侧栏卡/导航树/暂存架/顶栏/全盘搜索页/Dialog/菜单编辑器/任务列表/剪贴板浮窗等全部同值；`--np-radius-xl` 已退役删除）；瞬态小浮层（菜单/Popover/Toast/地址补全/右键菜单）与内嵌凹陷框保留小一档 `--np-radius-lg`、控件 6px、pill 另计。两值经设置「外观 → 面板圆角（0–24，默认 10）/ 组件间隔（**0–24，默认 6**；2026-11-18 用户定案放开 0——窗格贴合，窗格分隔条热区 `max(gutter, 6px)` + 负外边距悬跨缝隙保住可拖拽，旧 4px 下限因「热区 = gutter 宽度」退役）」由 `stores/settings.applyMetrics` 以 :root 内联覆写 `--np-radius-pane` 与 `--np-gutter`（分隔条可拖热区依赖 gutter 宽度，下限 4px），全部引用点即时跟随
- **同排卡片标题行逐像素对齐（2026-11-12 定案）**：共用标题行类 `.np-side-h` 的面板（边栏方案卡 `.np-side-card` / 暂存卡 `.np-shelf` / 导航树 `.np-navtree`）容器 padding 必须逐边同值（现值 `2px 6px 6px`）——标题行内边距之外，标题的落点由容器 padding 决定，容器不同值即标题错位（本次偏差：`.np-navtree` 独用 `8px`，标题低 6px 右移 2px）。新增同排卡片只准复制姊妹卡容器 padding，标题行类禁止另起炉灶；**顶栏下方方案条带 caption（`.np-schemestrip-cap`）同入此口径（2026-12-08 用户需求「布局方案/收藏夹两个标题对齐、字号一致」）**：字号同为正文 13px（`--np-font-ui`），caption 左内距必须补足「容器 6px + 标题 6px = 12px」同款落点（旧 4px 左偏 2px 即打回）——条带与侧栏卡上下相邻，标题左缘不齐即观感「字号不一」；**标题字号 = 正文 13px（2026-11-25 用户需求「边栏标题文字和图标与文件窗格标题大小一致」）**：`.np-side-h` 自辅助 11px 升 `--np-font-ui`，与文件窗格标签标题（`.np-tab`）字号对齐——标题类属「各级标题一律正文 13px」口径（§4.7 应用口径），辅助 11px 不再用于卡片标题；图标两侧本同 `DENSITY.iconSm` 14 档无需动；折叠态暂存浮出弹层头 `.np-shelf-flyout-h`（瞬态浮层）维持辅助档不在本口径内
- **玻璃拟态 token 组（2026-11-12 定案 = 右键菜单「霜」方案，design/menu-proposal-c-frost.html）**：`--np-glass`（半透明底）/ `--np-glass-ring`（内高光描边）/ `--np-glass-hover`（高光悬停条）/ `--np-glass-shadow`（光晕投影），深浅主题各一套，定义于 index.css token 区。**目前仅右键菜单作用域消费**（`.np-ctx` 顶层容器 + `.np-ctx-pop` 子菜单 Popover 通道，ContextMenu.tsx 传入；实现 = `backdrop-filter: blur(22px) saturate(1.4)` + accent 左指示条 `::before`，`@supports not (backdrop-filter)` 回退实底卡片）——其余菜单/Popover 家族维持实底脸；推广到全浮层家族前须先评估低 GPU 环境（RDP/远程会话）帧耗
- **全局焦点态（2026-10-12 定案按钮不画焦点框；2026-11-24 用户扩展「所有组件不需要点击后的边框样式」收敛为全局；2026-12-14 界面友好度批修订 = 键盘焦点环回归）**：鼠标路径全部元素 `:focus` 一律 `outline: none`——Blueprint blueprint.css 自带全局 `:focus` 2px 蓝环（深色 `.bp6-dark :focus` 0-2-0），本规则同特异性但 index.css 加载在后故压过（右键菜单项点击残留蓝环的 2026-11-24 病灶即此，鼠标路径维持压住）。纯键盘路径放开 `:focus-visible` 细 accent 环（1px + offset 1）：Chromium 启发式只在键盘导航（Tab）时命中、鼠标点击不命中——鼠标观感零变化，键盘用户（含辅助技术）能看到 Tab 焦点落点。两类例外：① 文本输入框按规范恒匹配 `:focus-visible`（含鼠标点击），且已有光标 + box-shadow ring 双重指示，`input/textarea:focus-visible` 显式维持 none 免重叠；② Switch/Checkbox/Radio 的 input 是隐藏元素，环画不到看不见的元素上——`.bp6-control:has(> input:focus-visible)` 把环转画到指示器上（旧 `.bp6-switch input:focus` 全量抑制规则收窄为 `:not(:focus-visible)`）。`np-shelf.on` 等虚线 outline 是拖拽悬停指示（class 驱动）非焦点态，不在本口径内。规则实现见 index.css「全局焦点态」
- **拖拽条与激活描边统一（2026-10-14 定案）**：所有面板/栏宽拖拽条（窗格分隔条、侧栏/导航树把手、全盘搜索预览分隔、右键菜单编辑器栏宽把手）统一「隐形沟槽 + 悬停/拖拽浮现 2px `--np-accent-border` 细线」，配方单源于 index.css「拖拽条统一规范」段；唯一特例 = 表头列宽把手 `.np-col-grip`（常显发丝线，2026-10-12 定案：把手必须可见可发现）。输入框聚焦 / NpSelect 开态 / 行内重命名等激活淡染描边统一走 `--np-ring` token。空态文案、辅助说明小字、pill 胶囊三类高频小样式在 index.css 组件样式类段首设「统一基方」分组声明，新增成员只补布局/间距差异、禁止复写基方
- **自绘滚动列表内容右缘防压（2026-12-08 日历任务清单用户反馈「滚动条遮挡条目」补）**：凡 `overflow-y: auto` 的自绘滚动列表（`.np-rows` / `.np-cal-elist`），配方 = `scrollbar-gutter: stable` 恒定占位 10px 槽 + 4px 右内距——胶囊滚动条悬停/滚动浮出时落在槽内，不压行尾内容（行尾悬停钮完整可点可读），出现/消失不引起行宽横跳；新增右滚列表照抄此配方，禁止裸 `overflow-y: auto` 内容贴边。列表行距口径同步：行与行、组与组的间距只由滚动容器/分组容器的 `gap` 供给（组间 = `--np-gutter`、组内 = `--np-gap`），禁止行自带 margin 参与节奏
- **所有**颜色、字号、行高、间距、圆角、阴影只允许定义在 `src/index.css` 的 `--np-*` CSS 变量里
- 组件样式**禁止裸值**：颜色、字号、圆角、阴影、密度档（行高/图标档等）不允许裸值（如 `color: #3b82f6`），一律 `var(--np-*)`；全圆角（pill/圆点/细线端头）一律 `--np-radius-pill`，禁止 99px/999px 裸值混写
  - 例外 1：布局语义类 Tailwind 工具类（`flex` / `min-w-0` / `truncate` 等）不受限
  - 例外 2：JS 逻辑需要的密度数字集中在 `src/lib/tokens.ts`（`DENSITY`），与 `--np-*` 有对应的必须同名同值（如 `rowH: 28` ↔ `--np-row-h: 28px`），改一处必须改另一处；纯 JS 启发式（如右键菜单定位钳制）也集中在 DENSITY 并注释说明
  - 例外 3：index.css 组件类内的间距微调（gap/padding 的 1–10px 级布局值）允许裸值，但同一语义必须取值一致
- 色板为中性灰 + 单一强调色（浅 `#3574f0` / 深 `#5C9DFF`），强调色只用于激活态与主操作；调整主题只改 `index.css` 的 `:root` / `.dark` 两段。**深色主题灰阶（2026-11-11 定案）参考 zcode 深色方案截图取样定值**：画布 `#161616` / 浮起面板 `#2B2B2B` / 填充输入 `#3a3a3a` / 正文 `#D4D4D4` / muted `#8f8f8f` / 成功绿 `#46BF72`——zcode 为无边框语言、层级纯靠明度差。`--np-border` 深色一档（`#454545`）仅存于控件 inset 线（填充输入凹陷等）与独立浮窗 `.np-clip` 桌面边界；**二级界面浮层环 = `--np-pop-ring`（2026-12-09 用户定案「深色二级界面不需要灰色边框」）**：浅色 = 发丝线 `var(--np-border)`、深色 = transparent 只留投影，菜单 `.bp6-menu` / `.bp6-popover` / `.bp6-dialog` / `.np-tip` / 全盘搜索悬浮面板 `.np-rs-clspanel` / 右键菜单实底兜底脸（@supports 与 nofx-glass 两处）共七处消费，新增浮层一律用该 token 不得直引 `--np-border` 画环；**Blueprint 深色自带脸对抗（同日用户复报「还是有粗的灰色边框」补——0-1-0 项目覆写在深色被 Blueprint 自带 0-2-0/0-3-0 深色规则压过的特异性陷阱）**：Blueprint 的 `.bp6-dark .bp6-popover` 自带 `0 0 0 1px hsl(215,3%,38%)` 灰环 + `inset 白 20%` 高光（叠成粗灰框）、`.bp6-dark .bp6-popover .bp6-popover-content` 与 `.bp6-dark .bp6-menu` 自带 `#2f343c` 蓝灰底、`.bp6-dialog.bp6-dark` 自带 inset 白环——index.css 已在 .bp6-popover / .bp6-menu / .bp6-dialog 三脸旁以**同特异性**（`.bp6-popover.bp6-dark` 等双选择器写法，index.css 加载在后同特异性胜出）覆写回 pop-ring + `--np-surface`，**新增 Blueprint 浮层脸时必须同时写深色同特异性覆写**，只写 0-1-0 在深色必被压；**输入脸同陷阱（2026-12-21 深色输入体检补）**：`.bp6-dark .bp6-input` (0,2,0) 自带 30% 黑底 + 内描边压过 0-1-0 基线（深色输入呈「黑框深洞」，浅色不受影响），index.css 已同特异性覆写回 surface-2 填充无描边、聚焦 surface + accent ring；surface-2 底面上的输入（设置分组卡 np-set-area / 规则面板 np-set-rules）与底面同色融底，另以 color-mix(surface-2 45%, border) 半步色拉开一档（浅 = 更深的井、深 = 提亮）；glasswin 下强霜在 transition 容器（html.glasswin 前缀特异性更高），本段不干扰；强调色仍为蓝（单一强调色决策不变）。原生窗口底色（`stores/settings.ts` 的 canvasRgb → setBackgroundColor/syncBorderColor，色值单源 `lib/skin.CANVAS_RGB`）与 `--np-bg` 同值——默认 `:root`/`.dark` 与各皮肤（蓝图 / 终端 / 仓库 / 暖纸）浅/深共十块由 `__tests__/skin.test.ts` 逐字校验，改画布色 = CSS 与 CANVAS_RGB 两处同源值同改。**原生控件 UA 深浅（2026-12-09 深色体检定案）**：`:root` 声明 `color-scheme: light`、`.dark`/`html.bp6-dark` 声明 `color-scheme: dark`——未勾选原生 checkbox、number 步进箭头、原生 range 等UA 绘制面随声明走（缺声明时深色面板上未勾选 checkbox 呈 UA 亮灰白盒）；新增原生控件无需另行适配
- Blueprint 控件的对齐覆盖集中在 `index.css` 的"Blueprint 对齐覆盖"段（只动圆角/底色/描边）
- **设置行滑块皮肤（2026-11-18 简洁现代定案，单源 index.css `.np-set-slider` 段）**：细 4px 全圆角轨道（surface-2）+ accent 填充 + 圆形 hairline 描边拇指（无阴影）+ 隐藏拖动值徽标（当前值行尾回显不重复）。教训：Blueprint Slider 默认填充是自家蓝 `#2D72D2` 未走 `--np-accent`（裸色值偏差）、方角拇指 + 常驻深色值徽标均偏离本规范语言——新滑块一律复用 `.np-set-slider` 包裹层，禁止裸用 Blueprint Slider 默认脸。**对话框滑条同口径（2026-12-09 深色体检定案）**：参数对话框内滑条挂 `np-set-slider np-form-slider` 双类（后者为对话框布局档：360px 定宽 + 行尾 `.np-set-slider-val` 数值回显、轴刻度 labelValues 清空），水印/图片盖章不透明度滑条已迁——裸 Slider 的 `#2D72D2` fill 与亮色方块旋钮在深色对话框上尤其突兀

- **字号档位总口径（2026-12-19 全局审查补定）**：UI 文本恒两档（正文
  `--np-font-ui` 13 / 辅助 `--np-font-sm` 11，2026-12-08「只放大字体」起经
  `--np-font-scale` 整体缩放——只放大文字，行高/控件高/图标档不随）；两档
  之外只允许「内容展示面」独立档且必须在 index.css 就地定义并带注释，现役
  四处 = 预览内容排版（`np-pv-font-hero` 48 / h1 19 / h2 16 / h3 14，预览
  文档的标题层级非 UI 铬）、统计大数（`np-stats-card-num` 22 / KPI 变体
  18）、徽标微数字（`np-about-new` 更新徽标 / `np-clip-chip` 类型 chip
  10px，13px 高胶囊内数字专用档）、截图族工具铬 12px；新增独立档必须收录
  进本名单
- **裸值合法区清单（2026-12-19 全局审查定案，裸色值的判定边界）**：index.css
  中裸色值只允许五类——① token 声明区（`:root`/`.dark` 值域本体 + 主题方案画布配方 / 预览色板块与界面风格皮肤 token 覆写块，§4.13）；②
  glasswin 参数化配方（画布渐变/弹窗染色/子面玻璃，经 `--np-glass-*` /
  `--glassbg-*` 变量联动消费）；③ 截图族恒暗工具铬（`.np-shot-*`，覆盖在
  截图画面之上、不随明暗主题，黑白即产品决定）；④ mask-image 的 #000
  （透明度蒙版机制值非视觉色）；⑤ 一次性微投影（开关旋钮/滑块拇指
  box-shadow，同语义同值，口径同本节例外 3）。五区之外的组件规则出现裸值
  即打回；TSX/TS 组件代码一律禁止 hex/rgba 字面量（合法数据例外：
  fileIcons.ts 语义色族、AppIcon.tsx 收编特例、lib/accent.ts 用户色板、
  截图画布覆盖层 ShotOverlay）；审查执行口径见 §4.3 清单
- **固定版式文档的纸张口径（2026-12-29 docx 高保真预览定案）**：docx 页卡用独立 token `--np-docx-paper`（恒 #ffffff，不入 `.dark` 覆写）——文档是固定版式，正文墨色由文档自带，深色纸上不可读；与 PDF 页位图恒白同口径，深色主题下靠面板阴影 `--np-shadow` 与画布区分层级。页卡圆角 `--np-radius`、页间距与四周留白 10px（微间距布点）；纸宽自适应与 Ctrl+滚轮缩放走 CSS zoom（布局随动，无裸尺寸）。库包层保留（inWrapper:true——编号列表的 counter-reset 挂在包层上，去掉包层每条列表项各自实例化计数器、编号恒为 1），其灰底 / 30px 内距 / 页距 / 阴影由 index.css 覆写（特异性 (0,2,2) 须压过库注入的 `.x-wrapper>section.x` (0,2,1)）；页内排版一律来自文档自身样式，不在 index.css 覆写。**纸张不挂 `content-visibility: auto`**：它自带 style containment，会让后代 counter-increment 逐段实例化（列表编号全成 1）——任何依赖 CSS counter 续排的容器（编号列表 / 章节序号）都不得加 content-visibility / contain:style

### 4.2 组件选用优先级

1. **Blueprint 内置优先**：能用 `@blueprintjs/core` 现成组件就不自写
2. Blueprint 不提供时：token 化自研（样式类定义在 `index.css`，类名 `np-*` 前缀）
3. 明确**不引入 Blueprint** 的部分（有等效自研/第三方，理由如下）：

| 部分 | 方案 | 理由 |
|---|---|---|
| 虚拟文件列表 | TanStack Virtual + `np-row` 自绘行 | Blueprint 无虚拟列表；列表是性能铁律核心，必须自控 |
| 导航树 | `NavTree.tsx` + `stores/navtree.ts`（TanStack Virtual 扁平化） | 全局共用目录树，侧边栏右侧可拖宽；点击=活动窗格导航，`list_dirs` 懒加载子目录；偏好存 settings.json；「此电脑」根节点恒展开不可折叠（2026-11-12 定案：省去折叠箭头列，盘符提为顶层行与根行同缩进，其下目录 depth 1） |
| 详情列宽拖拽 | 共享把手 `components/ColGrip.tsx`（FileList / GlobalSearch 表头共用）+ `stores/layout.ts`（窗格）/ `stores/columns.ts`（全盘搜索） | 列宽经容器节点 `--np-colw-*` CSS 变量下发，表头与行共用 `np-col-*` 类保证对齐；纯函数 `lib/columns.ts` 配单测；**每窗格独立（2026-10-15）**：窗格列宽寄存布局树 `PaneNode.colWidths`（`setPaneColWidths` 纯函数），随工作区/「上次会话」持久化，`settings.colWidths` 降级为全局默认回落（旧档/未拖过的窗格），全盘搜索仍寄存 `gsearchColWidths`（互不干扰）；**列宽 Explorer 口径**：各列定宽互不影响，可见列总宽超出窗格即 `.np-rows` 横向滚动——内容层/表头按自然宽（`detailsContentWidth` 纯函数）撑 min-width，表头经 onScroll transform 与行同步横滚；自然宽的逐级隐藏列阈值（480/380/300）镜像 index.css 容器查询 479/379/299，两处必须同改；**选中底宽 = 列区自然宽（2026-11-17 用户定案「蓝色条目的宽度应该等于第一列到最后一列的宽度」）**：详情/全盘搜索行 `width:100%` 改 `fit-content`——行收缩到「首列左缘→末列右缘」，列尾余白不再被选中/悬停底色铺满，余白点击/右键落回列表容器（清选/空白菜单，Explorer 惯例）；窗格窄于自然宽（名称压缩）与 `np-scroll-x` 横滚模式行为不变（内容层 minWidth 仍由 `detailsContentWidth` 下发，行 fit-content = min(自然宽, 层宽) 两口径兼容）；**列宽上限 COL_MAX=1200（2026-11-25 用户反馈「文件名列可调整宽度有限制，有些长文件名无法完整展示」）**：旧 480 容不下 40+ 汉字文件名，窗格列表/全盘搜索两侧钳制（`clampColWidth`/`clampGsColWidth`）共用此上限——超窗格部分走既定横滚口径，上限只拦误拖狂奔不承担布局职责 |
| 窗格分割 | react-resizable-panels v4 | 对应分割树模型；`Group/Panel/Separator` |
| 图标 | `lucide-react`（经 `components/AppIcon.tsx` 封装） | 1500+ 线条图标，MIT；2px 描边与"极简现代"语言同源（2026-10-10 定案，替换 Blueprint Icons） |
| 下拉选择 | `NpSelect.tsx`（PopoverNext + Menu 自研） | 原生 select 弹层是系统级渲染无法样式化；Blueprint Select 依赖经典 Popover（React 19 静默错位，见 §4.3）（2026-10-13 定案，替换 HTMLSelect） |


### 4.3 全局 UI 统一审查清单（2026-12-19 定案，周期审查执行手册）

规范文本稳定 ≠ 实现未漂移：全局审查按本清单逐项执行（新增/大改 UI 后亦可
按项抽查）；发现违规先回改代码、再把新结论收录回对应条款。§6 六条审计测试
（iconRule/apiBinding/cssClasses/i18nCoverage/winedgePair/frostFamily）覆盖
之外的项目由本清单驱动审查：

1. **裸色值**：TSX/TS 组件代码禁止 hex/rgba 字面量（合法数据例外见 §4.1
   裸值合法区清单）；index.css 组件规则只允许五类合法区（§4.1）。
2. **裸字号**：字号只允许 `var(--np-font-ui)` / `var(--np-font-sm)`；内容
   展示面独立档以 §4.1「字号档位总口径」名单为准，TSX 内联字号一律违规。
3. **裸图标尺寸**：`size={数字}` 即违规，一律 `DENSITY.iconXs/Sm/Md/Lg`
   （§4.5；2026-12-19 回改 FileList 共享角标存量 1 处）。
4. **裸圆角**：全圆角一律 `var(--np-radius-pill)`，99px/999px 混写禁止
   （2026-12-19 回改五处存量：np-pvpane-kind / np-pvbadge / np-shot-pill /
   np-glow-track / np-glow-fill）。
5. **层级契约对表**：汇总 index.css 全部 z-index 与 `.np-pane-zoom` 权威
   注释块比对（1–40 级局部值须确属组件局部 stacking context）；契约外档位
   只认注释块「契约外登记档」成员（§4.7 ⑤）。
6. **动效双守卫**：新增 transition/animation 必须同步 `html.nofx-anim` 与
   `prefers-reduced-motion` 两条禁用（§4.12）；时长缓动走 motion token，
   存量裸时长不强制回改但触及时收敛。
7. **密档同步**：tokens.ts `DENSITY` ↔ index.css `--np-*` 同名同值逐项
   抽查；本文件 §4.4 数值与 index.css 现值一致（漂移即三处同改）。
8. **提示承载**：交互控件零原生 `title`（§4.8 三例豁免除外），
   `data-tip`/`data-kbd` 齐备且镜像一致。
9. **家族审计对表**：frostFamily（强霜浮层家族）与 winedgePair（画布↔
   顶缘盖板成对）两测试名单与 index.css 现状一致，新浮层/新画布配方必须
   入族补名单。
10. **死样式**：CSS 类有定义无 TSX 使用点即候选死代码（§6 cssClasses 只
    审 TSX→CSS 方向，反向靠本项人工确认——排除 JS 拼接类名后删除）。

### 4.4 密度规范（文件管理器紧凑标准）

- 列表行高 `--np-row-h: 28px`、表头 `--np-head-h: 26px`、导航 `--np-nav-h: 34px`、标签条 `--np-tab-h: 24px`、状态条 `--np-status-h: 24px`（2026-10-13 与 index.css 现值对齐）、**设置行 `--np-set-row-h: 40px`（2026-12-21 用户需求「设置项都统一高度」）**：`.np-set-row` min-height 基线 + 行内自带 border-box（项目无全局 box-sizing 重置），各控件行恒等高、多行内容（路径换行/CLI 命令行）自然生长；行内 `.np-filext` 须退 width:100% 档并经 `.np-btnrow` 打包多控件（否则参数包吃满剩余空间挤标题折行）
- 控件高 `--np-ctl-h: 24px`（HTMLSelect 等无 size prop 的控件紧凑化基准，与 Blueprint small 档同值）
- 字号仅两档：正文 `--np-font-ui: 13px`、辅助 `--np-font-sm: 11px`
  （2026-12-08「只放大字体」起两档 token = `calc(<档>px * var(--np-font-scale, 1))`
  随设置字号整体缩放，行高/控件高/图标档不随；两档之外的合法独立档见 §4.1
  「字号档位总口径」）
- Blueprint 控件一律 `size="small"` / `minimal`（Switch 例外，默认即小）
- 新增密度值先加 token 再使用，禁止在使用点写数字

### 4.5 图标规范（Lucide，2026-10-10 定案；尺寸档位 2026-10-11 定案）

- **唯一图标库：`lucide-react`**，全项目禁止混入其他图标库或手绘 SVG
- **唯一渲染入口：`components/AppIcon.tsx`**
  - 直接使用：`<AppIcon icon={SomeIcon} size={DENSITY.iconMd} colorVar="--np-icon-code" />`
  - Blueprint 控件的 `icon=` 槽（接受 ReactNode）：`icon={ic(SomeIcon)}`（默认 sm 档）
- **尺寸四档（2026-10-11 定案）**：只允许 `DENSITY.iconXs/Sm/Md/Lg`（与 index.css `--np-icon-xs/sm/md/lg` 同名同值），调用点出现裸数字即打回；描边恒 `strokeWidth 2`
  - `xs 12` = 行内附属小动作（方案/规则删除叉等）
  - `sm 14` = **一切按钮内的图标**（顶栏、窗格导航栏、侧边栏功能排、标签条、对话框页脚、菜单项、窗口控制钮）
  - `md 16` = **文件类型图标**（列表/搜索/全盘搜索行；2026-10-15 起文件行显示尺寸统一走 `--np-realicon: 18`，Lucide 兜底经 CSS 对齐）+ 对话框/面板标题示意
  - `lg 20` = 预留（空态大示意）
  - 口诀：**按钮里 = sm；代表"文件" = md；行内小动作 = xs；独立示意 = lg**
  - `AppIcon`/`ic()` 默认档 = sm，新代码不传尺寸即正确
- **文件类型图标唯一来源：`src/lib/fileIcons.ts`**（扩展名 → Lucide 组件 + `--np-icon-*` 色变量）。2026-10-15 扩充（已全部应用）：覆盖 375+ 扩展名（代码/配置/办公三件套/图片/相机 RAW/3D/音频/视频/字幕/压缩/镜像/安装包/字体/数据库/证书/备份），**38 种图标**按语义细分（常见格式各有专属图标：RAW=Camera、设计=PenTool、字幕=Captions、光盘=Disc3、虚拟磁盘=HardDrive、种子=Magnet、安装包=Package、Java 包=Coffee、系统组件=Cog、字体=ALargeSmall 等），分类常量 + `BY_EXT`（含 `.gitignore` 等 dotfile）+ `BY_NAME`（Dockerfile 等无扩展名文件）+ `TYPE_GROUPS` 分组类型名；新增颜色 token `--np-icon-doc/-slide/-font`；新文件类型 = 在对应分类常量行加一格 + `TYPE_GROUPS` 补类型名；预览页 = `node tools/gen-file-icon-preview.mjs` 生成 `design/file-icons-preview.html`（浅/深切换，数据单一源）
- 颜色只走 `--np-icon-*` token，图标继承/显式传入，禁止写死色值
- **功能图标颜色三档（2026-10-12 定案，顶栏/导航/侧栏/标签条统一执行；2026-11-24 用户定案「工具图标颜色统一规范」扩覆盖并收窄 accent）**：
  - 常规 = 继承按钮文字色（`ic()`/`AppIcon` **不传 `colorVar`**），按钮文字统一 `--np-fg`，禁再引第三种灰
  - 激活/强调 = `--np-accent`（**控件自身**的激活/开启态、当前排序方向）；活动窗格指示 = 导航栏 accent 淡染背景（2026-11-24 收窄：**导航图标不随窗格激活翻 accent**，同一工具在活动/非活动窗格同色）
  - 危险 = `--np-danger`（仅关闭类动作的 hover/确认态）
  - **工具箱工具图标全表面统一（2026-11-24 定案）**：右键菜单（无图标）/ 窗格工具栏 / 功能库面板 / 定制页 / 全部工具对话框，同一工具的图标一律常规 fg 继承档——禁按表面或窗格激活态给工具图标单独着色；条件不满足的置灰走 `.np-tool-off` / `.is-off` 透明度口径，不改色相
  - **光学尺寸与对齐口径（2026-11-24 用户审计「大小不一/位置不水平/颜色不一样」实测结论）**：同名义档（sm 14 + strokeWidth 2）下 lucide 字形占格率有 ≤8% 固有差异（实测 ArrowUp 46 / FolderPlus 48 / RefreshCw 50 @2x），行内垂直中心偏差 ≤0.5 逻辑 px——均属图标库固有，非布局缺陷；规范以「名义档统一 + 描边统一 + 按钮盒对齐」为一致性基准，**不做逐字形放大补偿**（破坏 DENSITY 四档纪律且比例差异仍在；确需消除时走换字形路线并逐个与用户确认）。两类易误读为违规的合法形态：① 分段滑块激活 thumb（如暂存区移动/复制 `np-shelf-modeseg`）的 accent 实底圆片 = 「控件自身激活态」档；② disabled/条件不满足的置灰 = 透明度口径
  - **换字形路线落地特例：状态列三态同框（2026-12-10 用户三案比选定案「方案一 · 同框拉伸」）**：云占位状态列的 仅联机/本地可用/始终保留 三态图标走前款「换字形路线并逐个与用户确认」通道（三套「尺寸完全一致」候选 HTML 预览比选）——AppIcon.tsx 收编 `StatusCloudIcon` / `StatusCircleCheckIcon` / `StatusPinCheckIcon` 三组件（lucide 原字形，viewBox 裁到含描边外沿并铺满方框，云 `preserveAspectRatio="none"` 拉满成胖云近 OneDrive 云形；徽章勾线裁剪加粗），三态外框几何同框（iconSm 14 档；**同日微调：云宽取档位整值、高降边长 -2 = 14×12 aspect 1.17 轻度拉伸**——用户反馈 1:1 满框方胖云「有点奇怪，可以矮一点」，宽仍与圈径完全相等，徽章 ⌀14 + 勾 57%），从几何上消除字形撑格率差。**仅供 FileList 状态列消费，勿扩散为通用图标形态**——通用功能图标仍守「名义档 + strokeWidth 2」基准，不做逐字形补偿；本组为 AppIcon.tsx 内收编特例（同 Gitee/GitHub 品牌特例口径），iconRule 审计豁免以该文件为界
  - **位图图标选源（2026-12-29 用户反馈「状态图标有点模糊」定案）**：lucide 之外经 `<img src="data:…">` 渲染的位图图标（提供商状态/角标 PNG、真实文件图标、缩略图）属**设备像素资产**——源位图的有效字形（裁透明边后）长边必须 ≥ 渲染 CSS 尺寸 × 设备 DPR，Chromium 不做矢量重栅格化，放大即糊。shell 提取类按档位逐级取到达标为止（`overlay::handler_icon` 的 `ICON_SIZES`/`GLYPH_TARGET` = 48 设备像素，覆盖 14 CSS px × DPR 3.4；真机矩阵：OneDrive dll 仅 256 档有真实细节，恒提 32 档 = 15px 字形拉到 35 设备像素放大 2.3 倍）。**新接入位图图标 = 实机 DPR 下量 `naturalWidth/Height` 与 `getBoundingClientRect × devicePixelRatio` 对照，源小于目标即改选源，不得靠 CSS 放大**
  - 特例两处：顶栏品牌位 = 九宫格对角渐变 logo SVG（2026-10-12 定稿：亮蓝→天蓝→冰蓝 直角九宫格，与桌面/任务栏应用图标同源，图标资产由 `tools/gen-logo-icon.mjs` 生成）；文件类型图标 = `--np-icon-*` 语义色族（代表"文件"，不受本档约束）
  - PR 中给 UI 功能图标传语义 `colorVar`（非文件类型图标场景）即打回
- 选新图标：查 [lucide.dev](https://lucide.dev/icons) → import 组件 → 经 `ic()`/`AppIcon` 使用；留意 lucide 大版本改名（优先用当前导出名，tsc 会兜底）

### 4.6 新增/修改 UI 的流程

0. **先通读本规范（AGENTS.md 硬性要求，2026-11-10 定案）**：绘制或更新任何
   UI 界面——新功能、改样式、调布局、新增/修改对话框——必须先完整阅读本文档
   （重点 §4.4 密度、§4.7 二级页面、§4.9 参数面板对齐细则），完成后按 §4.7
   验收口径自查；规范未覆盖的视觉偏差（控件自带默认样式导致的字号/行距/
   对齐问题）修完后把结论补回本文档条款，防止同类问题再犯
1. 查 features.md「基础组件定案」→ 有现成组件直接用
2. 没有 → 查 Blueprint 是否有 → 有则包一层 `np-*` 样式，并按 §4.4/§4.7 显式
   紧凑化（Blueprint 默认字号 14px/间距与本项目密度不一致，不覆盖即偏差）
3. 都没有 → token 化自研，样式类进 `index.css`，交互纯函数进 `lib/`，并更新本表
4. PR 中出现裸色值/裸像素即打回

### 4.7 二级页面统一规范（2026-10-13 定案）

适用范围：所有以 Dialog / 浮层承载的二级界面——全盘搜索、设置浮窗、确认/警告/输入/冲突/属性/批量重命名对话框、布局预设、右键菜单、地址补全（**整页例外**：定制页 `np-menupage`，视觉规范同本节执行，2026-10-14 定案）。新增或修改二级页面必须按本节执行。

- **承载与圆角**：Dialog = `np-dialog`（`--np-radius-pane` + `--np-surface` + `--np-shadow`，三段全透明，footer 以 `--np-hairline` 分隔；2026-11-03 起与窗格卡片同档、随设置可调）；页内浮层（下拉/弹出面板）= `PopoverNext` + `Menu` 的 surface 卡片（`--np-radius-lg` + `--np-shadow`）；禁用原生 select 弹层与经典 Popover
- **标题必有（2026-11-10 定案）**：每个 Dialog 必须有标题行——新对话框类型必须登记进 DialogHost 的 `title` 映射链，漏登记 = 只剩右上角关闭钮，验收打回；纯信息（范围/落点/条数等）不占参数行，并入 `np-dialog-muted` 收尾说明（整句人话，含落点与重名规则）
- **高度**：控件（按钮/输入/NpSelect 触发钮）统一 `--np-ctl-h: 24px`；列表行 `--np-row-h: 28px`；紧凑间距 `--np-gap: 4px`、区块间距 `--np-gutter: 6px`；分区线 = 1px `--np-hairline`（如 `.np-set-sep`）
- **缩放恒比外框（2026-12-07 用户定案，新对话框按此分级选型）**：WebView 缩放（`applyZoom` → setZoom）等比放大固定 px 外框，占窗比例随缩放漂移——分级口径：① **大型工作面对话框**（批量重命名 1200、宽分析/PDF 族 680、解锁 560）按 `calc(<px> / var(--np-ui-zoom,1))` 补偿（`92vw`/`66vh` 视窗项本就是比例、不参与补偿），缩放只作用内容、外框占窗比例恒定（`--np-ui-zoom` 由 `applyZoom` 同步下发）；**表单型工作面（设置浮窗 / 关于浮窗）在补偿外加下限** = `min(max(<下限>px, calc(<基准>px / var(--np-ui-zoom,1))), 92vw)`——≤125% 严格恒比，>125% 保底下限保内容可用（2026-12-07 用户实测「175% 时设置页不能看了」定案：高缩放档可用性优先于恒比）。设置浮窗 2026-12-08 用户需求「放大 100% 默认尺寸 + 优化高倍档展示」：基准 **880×640**（100% 档观感，宽 = SettingsPanel 内联 style、高 = index.css `.np-settingsdlg .np-settings`，两处必须同改）、宽下限 **640**、**高下限 440**（旧版高度无下限，175% 仅 ~297 CSS 是「不能看了」的另一半病灶）——高倍档内容区 452×~407 CSS；关于浮窗 2026-12-18 用户需求「关于界面宽一点」升 **880 基准（与设置浮窗同宽档）+ 下限 640**（AboutDialog 内联 style，单处）——旧 680/560 在 125% 缩放档落 560 CSS、双栏各仅 258px，简介/开源地址 URL/设备环境值严重折行（URL 断行）；升档后 100% 双栏 ~428、125% 档 704/338。设置左导航在容器宽 < 520 时经 @container 折叠成 48px 图标列（label 隐藏、data-tip 承载可发现性；下限 640 后容器 608 > 520，折叠只在 92vw 兜底挤压小窗时触发）；② **默认参数对话框**走 token 半补偿 `--np-dialog-w: max(320px, calc(460px / var(--np-ui-zoom,1)))`——320px = 双列参数表单最小可用宽，高缩放档（≥1.44x）不再收窄，保 §4.9「placeholder 完整可读」预算不被击穿；③ **内容自适应浮层**（菜单/Popover/tooltip/地址补全/宫格选择）**禁用补偿**——外框必须随缩放后内容自然长大，钉死即高缩放截断/竖排；④ **独立 WebView 窗**（剪贴板浮窗/截图族/贴图）不经主窗 zoom 体系，不适用；⑤ 整页视图（全盘搜索/定制/日历/统计）flex 撑满已恒比。整页例外与快速预览（86vw/78vh + 记忆尺寸随主窗等比缩放）均为既定恒比实现。
- **颜色**：面板底 `--np-surface`；填充控件（输入框/触发钮/凹陷列表）`--np-surface-2`；悬停 `--np-hover`；打开/激活态 = surface 底 + accent 淡染描边（`0 0 0 2px` 45% 透明 accent，同 np-nav 输入框焦点态）；文字 `--np-fg`、辅助 `--np-muted`；accent 只用于激活与主操作，danger 只用于删除类动作
- **字号**：正文 `--np-font-ui: 13px`、标签/辅助说明 `--np-font-sm: 11px`；**Blueprint
  控件自带文案（Checkbox/Switch/Radio label 等）默认 14px，进入二级页面必须显式
  紧凑化对齐两档**（`.np-dialog .bp6-checkbox` / `.bp6-switch` 全局覆盖已落地——
  前者 2026-11-10 导出清单面板用户反馈补条款，后者 2026-11-11 工具界面全量
  审查补齐）；行节奏以 `--np-ctl-h` 为统一基线，行内控件高度不一时拉齐居中；
  **应用口径（2026-11-10 二次定案）**：内容文字与各级标题/行标题一律正文 13px
  （分节标题「处理顺序」、清单行文件名等不降辅助档——同面板混排 11/13px 即
  字号不一），辅助 11px 仅用于真正的小附属元素（清单序号 pos、键帽等）与
  muted 色说明行
- **交互风格**：填充式输入；下拉一律 `NpSelect`（选中项 Check 标记、开态箭头旋转 180°）；图标经 `ic()`/`AppIcon`（§4.5）；焦点态按 §4.1「全局焦点态」条款（鼠标 outline:none + 键盘 `:focus-visible` 细环，2026-12-14 修订）；**intent 钮不配 `minimal`**（2026-11-24 用户复报「按钮文字应该为白色」定案：Blueprint minimal intent 规则 (0,3,0) 会压过全局「主操作 accent 实心 / 危险 danger 实心 + token 文字色」规则 (0,2,0)，把实心钮翻成彩字幽灵钮——danger/accent 实心语言是唯一口径，幽灵红字钮不存在；全库唯一违规用点 设置→剪贴板→清空 已迁正）；**按钮文字一律不折行**（2026-11-24 用户反馈「清空钮被长描述挤压成清/空逐字竖排」定案：全局 `.bp6-button` nowrap，flex 压缩到 min-content 即整行字宽为止，不再逐字竖排）；**Switch 无描边**（2026-11-24 用户定案「切换组件不要加边框」：旋钮不挂 Blueprint 默认深灰圈、焦点蓝 outline 同归全局焦点态——点击即聚焦隐藏 input 蓝圈残留常驻；glasswin 玻璃变体轨道/旋钮圈线一并退役，质感靠 blur + 透明度层次；Checkbox/Radio 焦点 outline 同归全局焦点态）——规则在 index.css「全局 Switch 无描边」块；**Switch OFF 态实底深轨**（2026-11-27 用户报告「关闭状态下太不明显」三案会话内比选〔A 实底深轨 / B 反差灰钮 / C 内凹凹槽〕定案 A）：OFF 轨道改实底 `--np-switch-track-off`（浅 #ccd3dd / 深 #4d545e）+ hover 深一档（`-hover` 变体），旋钮加柔投影（浅白钮 / 深 `--np-fg` 钮）——无描边定案不破（投影非描边），ON 态 accent 语言不变，实底/glasswin 两作用域同步（glasswin 深 fg 为提亮 #f0f3fa）；**滑杆旋钮同口径**（np-set-slider，2026-11-24 同日定案「不要加边框」）：白芯无描边、悬停/拖拽的 accent 圈退役，柔投影承担可见性
- **验收口径**：二级界面内不得出现未经样式化的原生系统控件（原生 select 弹层、系统菜单、默认描边控件）；新组件先查 §4.3 清单，取值全部走 `--np-*` token（§4.1）
- **工具行分组（2026-12-29 诊断日志页用户反馈「有点凌乱」定案）**：页面固定区的**一行只放一类控件**——说明文字不与按钮同行争宽（muted 说明独占一行，§4.7 字号档），动作钮 / 输入 + 动作 / 筛选控件（Seg + 下拉 + 搜索）/ 开关 / 存储策略各自成行；禁止把 Seg、下拉、搜索、多个 Switch 与带标签下拉塞进同一个 flex-wrap 行（宽度不够时换行后分组消失，是「凌乱」的直接来源）。同组内用弹性分隔（如 `.np-diag-actsep`）把次组推到行尾分组；纯信息（目录 / 占用 / 最早日期）并入页脚状态条，不占工具行；窄档验收 = 设置浮窗下限 640px 下各行仍按类成行、说明可折行、状态条可换行
- **浮层层级契约（2026-12-13 右键菜单被「窗格临时放大」遮挡后补定；权威清单 = index.css `.np-pane-zoom` 注释块，改任何浮层 z 前先对表）**：根层叠上下文固定序 = **窗格临时放大 80 < 功能库面板 90（island 回执展笺 85 档已随 2026-12-25 展笺退役腾空，新浮层勿占） < 右键菜单（mask 90 / 菜单本体 95）< 对话框与门户弹层 `bp6-overlay` 100 < 拖拽幽灵 `np-rfloat` 1000 < tooltip / 窗缘盖板巨值**；**45 档（2026-12-16 补；2026-12-24 私测17 复测扩展笺态再修 portal）= 岛展开期间或悬停展笺在场时顶栏整体**（`.np-titlebar:has(.np-island.is-open), .np-titlebar:has(.np-island.sheet-open)`——展笺本体已 portal 到 body 根层根治穿透病（顶栏 backdrop-filter = backdrop root 会锁死展笺模糊范围），岛本体收起途中仍需顶栏抬层保护——glasswin 下折叠态悬停展笺同样被顶栏 backdrop-filter 锁 z 而整个没入内容区，展笺态必须同享 45 档）——glasswin 下顶栏 backdrop-filter 使其为 stacking context，岛自身 z 被锁死在顶栏内部，展开卡须随顶栏（z 45）盖过方案条带（z auto 流内），低于窗格放大 80。铁律：① 新 app 级浮层必须落位在契约档位内（同层平级靠 DOM 序决胜 = 脆弱关系，禁止新增平级——窗格放大与 island 曾同为 80，放大态回执被压不可见）；② 窗格内自绘下拉（地址补全 np-sugg / 搜索浮层 np-search-pop / typeahead）渲染在窗格子树内、随窗格 stacking context 整体升降，不入本契约；③ 打开任意整页（全盘搜索/定制/日历/统计/设置）必须同步还原放大态（`ui.ts` 各 open* 收口，vitest ui.zoom 锁定）——整页页面是普通文档流，fixed 窗格会整个盖住它；④ 对话框（100）恒高于菜单（95）：右键菜单可开在放大态之上但开不过对话框；⑤
**契约外登记档（2026-12-19 全局审查补记，新建浮层不得仿设）**：对话框内
portal 面板 120 = `.np-rs-clspanel`（批量重命名字符类型面板，必须盖住自家
对话框）、调试浮层 99 = `.np-bench-fps`（`--bench` FPS 读数，允许被对话框
压）、独立 WebView 窗不经本契约（预览窗本地比例 np-pvbadge 50 / PvGrid
放大格 60，窗内自洽即可）


### 4.8 按钮提示文本（title）规范（2026-10-21 定案）

所有可交互元素的 `title` 提示统一口径（2026-10-21 全量清理落地）：

- **格式**：动作短语（动宾）或名词（入口/区域）；需补充时全角括号紧跟：`刷新（重新读取已展开的目录）`
- **快捷键**：统一全角括号、紧跟动作、无空格 —— `全盘搜索（Ctrl+Alt+F）`；方向键/单键同口径：`下一个（↓）`、`用默认程序打开（Enter）`
- **复合提示**：中点衔接 —— `拖动调整列宽 · 双击恢复默认`
- **开关/切换类**：`显示/隐藏 XX` 或 `名称：当前态（点击切换为另一态）` —— `显示/隐藏导航树（所有窗格共用）`、`自动换行：开（点击改为不换行）`
- **措辞**：通俗中文，不写内部术语（缓存/就地/秒搜等改写为用户动作与结果）；破坏性动作写明后果（`清空暂存区`、`删除到回收站`）；图标按钮必须有 title（无文字可访问名时同时补 `aria-label`）
- **镜像文案**：同一控件在多处出现（如窗格过滤与全盘搜索的类型筛选）提示文本保持逐字一致
- **承载组件（2026-10-21 定案）**：交互控件的提示由全局自绘 `np-tip` 承载（`lib/tooltip.ts` 委托单例，方案 B 卡片键帽，120ms）——按钮/输入/行控件写 `data-tip="文本"`，快捷键写 `data-kbd="Ctrl+Alt+F"`（渲染为键帽 chip；可录制热键取 settings 实值动态传入，如全盘搜索 `data-kbd={gsearchHotkey}`），**不再写原生 `title`**（原生仅保留：内容截断省略号、Dialog 标题 prop、非交互信息条）；新增按钮默认零成本接入（写属性即生效）
- **快捷键键帽全覆盖（2026-11-25 用户需求「存在快捷键的功能，按钮 tooltip 都要带键位说明」定案）**：凡功能在 `lib/shortcuts.ts` 清单中登记了快捷键，其触发按钮的 `data-tip` 必须伴 `data-kbd` 键帽——键位值与清单逐字一致（清单 = 单一来源，改键位先改清单再同步按钮）。覆盖点：窗格工具栏统一走 `Pane.tsx` 的 `TOOL_KBD` 表（含用户可拖入工具栏的全部带快捷键内置功能）+ 标签关闭钮 / 顶栏四钮 / 缩放三钮 / 快速预览 / 工作日历 / 剪贴板浮窗 / 截图族（Overlay/ScrollBar/GifBar/ShotResult/PinWindow）；**禁止键位内嵌在 data-tip 文案括号里**（旧式「上一月（PageUp）」一律迁移为键帽 chip）；镜像按钮（同功能多处出现）键帽逐字一致
- **小窗 tooltip 视口终钳（2026-11-20 GIF 浮条教训）**：tooltip 在**宿主窗自身**的视口内定位，截图浮条等小窗（shot-bar 44px 高）上下都翻转不出空间时 tip 溢出窗界即被物理裁剪（用户报「tooltips 展示不完整」）——`position()` 末尾对 y 做视口终钳制（贴边悬浮于条面之上保完整）；**禁止**用「加高窗口留 tooltip 带」解法：透明带会吞掉录制/滚动区域内的点击（录屏工具不可接受）。主窗口视口充裕时终钳不触发，无副作用

### 4.9 参数对话框布局规范（2026-10-22 定案；2026-11-10 增双列对齐细则；2026-11-11 增输入框填充与提示文本完整可见条款）

右键功能参数对话框（PDF 合并/按文件夹合并/加水印等待处理类弹窗）统一布局：

- **双列参数面板与对齐细则（2026-11-10 定案，导出清单面板七轮迭代沉淀；适用
  全部参数容器 = `np-bren-form.is-cols` / `np-pdfmform` / `np-wm-form`，2026-11-10
  二批全量对齐）**：
  - **布局**：双列用 `np-bren-form.is-cols`（grid `max-content + 1fr` 两列轨；
    `np-bren-field` 转 `display: contents` 使标签/控件直接成为两列网格项）——
    标题列按最宽标签自动定轨（i18n 安全，EN 长标签不破版），标题列与选项列
    **各自左对齐**；**每行必须单控件**——「输入框 + 单位后缀」等组合控件用
    `np-filext` 并排 flex 容器打包（`inline-flex + align-items: center + gap`，
    输入框 `flex: 1`，如导出清单的 文件名+.xlsx），红字校验提示移到表单下方
    独立行，多控件行会错轨
  - **横向中轴对齐**：全部行按 `--np-ctl-h` 基线 `min-height + align-self: center`
    拉齐；**仅此不够**——标题 span 与 Checkbox 是 block 盒，盒子居中了盒内文本
    仍从顶部排布，必须再转 `inline-flex + align-items: center` 才真正同轴
    （文字中线与 Seg/输入框一致）
  - **Blueprint 自带样式三处必覆盖 + 一处必规避**（不覆盖即出现字号/行距/对齐偏差）：
    ① 控件文案默认 14px → `.np-dialog .bp6-checkbox` 等显式对齐正文 13px；
    ② `.bp6-control` 自带 `margin-bottom: 8px` → 参数表单内清零（行距只由
    网格 gap 供给，禁止控件自带边距参与节奏）；③ 复选框指示器自带
    `margin-top: -3px`（行内排版基线补偿）→ flex 居中语境归零（隐藏 input 为
    `position: absolute` 不参与 flex，转 flex 安全）；④ **单位后缀禁用
    `InputGroup rightElement`**——其 action 容器 `position: absolute; top: 0`
    钉死输入框顶部，与输入文字的垂直居中链路相互独立，像素级 CSS 修正两轮
    皆失败（2026-11-10 导出清单教训），结构性规避 = `np-filext` 并排 flex
    容器（对齐由构造保证）
  - **输入宽度两档 + 提示文本完整可见（2026-11-11 用户反馈 placeholder 被
    裁剪定案）**：输入框全局基线 = `.np-bren-field > .bp6-input-group`
    **120px 短输入档**（数字/页码类，避免数字框突兀拉满——有意的设计决定），
    三种网格容器各配 **wide 行满宽档**恢复长文本输入可用：
    `np-bren-form.is-cols` 加 `.np-bren-field.np-wide > .bp6-input-group
    { width: auto; min-width: 0 }`（grid 项 width:auto 回落 justify-self:
    stretch 拉伸；display:contents 变体此前漏配此档 = 本次截断根因），
    `np-pdfmform.np-two-col` 与 `np-wm-form` 已有同款。验收口径：**任何
    输入框的 placeholder 必须完整可读**——短输入档 120px 只放 ≤6 字提示
    （"1"/"到末页"），长提示（口令/表达式/规则类）一律 wide 行满宽
    （默认 460px 弹窗下 ~300px ≈ 20 汉字预算）；写 placeholder 前先做
    文案预算：与行标题重复的术语、超过预算的解释移入 muted 说明行，
    占位文本只留操作指引，禁止靠截断"赌"用户看得懂。「输入框 + 单位后缀」
    组合仍走 `np-filext` 打包（拆分对话框命名规则行 2026-11-11 同步规范化：
    裸 span 后缀在 display:contents 网格下是独立网格项，有错轨隐患）
  - **参数标题字号**：与选项并排的行标题用**正文 13px**（`--np-font-ui`，muted
    色区分层级）；11px 辅助字（`--np-font-sm`）只用于独立说明行，不得用于
    双列面板的行标题（与选项并排时大小/中轴视觉皆不齐）
  - **行距口径**：行与行、行与说明行的间距只由容器 gap/一个 margin-bottom
    供给，**禁止控件自带边距参与**——多源边距是行距不一致的常见根因
  - **默认值与记忆口径**：参数记忆走 `settings.dialogPrefs`（loadDialogPrefs/
    saveDialogPrefs）；**用户点名"某项为默认"的参数不持久化**（每次打开恒为
    该默认，记忆值会反压新默认；本次清除数据治标不治本），其余参数记忆
- **验收自查清单（2026-11-10 二批审查遗漏教训成文——审查必须按本清单逐面板
  过一遍，禁止只查参数行；遗漏教训 = 清单区↔参数区间距为 0 与清单行 11px
  字号混排均发生在参数行之外）**。按结构分层逐层核对：
  1. **结构层**：三段齐备（清单/参数/页脚）；每两个区块之间有且仅有一个
     间距供给方（清单容器 margin-bottom），不存在 0 间距接缝；
  2. **行层**：每行单控件（组合控件用并排容器打包）；标题列/选项列各自
     左对齐（双列网格）；
  3. **行内层**：标题与选项横向中轴对齐（block 盒必须转 flex 盒内居中，
     仅居中盒子不算对齐）；
  4. **字号层**：同面板内全部可见文字逐元素核对字号——内容文字/各级标题/
     说明行 = 正文 13px，辅助 11px 仅限小附属（序号/键帽）；Blueprint 控件
     自带 14px 必覆盖；
  5. **覆盖层**：Blueprint 三覆盖一规避清单（§4.9 对齐细则）逐项核对；
  6. **标题层**：Dialog 标题已在 DialogHost 链登记；
  7. **默认值层**：用户点名默认的参数不持久化；
  8. **提示文本层（2026-11-11 增）**：逐输入框核对 placeholder 完整可读
     （无省略号截断）——短输入（数字/页码）走 120px 基线且提示 ≤6 字，
     长提示输入在 wide 行满宽；组合控件（输入+后缀）已 np-filext 打包。
  审查中发现规范未覆盖的偏差：先修复、再把结论补回本清单或对应条款。
- **结构三段**：① 待处理清单/预览区置顶（surface-2 凹陷列表，路径单行省略、
  悬停 title 全文；清单容器 `np-pdfmlist` 自带 `margin-bottom: --np-gutter`
  供给与参数区的区块间距——此前为 0，列表框直接贴住策略行，2026-11-10 用户
  反馈补）；② 参数区（np-bren-form 行）；③ **解释收尾 = `np-dialog-note`
  左竖线引用式（2026-11-11 用户定案「解释性文字要有单独样式，条理清晰」，
  三方案比选后定稿，取代裸 np-dialog-muted 收尾）**：左侧 2px
  `--np-accent-border` 竖线（与拖拽条细线同源）= 引用块隐喻，行结构——每条
  信息独立一行（`np-dialog-note-row`），输出预览独立成行且超长省略悬停全文
  （`np-dialog-note-path`）；11px muted 同 np-dialog-muted。表单**中途**的
  短说明/清单区表头（如「处理文件」标题、校验清单统计头）仍用 np-dialog-muted，
  不加竖线；④ Footer（主操作 accent + 取消）。数据经 DialogSpec 直传
  （entries），onDone 返回结构化结果（含 paths 顺序）。
- **列数（2026-11-11 审查按现状改写）**：参数网格按内容三选一——
  `np-bren-form.is-cols`（标签列 max-content + 控件列 1fr）为参数面板**默认**
  形态（导出清单/PDF 拆分/插入空白页/转图片/加密/修改时间/批量新建等）；
  `np-pdfmform.np-two-col`（1fr 1fr 字段对并排）用于短控件成对场景
  （图片水印/缩放/拼图）；`np-pdfmform`（字段整盒两列流式）用于清单类
  面板的少量参数行（Excel 合并/PDF 合并/通用合并/提取删页）。长控件/
  多选项行一律 `wide` 独占整行。
- **输入控件**：一律走全局统一基线（§4.8 承载 + 填充式 surface-2/聚焦 ring），
  组件内禁止再自定义输入底色/描边（尺寸类可覆写）。
- **选项控件**：≤5 项用 `Seg` 分段（T 由 props 自推；options 对象字面量把 T
  推宽时显式泛型收窄 `<Seg<"sheets" | "rows">`——TS 6 下泛型 JSX 合法且为
  类型收窄所必需，2026-11-11 审查以代码为准修正旧「JSX 不写泛型」口径）；
  回调参数显式标注类型；6 项以上用下拉 NpSelect（如插入空白页 12 模式）、
  网格选点（如位置九宫格 np-wm-grid）或连续 Slider（如透明度）。
  Seg 全部 chip **无描边**（2026-11-11 用户两次定案收敛：先去选中 accent
  描边、再去未选灰描边）。**槽式分段两模式统一（2026-11-24 用户定案「参考
  Tabs/Single-choice 槽式分段」）**：整段 = 一体槽（surface-2 token 自适应——
  实底模式浅灰实槽、glasswin 模式半透白，无独立玻璃配方），radius pill；
  未选 chip 透明只留 muted 字
  （hover 微亮）；选中 = **实心 accent pill + 白字、不加粗**（实底已足够强调，
  2026-11-24 同日定案退役旧「sel 淡染底 + accent 加粗」与 11-23 玻璃逐片变体）；
  chip flex 居中、min-height 收窄使组件总高恒 --np-ctl-h；**切换滑块动效**（2026-11-24 同日需求）：内置 accent 滑块层平移到选中 chip（0.18s，首测不动画），槽体/chip/滑块圆角统一 --np-radius-pill；样式不分磨玻璃/实底（surface-2 token 自适应，glasswin 槽体覆写段已删）。配方单源 index.css `.np-seg` 段，新增变体只覆写尺寸、禁止复写选中态或加回边框。**np-seg 唯一渲染入口 = 共享 `Seg` 组件（2026-11-24 用户复报「分段控件改回胶囊效果」）**：选中胶囊由组件内置滑块层供给、chip 激活态背景 = none——裸 `ButtonGroup` 挂 `np-seg` 类会丢选中胶囊（accent-fg 白字落透明槽），禁止；全部用点（工具箱对话框/顶栏快速面板/设置面板/菜单编辑器）已迁入；`onChange` 第二参透传点击事件（主题圆形揭示特效取按钮圆心）。chip 基础规则须双类 `.bp6-button-group.np-seg`（(0,3,0)）——全局中性按钮圆角规则 `.bp6-button:not([class*="bp6-intent-"])` 同为 (0,2,0) 但在文件更靠后，单类写法会被压成 6px 圆角（悬浮底方角、与胶囊滑块不一致，2026-11-24 复报实病灶）。
- **默认值**：新增/快速添加一律带合理默认（如 着色规则 *.pdf + 红、合并输出
  合并文档.pdf、水印 黑体/14/黑/右上/透明度 9），减少空表单上手成本。
- **快速添加**：列表类参数支持输入文本回车即建（Enter 提交 + 默认值兜底），
  与「添加」按钮并存。
- **内联校验（2026-11-03 定案）**：主操作按钮 disabled + 表单下方红字
  （`np-dialog-error`，输入错误）/ 灰字（`np-dialog-muted`，待补指引），
  **不再**点开后弹 alert 补校验；错误文案与执行端（Rust）同口径。
- **参数行关联禁用（2026-11-03 定案；2026-11-11 审查补 is-off 整行降灰口径）**：
  某参数在当前模式下不被执行端读取时整行禁用，不显示"看似可调实则无效"
  的控件——Seg 行 = `Seg disabled` + 标签本即 muted（如 PNG8/无损优化目标
  下的质量档）；输入框行 = 控件 `disabled` + 整行降透明 0.45
  （`np-bren-field.is-off`，np-wm-form 行结构无 field 包裹、k 与 ctl 同名
  `.is-off` 分别降灰；FormRow `off` prop，如 PDF 拆分 每 N 页/书签层级、
  PDF 水印对角线下的字号/边距）。
- **说明收尾带输出预览（2026-11-03 定案；2026-11-11 载体升级 np-dialog-note）**：
  收尾段除旁写规则外附「输出预览：{路径}」（取清单首项所在目录；自动命名的
  以当前时刻示例），预览行独立成行（note-path 超长省略 + title 全文）；
  单文件功能（PDF 提取/删页）以文件行 + 页数回显替代待处理清单。
- **落地范围（2026-11-03）**：图片五件套 / Excel 合并 / 通用合并（图片转
  PDF、CSV、文本、zip 打包）/ PDF 提取页、删除页全部对齐三段式；此前仅有
  PDF 合并与加水印符合。待处理清单共享组件 = `components/FileQueue.tsx`
  （DragFileList + QueueSection，2026-11-03 自 ToolsDialogs 抽出）。

### 4.10 窗口毛玻璃（glasswin 渐变底 + 霜玻璃，2026-11-17 定案）

设置 → 外观 →「窗口毛玻璃」开（**2026-11-18 改为 Switch 开关**，与同页「真实文件图标」行同组件；替代早期关/开分段）；**仅高性能档可用**（外观页按解析档门禁：低配档开关禁用 + desc 提示；低配预设强制 off、高性能预设不重置用户选择）。纯 CSS 实现（backdrop-filter 采样页内渐变，不依赖 OS 合成器），根类 `glasswin` 挂 html，样式单源 index.css「窗口毛玻璃 glasswin」段。

- **画布**：`--np-bg` 换 Big Sur 风渐变（浅色 = 白云带/天空蓝/橙浪/珊瑚粉；深色 = navy 顶/青蓝板岩/紫晕/绯红底，对照用户提供的壁纸亮暗对应取色），body 直接铺。
- **卡片玻璃配方（分层单源）**：**常驻主卡片**（.np-titlebar/.np-pane/.np-side-card/.np-navtree/.np-shelf/.np-schemestrip〔方案条带 2026-12-08 补员：半透明 surface 无 blur 即穿透病，新常驻主面入族前先查本名单〕）= `--np-surface` 换霜玻璃半透明底（浅 = --np-glass 白 0.55；深 = rgba(36,41,55,0.55) 蓝灰）+ `backdrop-filter: blur(22px) saturate(1.4)` + 边框换 `--np-glass-ring`，**不挂外阴影**（大卡片光晕在窄沟槽积灰；贴面便签语言靠 ring 边 + 画布渐变提层次；深色加顶缘 inset 白 8% 受光高光）；**浮层强霜**（.np-dialog/.bp6-menu/Blueprint Popover 载体 .bp6-popover-transition-container/.np-tip）= `--np-surface-glass-strong` 0.7 强霜面 + `--np-glass-shadow` 光晕（浮离画布之上才有「浮」的资格）+ blur（Dialog 的 blur 挂 body 滚动容器，见下条陷阱；**Blueprint Popover 的霜面必须挂 transition 容器本体**——popper 定位 transform 内联在该容器上，挂其内部 .bp6-popover-content 会被 transform 祖先组隔离打碎采样呈实底白假象，2026-12-09 用户报告日历快速添加分类下拉无磨玻璃后定案：强霜面移交容器、内容面与 Menu 体全退场，同元素 transform+blur 采样正常 = 弹窗 translateZ(0) 同模式，frostFamily.test.ts 名单锁定）。
- **强霜层 → 弹窗染色极光玻璃（2026-11-18 用户定案 = 方案 C，design/dialog-glass-proposal-c-tinted.html）**：.np-dialog 换 `--np-dialog-glass` 主题化染色渐变（浅：白→天空蓝→珊瑚粉；深：navy→紫晕→绯红）+ `blur(40px) saturate(1.8)` + 顶缘受光内高光（深色 8% 白，卡片家族口径）；可读性由 glasswin 作用域加深的 `--np-overlay`（浅 0.35→0.45 / 深 0.45→0.55）兜底——⚠ 该覆写必须含 body 侧直接声明（`html.glasswin > body` / `body.glasswin.dark`）：dark 类挂 html+body 双锚点，`.dark` 块在 body 直声明 --np-overlay 压过 html 继承（同 --np-bg 陷阱）。菜单/Popover/tip 维持 0.78 强霜 + blur22（菜单另有右键「霜」0.55 定稿口径）。**弹窗内容必须经 DialogBody 渲染**（2026-11-18 快速预览漏网教训：裸 children 塞给 Dialog = 无 bp6-dialog-body-scroll-container 载体 = glasswin 下无模糊、背后内容锐利穿透）。**载体高度帽陷阱**：Blueprint 给载体自带 max-height:70vh——定高弹窗（如快速预览 78vh）下载体铺不满、底部留无模糊空窗穿透背景，glasswin 下需解除（np-pv 已 max-height:none）。
**全量审计扩员（2026-11-18 用户要求重审所有 UI 组件玻璃）**：**背景图案（2026-11-18 用户六案比选接入；同日四次修订用户定案收敛——五案〔dawn/geo/silk/blueprint/mountain〕全删仅留极光基座 + 自定义图片：五案色相全挤在蓝紫海军蓝带内，不满足「颜色差异大」诉求；10 套高色差候选（v5 现代精致版：低饱和灰调系〔晨雾粉/亚麻板岩/鼠尾草/玫瑰乌龙/靛墨/香槟石墨/灰莓/苔铜/雾霭青/拿铁欧蕾〕中性锚底 + 水彩晕染随机碰撞；调色取代被否决的 v4 糖果高饱和〔「太土」〕，构图沿用 v4 不对称随机）浅/深预览 design/glassbg-proposals-v5.html 待比选，定案后按 index.css glassbg 段模板回灌；旧档五案值经 settings.ts GLASS_BG_KEYS 守卫回落极光）**：glasswin 画布 `--np-bg` 当前为极光基座 + 鼠尾草 sage（2026-12-19 用户需求「再绘制一套类似极光的这种主题」：暮霞 afterglow 因「和极光太接近」同日否决改回灌鼠尾草——muji 系静奢鼠尾草绿·暖沙·骨白，低饱和水彩晕染与极光鲜艳多彩构图彻底异质，绿色系与极光蓝紫粉带色相差最大；随案配置深色卡片同 hue 灰绿霜面 + 深色文字提亮暖绿调白 + 浅/深弹窗染色，绘制基准 design/glassbg-proposals-v5.html #p3）+ 自定义图片（曾为七选一：极光基座 + 云隙晨光 dawn/几何构成 geo/绸缎流波 silk/点阵蓝图 blueprint/暮山层影 mountain，全部纯 CSS 渐变浅深双锚点，`html.glasswin[data-glassbg=…]` 与 `> body` 直声明双写）+ 自定义图片（data-glassbg=custom：body 铺 convertFileSrc 图、body::before 可调蒙版 z:-1 垫内容之下画布之上，settings.glassBgVeil 浓度 0-60）。同日二次修订：删「极光绸带」ribbon（与基座极光/绸缎流波质感重叠，深色下尤甚）；深色画布浓度全员加强；**每图案专属弹窗染色** `--np-dialog-glass` 随 data-glassbg 切换（消除「弹窗极光色相 vs 主界面当前图案」的不同调，新案回灌时必须随案配置浅/深两套）。**深色卡片同语言染色（同日三次修订，新案回灌同此规则）**：深色块的 `--np-surface` 配图案色相半透明霜面，与画布/弹窗三处同 hue——取代平灰（深色下呈黑乎乎无色变）；
**玻璃参数可调（2026-11-19 用户需求「磨玻璃效果的参数要支持在设置中调整」；同日追加「二级弹窗的模糊和浓度要支持单独调」四参数化；再同日用户实机调定四参数 + 蒙版设为出厂默认）**：设置 → 外观新增四滑条（毛玻璃开启时显示，跟背景图案同组）——**模糊强度**（`glassBlur` 0-48px，默认 10）与**霜面浓度**（`glassFrost` 20-80%，默认 40）作用**主界面卡片家族**；**弹层模糊**（`glassPopBlur` 0-64px，默认 20）与**弹层浓度**（`glassPopFrost` 40-95%，默认 50）作用**二级弹层**（弹窗/菜单/气泡/下拉），与卡片参数解耦。**默认值口径**：参数化当日原档为 22/55/40/78（对应菜单 blur 22/强霜 0.78/弹窗染色原浓度），用户实机调轻透后（10/40/20/50，蒙版 veil 40）经「设为默认值」固化——DEFAULT_SETTINGS 与 index.css 全部 CSS 回落值四处同步（pre-load 首帧即用户定档，无跳变）。`applyGlassParams` 四参内联下发四 token，**仅 html.glasswin 作用域消费**（非毛玻璃模式无效）：① `--np-glass-blur` = 卡片家族模糊；② `--np-glass-alpha` = 卡片霜面 alpha（浅白/深紫灰同 var）；③ `--np-glass-pop-blur` = 弹窗三载体（body 滚动容器 + 头/尾段）**直接随** + 强霜浮层（menu/popover/tip/sugg/cal-jump/cal-hits/**np-palette 功能库面板〔2026-11-19 用户反馈「功能库磨玻璃效果和二级弹窗不一致，应直接用二级弹窗的参数」收编——旧版走 --np-surface 卡片霜面且无 blur，经 token 继承拿到半透明底即穿透病，且不带 glasswin 作用域的规则扫描抓不到此漏法，家族成员资格由 frostFamily.test.ts 锁定〕/ **np-search-pop 窗格搜索浮层〔2026-11-27 用户核查「搜索面板的磨玻璃效果用了二级界面的效果吗」发现同 np-palette 病——--np-surface 半透明无 blur，收编随弹层参数〕**）**按 0.55 比例联动**（默认 20 → 菜单 11，层级关系参数化保留）；④ `--np-glass-pop-alpha` = 强霜面直接随 + **弹窗染色渐变各档按原比例（÷0.78 系数 1.03/0.87/0.8〔浅极光〕、1.05/0.9/0.8〔深极光〕、1.09/0.92〔custom 中性浅深〕）calc 缩放**（rgba 斜杠语法 + calc alpha；调回 0.78 即 2026-11-18 原档）。**可读性下限与锚点**：所有 backdrop-filter 经 `max(…, 8px)` 钳制（浮层透底文字不可锐利穿透，穿透病审计口径）；**例外 = 悬浮提示 `.np-tip` 轻霜专项**（2026-12-14 用户反馈「悬浮收藏条目时，模糊的宽度太大」定档：小尺寸瞬态气泡的糊面宽度比菜单档更收敛——从家族规则拆出独立规则，0.3 比例（默认 20 → 6px）+ 4px 下限，仍入强霜家族〔surface-glass-strong + backdrop-filter，frostFamily 名单锁定〕，背景文字呈柔化短尾而非锐利穿透）；`--np-surface-2`/蒙版/窗缘盖板固定不随。custom 模式原卡片 blur32 定档退役（参数化取代，高细节壁纸建议用户调 32）；剪贴板浮窗 `.np-clip` 同四参数——`ClipHistWindow` lastTune ref 随 getSettings/config-imported 两路径同步。性能预设不含四字段（用户审美选择，同 glassBg 不随档重置）。**每主题参数记忆（2026-12-19 用户需求「设置好主题所对应的浓度、模糊强度以及弹窗的参数，切换主题时自动适应」）**：四参数按背景图案独立存档 `settings.glassTune: Record<GlassBg, GlassTune>`（单源 `lib/glassTune.ts`：GLASS_TUNE_PRESETS 内置推荐档〔aurora = 出厂默认 10/40/20/50、sage = 12/45/20/50 低饱和柔对比模糊/霜面各实半档、custom = 同 aurora，glassTune.test.ts 锁四处同步〕+ GLASS_TUNE_RANGE 合法域与滑杆 min/max、load 钳制同源 + resolveTune 清洗）；顶层 glassBlur 等四字段语义升级为「当前生效值镜像」（= glassTune[glassBg]，applyGlassParams 下发与剪贴板浮窗 lastTune 等全部消费点只读镜像，无感本机制）——`stores/settings.update` 两联动：切 glassBg 回填目标图案参数组到镜像字段（首次用推荐档、调过的用该图案记忆档 = 自动适应），滑杆调参写穿 glassTune[当前图案]（各图案互不影响、切回原样恢复）；旧档缺键迁移 aurora/custom 用旧顶层值 seed（用户已调值原样保留）、sage 用推荐档；已退役图案键（如当日否决的 afterglow）被名单重建自然丢弃、glassBg 旧档值经守卫回落极光。新增图案回灌时必须随案给 GLASS_TUNE_PRESETS 推荐档。

**自定义图片模式适配（2026-11-18 用户 vivid 壁纸实测四问题；2026-11-19 根治重构）**：① 顶缘条带 `.np-winedge-top` 与画布为两层独立绘制——旧版各自克隆背景（盖板克隆 `--glassbg-img`、画布独立声明），2026-11-18 该独立克隆规则被 166aaeb 重写五案深色时连带删除致「顶栏白条」复发（2026-11-19 用户再反馈）。**根治 = 画布（蒙版层 + 图片两层合成）与顶缘盖板收进同一条规则逐字同源消费**（`html.glasswin[data-glassbg="custom"] > body` 与 `… .np-winedge-top` 同规则、`background-attachment: fixed` 同视口坐标系 → 像素逐点一致，漂移结构性不可能），**新增背景配方时必须保持 body ↔ 盖板成对规则**，`winedgePair.test.ts` 审计锁死（glasswin 作用域 body 画布规则必须含盖板 + custom 克隆必须含图片与蒙版浅深各一 + aurora 基座克隆在位）；② 蒙版从 `body::before` 独立层并入背景合成层（盖板才能连蒙版一起克隆，backdrop-filter 采样链含蒙版不变）；③ 常驻卡片 blur 22→32——高细节图片透过霜面呈噪点，深模糊抹平使各卡片均质（弹窗本就 blur40）；④ 浅色玻璃描边 `--np-glass-ring`（暗 12% 线）在亮图上成显眼暗线 → 换白色内光 rgba(255,255,255,.35)（macOS 亮墙纸同语言），深色 16% 白；⑤ 弹窗染色回**中性白霜**（极光染色渐变与任意自定义图色相错位），深色中性深霜——④⑤ **必须含 body 直声明锚点**（双锚点陷阱：2026-11-18 原版只挂 html，`--np-dialog-glass` 深色块挂 body 直声明压过继承，深色弹窗实际仍极光染色，2026-11-19 修正）；⑥ 默认蒙版 0.25→0.35（滑条仍 0-60）。全部限定 `html.glasswin[data-glassbg="custom"]` 作用域，极光基座不受影响。设计预览 design/glassbg-proposals-all.html（六案切换画廊 + 单案六文件）；① 常驻主卡片家族 + 整页壳（定制/日历 `np-menupage`、全盘搜索 `np-gsearchpage`）与剪贴板浮窗卡片（`np-clip`）——旧版 solid 面在磨砂家族中呈「实底孤岛」；② 强霜家族 + 三类自绘下拉：地址补全 `np-sugg`、日历年月跳转 `np-cal-jump`、日历命中 `np-cal-hits`（旧版半透明无模糊同穿透病）；③ 剪贴板浮窗为独立 WebView（clipboard.html + ClipHistWindow），其 applyTheme 路径补 `applyWindowGlass`（settings.windowGlass 跟随主窗开关，getSettings 与 config-imported 两取值路径都要写 lastGlass）。新浮层/页面入族自检：surface 半透明（glass 系 token）的面板/下拉必须同时挂 backdrop-filter，否则即「穿透病」。**遮罩：glasswin 零遮罩（2026-11-18 用户定案 = 遮罩方案 A，design/modal-scrim-proposal-a-noscrim.html）**：弹窗可读性由 blur(40)+染色面自持，glasswin 作用域 `--np-overlay` 浓度归零（浅/深均 rgba(*,*,*,0)）——极光画布开合弹窗全程鲜亮；backdrop 元素保留（点外关闭语义不变）；`.np-winedge::after` 窗缘压暗与快速预览遮罩同 token 随之自然透底。普通（非 glasswin）模式遮罩 0.35/0.45 不动。⚠ glasswin 覆写仍须含 body 侧直接声明（`html.glasswin > body` / `body.glasswin.dark` 等）：dark 类挂 html+body 双锚点，`.dark` 块在 body 直声明 token 压过 html 继承（同 --np-bg 陷阱）。**Dialog blur 挂载陷阱（2026-11-18 扩展）**：blur 由 body 滚动容器 + 头/尾两段各自承担（同值 blur40/1.8 + translateZ(0) 合成层提升），**根节点必须保持无 backdrop-filter 且免入场 opacity/transform 过渡**——含内嵌滚动容器或处于被淡入/缩放的祖先内（组隔离）都会令采样失效：白板基底把透明头/尾顶成灰白条带、开窗首帧白雾、陈样驻留至下次重绘才纠正（用户反馈「顶部底部颜色不统一」「先白后黑」「闪一下」三连的完整根因链，见 index.css glasswin 段）。
- **子面玻璃化**：`--np-surface-2` 填充面（输入框/地址 pill/缩放钮/chip/空态徽标等）在 glasswin 下换半透明白（浅 rgba(255,255,255,0.45) / 深 rgba(255,255,255,0.07)）呈现玻璃子面——子面都叠在已模糊的卡片面上，透出柔化色无文字穿透风险；窗格导航栏 `.np-nav` 默认透明裸条，glasswin 下铺 surface-2 玻璃条；虚拟列表行不挂模糊；`.np-winedge` 窗缘盖板：glasswin 下四缘原色条与渐变色相不一致故隐藏，**但顶缘必须恢复**（2026-11-18 定案：portal 弹层触发 WebView2 顶缘 ~2px 合成器毛刺蓝线裸露，用户实测不可接受）——顶缘改**画布渐变克隆**（与 body 同源 `var(--np-bg)` + `background-attachment: fixed`，以视口为定位区与 body 满视口盒同坐标系，像素逐点一致 → 不透明盖住毛刺且与极光无缝）；左右/底三缘维持隐藏（无毛刺，仅 backdrop 外侧 1px 露底级别）。
- **⚠ 地址双层面遮盖依赖**：`.np-addr-crumbs`（absolute inset-0）覆盖在地址输入上方，靠**不透明 surface-2 底**遮住下层输入文字——surface-2 半透明化后该遮盖失效（两层文字透叠，2026-11-17 实测）。修复 = glasswin 下未聚焦时输入文字转透明：`html.glasswin .np-addrwrap:not(:focus-within) .np-addr .bp6-input { color/caret: transparent }`（聚焦即编辑态，crumbs 已移除、输入恢复原色）。**凡叠加遮盖类子面改半透明前，先排查其是否依赖不透明底遮盖下层内容**。
- **⚠ dark 类挂 html+body 两处陷阱**：`.dark` token 块在 body 直接声明 --np-bg/--np-surface，直接声明恒压过 html 继承——glasswin 覆写必须含 `html.glasswin > body` 直接声明体，漏写则浅色正常、深色整段失效回实底。
- **窗口四角（系统级圆角，2026-11-18）**：主窗与剪贴板浮窗经 `DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND` 交给 Win11 做原生圆角（四角一致 + 抗锯齿 + 阴影跟随；无边框窗默认直角，渐变画布铺满全窗后直角观感被放大）。实现 = `commands/native.rs apply_rounded_corners`（遍历全窗排除 shot-* 全屏覆盖层），setup 主窗立即刷 + clip 窗建完补刷；Win10 无此属性静默忽略保持直角；贴图窗保持现状。
- **性能**：模糊对象 = 卡片背后静态渐变，列表滚动不触发重模糊（合成层缓存）；常驻卡片挂 blur 为用户定案接受的成本，低性能档整段自动关对冲。

### 4.11 排序动效统一规范（幽灵胶囊，2026-12-08 用户五案比选定案 = 方案 A）

全应用「列表内排序」拖拽的唯一动效语言——**本条覆盖各功能页历史条款中的
「上缘/左缘 accent 插入线 + 源行半透明」描述**（features.md 中的旧描述为
定案日志，以此条为准）。引擎单源 `lib/reorderAnim.ts`，胶囊观感单源
index.css `.np-rfloat` 段；新排序站点一律复用引擎，禁止再手写插入线。

- **拖起**：源行塌缩淡出（scale .04 + opacity 0，180ms
  `cubic-bezier(.2,0,0,1)`）+ 等宽半透明虚线 accent 描边胶囊
  （`.np-rfloat`，opacity .5、scale .96）跟随指针；批量块拖附 `.np-rfloat-badge`
  ×N 角标。
- **让位**：其余行 transform 平滑滑开让出插槽（180ms）；插入判定 =
  **视觉几何**——指针所在目标行的当前视觉盒（布局位 + 让位位移 + 滚动
  位移），过行视觉中线换位、行间即槽（2026-12-09 用户实测修正：旧「布局
  最近中心」在塌缩/让位后与视觉位错位一整行，变高卡/变宽标签漂移严重）；
  滚动位移含两路——祖先滚动体现在容器现 rect，容器自身 scrollTop/scrollLeft
  以起拖快照 scroll0 求增量补偿（限高清单/规则卡清单/标签条拖拽中滚轮
  不再漂移）；轴向按容器生效轴判定（混轴会话见「实现纪律」）；横向条带
  纵轴容差 ±40px 防微抖出槽；**无插入线**——让位本身即指示；命中
  **末尾插槽**（组头 append / 末行下半 / 空组，2026-12-09 跨组拖入动效
  优化）时由 `np-rslot` 虚线幽灵槽在目标容器尾部呈现落位（与胶囊同语言、
  尺寸 = 源行，浮影飞抵矩形与幽灵实矩形同源；横向条带 append 仍用条带
  整体高亮，块拖 reflow:false 不出现）。组头拖拽高亮 = 悬停染
  （`.np-fav-grouprow.drag-over` / `.np-cal-tghead.is-dragover`；指针捕获
  压掉 :hover 故需类补染底），**accent 插入线在单行拖拽流程全部退役**
  （2026-12-09 用户反馈「蓝色线条与胶囊动效不统一」）；收藏夹块拖（无
  引擎插槽）落点行插入线保留为唯一位置指示。
- **落定**：胶囊飞入插槽 140ms，落位瞬间清让位、换出源行淡入
  （`land(commit, resolveSrc)`，commit 在飞抵后 flushSync 渲染）；松手
  无落点 = 胶囊飞回源位（restore）。
- **约束**：仅 transform/opacity 合成层动画（§2 性能铁律 2/3）；跨容器
  （跨分组/跨窗格）同语言；批量块拖（收藏夹）= ×N 徽标 + 块行淡显 0.3、
  不做让位（非连续选无单插槽语义）；移除/无效弹回 = `.np-rfloat-remove`
  红染虚线（定制页拖出区外/分割线入工具栏）。
- **落点清单**：日历右栏任务行（组内排序 + 跨组，分组头/节末 = cat 语义
  append）、待处理清单（FileQueue，把手起拖）、批量重命名规则卡、方案
  条带 chips（横轴）、窗格标签（同条带重排 + 跨窗格 = 目标条带尾开槽，
  moveTab append + 接收脉冲保留）、定制页左栏条目与工具栏行（库拖入同槽
  语言，拖出移除红染）、收藏夹（single = 行级排序/移组 + 节头/节末 append；
  block = 徽标胶囊；brush 划选不挂拖拽；过滤态仍禁拖）、**日历格子改期**
  （2026-12-12 用户需求「拖动任务到其他格子，增加一个拖动的胶囊动效」：
  源药丸塌缩淡出 + 克隆胶囊跟随指针 + 松手飞抵目标格末尾 / 无落点或源格
  弹回；reflow:false——「移动」语义不参与让位与插槽幽灵，目标格高亮仍由
  is-drop 承担）。
- **实现纪律**：拖拽视觉全部行内样式驱动（React 不管理 transform/opacity，
  可跨重渲染存续）；行插槽几何按起拖时布局快照 + 容器现 rect 现算（含
  scroll0 滚动增量，命中与落点同式同源）；浮影出生位恒取源行屏幕矩形
  `srcRect.left/top`——left/top 是屏幕坐标与轴无关（2026-12-09 修正：曾按
  会话轴取 main/cross，横轴会话标签/chips 胶囊全程错位、落位飞抵同错）；
  混轴会话容器各自声明 `axis`（定制页左纵栏 y + 横工具栏条带 x 同一会话，
  工具栏按会话纵轴建模时命中恒错、插槽永不开启——横轴容器必须显式声明），
  源行塌缩方向取其所属容器的轴；浮影叠层三属性（position/z-index/
  pointer-events）由引擎行内钉死——克隆体带着源行类，行类若带 position
  等叠层属性会按源序盖掉 `.np-rfloat` 级联值（收藏夹 `.np-fav-item
  position:relative` 实测把胶囊打回 body 文档流末尾，排序照常但胶囊整场
  不可见；CSS 基础规则同步升为 `body > .np-rfloat` 双保险），行内
  `pointer-events:none` 同时不遮站点的 elementsFromPoint；glasswin 下
  浮影入强霜家族（frostFamily.test.ts 名单锁定）。引擎几何回归用试验台 `tools/reorder-harness.html`（真引擎编译
  注入 + 真站点 CSS，工作区根起静态服务后逐场景测胶囊出生位/插槽跟手/
  滚动补偿/混轴命中，`tools/_rebuild-harness.py` 重生成）。窗格交换
  （拖拽工作区互换）属「交换」仍不在本条内；日历格子改期属「移动」非列
  表排序，2026-12-12 起胶囊视觉语言并入本规范（见落点清单），让位/插槽
  机制仍不适用。

### 4.12 动效统一规范（motion token，2026-12-10 动效整体优化定案）

全应用装饰性动效单源规范：时长/缓动一律引用 index.css `:root` motion token，
禁止裸时长/裸缓动；每个新增装饰性动效必须带双守卫。

- **token：三档时长 + 两档缓动（:root，2026-12-10）**：`--np-dur-fast: 0.15s`
  （hover/微反馈，对齐既有 .np-select 0.15s 口径）/ `--np-dur-med: 0.18s`
  （控件切换，对齐 np-seg 滑块）/ `--np-dur-slow: 0.26s`（进出场/页面级，
  对齐 np-pane-enter）；`--np-ease-std: cubic-bezier(0.4,0,0.2,1)`（常规）/
  `--np-ease-out: cubic-bezier(0.2,0,0,1)`（进出场，与 reorderAnim 引擎同源）。
  hover 过渡缓动用关键字 ease（与存量 hover 过渡同语）。2026-12-10 前的存量
  裸时长（0.12s–0.32s 九种口径）不强制回改，新增/触及时收敛到 token。
- **固定双守卫**：每个新增装饰性动效（transition/animation）必须同步两条
  禁用规则——`html.nofx-anim …`（性能模式总闸，settings.fxAnim 驱动根类）
  与 `@media (prefers-reduced-motion: reduce)`（系统减弱动效）。功能性指示
  （进度扫光/呼吸点/spin/进度条 width）不在禁用之列（§12.8 口径）；行内
  下发的动画（如 np-list-in 重播）守卫需 `!important` 压过行内样式。
- **glasswin 采样陷阱**：backdrop-filter 元素只能以「同元素」身份参与
  transform/opacity 动画（同元素采样正常 = Blueprint Popover transition
  容器/弹窗 translateZ(0) 同模式）；挂在被动画的祖先内即组隔离白雾（§4.10
  Dialog blur 陷阱）。右键菜单入场 `np-ctx-in` 挂 `.np-ctx .bp6-menu` 霜面
  本体即此口径，新增玻璃浮层入场动画照抄。
- **性能口径**：列表/滚动高频路径只准 transform/opacity 合成层动画（§2 铁律
  2/3）；背景色/文字色过渡只允许低频状态翻转面（行 hover/选中、按钮、标签、
  菜单项）。
- **明令禁止（2026-12-10 定案，动效方案审查结论）**：① 虚拟滚动文件行随
  滚动挂卸不加动画（高频路径扰目 + 合成层压力）；② 导航树不加展开高度动画
  （虚拟化扁平列表 FLIP 风险大于收益，chevron 旋转过渡已表达）；③ glasswin
  下对话框本体进出场不加动画（`.np-dialog` transition:none 是 backdrop-filter
  白雾 bug 的既定规避，§4.10）；④ 顶栏渐进收纳 display:none 不加过渡
  （宽度驱动的连续过程，动起来反而乱）。
- **P0 落地清单（2026-12-10）**：按钮/菜单项 hover 平滑 + 按压 scale(0.96)、
  文件行 hover/选中过渡、目录硬切换进场 `np-list-in`（FileList 硬切换分支
  行内重播，挂载/软刷新不重播）、窗格标签 hover/关闭钮过渡、树 chevron
  旋转、右键菜单入场 `np-ctx-in`。
- **P1 落地清单（2026-12-10 同日）**：灵动岛通道切换 `np-island-in`（岛按钮
  按通道 key 重挂即播）、展笺 `np-sheet-in`、任务面板/命令面板
  `np-drop-panel-in`、任务卡 `np-row-in`、拖放徽标 `np-badge-in`、行内重命名
  微浮现、预览条目切换 `np-fade-in`（PreviewBody 行内重播，首挂不播）——
  keyframes 与统一守卫集中 index.css 尾部「动效统一段」管理；带基位位移的
  元素（展笺 translateX 居中/徽标 translate(-50%,-50%) 居中）keyframes 必须
  合成基位移；「重挂即播」模式 = 条件渲染/key 变化触发挂载动画，无退场
  维护成本，浮层类新动效一律优先此模式。
- **P2 落地清单（2026-12-10 同日）**：设置内容页/整页壳进场 `np-page-in`
  （key 重挂即播）、日历跳月闭环 rAF 伺服平滑滚动（仅窗口内跳转，滚轮/
  触摸即断，JS 侧走 `fxMotionOk()` 闸）、统计页 `CountUp` 数字上卷 + 排行
  条 width 生长、侧边栏折叠 flex-basis 过渡（内容瞬时替换不参与）；
  `fxMotionOk()`（settings.ts）= JS 驱动动画的统一问询口。**工具对话框
  网格内模式切换不加动画**（display:contents 字段无盒不可动画，包裹容器
  破 §4.9 网格对齐——定案放弃，features.md §13.7 留档）。
- **P3 落地清单（2026-12-10 同日，四轮收官）**：低频 hover 平滑统一
  （方案条带/侧栏树行/chev/收藏/暂存/mini 钮，三属性 0.15s 一处声明）、
  索引阶段标签 `np-fade-in`（phase key 重挂）、日历任务药丸 `np-row-in`
  进场（月窗挂载/翻月/新建同播）。全批合计：P0 六项 + P1 七项 + P2 七项
  （一项放弃留档）+ P3 三项，动效统一段集中管理。

### 4.13 界面风格皮肤（skin，2026-12-26 用户比选定案 = 蓝图；2026-12-27 第二批 = 终端 / 仓库 / 暖纸；2026-12-28 草莓贴纸）

出厂极简现代之外的**可切换整套视觉风格**。入口 = 设置 → 外观「主题方案」预览卡（与磨砂方案同列：素笺 / 极光 / 鼠尾草 / 蓝图 / 终端 / 仓库 / 暖纸 / 草莓贴纸 / 自定义图片，features.md §12.16），皮肤只切 CSS，不改任何交互与布局逻辑；功能定案与踩坑见 features.md §12.15（蓝图）/ §12.17（第二批三套）/ §12.18（草莓贴纸），本节定规范口径。当前五套皮肤 = 蓝图（工程图纸线框）/ 终端（TUI，Tokyo Night）/ 仓库（GitHub Primer 平铺表）/ 暖纸（Anthropic 米白纸 + 陶土）/ 草莓贴纸（草莓牛奶手账贴纸）——每套自带一整套「画法词典」而非换配色，浅 / 深各一套，均不用磨砂。

- **机制硬约束（五套共用）**：①皮肤 = 根类挂 **html + body 双锚点**（`.np-skin-<key>`：blueprint / terminal / repo / paper / sticker，`stores/settings.applySkin`；同 `.dark` 的双锚点陷阱——token 只挂 html 会被 html 内联值压过、body 之下拿不到皮肤值）；②token 覆写块在 body 直声明（`html.np-skin-x, body.np-skin-x {…}` + `.dark` 变体），组件签名规则一律以 `body.np-skin-x …` 作用域书写并置于 index.css **文件末尾**（靠皮肤类特异性 + 源序在后胜出，禁止改动出厂规则来迁就皮肤）；③新皮肤 = 新根类 + 独立规则段（`lib/skin.ts` 名单登记即可——`skin.test.ts` 的登记完整性用例名单驱动：方案名单 / EN 词条 / 预览卡 / 浮窗骨架规则 / 签名区无字面色 / token 块在位全部自动覆盖，签名规则区无字面色），规则互不叠加，**皮肤不改任何元素的盒尺寸**——描边一律 `inset box-shadow` 或既有边框染墨，不加宽 border（项目无全局 box-sizing 重置：border 加宽会撑大卡片、改变虚拟滚动由 JS 测量的文件行行高；草莓贴纸落地定案）；④皮肤段裸色值只允许出现在 token 覆写块（§4.1 裸值合法区①），组件规则同样只准 `var(--np-*)` / 各皮肤自有前缀 token（`--np-bp-*` / `--np-terminal-*` / `--np-repo-*` / `--np-paper-*` / `--np-stk-*`）；⑤原生窗缘 / 窗口底色随画布（`CANVAS_RGB` 与各皮肤 `--np-bg` 同值）；⑥**独立 WebView 的子窗口**（剪贴板浮窗 `clipboard.html` / 预览界面窗 / 截图窗）不在主窗 DOM 里：token 经双锚点自动生效，但它们的自有组件类（`np-clip-*` / `np-cliptb-*` 等）**必须在皮肤段单独给签名规则**，否则停在「换配色的出厂画法」；皮肤跟随由 Rust `save_settings` 落盘后定点广播 `settings-changed` 驱动（仅外观键有变才发，features.md §12.15）；⑦**深色块成对覆写**（2026-12-31 全皮肤审查定案）：实底色 X（accent / danger / success）与压在其上的字色 X-fg 成对——深色块改了 X（或 X 引用的皮肤私有色），就必须同时覆写 X-fg（或其引用的别名），漏写 = 浅色白字 / 白勾压亮实底（蓝图深色「始终保留」徽章白勾压薄荷 1.25:1、危险钮白字压珊瑚 2.81:1）；`skin.test.ts` 按「深色块改了 X 或其别名 ⟹ X-fg 已处理」锁定；⑧**真圆 token `--np-radius-circle` 不随皮肤归零**：语义状态图形（状态列「始终保留」徽章 `.np-pin-badge`——与云 / 空心圈勾同框的 Explorer 三态）走该 token，皮肤可以把 pill 归零做直角语言，但不得改写本值（蓝图 / 终端下徽章曾变方块），`skin.test.ts` 锁定。
- **与外观项的互斥 / 暂停（设置 ⓘ 文案已说明；改口径须同步文案与 EN 词条）**：皮肤与窗口毛玻璃互斥（`lib/skin.glassEffective`：皮肤在位不挂 glasswin 根类，设置值原样保留）；**强调色预设暂停**（各皮肤 `--np-accent` 直写自有强调色）；**面板圆角恒定**（蓝图 / 终端 / 仓库面板 = 直角，暖纸 = 14px，草莓贴纸 = 12px；uiRadius 滑杆值保留，说明文案按「非默认皮肤」泛化）；**组件间隔**仅仓库恒定 1px（`lib/skin.SKIN_FIXED_GAP`，画布即分隔线；外壳 / 窗格 / 侧栏沟槽在皮肤段钉 1px，不动 `--np-gutter` 本身——该 token 有百余处内距消费点）；**字体族**仅终端恒定全等宽（`SKIN_FIXED_FONT`，经 body 字体链首位的新钩子 `--np-font-face-skin` 压过 `--np-font-face-user`，皮肤不声明即不生效）。字体大小 / 界面缩放 / 深浅主题照常生效。
- **蓝图 · 画法词典（皮肤段内必须统一；新增组件的皮肤规则沿用，不得另起画法）**：实线 = 轮廓；斜线阴影 `--np-bp-hatch` = 悬停 / 非活动窗格当前标签 / 开关开态 / 对话框表头带；实心墨底 = 激活 / 主操作（活动窗格当前标签、分段选中块、复选勾选）；**红铅笔斜线 `--np-bp-hatch-red` + 红细线框 = 选中**（文件行、网格单元、树定位、收藏、暂存、设置导航当前项及各 on / is-on 条目态——新增「条目选中态」必须并入该画法，禁止平涂红淡染）；双线 `--np-bp-dbl`（画布色环 + 墨线）= 浮层 / 焦点环 `--np-ring` / 灵动岛图签 / 活动窗格外扩框；文件类型图标一律墨色线稿；编号圈 / 单选等真圆走 `--np-bp-circle`（pill token 在皮肤内归零）。
- **终端 · 画法词典**：单底色 + 制表符框线（卡片 1px 框线、一切直角、无投影）；**卡片标题嵌在上框线**（`.np-side-h::before` 横贯一条线 + 左右框线改 background 分层自标题行中线起画，标题字 / 操作组带卡底色断线——不靠位移，卡片 overflow:hidden 与组件间隔都不影响）；**反色 = 激活**（活动窗格 = 蓝框 + 导航行 / 状态行强调色实底 `--np-accent-fg` 字；折叠态灵动岛 = 强调色会话块）；标签 = 编号窗口 `[0:name]`（CSS 计数器，当前项关闭钮 `*`）、方案条带 = tmux 窗口列表 `[name*]`、面包屑层间 `/`；表头淡字 + 虚线、行通栏；**选中态一律正文色**（文件行 / 树 / 收藏 / 暂存 = sel 反显 + `--np-fg` + 左缘 3px 块光标；设置导航 / 更新历史目录 chip / 主题卡名 / 全盘搜索建议 / 功能库分类 / 命令面板 / 日历片等出厂「sel 淡染 + accent 字」家族在皮肤段整体改 `--np-fg`——浅色 accent 压 sel 仅 3.6:1，且 TUI 里「当前项 = 正色 + 粗体」）；活动窗格反色导航行里**把手 / 面包屑 / 路径分隔 / 同步根状态芯片同取 `--np-accent-fg` 且不压暗**（出厂 `.np-pane-grip` = muted、面包屑 opacity .62、`.np-syncchip` 写死 fg，压在强调色实底上只剩 1–2:1；芯片 = 面包屑首位「启动 OneDrive / 已同步」提供商文案，2026-12-31 补登记；**凡新增带自有 color 的面包屑子元素，反色皮肤都必须随行登记**——`skin.test.ts` 按名单锁定：皮肤改了 `.np-nav` 文字色，`.bp6-button` / `.np-pane-grip` / `.np-crumb` / `.np-crumb-tail` / `.np-syncchip` 五类须有随行规则）；非活动窗格的上级面包屑段 = `--np-muted`（次要文字档 ≥ 4.4:1，可点链接不是装饰——首版 opacity .62 在浅色下仅 2.54:1）；折叠态灵动岛内的选中后缀随块反色；**选中 = 反显 + 左缘 3px 块光标**（文件行 / 树 / 收藏 / 暂存）；树折叠符 `▸` / `▾` 文字；**控件全部文字化**：标准钮 `< 按钮 >`（`::before/::after`，Blueprint 不占用 .bp6-button 伪元素）、主操作 = 强调色实块、**分段 = 反色块选中**（滑块层退役、不画记号：未选 = muted 纯文字〔须显式清掉全局中性钮的 surface-2 底，撤槽后才不显灰块〕、选中 = 强调色实块 + `--np-accent-fg` 粗体；首版「( ) 浅色」单选文字记号占 4 个等宽字符，三选项分段 220px 在 272px 快捷面板里把行标签挤成 0 宽——2026-12-27 用户反馈「太宽了」）、开关 `[off] / [on ]`、复选 `[ ] / [x] / [-]`、单选 `( ) / (●)`（指示器 `::before` 改文字、static 定位、撤 label 左内距 24px；选择器必须带具体控件类 `.bp6-switch/.bp6-checkbox/.bp6-radio` 才压得过 Blueprint 深色脸 `.bp6-dark .bp6-control …`）、滑杆 = 方形取值块；菜单 = 浮窗框（surface-2 + 深一档框线）+ `›` 指针列（`::before` 槽位改指针，悬停显形）+ 虚线分隔；提示 / 快捷键片 = 纯文字。文件类型图标 = Tokyo Night 调色板。
- **仓库 · 画法词典**：**平铺表**——取消卡片与沟槽，面板无描边无圆角无投影，画布色即 1px 分隔线（`--np-bg` = 分隔线色，面色走 `--np-repo-canvas`）；顶栏 = 页头（浅灰 / 近黑）；窗格头 / 表头 / 侧栏标题行 / 状态条 = 浅灰条 + 细线；侧栏标题行通栏（负外距抵消卡内距）；**仓库 Tab = 选中项字加重 + 橙色下划线**（方案条带 = subtle 实底，不得透明——画布即分隔线色）；活动窗格 = 导航行顶缘 2px 橙线；面包屑 = 链接色、末段加重、悬停下划线；标签 = 带框小胶囊；文件行通栏 + 行间 1px 细线（行透明下边框改分隔线色）；**选中 = 淡蓝底 + 左缘 2px 蓝竖条**（文件行 / 树 / 收藏 / 暂存）；主操作 = 绿色实心（Code ▾），默认钮 = 浅灰底 + 细框 + 加重字；分段 = 白底细框槽；复选 / 单选带框、开关 / 复选实心走 Primer 实蓝 `--np-repo-acc-solid`、旋钮纯白；菜单 = 细框 + 投影、通栏行、无左指示条；控件 6px、标签胶囊、面板直角。深色强调 `#58a6ff` 仅作链接 / 淡染，实心位文字取画布深色（`--np-accent-fg`）。
- **暖纸 · 画法词典**：米白纸底 + 暖白卡 + 14px 大圆角 + 1px 暖灰细线、无投影；**标题走衬线**（`--np-paper-serif`：西文 Georgia、中文回落雅黑；品牌 / 卡片标题 / 方案条带标题，字号仍 = 正文档 §4.7）；行距 1.5（密度度量走固定行高 token 不受影响）；**主操作 = 暖黑 / 暖白实心胶囊（`--np-paper-ink` / `--np-paper-cream`），不用蓝**；默认钮 = 暖灰细框胶囊；**陶土橙只做点缀**（活动窗格 1.5px 细描边、开关 / 复选 / 单选 / 滑杆实心用 `--np-paper-clay-2`，文件类型图标用原 book cloth；走 `--np-accent` 的文字 / 实底位在浅色下取加深档 `--np-paper-clay: #ad4f33`）；**选中 = 比画布深一档的暖纸色，不染色**；标签 = 胶囊、地址 = 暖灰胶囊框；菜单 / 提示 = 暖白圆角卡 + 很淡的投影、菜单行圆角无指示条。文件类型图标 = 同调暖色低饱和组。
- **草莓贴纸 · 画法词典**：界面 = 草莓牛奶手账——画布点阵纸（`--np-stk-dot` 18px 网格）；**卡片 = 贴纸**（2px 墨线 `--np-stk-ink` + 硬糖色硬投影 `--np-stk-shadow-card`，无模糊）；侧栏卡片顶边和纸胶带（`::before` 斜条纹，卡片放开裁切）；**标题 = 荧光笔划过**（`--np-stk-marker` 高亮层垫在文字下，落点不动）；**墨线描边 + 硬投影 = 浮层**（菜单 / 下拉 / 对话框 / 提示 / 命令面板），提示 = 墨底浅字；分隔线一律虚线裁切线 `--np-stk-dash`（表头 / 导航行 / 状态条 / 设置分组 / 菜单分隔 / 对话框页脚）；**糖果粉 `--np-stk-candy` + 深莓字 `--np-stk-candy-fg` = 贴纸填充**（当前标签 / 方案 chip / 分段选中片 / 主按钮 / 复选 / 开关轨 / 设置导航当前项 / 空态圆章——标签与 chip 歪 2°）；**玫瑰 `--np-accent` 只做强调文字与选中描边**（`--np-stk-rose-solid`：活动窗格 2px 描边 + 玫瑰硬投影、选中行 / 树 / 收藏 / 暂存描边、焦点环）；**选中 = 浅樱底 `--np-stk-sel` + 深莓字 + 加粗**，悬停 = 浅粉纸 + 虚线裁切框；默认钮 = 纸白贴纸（悬停浅粉纸），**按下 = 右下平移 1px + 投影缩短**（`:where(html:not(.nofx-anim))` 前缀 + 减少动效媒体查询下不平移）；键帽 / 计数片 = 墨线小贴纸；复选 · 单选 · 半选记号 = 深莓（mask 取形）；滑杆 = 粉纸槽 + 玫瑰进度 + 纸白圆钮；文件类型图标 = 草莓手账色组。深色 = 夜莓（深莓紫底 + 亮粉墨线 + 深玫瑰硬投影）。
- 压在实底上的字色走 `--np-accent-fg`（蓝图 = `--np-bp-on-ink`：浅色白字、深色纸色字；终端 = 浅色纸色字 / 深色夜色字；仓库深色 = 画布深色）——实底色在深浅两态间翻转，组件规则里写死白字即白底吞字。
- **皮肤可读性下限（2026-12-27 三套 × 浅深对比度审计定案；新皮肤 / 改皮肤 token 必过）**：① `--np-muted` 是次要文字 + 图标（把手 / 列值 / 说明 / kbd / ⓘ）的颜色，**≥ 4.4:1**，禁止绑到配色方案的「注释色 / 线色」（Tokyo Night comment `#565f89` 在面板上仅 2.5:1，首版终端深色把手、表头、ⓘ、快捷键片全看不清——用户实测反馈）；线色 token 只做线；② 记号档（表头字 / 序号 / 括号 / 单选记号）≥ 4:1，不得承载正文；③ 强调色作**文字**（链接 / 当前版本片 / 致谢 / 主按钮字）在 bg / surface-2 / sel 三种底上都要 ≥ 4:1，做不到就像终端一样把选中态改正文色；实底主按钮 / 危险钮的字 ≥ 4:1，**静置与悬停两态都算**（仓库绿 `#2da44e` 白字 3.2:1 → 取 `#1f883d`；深色悬停 Primer 官方 `#2ea043` 白字 3.37:1 → 收到 `#268f3b`，2026-12-31 审计工具抓到；Anthropic book cloth `#c96442` 作文字 3.1–3.7:1 → 文字陶土 `#ad4f33`）；④ 图标 ≥ 3:1（面包屑分隔箭头等装饰图标也按此下限，暖纸 faint `#93908a` 2.7:1 已抬）；⑤ 带文字的条带 / 工具条必须有实底——透明底会把文字直接压在画布（= 仓库的分隔线色）上；⑥ 深色一态逐项复核全部面色 token，浅色一态重点看「选中行文字」与「强调色文字压 sel 淡染」；⑦ 给控件加装饰（记号 / 前后缀 / 加大间距）前先量最窄容器里该行的余量——固定宽度容器（快捷面板 272px / 紧凑面板 200px / 对话框）里的行内控件溢出不会撑开容器，只会把 `min-width: 0` 的兄弟标签挤成 0 宽、文字叠在控件上（终端分段首版实测）。
- **蓝图 · 已登记偏差**（相对本规范默认口径，仅皮肤在位时成立）：§4.1「激活卡片 = 3px 强调色实线描边」→ 活动窗格 = 外扩 1px 细线（outline-offset 2）；同排卡片标题行落点（§4.1）→ 侧栏卡标题前多一枚 CSS 计数器编号圈（`.np-side-h::before`，`.np-body` 内按文档序 01/02/03），标题整体右移一个编号圈宽，方案条带 caption 不带圈——两者左缘不再对齐属皮肤已知差异；**编号圈按卡宽让位**（2026-12-31 皮肤审查：圈占 26px，侧栏默认宽 168px 下扣掉右端操作组 94px 后标题只剩 22px，「收藏夹」「暂存区」被压成竖排三行）：侧栏三卡 = 尺寸容器，卡内容宽 ≤170px 时圈整体隐藏（侧栏 ≥186px 回来；导航树卡独立列默认 200px 照常显示），标题 span 锁 `nowrap` + 省略号（CJK 任意字间可断，不锁即竖排）；滑杆拇指圆形 → 方形游标；填充输入 surface-2 底 → 透明底 + inset 墨线（设置分组卡内输入纸面实底）；`.np-set-area` 分组卡加 hairline 细线框；深色红铅笔 = `#ff9186`（danger 作文字压纸面 ≥ 4:1，旧 `#ff6a5a` 仅 3.17）。
- **终端 / 仓库 / 暖纸 · 已登记偏差**：§4.1 激活卡片描边 → 终端 = 活动窗格 1px 强调色框 + 导航 / 状态行反色，仓库 = 导航行顶缘橙线，暖纸 = 1.5px 陶土细描边；标题行落点 → 终端标题嵌在上框线（与方案条带 caption 不再同一基线，属皮肤已知差异），仓库标题行通栏灰条；§4.3 密度 → 终端卡片标题行固定 22px、标签行 +8px、暖纸 body 行距 1.5；§4.7 字号 → 终端 / 仓库 / 暖纸一律沿用 ui / sm 两档，不引入 12px 等新档；表头右距 → 终端 20px / 仓库 20px / 暖纸 16px（随 `.np-rows` 容器内距调整，保持与行同列对齐）；滑杆拇指 → 终端方形取值块；右键菜单 accent 左指示条 → 终端改 `›` 指针列、仓库 / 暖纸撤除；`.np-set-area` 分组卡 → 终端加框线。标签 `min-width: 88px` 的下限在终端 / 暖纸撤除（改 `flex: none` 自然宽，多标签整行横向滚动）。
- **草莓贴纸 · 已登记偏差**：§4.1 激活卡片描边 → 玫瑰 2px 描边 + 玫瑰硬投影（其余卡片墨线 + 糖果投影，活动窗格靠颜色区分）；§4.3 密度 → 标签行上下内距 2 / 3px（原 0 / 2px，行高 +3px——给歪 2° 的当前标签留倾斜与投影，不出血不裁角），标签同暖纸 `flex: none` 自然宽；§4.4 投影 → 全部硬投影（无模糊、无扩散）；§4.7 字重 → 卡片 / 方案条标题 700、选中行 600、主按钮 / 菜单 / 键帽 / 提示 700、表头 600；侧栏三卡 `overflow: visible`（胶带探出上缘 7px，内容有 6px 卡内距不溢出）。
- **验收必测（改皮肤段后）**：每套浅 / 深两态 × 主窗（含活动窗格）/ 选中行 / 设置外观页（方案卡 9 张排布、分段选中块字色、分组卡输入框底色、圆角 / 间隔 / 字体族三行说明）/ 右键菜单与下拉 / 地址栏（无文字透叠）/ 网格视图 / 剪贴板浮窗；蓝图另测浅色白图 / 深色晒图，终端另测开关 `[on ]` / 复选 `[x]` / 分段反色块（快捷面板「明暗模式」行的标签不得被挤到 0 宽）与 `< 钮 >`、多标签不压成 0 宽，仓库另测 1px 沟槽与分隔条热区，暖纸另测衬线标题，草莓贴纸另测按钮按下平移（`html.nofx-anim` 下不平移）/ 复选 · 单选 · 半选的深莓记号 / 禁用态不回蓝 / 普通菜单当前项非蓝 / 分段未选 chip 无框 / 当前标签歪 2° 不被标签行裁切 / 方案条与侧栏三卡的胶带和荧光笔标题；**每套另测剪贴板浮窗**（独立 WebView，五套皮肤各有一组 `np-clip-*` 浮窗规则；浮窗停靠屏幕外无焦点，CDP 验证须 `Emulation.setFocusEmulationEnabled` 武装数据通道后才渲染列表）；**改任何皮肤 token 后跑程序化对比度审计 `node tools/skin-audit.mjs --all`**（2026-12-31 落库，此前靠会话内现写脚本）：隔离配置根的 dev 实例 + CDP，token 成对审计（muted / accent / danger / success / warn 压 surface / surface-2、*-fg 压实底）+ 元素级扫描（主窗 / 设置全部分类页逐屏 / 右键菜单 / 关于），门禁口径 = 皮肤相对出厂的回归（出厂同态同样偏低的标 `[base]` 不计），已知误报 `[fp]` = 渐变 / 图片底（`bg=#808080` 占位）与分段滑块层下的选中钮；审计前先把窗格导航到 OneDrive 同步根目录（同步状态列与「启动 OneDrive」芯片才会出现）；手动切皮肤根类时必须同时摘掉 `glasswin`，否则底色仍是磨砂态全错；`npx vitest run` 全绿含 `skin.test.ts`。
- **主题方案预览卡规范（2026-12-26）**：卡 = 迷你窗格示意图，画布必须取方案自己的配方 token（`--np-canvas-*` / `--np-prev-*`，与真实画布规则 / 皮肤 token 同源），禁止在组件规则里复制渐变字面量；渐变 / 图片 / 点阵只能走背景图层（`background-color` 写渐变整条失效）；预览专用色板统一 `--np-prev-*` 前缀并声明在 token 区，皮肤 / 毛玻璃作用域不得改写这组名字（当前外观不能影响别的方案预览）；新增方案 = 名单登记 + `data-preset` 局部变量 + 副本值防漂移用例（themePreset.test.ts）。**毛玻璃参数块**（`.np-theme-params`，2026-12-26「毛玻璃参数跟着主题方案走」）：挂在「主题方案」行内、卡组 / 说明行之下，**不另立分组卡**；小标题 `.np-theme-params-h` = 辅助字号 muted（「毛玻璃参数 · <当前方案名>」），行沿用 `.np-set-row`；只有用磨砂的方案渲染该块，素笺 / 各皮肤方案 = 参数关闭、不渲染。
- **踩坑通则（实测得出，改 token 映射前过一遍）**：① 把线色 token（`--np-border`）指向实墨前，先查 `color-mix(… var(--np-border))` 消费点（混进底色会成墨色块）；② 任何面改半透明前排查「叠层靠不透明底互相遮盖」的位置（地址双层面，同 §4.10）；③ 平涂选中 / 淡染色在蓝纸上发闷，条目选中态一律走红铅笔斜线；④ 糖果粉 / 亮粉这类高明度低对比的填充色不做 `--np-accent`（压白字 ~2.4:1）——accent 取其加深档作文字与描边，填充色只在显式规则里用并配深字（草莓贴纸：糖果 #ff7aa8 / 玫瑰 #bb2358）；⑤ 以 `:not()` 排除元素时每多一个 `:not` 特异性 +1，会压过同文件靠后的窄规则——排除项写进 `:not(:where(…))` 保零特异性（草莓贴纸默认钮规则三个 `:not` 把分段未选 chip 压成纸白贴纸）；⑥ Blueprint 有一批写死不吃 token 的位（普通菜单当前项自家蓝、复选 / 单选白记号、对话框关闭钮灰、`.bp6-dark` 前缀的深色禁用 / 按下规则特异性更高）——皮肤要么显式覆写（深色盖回用 `:is(html, body).np-skin-x.bp6-dark …`），要么改走 mask / token；⑦ 复用出厂规则画装饰前先看祖先有没有裁切与既有边框（标签行 `overflow-y: hidden` 裁倾斜角、菜单通道 `.np-ctx-pop` 外壳无影再加环会叠边）；⑧ 给标题行加装饰（编号圈 / 记号 / 前缀）前先量默认宽度下的余量——出厂侧栏标题行「标题 + 操作组」本就刚好排满（收藏夹卡 144 − 94 − 39 = 9px 余量），装饰超过 9px 就把 CJK 标题压成竖排，要么容器查询让位、要么别加；⑨ 改皮肤 token 时连带查三处副本：预览色板 `--np-prev-*`（themePreset.test 逐字校验会拦）、`CANVAS_RGB`（画布色）、实色对的 `*-fg`（⑦ 成对覆写）。
