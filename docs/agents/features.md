# 功能定案清单（AGENTS.md 详版拆分）

> 本文档是 AGENTS.md 的功能定案详版，规则效力等同主文档。
> 改造既有功能、新增功能或动后端命令前，先查对应功能域小节：**组件与模块** → 定案要点。
> 新增功能后必须回写对应小节（格式：**组件与模块** 一行 + 定案要点若干条）；跨域批量改造记录在 §13。

## 1. 基础组件定案

### 1.1 弹层与面板

**组件与模块**：`Dialog` / `PopoverNext` / `Menu`；圆角 token `--np-radius-pane` / `--np-radius-lg`。

- 面板一律 `--np-surface` 底 + `--np-shadow`；Dialog 与卡片/窗格/浮层面板统一 `--np-radius-pane`（设置可调，`--np-radius-xl` 已退役）；瞬态浮层（菜单/Popover/补全/右键菜单）用 `--np-radius-lg`。
- Dialog 三段 header/body/footer 全透明（Blueprint 白头灰身默认已覆写），footer 用 `--np-hairline` 分隔；**新增浮层禁自带灰底**。
- 输入框/内嵌列表用 `--np-surface-2` 作凹陷层级。

### 1.2 对话框

**组件与模块**：`Dialog` + `DialogBody`/`DialogFooter`；编排层 `useUi.openDialog()` promise API。

- 调用方不许直接碰 Dialog；新对话框类型必须登记进 DialogHost 的标题映射链（ui-standards §4.7）。
- 确认按钮 intent 二映射：主操作 = primary（accent 实心）/ 危险 = danger（danger 实心），Blueprint 原生 warning 琥珀弃用；intent 按钮样式经 index.css 全局压回 token（圆角/底色/悬停 = fg 混色），新弹窗不许自带 intent 配色。

### 1.3 菜单与弹出层

**组件与模块**：`Menu` + `MenuItem`/`MenuDivider`；右键定位层 `components/ContextMenu.tsx`。

- 右键菜单数据流：`useUi.openMenu(items, x, y)`。
- 弹出层统一 `PopoverNext`（`placement="bottom-start/end"`，`arrow={false}`），用于工具栏下拉、地址栏历史；**禁用经典 `Popover`**——其 react-popper 依赖在 React 19 下静默错位（Blueprint v6 官方警告）；面板外观经 index.css `.bp6-popover` 覆盖，与菜单统一为 surface 卡片。

### 1.4 提示播报与任务进度（灵动岛）

**组件与模块**：`useUi.toast(text, kind)` = `stores/island` 回执别名；任务面板 `components/JobList.tsx`（经 `IslandPill` 锚定岛下渲染）+ `stores/jobs.expanded`。

- 全部提示统一顶栏灵动岛回执播报（error→fail 驻留 6s / 其余→ok 4s，同文本去重刷新驻留期；独立 Toast 窗口已移除）；调用方 API 不变：`useUi.getState().toast(text, kind)`。
- **回执展笺（2026-11-17 方案 A 定案，design/toast-proposal-a-island.html 用户挑选）**：超长回执（`shouldExpandReceipt`：文本 > `ISLAND_SHEET_MIN`=40 字符，≈岛胶囊单行容量）悬停岛胶囊向下展开全文展笺——锚定岛下方（与任务面板同锚点语义），全文换行 + 复制详情 + 固定/取消固定 + 回执自带动作钮 + 关闭。机制：岛胶囊显式视口钳制 `max-width: min(46vw, 540px)`（旧 `max-width:100%` 在顶栏 flex 链失效，长回执挤穿工具栏盖住搜索/缩放/刷新——本次事故根因）+ `.np-tb-fill` 补 `min-width:0`；心跳 `prune(now, holdId)` 对悬停中的回执**续期**（移开恢复倒计时）；`pinReceipt` 固定回执 `pinned:true` 不自动过期（`resolveIsland` 对 pinned 免过期判定），仅手动消去；阈值内短回执行为与旧版完全一致（无展笺无箭头）。展笺期 tooltip 关闭（data-tip 置空防双层）。测试：island.test.ts 展笺阈值/pinned 仲裁/prune hold 续期三组。
- 任务迷你态在 pill（迷你进度条 + 标签/计数/百分比，不确定态降透明示意），点击展开任务面板：逐条进度条 + 暂停/继续（仅 copy/move）+ 取消；完成/失败经灵动岛回执（原左下角 JobCenter 已移除）。
- **原生文件操作引擎 `nativeFileOps` 出厂默认 false**：原生 IFileOperation 的进度/冲突交系统 UI，与灵动岛实时进度相悖；改为可选开启（需系统冲突框场景），已存档 true 的用户在设置 → 文件操作手动切换。
- **僵尸条目防护**：极快任务的 done 事件先于 register 到达时，register 落袋即除（任务已终态，补发成功回执），不再滞留列表。
- **特殊回执红染（2026-12-10 用户需求「特殊的提示，比如删除、文件占用等，在刘海中展示为红色，更明显」）**：回执 tone 增 **alert 档**（`IslandReceipt.tone: "ok" | "fail" | "info" | "alert"`）+ fail 档同步红染——**岛胶囊 danger 染字（图标随 currentColor 同红）+ 危险色 10% 微染底，hover 18% 加深一档**，展笺指示条/图标同步；tone→图标/色单源 `IslandPill.TONE_ICONS`（ok=Check 绿 / fail=CircleX 红 / alert=TriangleAlert 红 / info=Info 中性，pill 内图标随文字色、展笺内图标显式 colorVar）。档位分配：**删除完成回执 = alert（jobs.ts `jobDoneReceipt` 统一出口，主路径与 late-done 补漏路径共用，驻留 6s 与错误同窗，「删除完成 · N 项 · 撤销」动作钮保留）**；操作失败/文件占用回执（「{n} 项操作失败」及 error toast→fail 档）= fail 红染；普通成功（复制/移动完成等）与取消/恢复播报维持 ok/info 中性灰底。展笺阈值/仲裁/prune 测试不受影响（island.test 既有断言全绿）。

### 1.5 按钮与输入

**组件与模块**：`Button minimal size="small"`、`InputGroup size="small"`。

- 全局密度统一 small；图标规格与颜色档见 ui-standards §4.5。

### 1.6 下拉选择 NpSelect

**组件与模块**：`components/NpSelect.tsx`（PopoverNext + Menu 自研）。

- 触发钮 np-select 填充式（`--np-ctl-h` 高、surface-2 底、开态 surface 底 + accent 描边、箭头旋转 180°）；弹层 = surface 卡片 Menu，选中项 Check 标记。
- **禁用 HTMLSelect**——原生下拉弹层系统级渲染无法样式化；**禁用 Blueprint Select**——内部经典 Popover（React 19 禁用，见 1.3）。

### 1.7 开关与分段选择

**组件与模块**：`Switch`（v6 无 small，默认即紧凑）、`RadioGroup`、`ButtonGroup`、自研 `np-seg`。

- 分段选择 = np-seg 勾选 chip：配方单源 index.css `.np-seg` 段——**槽式分段两模式统一（2026-11-24 用户定案「参考 Tabs/Single-choice 槽式分段」）**：整段 = 一体槽（surface-2 token 自适应半透/实底，无独立玻璃配方），未选 chip 透明只留 muted 字，选中 = 实心 accent pill + 白字、**不加粗**（退役旧「sel 淡染底 + accent 加粗」实底规格与 11-23 glasswin 逐片白霜变体——见 ui-standards §4.9 终态口径）；chip flex 居中、总高恒 --np-ctl-h；**切换滑块动效**（同日用户需求）：np-seg 内置 accent 滑块层（Seg 组件测选中 chip offsetLeft/Width 下发 transform/width，0.18s；ResizeObserver 跟随缩放；首测定位不动画），切换时胶囊左右平移；槽体/chip/滑块圆角统一 --np-radius-pill；样式不分磨玻璃/实底（glasswin 覆写段已删）。新增变体只覆写尺寸、禁止复写选中态或加回边框。**np-seg 唯一渲染入口 = 共享 `Seg` 组件（同日用户复报「分段控件改回胶囊效果」，截图 = 顶栏快速外观面板主题档）**：选中胶囊由滑块层供给、chip 激活态背景 = none——裸 `ButtonGroup` 挂 `np-seg` 类会丢选中胶囊（accent-fg 白字落透明槽，顶栏×2/设置面板/菜单编辑器四处旧用点即此病灶），已全部迁入共享 Seg（ImgDialogs 导出，含滑块层动效）；`onChange` 第二参透传点击事件（主题圆形揭示特效取按钮圆心）。
- **分段玻璃变体（已退役 2026-11-24「样式两模式归一」）**：glasswin 专属槽体覆写段（半透白子面 .40/.07 + blur(6px) + 内影）已从 index.css 删除，glasswin 模式槽体由 surface-2 token 自适应承担（浅 rgba(255,255,255,.45) / 深 .07，无 blur），不再有独立玻璃配方；当年精修口径（选中不加粗/总高 24px）已并入基础段。
- **Switch 滑杆语言开关（glasswin 作用域；2026-11-24 用户定案「参考滑杆这种效果」，替代同日早前的半透玻璃轨道版）**：关闭轨道 = 半透白子面（浅 .42 / 深 .08）；开启轨道 = **实心 accent**（与 np-set-slider progress 同源）；旋钮两种状态 = **surface 白芯 + 描边圈**，开启态圈转 accent + 25% accent 光环（滑杆 handle hover 圈同源），旋钮不再自带 blur——玻璃感由所在霜面承载，控件本体回归滑杆的干净语言。仅 Switch 生效（Checkbox/Radio 选中仍实心 accent）。配方单源 index.css「玻璃值组件」块；旋钮描边圈是滑杆语言本体，不受「切换组件无描边」定案约束（该条指轨道）。

### 1.8 图标

**组件与模块**：`AppIcon` / `ic()`（Lucide）。

- 唯一图标来源与四档尺寸规范见 ui-standards §4.5；文件类型映射见 `lib/fileIcons.ts`（2.1）。

### 1.9 搜索/补全输入

**组件与模块**：`InputGroup`（np-search / np-addr）+ 自研 `np-sugg` 下拉。

- 文件系统建议来自 `suggest_paths` 命令。
- 左侧自定义图标一律 `leftElement`——**禁用 `leftIcon` 传 ReactNode**（v6 对元素图标走 cloneElement 返回裸 SVG，不包 `.bp6-icon`，绝对定位 CSS 失效会脱位到输入框外）。

## 2. 文件列表与浏览

### 2.1 真实图标

**组件与模块**：`<img className="np-realicon">` / `np-icon-slot`；数据来自 `get_file_icons`（PNG data URL）。

- 尺寸走 `--np-realicon: 18px`（真实图标源为 32px 系统大图标，放大不糊）；文件行 Lucide 兜底经 CSS 对齐同尺寸；"此电脑"页盘符同走真实图标（Rust 端专属提取）。
- 导航树"此电脑"根节点固定 Lucide `Computer`（伪路径 `::{ThisPC}` 无真实图标可取）。
- **回收站真实图标跟随系统空/满态（2026-11-26 用户需求）**：`::{RecycleBin}` 哨兵（导航树/此电脑页入口行/窗格标签三处同路径）在 realIcons 开启时接入真实图标——Rust `recycle_bin_png`：`shell:RecycleBinFolder` 经 SHParseDisplayName 解析 pidl 后 SHGFI_PIDL 提取（**不能用原始 CLSID 串 `::{645FF040-5081-101B-9F56-08002B2F9FB4}`**，实测 Win11 24H2 SHParseDisplayName 对其报 E_INVALIDARG）；线程 COM best-effort 自初始化（成功码 S_OK/S_FALSE 都须配对 CoUninitialize——COM 契约明确含 S_FALSE，`is_ok()` 恰好覆盖两码，仅 RPC_E_CHANGED_MODE 失败码不配对）。`get_file_icons` 对哨兵跳过 LRU 读与写（shell 按当前态解析，缓存会把旧态钉死一个会话）；前端 `icons.refreshBin()` 直发 IPC 现提比较式刷新（绕过三处去重任一会挡住同路径重取的表；**值变才写 state**——3s 轮询期未翻面零重渲染零闪动，翻面时旧图保留至新图抵达不回落 Lucide），导航树在行处于可见窗口期间 3s 轮询（滚出/关真实图标/树隐藏停表零开销），此电脑页入口行走常规请求、翻面跟随到下次刷新；窗格标签页保持 Lucide `Trash2`（标签列全部 Lucide 语义色口径不变）。关「真实图标」时全部回落 Lucide `Trash2` 不变。cargo test 真机锁定提取链路、vitest 锁定 refreshBin 现提比较式语义（值变写 state/值不变零写/失败不顶旧图）。
- 图标/类型映射单一来源 `lib/fileIcons.ts`：375+ 扩展名、38 种图标按语义细分（分类常量 + `BY_EXT`（含 dotfile）+ `BY_NAME`（Dockerfile 等）+ `TYPE_GROUPS`）；新文件类型 = 对应分类常量加一格 + `TYPE_GROUPS` 补类型名；预览页 `node tools/gen-file-icon-preview.mjs` 生成。

### 2.2 效率增强包

**组件与模块**：`stores/layout.paneTargets`、`panes.filter`/`panes.selMemory`、`preview/FolderPreview`、`useUi.typeAhead`、`lib/undo`、`lib/palette.ts`、`lib/mouseNav.ts` 等。

- **目标窗格传输**：`paneTargets` 会话记忆 + ListHandlers `onTransferToPane`，Ctrl+Shift+C/X 与右键"复制/移动到窗格 ▸"同走 `operations.transfer`，点选子菜单即记忆目标。
- **视图内过滤**：`list_dir` 增 `nameFilter`（名称/拼音首字母子串、多词 AND，`fs/sort.rs::name_filter_terms` 配 cargo test）；前端 `panes.filter` + 过滤条 np-filterbar（200ms 防抖）；导航进新目录即还原、后退/前进保留、此电脑页不响应。
- **选择记忆**：`panes.selMemory` 按路径快照选中集+锚点，单标签上限 50 目录，`settings.rememberSelection` 默认开，显式清空后离开 = 记忆清除。
- **文件夹预览卡**：`FolderPreview`（直接子项数 = list_dir total 快照直取，递归体积 = dirSizes best-effort 异步补齐）；QuickPreview Enter 对文件夹 = 活动窗格导航进入。
- **type-ahead 回显 pill**：np-typeahead 仅活动窗格渲染，任何 Esc 路径顺带清空。
- **撤销/重做**：`lib/undo` 双栈（新操作使重做分支失效）；rename/newfolder 完成即压撤销栈，trash/move 由任务 onDone 门控；Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z 走全局快捷键。
- **地址栏面包屑**：np-addr-crumbs 非聚焦覆盖层（`:focus-within` 隐藏，超 5 段中段省略）。
- **标签**：右键菜单（duplicateTab/closeOtherTabs/closeTabsRight）；标签图标（此电脑=Computer、盘符=HardDrive、目录=Folder/FolderOpen 语义色，realIcons 开启优先真实图标并按标签路径 requestIcons；np-tab 内收窄 14px）。
- **快速命令面板**：唤起入口 = 功能库条目 `builtin:palette`（2026-11-12 入库为普通功能，可拖入右键菜单/窗格工具栏、可改条件可移除；默认右键菜单尾段自带；工具栏按钮按按钮锚位直开 Pane.openPaletteAt，右键菜单条目按菜单落点锚位）→ `openPalette` 贴身轻浮窗（无遮罩点击外部即关；搜索跨全库：名称/说明/分组 + 空格分词 AND + 名称首词 mark 高亮；↑↓ 循环 / Enter 执行 / Esc 关闭；定宽 320、无吸附箭头（2026-11-12 用户反馈：菱形咬掉搜索胶囊左上角，收窄 440→380→340→320 同日三轮定案）；排序 = 可用项稳定置顶、不可用沉底（2026-11-12 定案），两块内部按**功能相关度**降序（2026-11-19 用户需求「除了可用功能排在前面，还要按照功能相关度排序」：`paletteRelevance` 现场评分——作用于所选 +2 / 对象类型贴合〔纯文件/纯文件夹 target〕+1 / **扩展名专精**〔cond.exts 非空且可用性已保证全命中〕+3 / 高频清单成员 +1；仅可用项计分，不可用块保持注册表原序不跳动；空白现场全体同分序 → 高频 12 项 `PALETTE_QUICK_KEYS` 置顶语义不变，右键 PDF/图片时专精功能族升到通用功能之前；同分显式 order 决胜不依赖引擎稳定序；`builtin:palette` 自身不入清单——面板唤起入口自列无意义）；执行与右键菜单同一执行器 `builtinMenuItem`，现场条件不满足整行降灰 0.45 + data-tip 说明；`menuCommands` BuiltinFn 增 icon 字段，78 项随注册表入库）；过滤/可用性/排序/定位钳制纯函数 `lib/palette.ts` 配 vitest。
- **鼠标**：中键新标签（列表行/导航树 preventDefault 拦自动滚动）；X1/X2 历史导航（`lib/mouseNav.ts`，App 装卸）；新标签继承当前路径。
- 快捷键全部入 `lib/shortcuts.ts` 清单并与 `keyboard.test.ts` 双向对齐；新增 np-* 类均已在 index.css 定义（cssClasses 审计通过）。

### 2.3 窗格状态条选中统计

**组件与模块**：`lib/selStats.ts`（selStats/formatShortTime 纯函数配 vitest）+ FileList 状态条接线。

- 多选纯文件 = 「选中 N 项 (合计大小)」（越页未命中只计数）；多选含文件夹 = 仅数量（文件夹大小需递归统计，混入部分和会误导）。
- 单选 = 行内属性条「名称 · 大小 · 修改于 MM-dd HH:mm」（文件夹显示「名称 · 文件夹」），免开属性对话框；选择记忆恢复到未加载页时回落旧「选中 N 项」形态。

### 2.4 窗格错误态与逃生口

**组件与模块**：FileList 错误块（np-list-error-* 五类）+ `lib/ipc.ts` `cmd()` 错误归一（CmdError：code+message+toString）。

- 根因 = Rust AppError 序列化为 `{code,message}` 对象 reject，`String(e)` 渲染 `[object Object]`；cmd() 统一改抛 CmdError（`toString()` 直得用户可读文案），全部既有 toast/String 调用点零改动痊愈。
- 错误态分层渲染：E_NOT_FOUND =「文件夹不存在」+ 失败路径 + 人话提示；E_PERM =「无法打开此位置」+ 权限提示；其余透出后端 message。
- **逃生口两钮**（任何加载错误恒显示）：「打开桌面」（getKnownFolder("desktop")，OneDrive 重定向正确）、「打开此电脑」（THIS_PC 伪路径导航）。

### 2.5 刷新口径与缓存一致性（2026-11-17 用户实测事故定案）

**事故**：删除文件夹 → 外部（资源管理器）复制同名文件夹进来 → X-Dir 停在陈旧快照（显示为空），工具栏刷新无效，重启才恢复。三因叠加，全部修复：

- **刷新口径分层定案**：软刷新（refreshTick 不带 force）只用于自动链路（dir-changed/job-done/拖放后），语义 = 「后端缓存已被同一事件失效，重拉即可」；**任何用户手动刷新必须强制重扫**（`force_rescan=true` 绕过快照缓存）。F5/右键「刷新」本就走 `onRefresh(true)`，唯独窗格工具栏 ↻（Pane runTool "refresh"）漏成软刷新——已改走 `getList(tabId)?.onRefresh(true)`。新入口刷新一律对齐强制口径。
- **watcher 僵尸复活**（`watch.rs` WatchManager::watch）：被监控目录删除时表项不注销、watcher 死亡；旧实现同路径重复 watch 只加引用计数，重建目录的新事件永远失联。定案 = 重复 watch 一律**换新 watcher**（旧 watcher 连同事件通道丢弃，旧事件线程随 rx.recv() 出错自然退场；watcher 创建在表锁外）。回归测试 `rewatch_after_recreate_receives_events` 锁定：删→重建→重挂→新目录内事件必达。
- **删除失效含自身**（`jobs/mod.rs` Delete 分支）：dirty_dirs 此前只有父目录，被删文件夹自身的快照留缓存——同名删除→重建后进入新目录命中删除前的陈旧快照。定案 = 被删路径自身一并 push 进 dirty_dirs（文件路径为键无快照，失效是无害 no-op）。
- 残余边界（已知可接受）：标签全程停在 X 内部（导航不离开）时 watcher 僵尸不会被重挂治愈（无重新 watch 的触发点）——手动强制刷新可随时兜底；下一次导航（离开再进入）即自愈。

### 2.6 当前路径事实源与「返回上一级」（2026-11-17 用户反馈定案）

- **标签当前路径的唯一事实源 = layout 树的 `tab.path`**，`panes.currentPathOf` 改为从树解析（此前只读 panes store 的 `history[historyIndex]`）。两份事实源失配的两个真实场景：① 会话恢复/方案应用重建标签后 history **从未播种**（只在用户导航时生长）——up 对空栈直接失灵，`bumpAffected` 也匹配不到恢复标签（外部变更不自动刷新，前节缓存事故的加重因子）；② 同 id 档被方案二次应用时 history **整体漂移**——up 以陈旧历史头为基点，「返回上一级」不指向当前窗格文件夹的父级。
- **`panes.up` 定案**：以显示路径为基点；history 头 ≠ 当前路径（空缺/漂移）时先把当前路径补入栈再上行——补种同时保住「后退回到子目录」的历史链（navigate 幂等早退使已同步场景零开销）。`bumpAffected` 同步改读 `currentPathOf`。回归测试见 `stores/__tests__/panes.test.ts`（恢复态 up/漂移态 up/盘符根与伪路径不误导航）。
- **`navigate` 同路径早退的错误态例外（2026-12-17 私测6 实测修复）**：同路径重复导航常态 no-op（防双触发）不变；**错误态（文件夹不存在）例外**——目录曾被报不存在、外部后来创建/网络盘恢复后，用户再敲一次同路径 = 明确的重试请求，照旧 no-op 就只能手动刷新（实测：错误态下外部创建目录、重进同路径仍停留错误页）。修复 = 错误态下同路径 navigate 清 `error` + `bumpRefresh` 重拉，不动历史栈（同路径不产生新历史项）。

### 2.7 主动动作刷新提速（2026-11-17 用户定案「刷新再快一点」）

`bumpAffected` 分双通道定案：**主动动作收尾（任务完成/重命名/撤销/批量改名）一律 `immediate` 同步刷新命中标签（零延迟）**，不再等 250ms 合并窗；外部 watcher 事件维持 250ms 合并窗（防 notify 连发+job-done 补轮导致反复重拉，跨窗格拖放闪烁的既有护栏）。防双拉去重窗：immediate 刷过的目录记 500ms 账，同目录 watcher 批撞上时**一次性跳过**（X-Dir 内部动作自身也会触发 watcher，否则同一次变更双拉列表）；去重窗外（或过期后）的真实变更照常入窗。调用点分工：jobs.ts `bumpAffectedOf`（任务收尾）/FileList 重命名跨窗格同步/operations 批量重命名/undo 恢复 = immediate；jobs.ts 的 dir-changed 监听 = 合并窗。回归测试见 panes.test.ts（immediate 零延迟/去重窗吞 watcher 回声/窗外真变更入窗）。

## 2.8 基础功能审查修复批（2026-11-27 用户审查驱动，前后端 25 项）

**选择作用域一致性（一条主线的三处根因修复）**：
- **全选/反选/范围选全量补页**：`FileList selectAll/reverseSelect/selectRange` 此前只作用于已加载分页——13,078 项目录 Ctrl+A 只选中首屏 500 项（实测实锤），关确认后 Ctrl+A+Delete 只删子集。修复 = `ensureAllLoaded/ensureRangeLoaded`（gen 守卫防换目录串页；护栏 `SELECT_ALL_CAP`=10 万项，超出回落已加载并 toast）；`baseEntries` 按页号升序拼装（此前按补页到达序，跳滚后页序错乱）；键盘方向键落未加载页改 `pendingFocus` state + 补页 effect 补选中（跨页停摆修复）。
- **幽灵选中**：删除收尾（`enqueueDelete` onDone ok&&!cancelled）`panes.purgeSelection(paths)` 全局修剪选中/锚点；重命名成功 `replaceSelection(from→to)`；状态条计数改 `visibleSelCount`（selected ∩ entries）；onDelete 空命中时清残留并 toast。搜索结果/此电脑页哨兵行的菜单删除项整条隐藏（cut/delete/rename 案 `isThisPc||isRecycleBin` 返回 null）。
- **此电脑/回收站哨兵守卫**：onDelete（此电脑 toast「系统位置不支持删除」、回收站 toast 右键指引）、onRename/F2、右键菜单三项、`transfer` dest 哨兵检查（`::{ThisPC}`/`::{RecycleBin}` 给人话提示，不再透传后端报哨兵串）。
- **预览态 Delete 语义重写**（keyboard pv 分支）：Delete = 删除当前预览项（走 `enqueueDelete` 带进度/撤销回执）并 `preview.removeCurrent()` 前进（队列空即关）；与 QuickPreview 删除钮同语义（按钮改 `enqueueDelete`，不再 close 而是前进）。**空选 Space 不再开预览**（`pickStartIndex` 空选/无命中返回 -1，Quick Look 惯例）——空选回落 0 + Delete 曾构成「没选中任何项却删掉第一项」的误删链（实测 bulk 被删事故）。

**交互惯例对齐**：
- **新建文件夹 Esc = 取消创建**（Explorer 语义）：`operations.cancelPendingNew` 登记 + createDir 落盘返回后永久删除（不入撤销栈）；createDir 已完成的极小窗口按 Esc 仅退编辑（目录保留，Explorer 同款）。
- **重命名失败保编辑**：非法名/后端失败不再关闭输入框（留在编辑态改错）；空值/未变化 = 放弃收框。
- **对话框 Enter = 主操作**：confirm/alert/conflict/properties 的主按钮 `autoFocus`（Blueprint Button 继承 ButtonHTMLAttributes）；InputDialog 焦点保持在输入框（其 Enter 原有处理）。此前焦点停在容器 DIV，键盘用户按 Enter 无任何反应（实测实锤）。
- **Esc 逐级退出**：搜索浮层/过滤条框内 Esc `stopPropagation`，不再连带清空选择（与 shortcuts 清单宣称的逐级语义一致）。
- **地址栏 Enter 接受键盘高亮补全**（↑↓ 选中后 Enter 直达候选，此前仅 Tab 接受）；回收站伪页地址栏显示「回收站」占位（此前完全空白）。
- **错误态逃生口加「返回上一级」**（np-list-error-actions 首位，parentPath 有值才显示）。
- **标签溢出横向滚动**：.np-tabbar overflow-x + tab min-width 88px（此前 min-width:0 多标签压缩到 0 宽）+ 滚轮横滚（wheel 监听）。
- **标签文本禁选**（2026-12-09 用户需求「标签的文本不需要支持选中文字」）：`.np-tab` user-select:none——裸拖划过标签浏览器反白选中文字干扰观感（同收藏条目/节头豁免口径）；标签内无行内输入框，无豁免回补。

**标签拖拽指针化（2026-11-27 重写）**：HTML5 dnd 在主窗被 tauri 原生拖放接收接管（dragDropEnabled 是 Explorer 文件拖入的依赖不能关，与侧栏 workspaceOrder 同病灶），`draggable/onDragStart/onDrop` 全部是永不触发的死代码——标签拖拽管线整体失效（静态审查发现）。改指针事件会话（同侧栏模式）：down 记起点 → move 超 4px 入拖拽态（源标签半透明）→ elementsFromPoint 命中 `[data-tab-pane]`（同窗格重排，目标上缘 accent 指示线）/ `[data-pane-id]` 列表区（跨窗格 append，目标标签条底部 accent 线）→ up 落位吞补发 click。新增 `layoutTree.reorderTab`（窗格内重排纯函数：拔出插入 + 活动标签跟随落位/偏移修正防焦点漂移，配 5 组单测）+ `layout.reorderTab`。tabbar 的 HTML5 onDrop 接收与 DND_MIME 常量同删。

**选择/树联动与 type-ahead**：导航树 locate 从行点击收敛到真正的目录切换（`panes.navigate/back/forward → relocateTree`，树关闭时零开销）——此前任意行点击都整链替换展开集，手动展开的旁支随浏览被折叠；type-ahead 缓冲在 load 硬切换时 `resetTypeAhead()`（keyboard 导出），不再跨目录接续匹配。

**排序/视图随标签持久**：`layoutTree.Tab` 增可选 `sort/viewMode`（旧档零迁移），`panes.setView/setSort` 收口同步 `layout.setTabSort/setTabViewMode` 写树随工作区落盘；Pane ensure 优先读 Tab 档（此前重启/方案重建后每标签回全局默认）。

**任务失败项清单**：jobs store 增会话级 `failures`（上限 500）+ `clearFailures`；失败回执带「查看详情」动作 → DialogHost 新增 `jobFailures` 面板（标题映射链已登记；路径+原因两列、复制清单、清空记录）。jobs.ts 全部用户可见文案 t() 化（回执/toast/动作钮），EN 词条补录 i18n.ts。

**多选聚合属性**：`DialogSpec.properties` 增 `entries`（>1 项走 `MultiProps`：项数/合计大小（文件夹标注未计）/类型统计 top3/名称清单 200 条内滚）；单选属性补「所在盘可用空间」行（freeBytes 此前传了不渲染的死参数）。菜单 properties 的 maxCount:1 语义放开（执行器按选中数分流）。

**盘符插拔感知（前后端）**：Rust `commands/drive_watch.rs` = 独立线程 + message-only 窗（HWND_MESSAGE）收 WM_DEVICECHANGE（DBT_DEVICEARRIVAL/REMOVECOMPLETE）→ emit `drives-changed`；前端新 `stores/drives.ts`（useDrives：清单 + listen 重拉，App init 挂载）统一三消费方（NavTree 本地 state / TitleBar DriveLite / Pane 面包屑 driveLabels 模块缓存与下拉现拉全数收编）。`DriveInfo` 增 `reachable`（IPC 双端同步）：GetDiskFreeSpaceExW 失败（断连网络盘/未就绪设备）此电脑页「可用空间」列显式「不可用」，不再显示误导的 0 B。

**后端基础修复**：
- **UNC 同卷判定**（`fs/path.rs is_same_volume`）：盘符路径比盘符不变；UNC 双方按「服务器+共享名」归一比较（长路径 `\?\UNC\` 形式同口径；一方 UNC 一方盘符 = 异卷）——旧实现只比较首字节，所有 UNC 首字符都是 `\`，跨共享移动被判同卷直接 rename 必败无复制回退。配 cargo test 8 断言。
- **junction 列表身份**（`fs/entry.rs meta_to_file`）：is_dir 改按原始属性 DIRECTORY 位——DirEntry::metadata 不跟随 reparse，std is_dir() 对 junction 恒 false，曾被渲染成「文件 0 B」双击无法进入（实测实锤）。DIRECTORY 位对 junction 恒置位，恢复文件夹身份（可进入/参与文件夹置顶）；遍历层防护不受影响（search/index 用原始 file_type，dir_sizes/walk_files 用 is_symlink 闸，复制引擎走 `is_reparse_dir`——全部继续跳过联接目标防环）。配 mklink 真机测试 `junction_lists_as_directory`。
- **restore_trash 单条**（`commands/jobs_cmds.rs partition_matches`）：同原路径多条回收站记录只还原一条——全部还原时第二条必撞第一条刚落位的路径失败却整批报错。测试 `trash_match_normalizes_and_picks_single_duplicate`。

## 2.9 基础功能二轮审查修复批（2026-11-28）

**上轮修复回归（3 P1）**：
- **Tab 跳转竞态**（动态实测发现）：F2 改名 Tab = 提交并跳下一个继续改名——
  commitRename 的 setEditing(null) 移到 await 之后后与 Tab 分支的
  setEditing(next) 形成先后倒置（提交完成把目标编辑态关掉，实测 editing:false
  + 仅选中）。修复 = commitRename 返回 boolean（失败保编辑 false），Tab 分支
  提交成功后再切编辑。
- **过滤态补页污染**：ensureAllLoaded/ensureRangeLoaded 的 listDir 漏传
  nameFilter——Ctrl+Shift+F 过滤 >500 项目录中 Ctrl+A/范围选会把未过滤页写进视图
  （第 500 行后混入非命中条目、Delete 作用域失真）。已补齐同一过滤词。
- **新建登记泄漏**：newlyCreated 三处泄漏（Enter 快速提交先于 createDir 返回
  复活登记 / 鼠标侧键导航直接收框不走 commitRename / createDir 失败不清取消
  登记）会让「日后对该目录 F2+Esc」误触发**永久删除**。收敛 =
  committedNews 提交戳（add 前复核防复活）+ 换目录硬切换
  purgeNewRegistrations 全清（「新建未提交」只在本目录编辑期间有效）+
  createDir 失败清双集合 + 容量保险丝。

**遗留线索定性落地（3 P1）**：
- **OLE 拖放落点恒 move**（功能性错误）：落点角标承诺「释放复制到此处」实际
  执行移动、Explorer 跨盘拖入被移走源文件。修复 = dropMode（oleDispatch）：
  暂存区拖出维持 stagingMode 切换钮语义；其余 Ctrl 按住 = 复制（键值捕获层
  同步），否则同盘 move / 跨盘 copy（OS 默认拖放语义复刻）。落点事件不带
  键盘态 → initOleDnd 挂 keydown/keyup 捕获监听（清理函数同卸）。
- **取消任务回执误报「完成」**：cancelled + failed=[] 此前落进成功分支播
  「复制/移动/删除完成」（运行中点取消 / 排队取消 / native 用户取消三条
  路径全中），完成回执的「撤销」钮还会按全量 paths 还原。修复 = job-done
  分支重排：cancelled 最优先判定。
- **junction 别名自粘贴崩溃**：dest_inside_source 纯词法前缀看不见联接别名
  （mklink /J 指向源子目录后复制源 → link，copy_dir 每层先建落点再枚举源
  = 递归自吞直到任务线程栈溢出 abort，catch_unwind 接不住）。修复 =
  copy/move 入队前 real_path_inside_dest：canonicalize 解析真实位置后比
  前缀，命中报「目标经目录联接指向了源内部，已拒绝」。

**新代码自查（1 P1 + 6 P2）**：
- **drive_watch 窗口类型修正**：message-only 窗（HWND_MESSAGE）被系统排除
  在广播投递之外收不到 WM_DEVICECHANGE（Raymond Chen 文档化行为）——上轮
  写的盘符拔插感知整条链路静默失效。改普通隐藏顶层窗（WS_POPUP 不带
  WS_VISIBLE，从不 show 故不可见不抢焦点）。
- pendingFocus 双修：Esc 清选后补页到达「复活」选择（effect 里 selected
  ≠1 项时放弃）；Ctrl+A 全选被补焦点单选覆盖（selectAll 成功后
  setPendingFocus(null)）。
- selectAll 竞态误报：ensureRangeLoaded 返回带原因（superseded/failed/cap）
  ——换目录静默放弃（此前写旧目录路径进新目录 = 幽灵选中 + 误报「超 10 万
  项」）、CAP 才提示。
- 预览 Delete 补 !e.repeat（长按键盘重复每秒 ~30 次掏空队列，仅首项真删）。
- 标签指针拖拽补 setPointerCapture（窗口外松手 pointerup 丢失导致会话残留
  复活拖动）+ pointercancel 清理。
- 跨窗格拖拽高亮 .np-tabbar-cross 死渲染：tabDrag 是源窗格本地 state，目标
  窗格实例恒 null——提升 ui.tabDragCross（源 onMove 写、目标标签条读）。
- 剪切取消丢剪贴板：transfer 返回 boolean（冲突框取消/落点拒绝 = false），
  doPaste 仅在 true 时 clear cut 缓存——取消粘贴不再丢剪切内容。

**体验小修**：OLE 拖「文件」到标签条不再建坏标签（statPaths 判 isDir：文件
= 放入该标签当前目录，文件夹 = 新标签打开）；此电脑页 armRowDrag 哨兵守卫
（盘符/回收站行不可发起拖出）；任务面板 max-height min(46vh,420px) 内滚
（此前无限生长越出窗口）；设置「默认视图」补 grid 档；类型排序文件夹恒按
「文件夹」分组（ext_of 曾把「2.收子公司附件」点后段当扩展名散开组内，文件
侧「报告.初稿」按 .初稿 分组与 Explorer 一致不动）；unc_share_root 对
\?\C:\ 长路径形态不再拆出假 server/share。

**i18n**：undo.ts 全量 t() 化（回执/失败文案/labelOf 描述）+ oleDispatch
暂存 toast，EN 词条 13 条补录。

**定性记录（不修/后续议）**：nativeFileOps 暂停钮假（前端无 native 感知）、
冲突框对目录冲突「覆盖」实为逐项合并、queued 事件与 register 竞态、
sessionConflictPolicy 会话内无重置入口、GlobalSearch 多选计数含隐藏项、
DragFileList 无边缘自动滚动、ETA 含暂停时长、rename 错误码 E_INVALID_NAME
统一映射（契约违背但零功能消费者）、move/rename 占用无归因（解锁对话框只
接 delete）、删除大树期间取消盲区、批量改名 O(n²)、walk_stats symlink 进
度失真、preview 系错误串、解压 10GiB 闸文案、深探测预算耗尽英文串、原生引
擎重放边缘、LRU 空页窗口、workspace Tab 字段零校验、删除撤销不回填选中。

**验证**：vitest 759 / cargo 445 / clippy -D warnings / tsc --strict /
npm build 全绿；CDP 动态回归（Tab 跳转完整闭环 / 哨兵守卫 / 过滤逐级退出 /
类型排序分组 / 大小写改名），verify-out/audit-80~89.png。

### 2.10 云同步根（OneDrive，2026-12-10 用户需求「xdir 还没有适配 onedrive，没看下 onedrive 的盘或者文件夹」）

**现状**：OneDrive 不是逻辑盘，`GetLogicalDriveStringsW` 天然不含——此前导航树与此电脑页均无入口，仅 getKnownFolder 对桌面重定向正确。

**后端**：`commands/drives.rs` 新命令 `get_cloud_roots` → `Vec<CloudRootInfo{ name, path }>`（serde camelCase，ipc.ts 手工镜像 + `api.getCloudRoots`）。来源链三级兜底：① `HKCU\Software\Microsoft\OneDrive\Accounts\<账号>\UserFolder`（现役客户端，Personal + 多 Business 并存，非账号键如 FileCoAuth 无 UserFolder 自然剔除，Personal 稳定排前）→ ② 旧版 `HKCU\...\CurrentVersion\SkyDrive\UserFolder` → ③ `FOLDERID_SkyDrive` 已知文件夹。收录门槛 = 目录真实存在（`Path::is_dir`）+ 路径小写去重 + 剪尾反斜杠；未装客户端 = 空清单常态。**显示名 = 同步根目录名（Explorer 侧边栏同款口径，真机定案：个人账号无 DisplayName、企业 DisplayName 只到公司名丢 "OneDrive" 品牌，目录名 "OneDrive - 公司名" 天然消歧多账号）**，目录段缺失才回落 DisplayName；`friendly_cloud_name` 纯函数配 cargo test。注册表读取微秒级，同步直返不入 spawn_blocking。

**前端两入口**：① 此电脑页——盘符行后追加云根行（`cloudEntries`），类型列「云同步」（EN "Cloud sync"，i18n 收录）、可用空间列恒「—」（OneDrive 配额 ≠ 宿主盘余量，`get_volume` 不下发不误显）、Lucide 兜底图标 Cloud（`--np-icon-drive` 蓝，无新 token；realIcons 开启时云根是真实路径走既有路径表现提，同步根带客户端定制图标自动现真身）；双击直导航（真实目录浏览/复制/删除全链路 std fs 可用），Delete/F2/右键删除等沿用此电脑页哨兵守卫（isThisPc 页内整页禁改）。② 导航树——盘符之后追加顶层节点（kind "cloud"，Cloud 图标同色族），真实路径非哨兵：展开/懒加载/树定位全走既有 list_dirs 链路，`stores/drives.ts` 增 `clouds` 字段与盘符同通道（清单重拉 + drives-changed 事件 + 失败回落空清单不拖垮盘符）。此电脑页云根并行拉取（loadGen 代数守卫 + 独立 catch），不挡盘符行 loaded 门闸。

**口径**：全盘搜索根列表（fixed_drive_roots）不并入云根（与网络盘同口径——按需同步的海量占位文件全扫无收益）；云根不放 TitleBar DriveLite / 面包屑盘符下拉（入口收敛两处）；文件夹体积计算（showFolderSize）在云根内浏览照常 best-effort（20 万文件上限护栏既有）。

**同步状态列（2026-12-10 用户追问「onedrive 的同步状态能实现吗」附 Explorer 状态列截图驱动；同日用户实测「文件夹状态没展示」「下载到本地的状态没展示」三轮补齐；同日四轮「再适配坚果云」）**：Rust `fs/entry.rs` 增 `CloudState`（cloudOnly/local，serde camelCase）+ `cloud_state_of(raw, is_dir)` 纯函数（配 cargo test，向量 = 真机采样）。**扫描器口径（同日实测修复）：`scan_dir` 弃 std read_dir 改 Win32 `FindFirstFileW` 直读 FindData——std `DirEntry::metadata` 会剥离 reparse/sparse/offline/pinned 等扩展属性位**（真机实绩：OneDrive 占位文件夹经其只剩 DIRECTORY 0x10、占位文件只剩 Archive|RecallOnDataAccess 0x400020，且 powershell.exe 内同 API P/Invoke 可见完整 0x410 = 驱动按进程呈现、机制未明但全天稳定）；FindData.dwFileAttributes 是完整原始位（与 Explorer/attrib 同源），枚举本身零额外系统调用（原 per-entry metadata 同样来自 FindData，无回退）。`FileAttrs.cloudState` 判别：文件 CloudOnly = RECALL_ON_DATA_ACCESS(0x400000)/RECALL_ON_OPEN(0x40000)/OFFLINE(0x1000) 任一置位（真机 0x401420 完整视图 / 0x400020 剥离视图）；文件 Local = 占位已水合（ReparsePoint 在、RECALL 全清，真机 0x421）。**文件夹 = 按 ReadOnly 位判别（三轮坚果云接入时发现 Archive 判别被坚果云云桥推翻：坚果云占位目录 = Directory|Archive 剥后 0x30 无 ReadOnly，Explorer/坚果云客户端同标云；OneDrive 已落地目录 = 0x31 ReadOnly|Directory|Archive，Explorer 标本地绿勾）**：目录带 ReadOnly = Local、无 = CloudOnly；带 RECALL 位目录按位优先 CloudOnly；普通 NTFS 目录默认无 ReadOnly，云根内得 CloudOnly、云根外不渲染状态列误判不出窗（junction 目录同理）。已知残差：坚果云「已全部下载」的目录与占位目录在本视图同形（同为 0x30），将显示仅联机——与坚果云云桥客户端自身的云图标视觉一致。三条生产路径全覆盖（entry.rs meta_to_file / listing.rs attrs_of / index meta file_entry_from_path，构造夹具补 None）。**文件「本地可用」分页补全（同日三轮：已水合文件在剥离视图与普通文件不可分，属性通道死路——handle 级 FileAttributeTagInfo/tag 同剥）**：新 `fs/cloud.rs` `enrich_file_cloud_states` 走 **shell 属性存储 `System.FilePlaceholderStatus`**（PSGetPropertyKeyFromName 求键 + SHCreateItemFromParsingName→IShellItem2::GetUInt32，Explorer 状态列同源，COM MTA 经 CoIncrementMTAUsage 进程级一次性）——真机定案值：**0x08 = 云占位（仅联机）、0x0E = 内容在盘（本地可用）、0x06 = 非占位（普通文件→状态清空）**（该属性对文件夹两态同为 0x0E 无判别力，文件夹保留 ReadOnly 启发式）；list_dir 在云根目录内（`drives::path_in_cloud_root` 前缀判定）对**分页切片**批量补全（每页 ≤500 次 COM 查询，spawn_blocking 内执行，单条失败保留启发式值），缓存存未补全条目 → 翻页/软刷新即重新补全，状态随水合自动跟进；`cloud_state_from_status` 纯函数配 cargo test。**坚果云接入（同日四轮，用户需求「再适配坚果云」附 Explorer 侧边栏坚果云节点截图）**：坚果云 7.x 云桥模式 = 同一 cldflt 驱动（占位文件 0x401420/占位目录形态与 OneDrive 同构，属性存储同源），状态列逻辑零改动天然兼容；接入点 = **同步根发现**：`drives.rs::nutstore_roots` 解析 `%APPDATA%\Nutstore\config\UsersMap.json`（`{"cachePath": "...", "users": {"账号": "ID"}}`，账号 ID 为 cachePath 下子目录名）→ 每账号一根 `cachePath\ID`，目录不存在不收；显示名固定「坚果云」（同步根目录名是账号 ID 无意义），多账号「坚果云 - 账号ID」；`nutstore_roots_from_json` 纯函数配 cargo test（真机形态/多账号/缺键/坏 JSON 四向量）；未装客户端 = 空清单常态。真机实绩：dev 实例导航坚果云根（C:\Users\PRIME\Nutstore\1）三个云占位文件夹全部「仅联机」与 Explorer 一致。**云根真身图标（同日五轮，用户需求「onedrive 和坚果云的图标要用真实的」附此电脑页黄色文件夹截图）**：同步根本身行/标签的真实图标原走通用目录提取（SHGFI_USEFILEATTRIBUTES 标准文件夹 = 黄色文件夹，云客户端定制呈现 shell 不给本进程）——`drives::cloud_client_exe` 按提供商定位已装客户端 exe（OneDrive = %LOCALAPPDATA%\Microsoft\OneDrive\OneDrive.exe → ProgramFiles → ProgramFiles(x86) 三代安装位置逐个探测，真机实绩本机在 ProgramFiles；坚果云 = %ProgramFiles%\Nutstore\bin-<版本>\NutstoreClient.exe 按**语义版本**取最新——字典序会把 7.10 排在 7.9 前实测踩坑，点分段数值比较配测试）→ SHGetFileInfo 提取 32×32 真身（OneDrive 蓝云/坚果云松果）；`icons::icon_key` 对**恰好为同步根本身**的目录（`cloud_root_exact`，子目录不算——云根内子文件夹仍是普通目录）返回提供商专属键 `c:<provider>`（同提供商共享一图，LRU 不混 "dir"），`file_icon_png` 云分支提取失败回落标准目录链路；realIcons 关闭时维持 Lucide Cloud 兜底（开关语义不变）。标签页/导航树/列表行走同一 requestIcons 通道全部自动受益。真机实绩：OneDrive 根 = 蓝云真身 2050B、坚果云根 = 松果真身 2430B（通用文件夹 970B）、两根子目录 = 970B 普通文件夹，PrintWindow 截屏逐项核对。**坚果云显示名修正（同日六轮，用户截图此电脑页坚果云行显示账号 ID「1」）**：坚果云来源的显示名为**权威名直用**（不走 friendly_cloud_name 的目录名优先——其同步根目录名是账号 ID 无意义；OneDrive 目录名优先定案不变），cloud_roots() 对 nutstore 来源直取 display。**文件夹实时两态（同日七轮，用户实测「状态没有实时同步」附 Explorer keepass 绿勾 vs x-dir 仅联机对比截图）**：属性存储对坚果云文件夹有判别力（真机 keepass 已全部下载 = 0x0F、cherry-studio/我的坚果云占位 = 0x0E）——enrich 从仅文件扩展到**全条目**（`enrich_file_cloud_states` → `enrich_cloud_states(provider, entries)`），文件夹判别按提供商分支：坚果云 0x0F→Local/0x0E→CloudOnly、OneDrive 文件夹两态同为 0x0E 无判别力维持 ReadOnly 启发式；files.rs 调用处改 `cloud_provider_of(&path)` 直取提供商（path_in_cloud_root 函数退役）。实时性 = 状态在每次 list_dir 分页时现查（无陈旧缓存），坚果云下载完成产生的文件系统事件经既有 watcher→bumpRefresh 链路自动翻面。**右键「离线保存/释放空间」（同日九轮，用户需求「右键文件进行离线保存或者释放空间」）**：cfapi `CfSetPinState`（windows crate CloudFilters 原生暴露，OneDrive/坚果云云桥等全部 Cloud Files 提供商通用）——`fs::cloud::set_pin_state(path, pinned, recurse)`：句柄以 FILE_READ_ATTRIBUTES 打开（不带 OPEN_REPARSE_POINT 的 cfapi 合同，纯元数据操作绝不触发水合），PINNED = 离线保存（客户端立即开始下载并常驻本地，真机坚果云占位文件实测 raw 0x401420→0x480020 PINNED 位即现）、UNPINNED = 释放空间（内容回收云端留占位，0x401420→0x500020 UNPINNED）；目录项递归整树（is_dir 经 path_to_entry 完整属性视角判定）。命令 `files::cloud_set_pin(paths, pinned)` 批量逐项执行失败回执（CloudPinOutcome{pinned, ok, failed[]}，spawn_blocking）。前端：右键菜单（rowMenuItems 正常分支）在云根目录内对属性存储有值的占位项出操作——**仅联机项出「离线保存」、本地项出「释放空间」**（混选两项都出各作用于匹配子集；属性存储无值的普通文件不出项）；`api.cloudSetPin` + 回执 toast（成功计数/失败首因）+ bumpRefresh 翻状态；i18n 四词条（Save offline / Free up space / 参数化回执两条）。设计取舍：下载中的过渡态仍显示仅联机（无进度动画档）；释放空间/离线保存的实际下载回收由云客户端异步完成，状态随下次刷新跟进。**离线保存后的状态翻面修正（同日十轮，用户实测「主动在 xdir 离线保存一个文件，但状态没有同步」附 x-dir 空白 vs Explorer 绿勾对比截图）**：PINNED 的文件水合完成后属性存储 = **0x0F**（PLACEHOLDER+IN_SYNC「固定且在盘」，真机 7a16d85b 实测；与未固定的已水合文件 0x0E 不同值）——文件映射 0x0E | 0x0F → 本地可用（原映射 0x0F 落空显示空白）。实时性链路已工作：离线保存后客户端下载完成产生写事件 → watcher→bumpRefresh→list_dir 现查属性存储即翻面（用户截图的空白是映射缺失而非刷新缺失）。**三态终态（同日十一轮，用户定案「反正要和 onedrive 一样保留这 3 种状态，不是我希望什么」——完全对齐 Explorer 状态分级）**：CloudState 增 `Pinned` 变体（serde camelCase IPC 双端同步）——文件映射 **0x0E→本地可用（Explorer 空心绿勾）、0x0F→始终保留/已固定（Explorer 实心绿底白勾，即用户在 x-dir 离线保存过的 PINNED 文件）**、0x08→仅联机；坚果云文件夹 0x0F→Pinned（真机 keepass 实心绿勾）、0x0E→CloudOnly；映射测试三态断言更新。前端状态列 pinned 分支 = Pin 图标（--np-success 绿）+「始终保留」（EN "Always keep on this device"，i18n 收录）。右键菜单语义对齐 Explorer：仅联机项「离线保存」、本地项「离线保存 + 释放空间」（本地可固定为始终保留）、**已固定项「释放空间」**（取消固定回收云端），targets 按 cloudState 精确过滤子集。**同步中瞬态（用户补充贴图蓝色循环箭头）如实说明技术边界**：蓝色循环箭头 = 云客户端正在上传/下载的瞬态，由客户端经私有 shell 通道实时注入 Explorer；第三方进程的全部静态属性通道（FindData 属性位/属性存储 FilePlaceholderStatus/SyncTransferStatus 的 UINT64 与字符串双形态）对「正在同步」与「已固定」返回完全同值（真机附件2-1 同步中 与 7a16d85b 已固定 信号逐字节一致），无可靠判别——瞬态期间 x-dir 显示目标态（如下载完成的固定态），传输结束后自动一致；实时箭头需订阅云客户端私有传输事件（无公开 API），不做假状态。**状态文字默认隐藏 + 设置开关（同日十二轮，用户需求「状态的中文语意默认不展示，可以在设置中打开显示」附状态列文字红框截图）**：新设置 `statusTextVisible`（默认 false）——状态列默认**仅图标**（蓝云/空心绿圈/绿底白勾徽章三态视觉已可区分），开启后图标旁附「仅联机/本地可用/始终保留」文字；开关 = 设置 → 浏览 → 「云状态显示文字」（SetRow Switch + settingsSearch 索引行，i18n 词条收录）；FileList 三分支文字按 `statusTextVisible` 门控渲染（图标恒显）。**状态列收窄 + 图标视觉统一（同日十三轮，用户需求「状态列收窄，图标大小统一」附图标大小不一截图）**：`COL_DEFAULTS.status` 88→**32（STATUS_W_ICON）**、CSS var 回退同步 32px，文字开启态双默认 **88（STATUS_W_TEXT）**——FileList `withStatusDefault` 动态切换（当前持久化值恰为另一态默认才切换，用户显式拖过的宽度优先不覆盖；colw useMemo 与 paneColsNow 两处共用）；三态图标视觉统一：Cloud 字形撑格率高于 CircleCheck 降到 **iconXs(12)** 档（对齐 iconSm(14) 的 CircleCheck 视觉高度）、np-pin-badge 徽章 16→**14px 圆**（勾线 iconXs）——三态视觉高度统一。**三态图标光学对齐（同日十四轮，用户再发状态列截图「图标大小不一致」驱动）**：十三轮只统一了名义 size、未统一**字形撑格率**（其「Cloud 撑格率高于 CircleCheck」的判断方向有误——lucide Cloud 含描边外沿宽 22/24 与 CircleCheck 外沿直径持平，但高仅 16/24=67%，降 iconXs 档反把云压成三态最小，截图像素实测三态视觉高 = 8 / 12.8 / 14 逻辑px）；本轮按「视觉高 = 外沿占比 × 名义 size」重算：Cloud **iconXs→iconLg(20)**（视觉 18.3×13.3，扁宽字形靠升档补高）、CircleCheck 维持 iconSm(14)（外沿 ⌀12.8）、np-pin-badge **14→13px 圆**（实心满格 ⌀13 与描边圈光学等径；勾线维持 iconXs）——三态视觉高收敛到 13.3 / 12.8 / 13（±0.5px）。零新增 token。**三态图标同框定案（同日十五轮，用户三案比选定案「方案一 · 同框拉伸」）**：十四轮光学补偿方向证伪——人对图标大小感知由**最大边/面积**主导（升档后云宽 18.3px vs 圈 ⌀12.8 差异反而更巨，用户复报「差异更明显了」并定调「换 3 套尺寸完全一致的图标」）；HTML 预览三候选（①同框拉伸 ②圆底家族〔蓝实心圆白云/空心绿圈/实心绿圆全 ⌀14〕③云朵剪影〔同一路径描边蓝云/绿云带勾/实心绿云〕）比选，用户选定①：走 ui-standards §4.5「换字形路线并逐个与用户确认」通道——**AppIcon.tsx 新收编 `StatusCloudIcon` / `StatusCircleCheckIcon` / `StatusPinCheckIcon` 三组件**（lucide 原字形 + viewBox 裁到含描边外沿：云 1,4,22×16 且 `preserveAspectRatio="none"` 拉满〔胖云近 OneDrive 云形，描边 1.55 视框单位；**同日微调：高降边长 -2 = 14×12 aspect 1.17 轻度拉伸——用户反馈 1:1 满框方胖云「有点奇怪，可以矮一点」，宽仍与圈径完全相等**〕、空心圈 1,1,22×22〔外沿 ⌀ = 边长整值〕、徽章勾 3,5,18×13 加粗 4 单位〔⌀14 内 ≈1.8px 白勾〕），三态外框**几何同框 = iconSm(14) 档（云 14×12、圈/徽章 ⌀14）**（徽章回 14px 圆 + `.np-pin-badge svg` 57% 规则），FileList 状态列三态切换消费、Check/CircleCheck 出 lucide import（Cloud 保留供云根行兜底）；iconRule 豁免以 AppIcon.tsx 为界合规，零新增 token、零新依赖。**云根层级语义（同日八轮，用户定案「onedrive 和坚果云都是类似磁盘的存在，进入后返回上一级直接到此电脑」）**：`panes.up` 对**恰好为云同步根本身**的路径（`cloudRootSelf`，useDrives.clouds 精确匹配小写折叠；云根内子目录不算）上一级 = 此电脑页（`::{ThisPC}`）而非物理父目录——与盘符根（C:\ 的上一级 = 此电脑）层级语义对齐；导航栏「返回上一级」钮与 nav-up 快捷键同走 `panes.up` 单点生效。面包屑维持物理路径分解口径（点首段此电脑图标即回此电脑页，PRIME 等物理段保留作为云根外访问通道）。panes.test 配行为锁定测试（OneDrive/坚果云根 → 此电脑、云根内子目录 → 物理父级）。**自选同步文件夹层级语义（同日十七轮，用户反馈「这种自选的同步文件夹要能够返回文件夹上一级」附 tc key 状态列已生效截图驱动）**：十六轮接入后自选根（E:\Tools\tc key）也在 useDrives.clouds 清单内，恰好命中 cloudRootSelf 精确匹配 →「返回上一级」被带到此电脑页、跳过了物理父目录 E:\Tools——但自选同步文件夹本质是磁盘上的普通目录（Explorer 语义即回 E:\Tools），不应套用「云根 = 类磁盘」定案。`CloudRootInfo` IPC 双端增 **`custom` 标记**（serde camelCase，Rust drives.rs + ipc.ts 镜像同步；内部来源元组同步扩四元 `(..., bool)`）——坚果云 OS 枚举补齐的自选根 true、OneDrive 根与坚果云云桥根恒 false；`panes.cloudRootSelf` 跳过 custom 根（返回 null → `panes.up` 走物理父目录 `parentPath`），「上一级 = 此电脑」类磁盘语义仅保留给云命名空间根；面包屑物理路径分解本就与之自洽（tc key 的上级段 = Tools 可点）。panes.test 补用例（custom 根 → 物理父级 E:\Tools；同路径非 custom 根 → 此电脑，标记决定行为）。**自选根显示收敛 + 云桥快捷方式应用内导航（同日十八轮，用户反馈「根目录不需要出现自选同步文件夹」「坚果云中的自选同步文件夹快捷方式点击之后要能进入对应的文件夹，而不是调用资源管理器来打开这个文件夹」附双红框截图〔左 = 云桥根内 tc key.lnk、右 = 此电脑页「坚果云 - tc key」行〕驱动）**：① 显示收敛——custom 根从两个展示位点过滤（FileList `cloudEntries` 此电脑页云同步根行、NavTree 顶层云根节点），`useDrives.clouds` 清单**保留** custom 成员（状态列 cloudDir 门控/Rust enrich 前缀门控的数据源不动，E:\Tools\tc key 状态列照常渲染；访问通道 = 物理路径 + 云桥根内快捷方式两条）；② `.lnk` 目录快捷方式应用内导航——坚果云云桥根内客户端为每个自选同步文件夹生成 `tc key.lnk`（目标 = 磁盘真实目录），双击/Enter/右键「打开」原走 openItem（ShellExecute → Explorer 打开目标目录）。新命令 `files::lnk_target(path) -> Option<String>`（spawn_blocking）：IShellLinkW + IPersistFile（COM，Explorer 同源解析；CLSID = `Win32::UI::Shell::ShellLink` 常量）GetPath 取目标串，**目录身份走 `path_to_entry` 完整属性视角**（目标带 reparse 位〔云桥自选根实测 0x80430〕时 std is_dir 恒 false；IShellLinkW 生成代码无 GetAttributes 方法）——仅目录且在盘返回 Some；非 .lnk/文件目标/死链/解析失败 = None 前端回落 openItem 旧行为。`openEntry` 接线：entry.name 后缀 .lnk（大小写折叠）→ api.lnkTarget → Some = navigate（路径栏/历史/树定位/返回上一级全链路既有；不记最近文件——导航语义非打开语义）else 回落默认程序。COM MTA 初始化从 enrich 抽出 `fs::cloud::com_mta()` 共用（进程级 CoIncrementMTAUsage 一次性）。cargo test 往返测试 `lnk_target_resolves_directory_and_rejects_file`（COM 自建目录/文件目标 .lnk 双向量 + 非 lnk + 不存在 lnk；目录目标路径含 reparse 形态由真机探针实测覆盖——真机 tc key.lnk 解析 = E:\Tools\tc key）。apiBinding 审计：api.lnkTarget 消费点 = FileList openEntry。**前端列组范式**：`ColGroup` 增 `"cloud"`（FileList 按当前路径 ∈ 云根前缀判定，useDrives.clouds 前缀匹配大小写折叠）——云根目录（含子目录）才渲染「状态」列（名称 | 状态 | 修改时间 | 类型 | 大小，Explorer 同位；状态列不参与排序仅可拖宽 `np-col-status` 默认 88px），普通目录零干扰；`ColWidths.status` 入列宽体系（每窗格持久化/clamp/sanitize 自动随 ColKey 生效）。单元格 = cloudOnly → Cloud 图标（--np-icon-drive 蓝）+「仅联机」、local → CircleCheck（--np-success 绿）+「本地可用」、null 留空（i18n 三词条收录，EN 用 Explorer 口径 Online-only/Locally available）。逐级隐藏档：状态列与 size 同档 <299px 隐藏（云根目录主角最后收，CSS `@container` 与 visibleColWidths 双源镜像）。栅格视图/搜索结果/回收站不显示状态列（列组各自独立）；云根外的 junction/符号链接文件在 Rust 层也会得 Local，但状态列只在云根目录内渲染，误判不出窗。**自选同步文件夹 OS 级同步根枚举（同日十六轮，用户反馈「我选择文件夹在坚果云同步，但是 xdir 没有展示同步状态」附 E:\Tools\tc key 绿勾对比截图驱动）**：坚果云 7.x **自选同步**每个同步单元（sandbox，可落任意本地路径如 E:\Tools\tc key）独立注册为 OS 级 cfapi 同步根（真机实测目录树 = ReparsePoint|Pinned 0x80430，Explorer 绿勾即此），但**不在 UsersMap.json 云桥根（cachePath\账号ID）前缀内**——云根前缀门控（前端 cloudDir 列组 + Rust cloud_provider_of enrich）双双不命中，状态列整列不渲染。客户端私有 SQLite（%APPDATA%\Nutstore\db1\nutstore.db 的 sndconfig<hex> 表 sandbox_name.localAbsPath）虽是登记源但不值得为其引 SQLite 依赖——改走 **OS 权威单源 `StorageProviderSyncRootManager::GetCurrentSyncRoots()`**（windows crate 加 Storage/Storage_Provider 两个 feature，**同 crate 加 feature 零新增依赖**；同步 API 无需异步；Explorer 同源）。Id 形态真机定案 = `<提供商标记>!<SID>!<账号>`（Nutstore-mirror-root!SID!… 云桥根 / Nutstore-tc key-1D96F98!SID!… 自选根〔标记带目录名〕/ OneDrive!SID!Personal|Business1|…）——`contains("nutstore")` 恰好全收坚果云、天然排除 OneDrive；路径经 IStorageFolder.Path 取目录在盘者收。**合并语义**：云桥模式 sandbox（我的坚果云等）也各自注册同步根但均嵌在云桥根内 → `merge_nutstore_sandbox_roots` 纯函数（配 cargo test）按前缀（小写折叠）丢弃已覆盖者，只保留云桥根覆盖不到的自选根；显示名「坚果云 - <目录名>」（同时是此电脑云根列表入口）。进程内 **10s TTL 缓存**（同步根注册只在客户端增删文件夹时变化，本清单挂在每分页 cloud_provider_of 门控上避免每页 COM 枚举往返）；枚举失败/环境不支持 = 空表回落 UsersMap 根（旧客户端/CI 常态）。实机校验测试 `sandbox_roots_covered_by_provider_gate`（--nocapture 打印全量同步根 Id/Path 供过滤器校准；CI/无 cfapi 客户端枚举空表自然跳过）断言每个枚举根命中 cloud_provider_of + get_cloud_roots。**顺手修复三个既滞留的测试代码缺陷**（cargo clippy --all-targets 首跑暴露）：fs/entry.rs `nut_raw_probe` 重复 `#[test]` 属性、`junction_lists_as_directory` 丢失 `#[test]`（2026-11-27 junction 回归测试此前根本没在跑，本轮救活）、fs/cloud.rs `mod tests` 定义在 set_pin_state 之前（items-after-test-module，整块迁至文件尾）。**占用锁定徽章（2026-12-11 十九轮，用户反馈「坚果云还有一个占用锁定的状态，文件或者文件夹被占用时有一个锁定图标」附 Explorer 绿勾旁黄锁截图驱动）**：坚果云注册 NutstoreExt1-5 五个 shell overlay 处理器，锁定图标由其客户端私有知识注入（十六轮同口径：不读客户端私有 SQLite），x-dir 以 **OS 通用信号复现同一语义 = DELETE 访问 + 全共享打开**（`fs::cloud::probe_occupied`，CreateFileW 微秒级、纯元数据操作绝不触发按需水合）——被 Excel/Word 等办公程序占用的文件以「拒绝写删共享」句柄持有（Word 同款锁法），申请 DELETE 访问即撞 ERROR_SHARING_VIOLATION(32)。真机实绩（同日 PowerShell P/Invoke 探针）：截图占用中的 xlsx（Excel 持有）GENERIC_READ+share=0 与 DELETE+share=RWD 均 ERR_32、绿勾 WINCMD.KEY 两探测均 OK、**Explorer 正在浏览的目录 DELETE 探测 OK = 自身句柄全共享不误报**、C:\Windows 控制组 ERR_5 拒绝访问 → 回落未知不渲染。**链路**：`FileAttrs.occupied: Option<bool>`（serde camelCase IPC 双端同步）——`enrich_occupied_locks` 在 list_dir 云根分页 enrich_cloud_states 之后批量探测，仅探属性存储有占位值的条目（锁定徽章只与云状态图标同框，与坚果云一致）；探测失败（拒绝访问/不存在/锁冲突邻近码 33）保守 None 不渲染；每次分页现查无缓存，占用释放随刷新翻面。前端状态列三态图标旁附加 `StatusLockIcon`（AppIcon.tsx 同框组件组第四员：lucide Lock 原字形 viewBox 裁到含描边外沿 20×22 铺满 iconSm 14 方框、描边 ≈1.4px 与圈环同级；`--np-icon-lock` 金色 = 坚果云锁原视觉，浅 `#d6a01a`/深 `#e5a922` 取 folder 金色系同源——**本轮新增 token 一枚**）；STATUS_W_ICON 32→**36**（云状态 + 锁双 iconSm 14 + gap 5 = 33px 容纳，index.css `.np-col-status` 回落宽同源同步改；文字态 88 不动，锁无文字档 = 状态列收窄定案的次级修饰语义）。**顺手修复同列钳制缺陷**：`clampColWidth` 自初始提交起对全列统一钳 ≥ `COL_MIN` 56，十三轮 32px（与本轮 36px）双默认宽在 settings 载入 sanitize 与拖拽钳制两链路被静默抬到 56——「状态列收窄」定案实际从未生效过；修复 = 状态列专属下限 `COL_MIN_STATUS = 24`（图标列无文本可读性问题）+ `withStatusDefault` 把历史自动值 32/56 视同未拖拽随轮迁移（columns.test 补「默认宽经 sanitize 存活」回归用例）。`occupancy_from_win32` 纯函数配测试 + 真句柄往返测试（文件/目录两形态：FILE_SHARE_READ 拒删句柄命中 32、释放翻回；目录句柄 FILE_FLAG_BACKUP_SEMANTICS 同口径）。同日排障铁律：PowerShell 5.1 读无 BOM UTF-8 脚本按 ANSI 解码，CJK 文件名字面量即 mojibake 产生 E_INVALIDARG/E_NOINTERFACE 假错误——路径含 CJK 的探测脚本必须经通配符/管道解析传路径，不在脚本内写字面量。**十九轮补遗（同日用户再发 Explorer 截图「wwc 文件夹 = 蓝循环箭头 + 金锁」）**：① 文件夹金锁 = 坚果云客户端同步中对该目录的瞬态占用，目录 DELETE 探测同口径覆盖（真机实绩：瞬态过后 wwc 探测 OK = 锁已释放；占用期间（如用户截图时刻）探测命中即随页渲染，刷新翻面）；② 蓝循环箭头「同步中」瞬态在**文件夹**的静态属性通道同样不可判别（真机探针复验：xlsx 被 Excel 占用、上传被阻塞期间，wwc 的 `FilePlaceholderStatus` = 0x0F 与完全同步的 key1/2/3 逐字节一致，DELETE 探测亦 OK）——十一轮边界当时只对文件定案，本轮在文件夹上复验成立，维持「瞬态期间显示目标态」口径不做假状态。

### 2.11 单击文件名进入重命名（2026-12-10 用户需求「先选中文件条目 然后单击文件名区域时，也能进入重命名状态，windows 也支持这种方式，但如果是鼠标按住，就不是进入重命名状态了」）

Explorer 同款第二改名手势，与 F2 / 右键「重命名」并列：**已选中的条目，裸左键按在名称文本上松开 = 进入行内编辑态**。全部守卫落在 FileList `armRowDrag`「待定单击」松开裁决链（选中/拖拽语义零改动）：

- **命中区 = 名称文本本身**：三视图共用 nameEl 挂标记类 `np-namearea`（详情视图位于 `.np-name` 单元格内层；cssClasses 白名单收录为 JS 查询钩子不参与样式）。置顶图钉与名称列空白区不在命中区——只有真按到名称上才改名。
- **按住拖出不触发**：≥5px 位移已成 OLE 拖拽（started 分支），不进松开裁决——「鼠标按住就不进入重命名」由既有拖拽阈值天然满足；按住未松期间编辑态不启动，原地松开（单击语义）才进。
- **双击打开不受扰（e.detail 双向守卫）**：① 未选中项快速双击名区 = 第二下 mousedown `detail ≥ 2`，跳过改名交回 dblclick 打开——双击节奏语义归浏览器系统双击阈值判定，不自造计时器；② 已选中项单击名区进入编辑态后输入框替换名称渲染，双击事件落到行的公共祖先——三视图 `onDoubleClick` 增 `editingThis` 守卫不开项（否则改名起手后误打开）。
- **多选收敛语义不变**：待定单击松开本就收敛为单选，改名作用于该条目；Ctrl/Shift 按下的名称区点击仍是改选不改名；此电脑/回收站哨兵页沿用 armRowDrag 哨兵守卫不触发（盘符/回收站记录不可改名）。
- **commitRename 编辑态归属守卫**：失焦提交是异步的（A 名区改名中点已选 B 名区 → blur 提交 A 与 mouseup `setEditing(B)` 竞态），两处 `setEditing(null)` 前核对 `editing === entry.path` 才收框，防把 B 的新编辑框竞态关掉。

**二轮修订（同日用户实测反馈「当前的效果和双击有重叠，双击文件夹会失败」——已选中文件夹双击名称时，第一下松开立即进编辑态，双击永远抢不到开项）**：改 **Win32 ListView 同款延迟裁决**——名称区松开不立即进编辑态，起 `RENAME_DELAY_MS`（模块常量 500ms，Windows GetDoubleClickTime 出厂默认）计时器，**双击窗内无后续按下才进编辑态**；窗内任何后续按下（双击第二下 mousedown / 改点他行 / 空白框选起手）与 dblclick 一律取消计时器，**双击永远优先开项**。`e.detail > 1`（双击第二下松开）仍直接不起计时器；两次点击落在不同节点时浏览器会重置 detail 计数，dblclick 兜底取消防漏。生命周期清理：换目录/卸载丢弃未决计时器（编辑目标失效）；编辑态被 F2/右键/新建文件夹接管时同样撤销未决计时器。手感与 Explorer 一致：单击选中 → 点名称 → 约 500ms 静置后进改名；双击任何位置（含名称）都正常开项。

**三轮修订（同日用户口径「单击文件重命名的前提是需要先选中这个文件，再单击」）**：修复根因——`pendingClick` 原实现读的是 `clickSelect` **之后**的选中态（`armRowDrag` 在 rowMouseDown 的改选分支后调用），未选项的**首击**也被判成「待定单击」，松开 500ms 后误进改名（二轮延迟裁决的「按下/dblclick 取消」恰好顺带掩盖了双击场景，单击场景仍误触发）。修正 = `rowMouseDown` 在改选**前**捕获按下前选中态 `inSel` 传入 `armRowDrag(e, entry, wasSelected)`，`pendingClick = 裸按 && wasSelected`——改名只对**按下前已选中**的条目生效，未选项的首击只选中不改名；首击选中后间隔超过双击时间的第二击（此时条目已选中）照常改名，「点选 → 再点名称」两步手势保留。双击/拖拽/多选收敛语义均不变。

### 2.12 剪切行变淡（2026-12-10 用户需求「剪切的时候增加一个图标变淡的效果」）

Explorer 同款剪切半透明语义：**剪贴板处于 cut 模式时，命中路径的条目行挂 `is-cut` 状态类（`is-sel`/`is-drop` 同款行级状态类三视图统一）**，行身份内容降透明度 `var(--np-cut-dim)`（新 token，:root 单值 0.5，浅/深主题同值不分支）。

- **降淡范围 = 行身份内容**：真实图标槽（`.np-icon-slot`）/ Lucide 裸 svg / 名称（详情视图 `.np-name` 单元格、网格与图标视图裸名称 span）/ 缩略图盒（`.np-thumbbox`）/ 置顶图钉。**选中底色与右侧 muted 信息列（时间/类型/大小）不降**——选中态与列信息保持可读；剪切+选中叠加时底色全亮、内容半透，与 Explorer 一致。
- **实现**：FileList 订阅 `useClipboard.clip`，cut 模式下路径 Set 化（大剪切集 × 可见行避免逐行 O(n) includes），行渲染 `cutPaths?.has(entry.path)` 挂类；copy 模式不挂，粘贴成功/取消/清空剪贴板后随 store 更新自动复原。虚拟滚动照常（只有可见行渲染，铁律 2 不涉缓存）。
- **编辑态放行**：剪切行进入行内重命名时输入框不随行变淡（`.np-row.is-cut > .np-name:has(.np-rename)` 恢复 1，同既有放行裁剪口径）。
- **刷新取消剪切态（2026-12-10 用户需求「点击刷新/F5 后把剪切变淡的条目恢复正常颜色」）**：`onRefresh` 单漏斗（工具栏刷新钮 / F5 / 右键刷新同口径）先 `useClipboard.clearIfCut()`（新 store 方法：仅 cut 模式 `clear()`——连系统剪贴板一并清，否则 Ctrl+V 仍会暗移动、与已恢复常色的行自相矛盾；copy 剪贴板不淡显、不受扰）再 `bumpRefresh`；watcher 自动软刷新走 `bumpRefresh` 不经漏斗，不打断用户剪切。
- 回收站/此电脑哨兵页不受影响（cut 命中的是真实文件路径，哨兵行永不匹配）；搜索结果/其他窗格中同一文件路径同样命中变淡（路径全匹配语义，与剪贴板内容一致）。

### 2.13 shell overlay 角标「挨个问」（2026-12-11 用户需求「把挨个问这一条加上」+「云盘还有一个共享状态」；机制追问「为什么资源管理器能展示各类软件的完整状态，能不能自动同步到 xdir」）

**原理**：Explorer 的「万能状态显示」= shell 扩展宿主——每家同步盘/加密软件按协议向注册表 `Explorer\ShellIconOverlayIdentifiers`（HKLM+HKCU）注册 `IShellIconOverlayIdentifier` COM 处理器（键默认值 = CLSID），Explorer 对每个文件现场询问 IsMemberOf、认领者把 `GetOverlayInfo` 自报的角标画在图标左下角。状态不是 OS 统一掌握，是每家软件自己写处理器、宿主负责问与画。本条把 x-dir 变成同类宿主：**逐文件逐处理器询问，语义零适配**——坚果云同步/待同步/只读/仅联机角标、共享角标、加密软件的锁、SVN 角标等全部自动出现（前端只渲染处理器自报图标，不解析含义）。

**后端（`fs/overlay.rs`）**：注册表全量枚举（**HKLM+HKCU 合并按原始键名排序**——前导空格即 Explorer 槽位插队语义，OneDrive 用它抢前排；必须 RegOpen **子键**后读默认值，首版把查询打在父键上全 NULL 的实绩教训）→ CoCreateInstance（CLSCTX_INPROC_SERVER，**批内现建现用不缓存接口指针**——COM 包装非 Send，现建 µs 级换线程安全）→ GetOverlayInfo（ISIOI_ICONFILE|ICONINDEX）→ SHDefExtractIconW 32×32 → hicon_to_png（icons.rs pub(crate) 复用），角标图进程级缓存仅首次提取。**认领判定必须走裸 vtable 拿原始 HRESULT**：windows-core 的 Result 转换按符号位判成败，S_OK(0)/S_FALSE(1) 同为 `Ok(())`——安全包装区分不了认领/不认领（首轮实装把全系统处理器都误读为认领的根因），`(Interface::vtable(&ident).IsMemberOf)(as_raw, pc, attrib)` 后 `hr.0 == 0` 才算认领。**护栏（性能三铁律）**：单次 IsMemberOf 实测超 150ms 即拉黑（本进程不再问，remove 保槽位序）；处理器加载失败/图标提取失败静默跳过；COM MTA 共用 fs::cloud::com_mta。dwAttrib = std metadata 属性位（扩展位剥离不影响处理器判定，DIRECTORY 位是关键且保留）。**顺带突破系统 15 overlay 槽位限制**（真机 23 个处理器 Explorer 已挤掉 8 个）。命令 `get_overlay_handlers` / `get_overlay_badges`（commands/icons.rs，lib.rs 注册）。

**真机实绩（2026-12-11）**：23 个处理器全枚举（OneDrive×7 / Workspace×6 / AccExt×3 / 坚果云×5 / EnhancedStorageShell / Offline Files），角标图 17 个提取成功（坚果云五态 ico 命名即语义：NutstoreUpToDate/Syncing/Pending/Readonly/Online；Workspace×6 GetOverlayInfo E_FAIL = 残留注册，静默跳过符合设计）。**认领语义完全正确**：tc key 已同步目录 → NutstoreExt1（UpToDate 绿勾）、**wwc（内容上传被 Excel 占用阻塞）→ NutstoreExt3（Pending 待同步）——cfapi 静态通道判别不了的「待同步」瞬态，处理器自有知识免费给出（比十九轮占用探测信息更接近坚果云真态）**；对照组（非云根文件/目录）全部 None 无误报；单次询问 0-5ms。**通道覆盖面 = 凡注册了 overlay 处理器的软件自动认领**（加密软件/SVN/各家网盘普遍注册；本机未装加密软件，由链路通用性保证）。**坚果云共享态边界**：其五个处理器角标清单（UpToDate/Syncing/Pending/Readonly/Online）不含共享角标——坚果云的「共享」呈现不在 overlay 通道内，若 Explorer 状态列有其共享标识则走其私有列通道，待用户截图定位后再对症接入。

**状态列组合渲染（2026-12-11 二十轮，用户复报「还是不一致，我要和 windows 资源管理器一样的通道和展示方式」附双窗对比截图驱动：Explorer wwc = 绿勾+金锁，x-dir 状态列仅绿勾）**：全套探针实验定位 Explorer 状态列同源通道——①overlay 槽位排除：`IShellIconOverlay::GetOverlayIndex`（Explorer 自身解析通道，pidl 经 SHBindToParent 取子相对项）对 key1/2/3/wwc 返回全同（0/0，对照非云文件 -1）→ 状态列图标不来自 overlay 槽位；②GetDetailsOf 列文本无图标（windows-rs SHELLDETAILS 字段序/缺 iImage 与 Win32 ABI 不符，自铸 `#[repr(C, packed(1))]` 镜像 + 手工 STRRET 三变体解码）；③属性全量差集锁定 wwc 独有 `System.StorageProviderAggregatedCustomStates`（cfapi 自定义状态 blob，vt=0x1011 CAUB：占用项 436B vs 正常 241B，含提供商 fmtid + UTF-16 属性名，blob 直译提供商私有 schema 过深）；④同步根注册表 `CustomStateHandler` + `StorageProviderStatusUISourceFactory`（后者 = Win11 面包屑「同步已完成」通道，crate 有 WinRT 接口但为根级非按项）。**定案 = 状态列与角标同走处理器认领通道**：坚果云五态图标文件名自带语义（NutstoreUpToDate/Syncing/Pending/Readonly/Online.ico，GetOverlayInfo 路径可辨），`classify_state_role` 纯函数按图标资源名分类三角色——**Replace**（syncing/inprogress/uploading 等瞬态：顶替基础 cloudState 图标）/ **Append**（pending/lock/readonly 等修饰：与基础图标并排）/ **Skip**（uptodate/synced/online 等与 cloudState 重复：不渲染）；**无名图标（dll/exe 资源，如 OneDrive FileSyncShell64.dll）→ Skip 安全降级**（基础状态已覆盖常态防堆积；OneDrive 处理器本进程认领实测有效 OneDrive3）。`overlay_badges` 升级全认领（不再首认领短路，+~7 次快问/文件），`OverlayBadge.states` 下发非 Skip 分类（OverlayStateBadge{id, role} IPC 双端）。前端状态列组合：`[replace 图标或基础三态][append 图标们][占用锁定兜底]`——**states 非空时提供商徽章接管、round-19 占用锁定兜底退位**（states 空 = 无认领提供商才走十九轮探测锁）；replace 档无文字（同步瞬态 Explorer 同款仅图标）。RowFileIcon 角标照旧（首个认领）。真机复验：key1/2/3 → Skip → 纯绿勾、wwc → Pending Append → **绿勾+金锁 = Explorer 逐像素一致**（金锁即 NutstorePending.ico 实图比对）；OneDrive 根目录 → OneDrive3 认领有效。分类测试 + 探针更新。全绿：cargo test 531 / clippy / vitest 891 / npm build。零新增 token、零新增依赖。**角标槽位门控 + 图标裁边（同日二十一轮，用户复报「到底图标是加在文件图标上还是状态栏里，和资源管理器不一致」附双窗对比截图驱动）**：①**文件图标角标按槽位仿真门控**——Explorer 只给排序序前 15 个可加载处理器画文件图标角标（`slots_cached`：CoCreate 成功者依次占槽至 15；**加载失败者也占槽不出图**，真机 Workspace×6 GetOverlayInfo 全 E_FAIL 仍占 1-6 槽，把坚果云五处理器挤出 15 槽 = Explorer 文件图标无角标的实测根因）；`overlay` 字段改发首个「有槽位」认领（坚果云无槽位 → 文件图标无角标 = Explorer 一致，OneDrive 等有槽位照常），states **不受槽位门控**（金锁无槽位也在状态列呈现）。②**处理器图标裁透明边距**：`icons::hicon_to_png_trimmed`（alpha 包围盒裁剪变体，`hbitmap_to_rgba` 从 hbitmap_to_png 抽出复用）——提供商图标资源多为 32×32 带透明边距画布（金锁实形仅 ~60%），不裁则缩放后比同框满格图形小一圈；裁后金锁与绿勾等高。③**真实截图验收**（CDP 驱动 release 单体 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` 直跑，verify-out/_e2e_overlay_status*.mjs 导航 tc key + DOM 侦察 + 截图）：全部行 cornerBadges=0（角标消失 = Explorer 一致）、wwc 状态列 = pin-badge + 14×15 金锁 img 并排等高，与用户 Explorer 截图逐项一致（验收截图 verify-out/audit-21r-*.png 本地留存，verify-out 整目录 gitignore 不入库）。**「一劳永逸包」（同日，用户问「现在资源管理器都能显示的内容 x-dir 也能都显示了吗」「没有什么一劳永逸的办法吗」驱动；缺口清单 3→5→2a→4 顺序落地）**：①**dll 态提供商瞬态**——`classify_state_role` 资源式图标（dll/exe，OneDrive FileSyncShell64.dll 等）从 Skip 改 **Replace**（认领本身就是提供商报告的状态，提供商自有状态字形顶替基础图标 = Explorer 状态列对 dll 态提供商同款呈现；OneDrive 瞬态由此纳入通用通道，真机 OneDrive 根全行 dll 状态图标 [14×10] 渲染成功）；②**状态列通用化**——渲染条件从「云根目录」改为 **「云根 ∨ 本页存在处理器认领」**（`overlayHasClaims`：baseEntries 任一条目有 overlay/states；colGroup/表头/单元格三处同源），公司加密目录、SVN 工作副本等任意场景自动出现状态列，列随徽章数据异步出现；③**局域网共享角标（2a）**——`FileAttrs.shared`（`enrich_shared_marks`：shell 属性存储 `System.IsShared`，OS 标准属性零提供商依赖，仅目录查询；**不挑目录全分页调用**）+ `SharedBadge`（lucide Users，`np-ovbadge-sys`/`np-ovbadge-svg` 铺满既有角标框，处理器角标优先共享兜底，tooltip「已共享」i18n 收录）；④**面包屑同步状态芯片（4）**——`get_sync_root_status(path)` 命令：HKLM `SyncRootManager` 枚举（**UserSyncRoots 是「值」用 RegEnumValueW 且子键路径必须相对**——首版嵌套全路径打开全失败的实绩教训）→ `IStorageProviderStatusUISourceFactory`（LocalServer32 进程外按需拉起，Nutstore.COMLocalServer.exe）→ `GetStatusUISource(syncrootid)` → `GetStatusUI` → ProviderStateLabel（提供商本地化文案「同步已完成」）+ ProviderStateIcon（Uri）——`uri_to_data_url`（file:/// 直读转 data URL；**`rsplit('.').next_back()` = 首段非扩展名的坑实绩，改 `next()`**）；Pane 面包屑首位 `np-syncchip` 芯片（图标 + 文案，15s TTL 缓存含 None）；真机四根全通：tc key =「同步已完成」+ Synced.svg、OneDrive 个人 =「OneDrive」+ CloudIconSynced.svg、企业 =「脱机」+ Offline 徽章。**三场景 CDP 截图验收**（verify-out/_e2e_status_universal.mjs）：tc key（芯片 + 纯勾）、OneDrive（芯片 + dll 状态图标 + 槽位角标）、普通目录（无认领 → 无状态列零打扰）全部通过（audit-22r-*.png 本地留存）。**通用性边界（负面结论固化）**：Explorer 状态列的自定义状态渲染走提供商私有 COM 契约（CustomStateHandler 类无公开注册服务器、NutstoreShell.dll 不含公开读接口 IID，二进制扫描证据入库），公开生态（含 Directory Opus/TC 等一切第三方）均不可复刻——x-dir 的等价信息由认领通道覆盖；坚果云错误态/云端共享、SMB 之外的共享协议 = 同类私有边界。全绿：cargo test 534 / clippy / vitest 891 / npm build。零新增 token、零新增依赖。

**前端**：`stores/overlays.ts`（icons store 同款防抖管线：BATCH_MAX 48 / FLUSH 60ms / BADGES_MAX 600；null = 合法结果「无人认领」不设复活重试；`requestBadges` 滚动增量跳过已知路径、`revalidateBadges` 换目录数据到达时强制重问——角标随客户端变化的新鲜度时机、`ensureHandlers` 处理器角标图一次/会话）。FileList 两处接线（数据到达 prefetchIcons 内 revalidate + 可见窗口 effect 增量，均门控 `overlayBadges` 设置且跳过此电脑/回收站哨兵页）；RowFileIcon 基础图标先渲染、有角标才包 `np-icwrap`（虚拟行零额外 DOM），角标 `np-ovbadge` 绝对定位图标左下角（Explorer overlay 同位）、58% 随容器缩放（np-pin-badge 57% 同档比例）大图标档封顶 14px（index.css，新类二枚）。**设置「文件角标（同步/共享/加密）」**（`overlayBadges` 默认开，与 realIcons 同策略；SetRow Switch + settingsSearch 索引 + i18n EN 收录）。`overlay_badges_shape_matches_input` 配 cargo test（同序/None 语义）+ 真机探针 `overlay_handlers_probe_real_machine`（CI 空表自然跳过，--nocapture 打印清单/角标图/认领供校准）。无新增 token、无新增依赖。同日排障铁律三连：①注册表子键默认值必须先开子键再查（父键无默认值）；②S_OK/S_FALSE 判定禁止走 windows-core 安全包装（Result 按符号位判成败）；③rustdoc 注释行首 `+`/`-` 是列表标记，跨行括号句续行须换全角字符或并入上行（clippy doc lints 打回）。

**瞬态行轮询保鲜（2026-12-11 二十三轮，用户问「占用锁定可以在检测到文件关闭之后主动刷新消失吗」；同日用户实测「关闭文件之后金锁大概 5 秒才消失」当场收紧）**：关闭文件句柄**不产生任何目录事件**（watch 链路收不到，~$ 锁文件增删是 Office 特例），提供商上传完成（Pending 认领消失）更是零本地事件——Explorer 的新鲜度来自提供商进程主动 `SHChangeNotify`（私有内部通知），x-dir 等价通道 = **FileList 对可见瞬态行 800ms 稳态轮询双通道复探**：瞬态集 = 可见行中 `occupied === true`（占用锁定）∨ `states` 非空（提供商认领瞬态，Pending/Syncing 等；UpToDate 是 Skip 不入集），集合非空才起 interval、为空零开销、窗口隐藏跳过、换目录即弃补丁。占用通道走新命令 `probe_occupied`（`{path, isDir}[] → {path, occupied}[]`，复用 `fs::cloud::probe_occupied` 的 DELETE+全共享 CreateFileW 微秒级探测，spawn_blocking 与 list_dir enrich 同款）；认领通道走既有 `revalidateBadges` 强制重问（IsMemberOf 毫秒级，overlays store 自更新）。复探结果回写 `occPatch` 本地补丁表（**只留偏差**：探测值回落 attrs 原值即删键，无变化不 setState 不重渲染），渲染处 occupied 读补丁覆盖值——文件关闭后占用锁一拍内消失、坚果云 Pending 金锁随上传完成的重问消失，免手动刷新。**5s 体感两病根（实绩）**：①首版 effect 依赖 `transient` 对象身份（useMemo 产物），occPatch/角标每更新一次 interval 销毁重建、倒计时归零，关闭瞬间的连锁更新把 2s 拍距拉到 4s+——节拍必须只随「有无瞬态行」布尔启停，数据更新走 `transientRef`/`occPatchRef` 不触碰计时器；②setState updater 是渲染期才执行，回调内读不到最新补丁——补丁用 ref 同步结转 + 整值 setState。另:占用翻 false = 文件刚关，对释放路径**立即重问认领**（无需上传的 Pending 当拍撤锁）。残差 = 坚果云自身探测关闭+完成上传的时长（Explorer 对同一文件同款等待，不可压缩）。零新增 token、零新增依赖。

### 2.15 用户友好度审查批（2026-12-16，恢复标签/功能库全局键/覆盖安全网/逐项冲突/aria）

- **恢复已关闭标签（Ctrl+Shift+T，浏览器惯例）**：layout store 会话级关闭栈（模块级 LIFO，上限 50，`init` 新会话清空免测试残留）——关闭标签/关闭其他/关闭右侧/关闭窗格四处统一逆序入栈（栈顶 = 最近关闭）；唯一窗格唯一标签的「导航到此电脑」属导航语义不入栈。`reopenClosedTab()` 在当前活动窗格末尾新开并激活，栈空不动作。清单 id `tab-reopen`，keyboard.test 对齐用例含逐次恢复与栈空吞键断言。
- **功能库全局键（Ctrl+K）**：可搜索执行全部内置功能的功能库面板补全局主入口——锚位跟随鼠标（2026-12-16 同日用户需求：出现位置 = 最近光标处，与右键菜单同语义；`lib/cursor.ts` passive 追踪 mousemove/mousedown 只写模块级变量零重渲染成本，App 挂载 init；从未移动过〔纯键盘会话〕回落活动窗格导航栏下方；越界由 `clampPalettePos` 收口），选中上下文与右键菜单同源（快照 entries+selected 映射）；palette 在场时模态守卫拦截不重复呼出；`TOOL_KBD` 补 `palette: "Ctrl+K"`（拖入工具栏时 tooltip 带键位）。清单 id `palette-open`。
- **覆盖安全网（新设置 `overwriteToRecycleBin` 默认关）**：设置 → 文件操作「覆盖前旧文件移入回收站」——Overwrite 命中已有**文件**目标时先清只读位再 `trash::delete` 移入回收站再落新文件（覆盖不再不可逆，回收站页可找回）；目录目标不回收（copy_dir 合并语义，子项在递归中逐个走本判定）；回收站不可用静默回落直接覆盖；回收链路在 Rust `resolve_conflict`（`overwrite_trash` 参数经 enqueue → run_transfer/copy_or_move_path/copy_dir 全链贯穿，copy_items/move_items 命令双端同步）。开启时前端 transfer 改走内置引擎（原生 IFileOperation 覆盖语义由系统决定无法介入）。cargo test `overwrite_trash_removes_target_file_only`（文件目标移走/目录目标保留）。
- **冲突对话框逐项选择策略**：DialogSpec conflict items 升级 `{name, existingIsDir, existingSize}`（checkConflicts 回执直传）；每行 名称(13px)+体积/类型(11px)+行尾三分段 Seg（覆盖/跳过/保留两者，默认随统一策略 skip）——RadioGroup 统一策略保持一键整批（改动即重置逐项），存在逐项覆盖时 muted 提示计数、「本会话不再询问」Switch 置灰（无单一策略可记忆，忽略写入）；transfer 按有效策略分组入队（≤3 组，skip 组随组下发由 Rust 冲突判定跳过），每组独立任务卡/撤销入栈。
- **列表可访问性**：文件行三视图（details/grid/list）补 `role="option"` + `aria-selected` + aria-label（名称、类型、大小），容器 `role="listbox"` + `aria-multiselectable`；置顶图钉把手补 `role="button"` + aria-label。
- **任务面板「原位生长」重构（2026-12-16 用户三案比选定案 = 方案 A，需求「展开效果不太优雅 + UI 要有统一性」；三案对照预览 design/island-expand-proposals.html 留档，B 容器变换/C 下挂抽屉备档）**：旧行内兄弟节点侧挂（两张独立表面并排 + 撑动顶栏）整体退役——**岛本体自身 morph 成任务卡**（iOS 灵动岛同源：全程单表面无接缝）。①新 motion token 两枚 = `--np-dur-morph: 0.46s`（结构变形档，比 slow 更慢）+ `--np-ease-spring: cubic-bezier(0.34, 1.14, 0.24, 1)`（弹簧轻过冲，iOS 手感近似）；②岛展开卡面走统一浮层语言（`--np-radius-lg` 圆角 + `--np-surface` 面 + `--np-shadow`，居中对称生长溢出顶栏卡边界 = 浮层盖桌面语义，顶栏容器无裁剪），胶囊内容层 absolute 抽离下沉淡出、卡内容层 0.16s 延迟上浮入场（交叉无空白帧）；③尺寸动画 = IslandPill FLIP 双帧锁盒（auto↔固定值不可过渡：翻转 commit 同步锁旧盒 inline → setCardMounted 同步 flush 挂/卸卡 → 同帧解锁测新盒 → 旧盒 reflow → 过渡到新盒 → 520ms 交还自适应），展开宽 `min(336px, 40vw)`、多任务 joblist `max-height 42vh` 内滚；④`.np-island .np-joblist` 嵌套覆盖退役独立表面（透明/无边框/无投影/无 drop-panel-in，行入场 np-row-in 保留）；⑤岛本体 button → `div role=button`（JobRow 操作按钮嵌套 button 非法会被解析器拆散）+ Enter/Space 键处理；JobRow 暂停/取消钮 stopPropagation（冒泡会误触岛的点击=收起）；⑥动效双守卫扩展：nofx-anim 与 prefers-reduced-motion 下岛 morph `transition: none`（FLIP 仍工作 = 盒值瞬变直切）；⑦展笺（回执 hover sheet）与回执通道不受影响。设计预览 design/island-expand-proposals.html 经 in-app browser 实开截图验证三案动效。
- **欢迎引导点击即演示**：四亮点卡可点击（关闭欢迎窗后立即执行——横分裂/空格预览〔仅取真实文件，文件夹与盘符行不做演示对象〕/全盘搜索页/定制页；做不了回落人话 toast），`role="button"` + 键盘 Enter/Space 激活；底注改「点击任一亮点卡片立即体验…」。

### 2.16 剪贴板直投窗格与文件对比（2026-12-16）

- **剪贴板文件条目直投活动窗格（§3.7 P1「x-dir 联动差异项」）**：呼出目标 = 主窗且条目是文件/文件夹时，Enter 直接粘贴不再模拟 Ctrl+V（焦点恢复失败降级/输入框焦点误吞/60ms 时序三处脆弱面）——Rust `write_back` 经 `routes_to_pane_transfer` 纯函数判定（paste + files/dirs + paste_target 恰为主窗 hwnd，配 7 向量 test）后 emit `cliphist-paste-files {paths, cut}`，前端 App.tsx 监听 → `transfer(paths, 活动窗格当前目录, cut?"move":"copy")` 复用冲突流程/撤销栈/任务卡；系统剪贴板照常写入（跨应用粘贴语义不变）；伪页落点由 transfer 自带 toast 兜底。既有 `cliphist-paste-to-pane`（浮窗按钮显式路径）不受影响。
- **文件对比（§3.3 V3「窗格间文件对比」落地）**：功能库「整理」组新键 `compareFiles`（GitCompare 图标，cond = 恰好 2 文件）——同窗格选 2 文件直接对比；跨窗格 1+1（本窗格 1 文件 + 恰好一个其他窗格 1 文件，`crossPaneDiffPair` 判定、多窗格各选 1 个不猜对象返回 null）经可见性特例放行。查看器 = `FileDiffDialog`（DialogHost fileDiff 档，WIDE 680）：数据走 preview_read_text 通道（编码探测 + 2MB 截断，binary 拒显）；对齐序列 = `lib/fileDiff::buildDiffRows` 纯函数（jsdiff diffLines → same/mod/add/del 四态，相邻删增配对成 mod、余量补齐，行号各侧真实，配 7 用例 vitest）；渲染双栏虚拟化（TanStack Virtual 行高 20，铁律 1 口径），染色 = danger/success color-mix 派生（旧左红/新右绿/mod 双染 10%/14% 两档），头部 旧/新 标签 + 差异行数统计。**新依赖 jsdiff（npm diff 9.0.0，BSD-3-Clause，纯前端计算）**——opensource.md §3.1 台账已登记，THIRD-PARTY-NOTICES.txt 已重生成。
- **灵动岛「大胶囊」展开形态定案（2026-12-16 用户口述定案「不展开是小胶囊，展开是从两侧放大的大胶囊，拉宽宽度、稍微放大高度；长报错文本/具体进度/按钮确认文本都通过点击胶囊展开」；实机驱动真实任务逐形态截图验收）**：①形态 = **pill 圆角全程恒定的大胶囊**（撤上一版 radius-pane 矩形卡——形状不变、尺寸从两侧对称放大，宽 min(540px, 46vw)、高 24 → 内容自适应 ~45-85「稍微放大」）；②**统一展开通道**：任务详情（JobList 满宽，pill 弧内距 8×24）与**长回执**（`expandedReceiptOn` 本地态——长文本点击 = 展开切换、短文本点击 = 消去原语义；卡内全文可换行最多 6 行内滚 + 底部按钮行 = 确认 action/复制详情/收起；文本 white-space normal 恢复（岛胶囊 nowrap 继承链截断））；③展开期间回执续期（holdRef 纳入 expandedReceiptOn，展示中不因自动过期消失）；④hover 展笺保留（轻预览通道不变）。实机验证：zip 长任务（随机数据 858MB 不可压，Deflate 30s+ 窗口）job 态 528×71 两行 + 失败回执态 540×85 两行换行全文，截图 island-cap-*.png。
- **展开动效引擎 = rAF 物理弹簧（2026-12-17 方案 C；同日被方案①「原地生长」整体替换退役，机制留存备查——弹簧积分器 lib/spring.ts 已随无消费方删除）**：替换方案 A 的 FLIP 锁盒 + width/height 过渡——**卡顿根因 = 盒模型属性动画逐帧触发整条顶栏 flex 链重排**（「不自然」= bezier 中断重启 + 0.16s 内容延迟交叉的死时间感）。①**机制**：卡翻转时岛本体挂锚定类（展开 `is-expanded` = absolute+卡盒尺寸+卡面语言；收起途中 `is-collapsing` = 仅锚定，面/影靠 base transition 平滑回退胶囊语言、hover 重定向实底防穿透），弹簧把整盒从胶囊尺寸 `scale(sx,sy)` 长出/缩回——全程只写 transform/opacity（合成器动画零重排），CSS 宽高/内距/圆角过渡与 `np-island-card-in` 进场动画整体退役；双轴独立弹簧（横向 K110/C17 近临界 ζ≈0.81、纵向 K170/C19 回弹 ζ≈0.73 果冻感，参数锁定于 spring.test.ts），积分器纯函数 `lib/spring.ts`（半隐式欧拉 4 子步、dt 钳 1/30s，收敛/过冲有界/中断续速/大 dt 稳定四性配 vitest）；②**中断续速**：收起中再点展开只重瞄准不改 p/v（速度继承，与瞬置重跑轨迹不同有测试锁定）；收起途中卡保持挂载随盒缩小（内容读 `cardData` 快照——通道可能已切走，展开中回执被新回执顶替时快照跟随），**弹簧收敛才卸卡摘锚定**（行内 transform 留到卸卡 render 的 layout effect 清，防满宽闪帧；展开收敛行内样式清空交还类值，后续进度重渲染/任务增减自适应不受锁）；**收起全程盒内无胶囊内容**（同日用户实测「从展开回折叠中间有点突兀」二修：胶囊文字活在被缩放的盒里，显形窗口内先纵向压扁、落位瞬跳全尺寸 = 二段突兀——收起期行内 opacity 0 全隐、落位帧清行内交 `.np-island-pill` 的 0.15s opacity 过渡淡入（弹簧逐帧期行内 transition:none 压住 CSS 过渡，nofx-anim 守卫块断 transition 直切）；glasswin 强霜随 is-collapsing 延续到落位帧，backdrop-filter 二元切换从满尺寸卡起点挪到胶囊尺寸落位点）；③**守卫**：JS 侧 `fxMotionOk()`（fxAnim 总闸 + prefers-reduced-motion 同口径）false 时瞬置直切，CSS nofx-anim 断 transition 收尾（面/影颜色过渡直切）；④token 收支：`--np-dur-morph`/`--np-ease-spring` 随 FLIP 退役删除（时长由物理参数涌现，CSS 无对应 token），`--np-ease-std`/`--np-ease-out` 不变；`will-change: transform` 常驻岛本体。零新增依赖。
- **展开动效终案 = 方案①「原地生长」同肤连续体（2026-12-17 用户三案比选定案，需求「动效还是不够连贯，中间有一个空白」「展开态和折叠态不能用同一套样式吗」——方案 C 弹簧 transform 的结构性缺陷：缩放 morph 必须做内容交接，交接期就是空窗（截图实证），换肤（胶囊灰皮↔卡面浮层）与两轴缩放文字变形是根因；三案对照预览（①原地生长/②左缘锚定/③底部对折，全同肤、浅深双主题）经会话内可视化比选）**：**展开态与折叠态同一套样式**——岛本体恒为胶囊皮肤（surface-2 底 + pill 圆角 + `--np-shadow-float` 恒定阴影），无换肤层、无交叉淡化、无内容交接。①岛本体**恒绝对定位**（top:5 居中锚定于 tb-mid，撤 `.np-island-wrap` 的 relative 与 `:has` 静态化补丁）——顶栏 flex 链从此不参与岛相关的任何重排，宽度动画只重排岛自身小子树；②**胶囊行 = 卡第一行**（原 `.np-island-pill` 头行恒在场恒同款，永不淡出永不变形），任务体 `.np-island-body` 在头行下方以**网格行高 0fr↔1fr** 折页展开（内容自适应高度免测量，进度重渲染/任务增减随 1fr 自动跟随不锁），内容折页全程可见零空窗；③宽度两端不同源（折叠包内容/展开 540 档）走 **FLIP-lite**：起宽锁当前盒（中断续跑天然支持）、目标宽 `min(540px,46vw)` 同源计算、折叠宽 = 头行 offsetWidth + 内距（头行恒在场 = 测点稳定，方案 C 的测点毒化问题类整体消失），落位帧清行内宽交还类值；④内容挂载窗口 = `expandedCard ‖ holdBody`（点击当帧与 is-open 同批置位——网格行开始展开的同一 render 内容已在场；收起落位超时再卸，随 expandedCard 即卸 = 空壳折页教训）；⑤hover 染底改 `color-mix(in srgb, var(--np-fg) 5%, var(--np-surface-2))` 派生色（浅加深/深提亮自动适配），退役半透明 `--np-hover` 替换底（穿透病根）；⑥glasswin 强霜/卡面规则与 frostFamily 的 is-expanded 条目随换肤层退役（同肤实底无穿透面）；⑦守卫回归纯 CSS：nofx-anim 与 prefers-reduced-motion 断 transition 直切（fxMotionOk JS 闸随弹簧退役不再需要）；⑧token：`--np-dur-morph`/`--np-ease-spring` 复活（宽度过渡 + 网格折页）；⑨顺手修复：回执展开中通道被顶后 `expandedReceipt` 本地开关残留 true，下一次长回执点击误判为「收起」——收起落位时复位。零新增依赖、零新增 token（均为复活）。
- **展开形态定案 = 预览①样张 400 档 + JobList 满贴 + 单进度条（2026-12-17 用户五轮实机截图连续收敛）**：①宽度档位 540→**min(400px, 46vw)** 对齐用户核准的预览①样张比例——中间态「进度条弹性填满整行 + 百分比推到右上角」（98a93b2）与「头行进度条展开固定 200px」（950f12f，预览①中间决策）先后被用户否决退役；②**JobList 满贴修正（第四轮截图）**：CDP 实机几何比对确认截图即上轮核准落位，缺陷在展开卡内部——三套互不相干的缩进轴（头行簇 16 / 任务行图标 40 = `.np-island .np-joblist` 内距 24 叠岛内距 / 任务条 60 = 条嵌 `.np-job-main` 文字列内再缩）且任务条右缘与文字行右缘（取消钮）不共边，与核准「紧凑簇 + JobList 双行均满贴无空旷」后半句不符 = 拼贴感。修复：`.np-island .np-joblist` 水平内距 24→0（任务行内容盒与头行簇对齐同一左缘 = 岛内距 16 单内容盒）+ `.np-job-row` 改 grid 双行（icon｜文字行｜暂停｜取消 / 进度条 `grid-area: bar` 跨全行），文字行与进度条左右缘共边满贴，暂停/取消钮 gridArea 由 JobList 内联指定（条件缺席时防 grid 自动布位串列）；③**单进度条口径（第五轮用户反馈「为什么展开之后还有两个进度条」）**：展开档位头行迷你条退位——`.np-island.is-open` 下条 width 72→0、pill gap 6→0 随 morph 同源过渡（`:has(.np-island-bar)` 作用域限 job 通道，回执头行无条不受影响），头行只留 标签+计数，pct/状态文案回落任务行单源（`!expandedJob` 条件渲染）；展开当帧因通道 key 重挂（episode）头行以终态出生 = 全程仅任务行一根条，收起途中（is-closing 不重挂）条/隙 0→基态反向动画回接；**收起目标宽测量补偿**：折叠宽 = 头行包络 + 内距 + (72+6 − 条现值 − 隙现值)（任务通道，中断折返时条/隙在半途，剥现值补基态两态皆精确；回执通道头行无条按实包络）。CDP 实测：展开态全场唯一可见条 = 任务行 368 满贴、头行条 0/隙 0/文本「压缩」、收起落位行内目标 158 vs 实际 157.94 亚像素吻合无跳变、回执展开 400 gap 6 回归无损。零新增依赖、零新增 token。④**展开态居中锚定（第六轮用户反馈「展开态也要居中啊」+ 真机逐帧采样定位）**：两处定位缺陷——ⅰ展开重挂（episode key）会在展开节点上重播 `np-island-in` 进场动画，动画 transform 帧整体接管元素 transform：旧中心制（left:50% + translateX(-50%)）下 `-50%` 位移在动画期间消失 = 岛左缘钉在包含块中心、动画结束瞬跳回中（每次重挂可见闪跳）；修复 = 动画作用域 `:not(.is-open):not(.is-closing)`（只服务折叠胶囊重挂，帧值合成 `-50%` 同 np-sheet-in 口径；展开档位不播动画，morph 即入场）。ⅱ展开/收起档位（is-open/is-closing）居中改 **margin-auto 锚定**：`left/right 双零 + margin-inline auto + transform none`——盒在包含块内自居中，宽度过渡每帧由 margin-auto 对称重排（原地生长），动画或任意来源的 transform 接管不再影响位置；若动画仍在展开节点播放，帧值里的 `-50%` 位移会与 margin-auto 叠加成双重居中 = 盒再左移半宽（实测 cx = 中心 − w/2，即用户截图的偏左形态），故 ⅰ 的作用域排除是 ⅱ 的前置条件。折叠落位交还基规则（auto 宽 + translateX(-50%)），两态中心连续。CDP 实测：展开飞行逐帧 cx 恒等于视口中心（w 247→350→392→400）、收起飞行同、落位重挂瞬间无位移。⑤**展开卡无标题行（第七轮用户反馈「左上角不需要一个标题，只要下面的内容垂直居中」）**：任务卡展开期头行整行退场 `.np-island.is-open.is-live .np-island-pill { display:none }`（is-live 作用域 = 任务通道专属，回执展开卡头行承载摘要文本不是标题保留；flex gap 不计 display:none 项无幽灵缝）——卡片唯一内容 = 任务体，高度随内容收紧 67→46.7，上下内距对称 = 内容天然垂直居中（实测行中心 = 岛中心）；头行仍是折叠宽测点：收起当帧 is-open 摘除即回场（条 0→72、隙 0→6 反向动画回接）后再读 offsetWidth，测点不受 display:none 影响（实测落位 157.9 精确）。⑥**折叠胶囊文字垂直居中（2026-12-17 用户实拍「文本上下没有居中」）**：列向 flex 岛缺主轴居中——胶囊行（line box 14.1px）在内容区（min-height 24 − 上下 padding 3 = 18px）内顶对齐，内容中心 22.07 vs 岛中心 24 恒高约 2px（回执/任务/模式全通道同病灶）。修复 = `.np-island` 加 `justify-content: center`（一行主轴居中）：折叠态行盒落位正中（实测内容中心 24.07 vs 24）；展开态零影响——is-live 任务卡 body 1fr 吃满无自由空间、回执展开卡（头行+折页同现）同理、收起途中（body 0fr）行盒同样归中。CDP 实测前后几何对照。零新增依赖、零新增 token。⑦**居中基准回归空白区中心 + ⑧收起飞行头行居中（2026-12-17 用户红框截图「灵动岛应该在空白区域的中间位置」+ 反馈「从展开收回时胶囊内容会偏左，过一会儿又居中了」）**：⑦岛锚定由 fixed 视口中心改 absolute 锚 tb-mid——tb-mid 即 grid auto 1fr auto 的 1fr 中轨 = 按钮群之间全部空白区（2026-11-24 定案「岛保持在顶栏空白区域中间」），晨间同肤方案①以视口为参照测得「tb-mid 锚定让展开卡恒偏右 65px」系参照物选错（左右按钮群不对称、左群更宽时视口中心在空白区里恒偏左）；CDP 实测岛中心 705.2 = 空白区中心 705.2（delta 0.0，距视口中心 +65.2 即被误判段）；glasswin 下 fixed 含块被 backdrop-filter 劫持的分叉随之消失。随锚定回归，展开/收起档居中由 margin-auto 撤回 translateX(-50%)（中轨比卡片窄的窗口下 margin-auto 过约束左贴非对称溢出；其防线「防入场动画帧值接管」已由动画作用域根除）。⑧收起 morph 盒从 400 收到内容宽时头行 align-self:flex-start 左贴 = 内容相对最终中心左漂 (盒宽−内容宽)/2、最宽 137px、落位才回正（逐帧实测 poff 恒 16 而盒 400→158）；修复 = is-closing 期间头行 align-self:center（内容全程钉盒中心，逐帧 poff 140→80→33→18 与 (盒宽−内容)/2 逐点吻合），落位盒=内容+内距 center 与 flex-start 同点位无缝；仅作用域 is-closing（静止折叠盒=内容无差别；展开档回执头行左对齐为核准版式不动）。零新增依赖、零新增 token。⑨**收起途中任务体快速淡出（2026-12-17 用户二次反馈同症状，根因补全）**：⑧只解决了头行，而收起 morph 的 0.46s 里 body（JobList）折页 1fr→0fr 仍在途——任务行（长进度条 + 左锚文字行）随卡片右向裁切，残段在收窄卡片里读作「内容不居中」，折完才回正。修复 = is-closing 期间 .np-island-body-in 0.12s 快速淡出（opacity 0），折叠几何照旧、可见面只剩居中头行；展开档不淡出（内容即入场主角）；nofx-anim 由既有 transition:none 断开直切。零新增依赖、零新增 token。⑩**默认胶囊垂直居中（2026-12-18 用户截图「默认胶囊的位置上下没有居中」）**：top:5px 系 fixed 锚视口时代的遗留值，⑦锚定回归 tb-mid 只校准了水平轴未校准垂直轴——tb-mid 高 38px（顶栏 40 − 上下边框，dpr 取整 ±0.4px），折叠胶囊恒 24px（全通道折叠内容最高 22 = 文本行 14.1 / 回执动作钮 16 + 隙 6，min-height 24 兜底），top:5 = 上 5 / 下 9.4 恒偏上 2.2px（CDP 实测 midCenter 26 vs islandCenter 23.8）。修复 = top 改 `calc(50% - var(--np-ctl-h) / 2)`（半高补偿锚定）：折叠态任意 dpr 精确居中（实测上下各 7.2、岛中心 = 空白区中心 delta 0.0）；不引入 translateY，避开 np-island-in 帧值合成口径（动画 transform 整体接管，缺帧值即入场期间位移消失）与 open/closing 档 transform 作用域；top 值两态恒定，展开/收起盒从同一点位向下生长落回，morph 起止零跳变（展开卡锚点 5→7.2 仅下移 2.2px，下挂语义不变）。零新增依赖、零新增 token。
- **日历「显示已完成」开关（§3.8 P2 余项）**：右栏顺延钮与清单之间紧凑 Switch 行（当日存在已完成条目或处于隐藏态才出现）——关 = 格子药丸与右栏清单隐藏已完成条目，**原索引随 filter 保留**（改期/勾选 mutate 仍按原始下标）；偏好持久化 `settings.calShowDone` 默认显示；隐藏后清单空态显示「已完成条目已隐藏」。格子拖拽改期（2026-12-12 已落地，§4.11 落点清单）不在本批范围。



- **加载骨架屏（np-list-skel/np-skl-*，shimmer 单源 index.css）**：换目录/过滤/搜索在途的窗口期占位取代纯文本「正在加载…」——分支置于空态之前（顺带修复搜索在途被下方「没有匹配的结果」抢先的旧闪态），`!loaded && count === 0 && 非此电脑/回收站` 触发；首页到达即让位（软刷新不清 `loaded`，不闪骨架）。**固定条数纯静态占位 DOM**（SKEL_ROWS 14 / SKEL_CELLS 18，不落数据——性能铁律不破）；形态随视图三档（details 图标+名称+双元信息条 / list 三列名称条 / grid DENSITY.cellWGrid×rowHGrid 单元），槽位宽度类三档 + 偶数行收缩（纯 CSS，禁 JSX 裸值）。shimmer = 加载指示（§4.12 功能性指示口径，进度扫光同族），循环周期 1.4s 非过渡时长；`prefers-reduced-motion` 下静止呈现。
- **双击空白处返回上级（TC/OneCommander 惯例）**：np-rows 容器 `onDoubleClick` 收口——`closest(".np-row")` 行上双击 = 打开（行内处理器自理，这里天然只收空白）；守卫 = 此电脑/回收站（无上级语义）、搜索/过滤态（视图态导航丢上下文）、加载失败（空态逃生口承担）、`pendingNew`/`editing`（新建合成行与行内改名进行中不抢——框选起手让位改名的同口径）；动作走 `panes.up`（历史补种语义同 Backspace/Alt+↑）。

### 2.17 基础文件操作性能基准与删除提速（2026-12-17 用户反馈「删除文件速度很慢」；基准工具 `src-tauri/examples/fileops_bench.rs` 实测定案，复跑即复测）

- **基准结论（NVMe 单盘，「资源管理器等价」= IFileOperation 批量即 Explorer 内部引擎）**：**删除多选项是唯一真瓶颈**——逐项 `trash::delete` 118.6 项/秒 vs 批量 425.1 项/秒（每项一次 COM 实例化 + PerformOperations + 回收站 $I 日志登记，Explorer 引擎同款开销整批只摊一次）；大文件回收（2×2GiB）51ms、整文件夹（千文件）回收 176ms 本就瞬时；永久删除 `remove_dir_all` 184ms 反而**快于** IFileOperation 永久批 320ms（故不改）；复制大文件 1MiB 分块 3.8GB/s（≥8MiB 走分块是为字节级进度，`fs::copy` 5.3GB/s 无进度，不值得换）、8MiB 组与万级小树比 Explorer 引擎快 2-3 倍；同卷移动 rename 0.3ms。复制/移动/永久删除经基准定案**维持现状**。
- **回收站删除改分片批量（`jobs::run_delete` + `native_ops::delete_batch`）**：全部源排进**单次** `IFileOperation::PerformOperations`（`FOF_NO_UI | FOF_ALLOWUNDO`，与 trash 旗标同源）；按 `RECYCLE_BATCH_CHUNK=64` 分片调批量——整批一次 Perform 虽最快，但万项删除全程 0% 且不可取消（正是任务卡「准备中…」僵住的体感根因），64 项/片 ≈150ms 一片，进度条与取消旗标保持实时响应。**FOF_NO_UI 下个别项失败 Perform 照样 S_OK：残留校验（逐项 `path_exists`）是批量内失败判定的唯一来源**；残留项与批量发起失败回退逐项 `trash::delete`——占用/权限/树内深探测的精确归因只在逐项路径有，失败转义不丢；已消失源预过滤直接计完成，不毒化整片。实测 118.6 → **365.8 项/秒（3.1 倍）**，距引擎上限 14% = 实时进度+可取消的代价，千项删除 8.4s → 2.7s。
- **删除进度「准备中…」僵住修复**：批量片与永久删除路径均在开删**前**预发 `current_path` 进度——此前进度要等项完成才发，单个大文件夹删除的数秒内任务卡一直停在「准备中…」（用户截图复现的形态）。
- **测试**：`native_ops::delete_batch_tests` 四用例（永久删文件+目录树 / 回收站源消失 / 空源 Done / 源不可解析 Err 回退）；全量 cargo 588 + vitest 947 全绿，无新 token/依赖、IPC 签名不变。

### 2.18 双击打不开竞速修复（2026-12-17 用户反馈「刚打开最后一个文件夹有概率双击打不开、无反应」）

- **根因 = 单击改名延迟（固定 500ms）与系统双击时窗的竞速**：单击改名仲裁（§2.11 二轮定案「双击永远优先」）依赖「第二下 mousedown 先于改名计时器取消」，但延迟是**写死 500ms 常量**——①系统双击速度可调（GetDoubleClickTime 200–900ms），用户节奏落在 500ms 外仍在系统窗内：浏览器照样派发 dblclick，但改名计时器已到点进编辑态，第二下落进改名输入框被 `.np-rename` 守卫吞掉（net = 什么都看不见）；②刚启动 WebView2 卡顿延迟第二下 mousedown 的 JS 派发：物理上快于 500ms 的双击，JS 时间线上计时器回调排在前面——「刚打开 + 有概率」的来源。计数器/e.detail 均正常，唯一静默吞点路径即此。
- **双层修复**：①改名延迟改用 `GetDoubleClickTime`（新命令 `system_info::double_click_time`，ipc.ts `doubleClickTime` 双端同步；控制面板可调值与浏览器 dblclick 判定同源，正常节奏下计时器永远排在第二下 mousedown 之后，IPC 抵达前 500 兜底）；②新 `lib/dblclick.ts::shouldOpenOnDblClick` 纯判定 + FileList 三视图双击处理器收敛为共享 `rowDblClick`——编辑态若是被双击行「自动改名」且在宽限窗（系统时窗 +300ms）内 = 本双击手势自己催生的编辑态（迟到派发），撤销编辑照常开项；手动改名（F2/右键/新建）不带 `autoEdit` 标记，输入框内双击选词语义不变。
- **测试**：`lib/dblclick.test.ts` 8 用例（普通开项/输入框选词不开/自动改名窗内开/过期不开/宽限窗边界/他行编辑照常开/自动标记异行不开/系统时窗采纳与兜底）+ Rust `double_click_time_positive`；cargo 589 + vitest 955 全绿。新命令 IPC 签名双端同步（§3），无新 token/依赖/文案。

### 2.19 此电脑页快速访问映射（2026-12-18 用户需求「把电脑资源管理的中的快速访问项目也映射到我的电脑中，方便打开桌面、下载等」）

- **数据源 = 资源管理器「快速访问」同源枚举**：Rust 新命令 `get_quick_access`（`commands/drives.rs`，`Vec<QuickAccessInfo{ name, path, kind }>`，ipc.ts `api.getQuickAccess` 手工镜像）——shell 命名空间 `shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}` 经 SHCreateItemFromParsingName + BindToHandler(BHID_EnumItems) 枚举（**固定 + 常用两组，枚举序即 Explorer 侧栏序，不重排**）；仅收文件夹条目（`GetAttributes(SFGAO_FOLDER)` 过滤「最近使用的文件」.lnk）**→ 仅已知文件夹（同日二轮定案「只映射系统文件夹就行」：known_kind_of 未命中的自定固定/常用文件夹整条剔除，`kind` 改必有 `String`）**，`SIGDN_FILESYSPATH` 取真实路径 + `SIGDN_NORMALDISPLAY` 取本机 UI 语言显示名（Explorer 侧栏同款文案）。线程 COM best-effort 自初始化（`CoGuard` 复用 native_ops，已按其他套间初始化时照常枚举）；路径小写去重（防固定与常用同现）、`is_dir` 剔除失效目标（固定后目录被删/盘被拔）；Win7/8 无此命名空间或任一环节失败 = 空清单，不拖垮此电脑页。零新增依赖（windows crate 既有 feature 全覆盖）。
- **kind = 已知文件夹身份单源**：与 `get_known_folder` 同清单六件（desktop/downloads/documents/pictures/music/videos），路径小写折叠 + 分隔符归一 + 剪尾分隔符比对（`known_kind_of` 纯函数配 cargo test）；类型列恒「系统文件夹」（复用既有词条，零新增 i18n），Lucide 兜底图标语义映射（桌面 Monitor/下载 Download/文档 FileText/图片 Image/音乐 Music/视频 Video，未知 kind 兜底 Folder），真图标开启时照常走路径表现提。
- **此电脑页行序 = 回收站 → 快速访问 → 盘符 → 云同步**（Explorer「此电脑」文件夹组首位语义，桌面/下载等高频入口置顶）；行 = 真实目录 FileEntry（`data-path` 全路径），双击导航/新标签/收藏/复制路径全链路走通用目录行通道；删除/剪切/重命名/置顶等危险项由 `isThisPc` 行既有整条隐藏守卫天然覆盖；总大小/可用空间列显「—」（配额语义 ≠ 本地卷余量，同云同步根行口径）。并行拉取（失败空清单不拖 loaded 门闸）+ `prefetchIcons` 预提，排序点击不重排（此电脑页排序禁用既有口径）。
- **顺手修复存量阻塞缺陷（442d647 引入）**：`fs/textops.rs::sync_progress` 钳制公式 `total_bytes − total/100 − 1` 在空包（`total_bytes == 0`，全空文件 zip）下 u64 下溢——debug panic（cargo test `zip_parallel_*` 4 用例全红）/release 回绕，扣减量改 `min(total)` 防护；cargo test 595 全绿。

## 3. 右键菜单与定制

### 3.1 右键菜单（数据驱动）

**组件与模块**：`lib/menuCommands.ts`（内置功能注册表 + entryVisible 条件纯函数 + 默认布局构建器，配单测）+ `components/MenuEditor.tsx` + FileList `builtinMenuItem` 执行器。**菜单脸 = 玻璃拟态**（2026-11-12 用户定稿 = 方案 C「霜」design/menu-proposal-c-frost.html：`--np-glass` 半透明底 + backdrop blur 22px + 内高光描边 + accent 左指示条悬停 + 危险项红染，作用域 `.np-ctx`/`.np-ctx-pop`，@supports 回退实底卡；规范条款见 ui-standards §4.1 玻璃 token 组）。

- **落点钳制 = 渲染后实测 + 超高限高滚动**（2026-12-04 用户实拍反馈「右键菜单过长时菜单选项顶部看不到」定案）：旧实现按 `items.length × 行高` 启发式估高落点，长定制菜单（几十项 + 分隔线）估高超视口时 y 被钳成负数、菜单头部整段飞出窗顶——现首帧按锚点原样落位供量测，useLayoutEffect 绘制前实测宽高经 `lib/contextMenu.clampMenuPos` 回钳（四周保底 `DENSITY.menuEdge` 边距，纯函数配 vitest）；超高菜单按视口高 − 2×edge 限高、`overflow-y` 收在玻璃卡（`.bp6-menu`）本体（圆角/投影不破；子菜单 np-ctx-pop 已 portal，不受滚动区夹裁）；`DENSITY.menuClampW`/`menuRowH` 估算常量随之退役删除。

- 菜单布局 = `settings.menuEntries`（有序 MenuEntry：builtin/sep × area 启用时机三档（两处出现/仅选中右键/仅空白处右键）× cond（对象/数量/扩展名）；条目行恒展示四个条件摘要 chip）。
- 条件编辑器 = 锚定条目的 PopoverNext 浮层（不推移布局）+ np-seg 分段快选行 + `condSentence` 人话实时预览（配单测）；功能库**仅拖拽添加**（点击不入场）。
- **80 个内置功能**入功能库（含 PDF 家族见 §6、办公批处理见 §7、图片五件套见 §8、功能库入口 `builtin:palette` 2026-11-12 入库「工具」组；2026-12-08 增 `pinFile` 置顶〔标记与系统〕与 `zoomPane` 临时放大窗格〔窗格，仅工具栏〕）；FileList 只按规范渲染，**禁止往 rowMenuItems 硬编码新菜单项**——新功能 = 注册表加一行 + 执行器加一个 case。
- **「工具」组七键**：计算校验值（MD5/SHA-1/SHA-256/SHA-512，行级点亮 + GNU SUMS 无 BOM 保存）/ 校验核对（.md5/.sha256[sums] 逐项比对 ✓✗缺失报告）/ 修改时间与属性（时间四态 + 只读/隐藏位三态）/ 创建链接（硬链接/符号链接旁写）/ 文件分割（.partNNN + .crc SHA-256 清单）/ 文件合并（分组建序 + 验签重组）/ 功能库入口（快捷命令面板唤起）。
- **复制路径 ▸ 变体**（正斜杠/带引号/\\?\ 扩展长/相对/所在文件夹，path.ts 纯函数）+ 复制名称（无扩展名）；行尾转换 ▸（字节级 CRLF/LF 互转不改编码，旁写 _crlf/_lf）。
- **导出文件清单** = 参数面板 ExportListingDialog（穿透子文件夹 / 导出内容三档 / 格式四档 XLSX 默认 / 文件名内联校验，参数随 dialogPrefs 记忆）；列集十列（CSV/MD 同列集，txt = 完整路径）；免保存框直写当前文件夹（默认名 = 文件夹名-文件清单，重名 (2) 递增）；Rust `fs/listing.rs` 单源（行上限 20 万中止）+ `lib/listing.ts` 配 vitest。
- **新建子菜单**：文件夹/文本/Word/Excel/**CSV**/PowerPoint/Markdown/**RTF**/**Python**（2026-11-12 用户选型扩充 CSV/RTF/Python 三项；纯文本系 0 字节与资源管理器 NullFile 同轨，docx/xlsx/pptx 由 Rust `create_file` 落盘最小合法 OOXML 模板、rtf 带规范头 `{\rtf1\ansi}`——方案 A，Office/WPS 干净打开不报修复）；**新建文件夹 = Explorer 式**：不走弹窗——直接落盘「新建文件夹」（重名 (2) 递增，搜索/过滤态由 Rust 同名报错兜底）并立即行内重命名（pendingRevealRef 滚动定位），工具栏钮/右键菜单/Ctrl+Shift+N/「新建」子菜单四入口同口径。
- **基础固定功能**：open/cut/copy/paste/rename/delete/properties 七项常驻——不可移除/清空/被预设丢失（`ensureFixedEntries` 在加载/导入/预设应用/清空后归一化补齐）；「编辑菜单…」恒定尾项直达编辑页（「功能库…」2026-11-12 起入库为普通功能不再固定注入）。
- **出厂默认（2026-11-12 用户定版 = 现用方案收编为出厂默认，新装自动使用；2026-11-25 二次收编）**：菜单 11 条（打开/预览/剪切/复制/粘贴两用 + 分割线 + 删除/重命名/新建/属性 + 分割线 + 「功能库…」尾段两用 + **「更多系统选项」sel 尾条**——用户现用方案整体收编，窗格工具栏 8 键与初版收编一致未动）；PDF 功能族与 copyPath/copyName 块退出出厂布局（仍可从功能库拖入）。存量档迁移 = menuSeedV 版本化补种（v2=PDF 组仅对已有自定义布局的存量档送达，新装档不再自带；v3=功能库入口 sep+palette 尾段一次性送达，`seedPaletteEntry` 幂等；v4=更多系统选项 sep+sysMenu 尾段一次性送达，`seedSysMenuEntry` 幂等——末尾已是分割线不重复加，已有条目/补种后删减不回填）；此后菜单级新功能入库 = 版本 +1。
- **「更多系统选项」原生菜单 IContextMenu2/3 消息转发（2026-12-12 用户报「系统选项里坚果云/WinRAR 的二级菜单无法展开」驱动）**：WinRAR/坚果云（LogicNP EZNamespaceExtensions 系）等扩展的弹层依赖宿主在菜单跟踪期间转发 WM_INITMENUPOPUP / WM_DRAWITEM / WM_MEASUREITEM / WM_MENUCHAR 到 `IContextMenu2/3::HandleMenuMsg(2)`（Raymond Chen〈How to host an IContextMenu, part 5〉钦定宿主义务，Explorer 同款）——不转发则 INITMENUPOPUP 延迟补项不发生（「打开方式」实测 1 项 vs 转发后 9 项）、自绘图标项零宽/空白 = 「二级菜单展不开」。落地：常驻 STA 工作线程枚举后把聚合的 IC3（退化 IC2）经 `CoMarshalInterThreadInterfaceInStream` 交主线程，主线程 `SetWindowSubclass` 于 TrackPopupMenu 模态期转发四消息（DRAW/MEASURE 仅菜单自绘 `CtlType == ODT_MENU` 才转发，不吞应用自绘控件），收场摘除并释放代理；期间工作线程等待改**消息泵**（MsgWaitForMultipleObjectsEx + PeekMessage 抽干，STA 代理调用以窗口消息送达，不泵则转发呼叫永久悬空）。shell 聚合（CDefaultContextMenu）按「子菜单首项命令号→所属处理器」映射转发，**子菜单空时聚合直接 E_FAIL 拒转**（真机实测 + ReactOS HandleMenuMsg2 同构佐证），故真实扩展均以静态/占位项保底。marshal 代理是唯一 COM 正确通道：同套间直调 HandleMenuMsg 会踩处理器 DLL 线程仿射状态（EZ 系按 STA 存 TLS）。验证工具链入库：`src-tauri/examples/menu_probe.rs`（菜单结构枚举 + INITMENUPOPUP 对照探针）与 `tools/test-menu-handler/`（合成 shell 扩展阳性对照品：静态项+自绘项+转发后补项，HKCU 用户级注册免管理员）。
- **同一内置功能全布局唯一**（id = `builtin:<key>`）；「重置为默认方案」与「清空」驻「启用菜单」标题行右侧，均经确认弹窗；多套预设已下线（重置 = defaultMenuEntries + ensureFixedEntries 归一化）；旧档由 settings.load 迁移。

### 3.2 定制页

**组件与模块**：`components/MenuEditorPage.tsx`（整页壳 `np-menupage`，顶栏魔棒钮开、Esc 返回——输入框内先失焦）+ `components/MenuEditor.tsx`（上双栏 = 启用菜单/功能库，下横条 = 窗格工具栏编辑区）。

- 占满顶栏以下区域替换侧栏+窗格区；面板高度以顶栏下方实际空间为准（`min-height: 0` 钳制 flex，页面本体不滚动，超出在各自列表内部滚动）。
- 条件编辑浮层 PopoverNext 锚定条目、不推移布局；**命令模板已下线**——功能库只含内置功能与分割线，旧档 custom 条目由 `stripCustomEntries` 加载时剔除。
- **功能库 A+B 改版**：库主体 = 左分组目录（`.np-menued-rail` 点击平滑跳转 + `spyGroup` scrollspy 纯函数配单测，跳转动画期间挂起 spy）+ 右胶囊墙（`.np-menued-wall` 内容恒全量，条目 pill 化，启用面 = 图标徽章 `np-menued-mark`）；分组 8+1 组（剪贴板并入「文件」、视图并入「新建与视图」、窗格协作+工具合并「窗格」；「视图类型》自「窗格」归「新建与视图」组（2026-11-25 用户定稿：视图是浏览形态不是窗格操作）、表格并入「办公与表格」、图片转 PDF 移入 PDF 组；`fnGroups()` 配 vitest 固定断言）。
- 标题行单行收纳 = 标题 + 计数徽标 + 定宽搜索框 + 「只展示未启用的功能」开关 + 图例；三行头统一 13px 正文色不加粗、行高恒 `--np-ctl-h`；功能库搜索框走统一填充式输入规范。

### 3.3 窗格工具栏

**组件与模块**：`BUILTIN_FNS` 统一注册表 + `settings.toolbarEntries`（load 迁移旧 paneTools + `ensureToolbarAddr` 归一化）+ Pane 目录驱动渲染。

- **全部内置功能均可入工具栏，无能力位**（窗格工具 up/navBack/navFwd/view/addr/search/splitH/splitV/swap/zoomPane 仅工具栏；其余菜单+工具栏两面共享。navBack/navFwd = 2026-12-14 界面友好度批入库的标签历史后退/前进——2026-10-11 精简决策撤掉默认按钮，但注册表无条目 = 想拖回工具栏都拖不了；入库后定制页可拖入，Pane runTool 原生执行 `panes.back/forward`，无历史可退/进时按 `historyIndex` 实时置灰，键帽 Alt+←/→ 与 `shortcuts.ts` nav-back-fwd 同源）。
- 默认布局 = 定版 8 键（2026-11-12 现用方案收编：上一级/新建文件夹/刷新/地址框/复制路径/搜索当前文件夹/横向分裂/纵向分裂；初版 addFavorite/openTerminal 移除，功能库入口可拖入；navBack/navFwd 不入默认布局，精简默认不变、可定制的上限补齐）。
- 条目默认作用域：文件夹作用域键 =「当前文件夹」恒可用，其余 =「依赖选中项」+ 注册表默认条件；**条件判定 = 当前窗格选中项完整判定**（`entryVisible`，未满足置灰 `.np-tool-off`）。
- 编辑条带模拟窗格导航栏 np-nav（图标+标题文本按钮 + 地址框占位同排，左缘竖线 = 插入指示）；点击条目弹条件编辑浮层、拖入启用/排序、拖出卡片移除；**投放区 = 整张工具栏卡**（分割线拖入红染弹回）。
- **地址框 = 固定条目**（`builtin:addr`，不可移除/清空、可排序，`ensureToolbarAddr` 保证常驻第 4 位）。
- 收纳档 TOOL_TIER（未分档键默认 only-wide 收进「更多」，随配置联动）；「重置为默认方案」驻工具栏区标题行（多套预设已下线，重置 = `defaultToolbarEntries()` + ensureToolbarAddr 兜底）。

## 4. 全盘搜索

### 4.1 页面与交互

**组件与模块**：`components/GlobalSearch.tsx` 导出 `GlobalSearchPage`（整页 `np-gsearchpage`，App.tsx 按页条件挂载）+ TanStack Virtual 自绘行。

- 唤起 = 顶栏按钮 / 系统级热键（见下）；Esc 关闭（shortcuts `gsearch-page-close`，输入框内由页面 onKeyDown 直接关并 stopPropagation）；Ctrl+F 仍是窗格内递归搜索。
- **系统级呼出热键（2026-11-25 用户需求「添加一个全局激活快捷键，激活之后可以直接定位到搜索框里面。并且在设置中支持修改快捷键」）**：默认 `Ctrl+Alt+F`（2026-11-27 用户定案「全局/应用内热键只要留一个」——应用内 Ctrl+Shift+F 退役：键盘 handler、shortcuts `gsearch-open` 条目及其用例删除；系统级热键在窗口已聚焦时同样直达搜索框，是真超集，为全盘搜索唯一快捷键），settings `gsearchHotkey` 脏档回落默认；**无功能开关、热键恒注册**（全盘搜索常驻，与 shot/cliphist/calendar 的 Enabled 门控不同）；链路复用 §3.7 hotkeys_sync 单点全量重建（`hotkeySpecs` 恒 push `gsearch-open` 项）→ 后端 `hotkeys.rs` 分发 = 唤主窗（unminimize+show+focus，同 calendar-open）+ `emit_to("main", "gsearch-open")` → App.tsx 监听 `openGlobalSearch`；**聚焦两路**：冷开 = GlobalSearch 挂载 `[open]` effect 自动聚焦搜索框（既有）；热开（页面已开，App 开页监听不触发重挂载）= GlobalSearch 自身监听同名事件把光标定位回搜索框。设置 → 全盘搜索「呼出热键（自定义）」= HotkeyRecorder 录制（`applyGsearchHotkey` 落盘 + hotkeys_sync 全量重注册，冲突经灵动岛 error 回执）；快捷键清单「全局」组 `gsearch-sys-open` system 条目（2026-11-27 起为唯一 gsearch 快捷键条目）。
- **整页与主界面同语言**：surface 卡 + 1px border + radius-pane，无额外内边距；头部行 = 返回钮 + 标题 + 最近搜索 chips（出现/消失不推挤布局）；**单行紧凑控制条** = 搜索框（360）→ 类型 → 结果过滤 → 上限 →（弹性）→ 预览开关驻右（窄窗 flex-wrap 兜底）。
- 返回钮定稿 = 28px 高 pill 全圆角、sel 淡染底 + accent 箭头文字（`np-menupage-back`，与定制页共用）。
- **整页互斥**：`openGlobalSearch`/`openMenuPage` 互斥（打开其一即关另一页）；`ui.exitPages()` 供顶栏主界面类按钮先回主界面再执行动作；顶栏两页按钮带 active 态且再点即关；系统级热键在定制页内 = 切换到全盘搜索页（`openGlobalSearch` 整页互斥同前）。
- 列头点击排序（名称/位置/大小/修改时间，同列再点反向，类型列不可排）；**mtime 列逐级隐藏**（面板 <`GS_MTIME_MIN`=660 隐藏，`gsMtimeVisible` 三方同源：visibleColWidths/表头/行）；**列宽 Explorer 口径**（`detailsContentWidth` 撑 min-width，放不下 `.np-gsearch-list` 横滚 + onScroll transform 同步平移）；列宽/面板宽寄存 settings（`gsearchColWidths` / `gsearchPreviewWidth` / `gsearchPreview`）。
- **多选与批量**：行点击单选/Ctrl 翻选/Shift 锚点范围，Shift+↑↓ 扩展，Ctrl+A（输入框空时）全选，Esc 先清多选再关页面；多选按路径存（排序/过滤下稳定）；右键在选集内 = 批量菜单（复制完整路径 / 复制·移动到窗格 ▸ / 删除到回收站）；**Ctrl+Enter** = 打开所在文件夹；状态栏"已选 N 项"。**打开所在文件夹 = 真定位（2026-12-03 用户需求「搜索条右键菜单要支持定位到文件或者文件夹位置」）**：右键单项「打开所在文件夹」/ 多选「打开所在文件夹（首项）」/ Ctrl+Enter / 预览头定位钮统一走 `lib/reveal.ts::revealInActivePane`（该编排此前内联在快速预览 reveal 中，本次抽出与全盘搜索同源共用，配 vitest）——活动标签导航到父目录后**选中该条目并滚动到可见**（文件与文件夹同口径）：同目录直接 revealEntry；跨目录 navigate 会清选中，须其后立即置选（选中先行，不依赖分页加载），80ms 轮询条目到达后补滚动定位，3s 未到放弃（保留选中态由状态条提示）。
- **结果二次过滤**：过滤行右端定宽输入框，纯客户端按名称/拼音首字母子串收窄已加载结果（不重新搜索），状态条回显"过滤后 N/M"，越界选中自动钳制末项。
- **内嵌预览右栏**：渲染核心 = `preview/PreviewBody.tsx`（与 QuickPreview 共用，容器无关）；单击选中后预览、双击/Enter 打开，悬浮不高亮选中。
- **防抖自适应**：索引就绪 120ms，否则 300ms；仅类型预设无输入词也允许搜索；输入框占位回显语法。
- **内容模式已移除**（臃肿）：「文件名/内容」模式分段、范围行、命中行片段、search_content 命令与相关类型/CSS 一并删除；名称搜索行为不变。

### 4.2 查询语法与类型过滤

**组件与模块**：`fs/matcher.rs` 两引擎（窗格递归/全盘）同语义 + cargo test；`GSEARCH_TYPE_PRESETS` + `composeTypeFilterQuery`（`lib/searchStream.ts` 配单测）。

- **查询语法对齐 Everything**：`ext:jpg;png` 扩展名（`;` OR、前导点可省、`!` 取反）；`size:>100mb`（`>` `>=` `<` `<=`/精确/`A..B` 区间，单位 b~tb）；`dm:today|yesterday|thisweek|...|last<N>days|2025[-MM[-DD]]`（本地时区自然日对齐，支持比较前缀与区间）；词前 `!` 排除；双引号短语 = 含空格字面子串。体积/时间词在索引通道排序后补元数据判定（取属性有护栏封顶）。
- **类型单一选择器**：NpSelect 一档装下 全部/文件/文件夹 + 常用类型预设（前端组合 `ext:` 词随查询下发，不改 IPC）；**磁盘范围选择已移除**——恒全库检索（roots 省略 = 服务端全部固定盘）。
- **拼音命中汉字高亮**：`highlightParts` 增可选 `py` 参——子串未命中的词在 py 串上找位置，经 `pinyinHighlightRange`（配单测）映射回汉字区间标记，与 Rust 首字母通道同语义；全拼通道暂不标记。

### 4.3 索引模式与守护

**组件与模块**：`components/IndexMode.tsx`（`useIndexStatus` 2s 轮询 + `IndexModeBar`）驻状态条左端；Rust `index/` 守护进程。

- 状态条 = [dot+标签 chip] + [Switch 常驻开关（UAC 流程 + 失败回滚 toast），开关必须直接可见]；设置面板「全盘搜索」页原区块已移除、留指引文案。
- **建索引进度可视**：阶段归约纯函数 `lib/indexPhase.ts`（`analyzeIndexPhase` 配单测）归约为 off/starting/building/ready/error/down 六阶段；`index_status` 增 `configured`（daemon.json 启用卷清单，用于判"初建中"）；开关打开即自动弹进度浮层（逐卷状态），启动宽限 15s，全部就绪/出错经灵动岛回执播报一次。
- **USN 日志重置自愈**：守护 `read_usn` 对日志重置族错误码（未激活 1179 / 删除中 1178 / 日志项已被删除 1181 / 功能不支持 1）一律返回 `JOURNAL_RESET` → 全量重建并继续，不再终止卷线程；Win32 错误码改用 Foundation 权威常量引用（本地手抄曾有错值），失败弹层附处置指引。**重建路径收口（2026-11-27 实机修复）**：`JOURNAL_RESET` 恢复必须走 `build_fresh` 全量重建——此前委托 `load_or_build`，续载分支只校验卷序列与 journal id，会把同一个已失效的 next_usn（被日志回绕越过）原样退回，读入即再失败 → 无限重载循环（实机复现：C/E 两卷每轮「续载」刷屏、索引冻结 25 分钟、CPU 与私有内存双烧到 1.4 GB）。重建秒级且位点取自日志头，重建后即恢复增量。
- **窗格穿透搜索零命中兜底（2026-12-15 用户实测「开启穿透后反而无结果，不开还有结果」定位修复）**：目录范围索引搜索（`search_dir deep=true` → `try_search_dir_indexed` → 核心 `scoped_search_view`）把「成功的空结果」当权威下发存在盲区——遍历通道 deep ⊇ shallow 数学上不可能空（浅搜同根可用即证遍历必有所见），空结果只能来自索引通道；而守护 USN 增量链路存在静默丢档位面（解析中断弃批、初建期竞态等），子树缺失/路径过期时整卷名称扫描照常命中（无溢出）、前缀过滤落空 → 索引通道返回 Some(空)，不触发任何回退。修复 = 核心函数两类「不可信」一律返回 None 回退遍历兜底：① 前缀过滤后零命中；② 前缀命中但元数据取数全失败（路径过期）。遍历范围仅限该目录子树、代价可控且流式可取消，正确性优先；溢出回退（原语义）不变。合成名表回归三用例（子树命中走索引 / 子树缺失回退 / 磁盘已删路径过期回退，`index::tests::scoped_tests`，名表父链必须镜像真实磁盘组件序列且各链 FRN 区段独立防撞号互覆）。诊断手段留档：`try_search_dir_indexed` gates 通过的前提下，对真实 .idx 跑 scan_view + 前缀过滤统计孤儿率/落点（`cargo test bench_real_index_query -- --ignored` 同套路）。
- **登录自启任务（2026-11-24 用户问「启用索引必须 UAC 吗」优化批）**：UAC 来自 Windows 硬约束（读 USN/MFT 必须开卷设备 `\\.\X:`，Vista 起一律要求管理员），弹的次数才是可优化面。守护启动/daemon.json 变更时由**提权中的守护自行幂等注册** schtasks 计划任务 `XDIR_INDEX_DAEMON`（/SC ONLOGON + /RL HIGHEST + /RU 当前用户，动作 = 守护副本绝对路径 + 配置根，普通权限主程序注册不动最高权限任务）——此后每次开机任务计划程序**静默拉起守护，零 UAC**，索引登录即就绪；开关关闭（stop 文件）时守护先删任务再退出，开关语义与自启严格一致（开 = 常驻+自启，关 = 全撤）。命令参数组装/删除结果判定为纯函数配 cargo test（`index/task.rs`）；停止文件由主程序普通权限写入、任务删除由提权守护执行（权限分层）。守护进程功耗同步优化：USN 轮询自适应（有记录 250ms 快轮、空转 500ms→1s→2s 封顶，`usn_poll_delay` 配测）；脏保存改「变更静默 8s 收尾固化 + 持续高频 60s 兜底」取代固定 30s 全量重写（空闲期零写盘、SSD 写放大显著下降，`save_due` 配测）。守护离线态一键恢复：状态条弹层 down 相位新增「重新启用索引」钮（一次 UAC 重拉守护），不再要求手动关-开两步。**搜索页顶部说明条（同日用户需求「普通用户不知道索引模式的用处」）**：`IndexModeNote` 驻全盘搜索页页头正下方——索引未生效（开关未开/守护离线）时显示一句价值说明 + 「开启索引模式」入口 + 可关闭（关闭仅页面生命周期，瞬态提示不落 settings.json），索引就绪/建立中不渲染；状态复用页面已有的 `useIndexStatus` 轮询。开启按钮 = 无 minimal 的实色 primary（应用主操作按钮惯例；minimal+primary 会在全局按钮覆盖下混出低对比，2026-11-24 用户复报「按钮颜色有问题」同修，离线弹层「重新启用索引」钮同改）。
- **守护无窗化与可靠性（2026-11-27 用户报告「开机黑终端、守护僵死」修复批）**：
  - **独立 daemon bin**：守护拆为独立 bin `x-dir-daemon`（`Cargo.toml [[bin]]` + `src/bin/x-dir-daemon.rs`），**无条件 windows 子系统**——计划任务登录拉起与 UAC 拉起都永不弹控制台黑窗（debug 亦然；主程序 bin 保留 debug 控制台用于开发日志）。dev 由 cargo 自动与主程序一并产出；**便携/安装版打包链不动**（便携 zip 维持三件）——主程序 `launch_elevated_daemon` 两级查找：优先程序目录同排 bin，未随包则回落复制主程序自身（release 为 windows 子系统同样无窗；debug 副本由守护启动时 `FreeConsole` 兜底剥离）。tauri-build 的 build script 在 debug 也会校验 bundle resources 存在 → 「把构建产物当 resource」不可行，勿再尝试。
  - **日志落文件**：守护统一 `dlog` 落 `config/index/daemon.log`（512KB 滚动 .old，本地时间戳走 `SystemTimeToTzSpecificLocalTime`）。控制台通道彻底弃用——**console 处于选择模式（标题「选择」）时任何写入都会无限阻塞线程**，实机复现：停止收尾卡死在打印上，`exit(0)` 不可达、进程僵死（旧版 stop 文件已写、任务已删但进程不退即此因），强杀都需提权。
  - **启动即撤语义**：守护启动若见 `daemon.stop`（开关关闭可写于守护离线期间——普通权限删不动 HIGHEST 任务，删除只能由提权守护执行），按「关」语义全撤（删自启任务 + 清信号文件）后退出；此前无条件删 stop 文件会吞掉离线期间的停止请求，开关已关的守护仍被计划任务每日复活（实机复现）。`enable_index_mode` 显式 `clear_stop_request`（最新意图 = 开，不得被遗留 stop 拦截）；任务删除失败保留 stop 文件下次触发重试。
  - **计划任务改 /XML 注册**：schtasks 命令行**无电池参数**（缺省电池下不启动/切入电池即杀，笔记本上守护被静默终止）**无执行时限参数**（缺省 72h 到点强杀常驻）——XML 一次到位：电池双开 + `ExecutionTimeLimit = PT0S`。XML 组装为纯函数配 cargo test（转义/引号/UserId 省略）；暂存文件 UTF-16 LE + BOM，schema/编码经 schtasks 实测导入验证。**任务缺失判定改 exit code**：`delete_succeeded` 的中文「找不到」文案匹配在中文系统上永远失灵（schtasks 输出为 GBK 字节，UTF-8 lossy 解码即乱码；旧版从未真正走过该分支——删不存在的任务此前必然误报失败），改 `schtasks /Query` exit code 权威探测，文案匹配只作快捷旁路。

### 4.4 拼音查询性能

**组件与模块**：`fs/search.rs` 拼音通道三层加速 + 索引格式 `FORMAT_VERSION=3`。

- ① 每条目 `py_mask`（建库期预生成）做 DP 必要条件预筛；② 首字母通道用建库期预生成首字母串（u8 contains 精确判定，免解码免 DP）；③ 全拼通道零分配位图 DP（≤63 字节走位图快版，超长回落 Vec 版，差分测试锁语义一致）+ 读音预编译表（`PinyinTables`）。
- 实测（真实 458 万条目）：中文子串全量查询 3182ms → 284ms；拼音首字母/全拼词毫秒级；mmap 打开 0.1ms。合成/真实基准 `bench_synthetic_pinyin_scan` / `bench_real_index_query`（`#[ignore]` 可复测）。
- **首字母多音字语义收窄**：两引擎首字母通道统一为第一读音（"cq" 不再命中"重庆"，全拼不受影响），与 type-ahead 同语义；旧 .idx 自动判废触发守护重建。

## 5. 预览（快速预览 V2）

### 5.1 架构与格式覆盖

**组件与模块**：渲染核心 `preview/PreviewBody.tsx`（QuickPreview 浮层、全盘搜索内嵌、窗格停靠栏 `preview/PvDock.tsx` 与预览独立窗 `src/preview/PvWindowApp.tsx`〔2026-12-12〕四宿主共用，容器无关）+ `previewKind.ts` 路由 + Rust `commands/preview.rs` 纯函数管线 + `lib/previewSearch.ts` / `lib/sheetGrid.ts` 纯函数（配 vitest）。

- **COM 转 PDF 通道**：.doc/.ppt/.pps 复用 office 模块 PowerShell 派发（Office/WPS 双引擎），缓存 `%TEMP%/xdir_preview/<sha256(路径+mtime+size)>.pdf`、24h/100 个自清扫、全局 Mutex 串行；失败回落兜底卡。
- **旧版二进制 Office 原生抽取**（摆脱 Office/WPS 依赖）：`ppt_office` = cfb 拆 OLE 容器读 PowerPoint Document 流（rt_Slide 分节、TextCharsAtom/TextBytesAtom 双编码、上限 100 张/节 128KB）；`doc_office` = WordDocument 流 FIB 校验 → CLX → PlcPcd 分段表逐段解码（压缩 CP1252 / UTF-16LE，控制字符规整）；加密/损坏失败静默回落 COM 通道；kind 沿用 docx/slips（IPC 零改动）；配 cargo test（cfb 写入构造最小 doc/ppt）。
- **紧凑档（2026-12-12 用户反馈「没有具体内容的预览，不需要展示这么大，只要够展示详情信息就行」）**：`kind ∈ {fallback, folder}`（dll/exe/ini 等详情卡与文件夹元信息卡——只有居中图标+名称+三五行详情+两枚按钮）时浮层收缩为 **460px 固定宽 + 高度随内容（max-height 80vh）**，挂 `np-pv-compact` 类解除 .np-pv 基方 480/360 下限与 resize 握把（详情卡无可缩放价值）；⚠ Dialog 本体同时挂 np-pv+np-pv-compact 两类，覆盖必须用**同元素选择器** `.np-pv-compact.np-pv`（后代选择器打不到本体，首版实测失效仍 480×360）；nav 到有内容的条目自动恢复常规尺寸与记忆档（460→1218px 实测分流正确）。
- **其他格式**：.odt/.odp（content.xml 结构化抽取）；.rtf（控制字剥离）；.eml（mailparse：RFC2047 头解码/plain 优先 html 剥标签/附件名单）；.msg（cfb：__substg1.0_ 属性流直读）；.et/.wps/.dps/.ppsx 容器嗅探分流（PK 魔数按 OOXML/ODF 特征部件路由、OLE 报错指引右键转 PDF）。
- **OFD 版式文档文本预览**（GB/T 33190）：`.ofd` 新 PreviewKind；zip 容器 OFD.xml → DocBody/DocRoot → Document.xml → Pages 区逐页抽文；`zip_read_entry_ci` 大小写不敏感兜底；宽容原则：缺页/坏页整节跳过、任一页超限截断、页数上限 200；**图像版式（无文本层）明示提示**（指引专用查看器）而非空白；版式坐标不还原（保真渲染需专用引擎，许可证红线未引入）；配 cargo test（内存 zip 构造最小 OFD）。
- **深度提升**：xlsx 日期列修复（cell_display 复用 format_datetime）；docx 结构化 blocks（标题分级/列表缩进/内嵌表格/分页）；pptx 结构化（大标题/列表缩进/备注）；表格首行表头加粗冻结 + 数值列右对齐 + ods 合并单元格拍平 + 隐藏工作表过滤；epub 封面（OPF cover-image 三路兜底）。
- **表格 numFmt 渲染**：calamine 0.36→0.38（原生 `worksheet_style()`）+ 新模块 `sheet_fmt.rs`——「值+格式码」→ Excel 显示文本：数值占位（小数截位/千分位）、百分数（0.0819→8.19%）、日期时间序列数（1900 系统含闰年 bug 平移）、科学计数、引号字面量与货币前缀、正负分区、General 11 位有效数截断；仅 XLSX/XLSM，其余格式回落 General；端到端 = rust_xlsxwriter 写带格式文件全链路断言。

### 5.2 跨类型交互

**组件与模块**：QuickPreview 头部搜索条 + CSS Custom Highlight API + pdf.js TextLayer。

- **窗格预览停靠栏（2026-12-07 用户需求「类似 Windows 资源管理器的预览窗格——浮层可固定到窗格右侧，每窗格独立」）**：快速预览第三宿主 `preview/PvDock.tsx`（渲染核心 PreviewBody 原样复用，零新增 IPC）。**形态切换路由（2026-12-07 同日两轮：初始 emergent 规则 → 用户需求三档设置）**：settings **`pvMode` 三档（设置 → 浏览 → 预览模式，Seg 自动/全局共享/窗格独立，缺省 auto）**——2026-12-12 曾增 window 独立窗口档（pv-* 窗/preview.html 入口/跨窗动作总线）并短暂设为默认，**同日用户复测后决定整体移除「改回全局浮层吧，没必要用独立窗口」**：档位、pv-* 窗与全部配套（preview_win.rs/pvBus/pvWindowGeom/能力项）同日撤除，仅留此撤档记录；Space 与功能区「预览」共用路由单源 `openRouted` / `anyPvDockOpen`——**auto** = 任意窗格停靠栏在场时改为开/关**活动窗格**的停靠栏（keyboard.ts Space 分支），否则浮层（初始行为，最后停靠栏关闭自然回落浮层）；**global** = 恒用全局浮层（有栏在场也不劫持 Space/openRouted，已开的停靠栏仍可手动固定/关闭）；**pane** = 恒开活动窗格停靠栏（无栏也开；Space = 开/关切换）。停靠路径 = 确保活动窗格开栏 + 目标条目置选（目标序位与浮层同 wrap 口径，空选 -1 回绕末项）；浮层路径 = 原队列模型。「取消固定」钮在任意模式都回浮层（显式用户意图不受模式约束）。无全局设置开关时代的 emergent 演化口径已被本三档取代。**条目模型与浮层刻意不同 = 实时跟随选中（Explorer 口径）而非队列快照**：停靠栏不遮列表、焦点留在列表，↑↓/鼠标改选经 **150ms 防抖**（`FOLLOW_DEBOUNCE_MS`，合并按住方向键划选的连环取数防 pdf/媒体连发加载）换预览条目；锚点 = 选中末位（与 keyboard.ts typeAhead 同口径），空选/条目不在快照（"此电脑"页）显示空态提示；键盘全套保持列表原语义（↑↓ 移选即换预览、Enter 打开、Delete 删除后跟随清空），**零按键接管**。**入口/出口**：① 浮层头部「固定到窗格右侧」钮（lucide PanelRight）= close + 活动窗格 `setPanePvDock(true)`（条目无需搬运——浮层 entryPath effect 已把选中同步到活动窗格，开栏即显示当前条目）；② 停靠栏头部「取消固定」（PanelRightClose）= 关栏 + 按当时列表重建浮层队列、序位落当前条目（条目不在列表则只关不开）；③ 关闭钮仅关本窗格。**开关态 = 布局树 `PaneNode.pvDock`（`setPanePvDock` 纯函数配 vitest，随工作区持久化）**；**随窗格拖拽交换走（2026-12-12 用户需求「窗格拖动到其他位置，预览要跟着窗格一起走」）**：`swapPanes` 互换内容时 `pvDock`/`pvDockW` 与 tabs/activeTab 同交换——拖拽语义 = 内容整体搬家，停靠栏是内容的伴生面板，旧实现只换 tabs 留 dock 在原位节点壳（预览栏留在拖拽前的位置）；窗格导航栏「交换」工具（点选目标换位）走同一 exchangePanes 路径同生效；layoutTree.test.ts 三用例锁定（单边开随行/双边开对调/宽度随行）；**宽度每窗格独立（2026-12-07 用户需求「每个窗格可以不同宽度」）** = `PaneNode.pvDockW`（`setPanePvDockW` 纯函数配 vitest，随工作区持久化），未拖过回落 settings `pvDockWidth` 全局默认（默认 340）；**上限 = 窗格宽 80%（2026-12-07 用户定案「宽度最大值设为窗格宽度的80%」）**——拖拽写入侧在拖拽起点实测窗格宽×0.8 为动态上限（`clampPvDockW` 第二参，缺省回落绝对上限 560/下限 220），渲染兜底 = `.np-pvdock` CSS `max-width: 80%`（窗口缩窄后的陈旧超档存储值也不越线）；分隔条拖拽**实时写树**（同窗格列宽 setLive 口径——mousemove 即 `setPanePvDockW`，「上次会话」1s 防抖自动保存兜底落盘，松手无需再写）、细线走「拖拽条统一规范」族。**头部首期精简**（用户定案）：图标+文件名+类型徽章+打开（文件 openItem / 文件夹本窗格导航）+取消固定+关闭；查找/旋转/换行不进停靠栏（Ctrl+F 保持窗格递归搜索语义，避免与浮层预览查找的快捷键冲突），结构留口子。footer 仅 pdf/officeBinary/officeSheet 渲染（jumpSlot 槽与浮层同机制，复用 `.np-pv-foot` 基方类以继承 PDF 跳转条内嵌态覆盖规则 `.np-pv-foot .np-pv-pdf-jump-infoot`，仅覆写单槽居中）；textWrap 默认与浮层同口径（代码不换行带行号），换文件重置。**窄窗格保护**：`@container (max-width: 429px)` 整列隐藏停靠栏+分隔条（档位与导航收纳对齐；开关态保持，加宽复现）。Pane.tsx FileList 外包 `.np-pane-body` 行容器（停靠栏关闭时布局与旧直铺等价）。停靠栏为内嵌面非浮层，不入强霜家族。


- **窗口可调 + 尺寸记忆（2026-11-19 用户需求「快速预览窗口要支持调整窗口高度和宽度」）**：`.np-pv` 开 `resize: both`（CSS 原生右下 grip，overflow:hidden 满足前置；min 480×360 / max 94vw·94vh 钳制防塌缩防溢出）；**响应式默认 = `--np-pv-w/h` 纯视口比例 `92vw/86vh`（2026-11-26 两轮演进：880×600/86vw·78vh → min(1040px, 92vw) 用户仍报「视觉尺寸不变」——2560 宽无缩放大屏实测 1040px 仅占 40%，像素上限在大屏必然占比缩水 → 去上限纯比例，任何窗口恒占 92%×86%）**；尺寸记忆走 dialogPrefs `quickPreview` 档——开窗 `loadDialogPrefs` 读档（缺省回落 `--np-pv-w/h` 响应式 var），拖拽结束 `saveDialogPrefs` 写档（随 settings.json 持久化/迁移）。**比例档（2026-11-26 用户需求「默认尺寸要和工具整体尺寸的比例要固定——工具界面缩放后预览界面变得很小」）**：dialogPrefs 改存**相对主窗比例** `rw/rh`（预览 px ÷ 主窗 inner 宽高，保存钳 0.15–0.95）而非绝对像素——旧 px 档在主窗缩放/换屏后比例失衡（小窗开大档溢出、大窗开小档缩成一点）。开窗读档即按 `比例 × 当前窗尺寸` 重算（钳 360×280 下限 / 主窗留 24px 边距），主窗 resize 事件实时同式重排（从未拖拽过的纯默认档走 CSS var 86vw/78vh 天然跟随；旧 px 档沿用一次、下次拖拽保存即整体迁移为比例档——saveDialogPrefs 整键替换无残留）。实现要点（两代方案教训）：① **监听必须全 window 捕获层委托 + `closest` 现场锚定**——开窗 effect 时 portal 元素未必可查，一次性 querySelector 会空手而归致监听落空（实测拖拽生效但永不落盘的根因）；② 尺寸提交 = grip 角（右下 20px）pointerdown 记起点 → pointerup / 1s 兜底采样，尺寸变了才 `setPvSize`+写档——弃 ResizeObserver（挂载首帧观察回调拿到 CSS var 默认尺寸会把记忆值覆盖回默认）；③ **`loadDialogPrefs` 的 fallback 必须含键**（merge 只拷 fallback 已有键——空对象静默吞掉全部保存值，缺 rw/rh 键比例档同样被剥掉，二代复训）；④ 导航换文件尺寸保持（跟随会话），关窗重开 = 上次**比例** × 当前主窗。CDP 全链路：拖拽保存落盘 `{"rw":0.515625,"rh":0.55}` ✓ / 关开重开精确还原 660×440 ✓ / 主窗 1280→1587 预览 660→818 比值恒 0.5156 ✓ / 缩回 1267 预览回缩 653 比值恒 ✓。
- **预览内查找**（Ctrl+F 经 keyboard pv 分支唤起；shortcuts 清单 preview-search）：高亮走 CSS Custom Highlight API 分组注册（PDF 每页一组）；PDF = 整册文本抽取（≤400 页）命中列表滚页 + textLayer 页内高亮；表格 = 命中格高亮 + scrollToIndex 居中。
- **预览文本复制通道（2026-11-23 用户需求「预览的文本内容要支持复制，工具界面汇总的文本也要支持复制」）**：三通道——① **Ctrl+C/X 选区让路**（keyboard.ts 文本复制让路守卫，置于模态守卫之前：`window.getSelection` 存在非折叠 Range 时 Ctrl+C/X 直接 return 交还浏览器原生复制，不再路由成列表文件复制/剪切——快速预览开着时 ui.dialog 不置位、关于浮窗的 aboutOpen 也不经模态守卫，文本复制此前会被文件复制劫持；Ctrl+A 在选区所在容器 `.np-pv-body` / `.bp6-dialog-body` 内 Range 全选，替代会选中整页 UI 文字的浏览器全选；node 测试环境无 getSelection 整体跳过）；② **右键「复制」菜单**（contextMenu.ts 注册器模式 `registerTextCopyMenu`：右键落在 `.np-pv-body` / `.np-dialog` 内的既有文本选区上时，由主窗口注册的开启器弹应用风格迷你菜单复制选区文本——选区文本在开菜单瞬间先落变量，防点菜单项时 mousedown 折叠选区；shot/clip 轻量窗共用此拦截但**不注册**开启器，避免把主界面 stores 拉进截图 bundle〔§3.6 性能口径〕）；③ **关于浮窗「复制信息」**（页脚一键复制整段汇总：版本/简介/开发者/公众号/开源地址/引擎/设备环境，文案与界面逐项同源）。快捷键清单 clipboard 条目同步注明选中文本语义。
- **PDF 预览旋转（2026-11-23 用户需求「预览要支持对文件旋转，比如 pdf 或图片」）**：QuickPreview 旋转钮从 image 扩展为 image|pdf；PdfPreview 接 `rotateSignal`（与 ImagePreview 同信号协议：宿主递增计数，组件跳过挂载初值）。渲染 = `getViewport({ rotation })` 绝对角叠加页面自带 /Rotate（`(base.rotation + rot) % 360`），显示宽恒 = 内容列宽，90°/270° 时以原页高定标（旋转后视口宽来自 base.height）；文本层用同一旋转视口构建——选中/预览内查找高亮随转不漂移；虚拟列表 `getItemKey` 含 rot（旋转即整列重挂 → measureElement 重测新尺寸，沿用旧键会吃陈旧测量；estimateSize 按宽高比互换估算），翻转前记首屏页码、翻转后 `scrollToIndex` 回锚（页高剧变滚动锚点必漂）；换文档归零。officeBinary 转 PDF 兜底通道同接 rotateSignal（宿主按钮仅 image|pdf 显示）。
- **PDF 页码跳转嵌入底栏（2026-11-25 用户四轮定稿「页码组件直接嵌入到预览窗口的底栏中」）**：终态 = 跳转控件**作为 footer 状态条的原生控件**嵌在中央（footer 三段：左格式 meta / 中跳转槽 / 右文件序位，双 spacer 夹持居中），零内容遮挡——实现 = QuickPreview footer 加 `.np-pv-foot-jumpslot` 槽，PreviewBody 加 `jumpSlot` prop 透传，PdfPreview 经 `createPortal` 把 jump 渲染进槽；**关键修复 = 内嵌覆盖规则必须写 `.np-pv-foot .np-pv-pdf-jump-infoot`（(0,2,0) 压过文件更靠后的基础规则 `.np-pv-pdf-jump` (0,1,0)）**：旧版裸单类覆盖与基础规则同特异性被整体吞掉，控件一直以 absolute bottom:16px 悬浮骑在底栏上缘（用户截图实绩；此前两轮「已内嵌」验收结论均误判）。内嵌态外观 = 彻底去药丸（透明底/无边框/无圆角/无阴影/零内边距），仅剩填充式输入（surface-2 玻璃子面，聚焦 --np-ring）+ "/ N" muted 文本随底栏同层排布；可发现性 = 容器 data-tip/aria-label「输入页码后按 Enter 跳转」+ 占位符「跳转」+ 输入框 64px。**无槽宿主（全盘搜索内嵌，无 footer）回退滚动容器外底部居中悬浮药丸不变**（`.np-pv-pdf-wrap` position:relative 定位基准保留）。初版悬浮式（bottom:16px 居中）遮内容被本条取代。
- **PDF 文本层**（pdf.js TextLayer，文字可选中复制）+ 页码跳转输入；文本预览换行开关（关 = nowrap + 行号 ≤2 万行）+ 代码语法高亮（highlight.js 懒加载，22 扩展名映射；token 化双主题色板 `--np-code-*` 浅=GitHub Light/深=GitHub Dark）。
- **压缩 JSON 自动排版**：`lib/jsonPretty.ts` 纯函数（整串一行 + 可 parse 的对象/数组 → 2 空格缩进重排；已含换行/纯量/非法/超长/膨胀 >1.5× 一律不动），展示层提示"已自动排版（磁盘内容不变）"。
- **表格行高三档**：`lib/sheetGrid.sheetRowHeights` 纯函数（折行启发与列宽同源；单格上限 6 行防撑爆）+ np-seg 三档（单行省略/换行自适应/宽松留白）。**切换 Seg 驻 QuickPreview footer 中央槽（2026-11-25 用户需求「单行换行宽松的组件不要挡住表格的内容」；2026-11-26 槽内扩为 footctl 控件组 = 坐标条 + 行高三档 + 表头行数两枚 Seg）**：经 `jumpSlot` portal 注入 `np-pv-foot-jumpslot`（与 PDF 页码跳转同槽按类型复用，包装 `np-pv-sheet-footctl` 收紧尺寸档——chip min-height 16 + 字号 sm，组件总高 20px 不撑高 footer）；原 2026-11-03 右上悬浮药丸（absolute top 6 right 16）退役——悬浮必挡表格右上格内容。无槽宿主（全盘搜索内嵌预览）回退表头上方文档流工具行（`np-pv-sheet-moderow`，右对齐 + 底发丝线），任何宿主不再悬浮遮挡。**三档选择随 settings.json `pvSheetRowMode` 持久化**（原会话级；默认换行 = 2026-11-03 定案；类型单源 `SheetRowMode`，ipc.ts 引 sheetGrid；store load 脏档回落默认换行）。多行档经 `gridTemplateRows` 显式行轨道下发 + virtualizer 同步重测；密度 token `--np-sheet-line-h`。
- **表格预览增强三连（2026-11-24 用户报障样例「会计格式数值渲染成 _ * 4,426,586.20 _ 脏字符 + 表格顶部/左侧空白 + 下滚丢表头」）**：
  ①′ **会计格式字面负号内插（2026-11-25 用户实绩「71,275- 尾负号」）**：负区
  `_ * -#,##0_ ` 的字面负号排在 _/* 骨架之后、数字占位之前，Excel 显示为前缀
  负号——初版 `_` 占位宽度符误置 seen_placeholder（把骨架装饰当数字占位）致该负号
  被错归「数字之后」桶渲染成尾负号。修 = `_`/* 不再置位，字面量前后归属以
  真实数字占位符（0 # ?）为界；配 render_num 负区前缀断言 + xlsxwriter
  写真实文件端到端用例（sheet_preview_accounting_negative_minus_prefix）。
  ① **numFmt 会计格式**（`sheet_fmt.rs parse_section`）：新增 `_` 占位宽度符（输出一个空格字面量并吞掉参照字符，如 `_)` 的括号）与 `*` 填充符（连同其后填充字符整体吞没，定宽预览无填充语义）两个码——此前落兜底分支按字面量输出产生 `_ *` 脏前缀；负区闭合括号被 `_)` 吞宽度后 ECMA 严格口径下不闭合，渲染末尾检测未闭合 `(` 补齐 `)`（插在尾随空格前）。配 accounting 三断言 cargo test。
  ② **边缘空行/空列裁剪**（`sheetGrid.trimSheetEdges` 纯函数配 vitest）：样式化 used range 的装饰性空行空列（顶部空行还会挤掉表头判定——is-head 指向空行、真实表头按数据渲染）四缘全空即裁，中段空行保留；合并区坐标随裁剪平移、跨度钳回新网格、出界丢弃。下游自动修复数值列右对齐（带脏字符的格不 numeric-like 判定失败）。
  ③ **冻结表头条**（`sheetGrid.sheetHeaderRow` 纯函数：前 5 行内首个非空占比 ≥0.6 的行为表头，跨列合并标题行自动跳过）：行虚拟化下 position sticky 随行卸载失效——独立表头条在滚动越过表头底缘后出现（横向随滚动条平移；未越底缘时隐藏，网格内自带表头不重复）；含跨列合并标题的表冻结「标题 + 列头」两行。
- **表格预览八项增强（2026-11-26 用户选定建议 1-8 全做）**：
  ① **列虚拟化**（`sheetGrid.sheetColPrefix`/`sheetColumnWindow` 纯函数配 vitest）：行虚拟化只覆盖纵向，宽表全量铺格子（DOM = 可见行 × 全列）——列方向同机制虚拟化：`gridTemplateColumns` 轨道仍全量下发（显式轨道不产生 DOM），只渲染视窗列 ± overscan 3；滚动经 rAF 节流重算窗口。实测 60 列 × 300 行：可见行 × 60 = ~1560 格 → 实渲染 224 格。
  ② **搜索命中横向跟随**：活动命中垂直居中之外，把命中列滚进视口（`scrollLeft` 钳制，让出冻结首列宽度 fw）；实测 55 号列命中 scrollLeft 0→3036 命中格完整可见。
  ③ **多行档截断角标**（`sheetTruncatedCells` 纯函数配 vitest，与 `sheetRowHeights` 同源折行启发）：格内需要行数 > 行实际分配行数（= 行内最大折行数钳 6）即被 6 行上限静默裁切——`is-trunc` 右上角 6px accent 三角提示（悬停 title 有全文；单行档省略号本身即截断语义不打标；合并锚点不打标——跨度宽度与单列估算不符防误标）。
  ④ **表头行数手动纠正**：footer 控件行第二枚 Seg（自动/无/1 行/2 行）——自动 = `sheetHeaderRow` 启发，猜错手动指定；无 = headRow -1（表头条禁用、is-head 全消）。
  ⑤ **合并区视窗可见**（`mergesInView` 纯函数配 vitest）：列/行双向虚拟化后锚点行或列任一端出窗即整块消失、覆盖格又必须跳过 → 网格空洞——凡锚点矩形与可见行列窗口相交即显式渲染（按原跨度放置，轨道全量存在放置不依赖窗口；窗口内已由常规循环渲染的不重复）。实测 附件2（57 合并区）滚动后窗外锚点「序号」仍在 DOM。
  ⑥ **单元格选中态集群**：单击选中（`is-sel` inset accent 描边）+ footer 坐标条（`sheetA1` 纯函数还原**裁剪偏移后的真实 A1 坐标**——`trimSheetEdges` 增 `rowOffset/colOffset` 返回 + 内容摘要）；方向键移动（`buildMergeMap` 增 `anchorOf` 覆盖格反查——移进合并区吸附锚点）；Enter/双击弹**详情浮层**（`np-pv-sheet-detail`，强霜家族成员 frostFamily.test 锁定，A1 标题 + pre-wrap 全文 + 复制钮）；Ctrl+C 复制格内容（灵动岛回执）；Esc 逐级退出：浮层 → 选中 → 关预览。**键位共存口径：焦点在滚动容器（tabIndex=0）本地拦截，无选中时全部透传预览级键位（Space/Esc/↑↓ 不变）；有选中时方向键/Ctrl+C/Esc/Enter 由网格消费。** 滚动容器滚动即收浮层（只挂 onScroll 路径——layout 同步每渲染后跑，挂那里浮层刚开就被下一次渲染关掉，验收实绩）。
  ⑦ **冻结首列**：总宽超视口时左缘钉住标识列（`np-pv-sheet-frozen`，滚动容器的 absolute 兄弟层——容器内绝对定位子元素随内容滚钉不住；行方向随滚动 transform 平移同表头条机制；行窗口与主网格同源只渲染可见行切片；合并区锚点在列 0 且与行窗口相交的按原行跨度绘制）。**冻结开关（2026-11-26 用户需求「标题列是否冻结也要在预览下方选择设置」）**：footer 控件行第三枚 Seg（自动/关闭，默认自动 = 上线行为；off 时 `frozenW` 恒 0 不渲染覆盖层；会话级与表头行数 Seg 同口径），与表头行数 Seg（自动/无/1 行/2 行）共同构成标题行/标题列的下方选择设置。
  ⑧ **列宽手拖**：列边界 7px 热区（`np-pv-sheet-colhandle`，悬停 accent 细条）拖拽覆写启发式列宽（`clampSheetColWidth` 48–1000 配 vitest；会话级，切 sheet 重置；双击复位；拖拽联动行高重估——`sheetRowHeights` 以有效列宽为输入）。
  ⑧′ **列宽 P90 收窄（2026-11-26 用户需求「列宽不用展示太宽」）**：`sheetColumnWidths` 由「最长格取宽、上限 360」改为 **PAD + 列内格子文本宽 P90 分位、上限 240、下限 56 → 96**（`SHEET_COL_QUANTILE` 导出；ceil(n×0.9)-1 真剔除顶部 10% 离局格——floor 在 n=10 时索引落在最大值上）——单格离局长文本不再撑宽整列（交由多行档换行/单行档省略/双击详情浮层兜底，手拖仍可单独加宽）；**表头一行宽兜底**：P90 会把稀疏代码列压到下限致列头竖排一字一行——列宽不小于表头文本一行宽（按 `sheetHeaderRow` 判定行取各列最大文本，仍被 MAX 钳制；探测行非真正列头时兜底自然旁路）。实测 附件4：8 列 240-360px 横向滚动 → 96+240+96×6 = 912px 无滚动全入视口，列头一行/两行正常不竖排（截图 x11-26m）。
- **估算合并区感知（2026-11-26 用户反馈「标题行和标题列太占空间，正文看不到多少」，附件4 实绩）**：行高/列宽/截断估算此前无视合并区——跨 46 列的信息行文本按第 1 列宽（360 上限）折行误判 6 行高（标题行 140-200px 虚高），同格又把首列撑到 360（冻结标题列虚肥），标题上下左右吃掉大半视口。修 = `sheetColumnWidths`/`sheetRowHeights`/`sheetTruncatedCells` 增 `merges` 参数：跨列锚点与覆盖格不参与逐列宽累计（列宽回落到真实单列内容），行高按**跨度总宽**折行 + **跨行块各行均摊**（`shared` 覆盖格行数分摊，总高 ≥ 文本需求，块内垂直居中不裁切），三函数与渲染三角同源（截断角标不误标）。实测 附件4：标题行 140→40px、冻结列 360→75px，同视口多见 4 行正文。冻结首列覆盖层 scrollLeft≤1 时隐藏（首列本就完整可见，免重影双绘）。配 vitest 4 用例（列宽跳过/跨列 1 行/跨行均摊/截断不误标）。

### 5.3 pdf.js 二进制资产自供

**组件与模块**：`import.meta.glob` 资产 URL 映射 + 自定义 `ViteAssetBinaryFactory`（pdf.js 6 统一 BinaryDataFactory 协议）。

- 未嵌入中文字体的 PDF（UniGB-UCS2-H 等预定义 CMap、无 ToUnicode）此前整页汉字不渲染；修复 = cMaps 全量 + standard_fonts + jbig2/openjpeg/qcms wasm 资产映射，getDocument 补 cMapUrl/cMapPacked/standardFontDataUrl/wasmUrl——JBIG2/JPX 扫描件与标准字体回退一并受益。
- 打包产物小文件自动 data: 内联（CSP connect-src 已含 data:）、大文件哈希资产；dev 直连 node_modules；零新增依赖；E2E `verify-out/_e2e_pdf_cmap.mjs` 锁定。

## 6. PDF 工具

### 6.1 PDF 处理（合并/拆分/页级编辑/旋转/轻压缩/图片转 PDF）

**组件与模块**：Rust `pdf` 模块（lopdf）+ 右键菜单功能项 + 菜单条件纯函数 `lib/pdfOps.ts`（配单测）+ 任务引擎（进度/取消）。

- **旁写防覆盖（全局定案）**：全部 PDF 旁写出口统一 `available_name` 同名 (2) 递增——合并/合并Ex/拆分输出目录/水印/提取删除页/轻压缩/图片转 PDF，绝不静默覆盖原文件；前端对话框配套三段校验（非空/合法名/同名红字）+ 输出预览。
- **合并**：按选中序处理；智能默认名（单文件 = 文件名干、多文件 = 所在目录名，回退「合并文档」，`smartArchiveStem` fallback 参数，手动改名冻结）。
- **拆分**：参数化面板 = 拆分方式 按页数 N / 按书签层级（lopdf 大纲遍历，0=顶级、层级空自动取最深、无书签任务报错）+ 命名规则占位符 [原文件名]/[序号]/[页码]（`render_split_name` 与前端 pdfOps 镜像配双侧单测）+ 存入子文件夹 Switch（源文件名子夹，(2) 递增；关 = 直存所在目录）；拆分区间 (start,end) 闭区间经 `build_doc_from_pages` 复用页级提取。
- **页级编辑**：页码范围表达式（`1-3,5,8-`，`parse_page_ranges` 纯函数 + cargo test）驱动提取/删除（均旁写新文件，固定名重复执行 (2) 递增）；**旋转旁写** `<stem>_旋转<eff>.pdf` 不再原地覆盖原件（eff = 顺时针等效度数 90/180/270，tmp+rename 原子保存，`run_rotate` 抽 `rotate_pdf_file` 配真文件单测）；菜单收敛三项 = 顺时针 90°/旋转 180°/逆时针 90°（原「逆时针 90°」与「270°」数学等效重复已收敛）。
- **轻压缩**：对象去重 + 对象流化，旁写 `*_压缩.pdf`。
- **图片转 PDF**：PNG/JPEG 解码为 RGB8 → FlateDecode Image XObject，每图一页（对话框见 13.3 通用合并）。

### 6.2 PDF 加水印参数化

**组件与模块**：`pdf_watermark` 扩参 + `pdf/stamp.rs`（WatermarkOpts）+ PdfWatermarkDialog。

- 文字占位符 [原文件名]/[原文件夹名]/[页码]/[页面标签]/[日期时间]（页码 5 种渲染格式、日期 3 种）；字体 4 种（楷体/黑体/仿宋/等线，缺失回退 msyh 链，Arc 缓存）；8 色板；位置 = 九宫格 + 正反对角线（九宫格 = 边距偏移点，对角线 = ±45° 居中缩放 0.8，选中时字号/边距行禁用降灰）；透明度 0–10（ExtGState ca）；页范围 = 全部/奇/偶 + 自定义（`WmRange::Spec` 逐文档 `parse_page_ranges`，前端 parsePageSpec 同口径预演）；输出默认名 = `[原文件名]-水印`。
- UI = 单列纵排 + 标签列/控件列分别左对齐（np-wm-form 网格，§4.9 双列标准的本对话框级例外）；待处理清单置顶 np-pdfmlist（DragFileList 与合并对话框共用）；字号/边距自由输入 + 即时校验红字（单位 pt）；对话框参数记忆走 `settings.dialogPrefs`（13.4）。
- 位图按文字缓存（容量 4 条防串用）+ 按基准像素量自适应 2–4× 超采样防放大/打印发糊。
- **实现坑（已被 E2E 锁定）**：九宫格 cm 必须按位图缩放（Image Do 画在单位正方形，否则渲染为 1pt 点）；RGB 平面必须逐像素交错（RGB RGB…）——逐通道平面布局会被 pdf.js 读成三条横向色带。
- [页面标签] v1 以页码代替（/PageLabels 解析后续）。

### 6.3 合并扩展（混列/按文件夹/空白页）

**组件与模块**：`pdf_merge` 扩参（mergeByFolder/autoInsertBlankPage/blankPagePosition）+ `PdfMergeEx` 任务（`run_merge_ex` 配 cargo test）+ PdfMergeDialog。

- PDF 与 jpg/png 图片混列、缺失源自动跳过；按文件夹分组合并 = 文件夹递归收集、各组输出 `合并结果-<文件夹名>-<时间戳>.pdf`；空白 A4 页凑偶数（审计底稿打印），位置可选 第1页之前/最后1页之后（lopdf 重建 Kids + Count）。
- 功能拆分：「合并为 PDF」（pdfMerge，条件 仅文件·≥2·pdf/jpg/jpeg/png，单一输出）与「按文件夹合并 PDF」（pdfMergeFolders，条件 仅文件夹·≥2）；右键不再丢多选（已选中项右键保持选集）。
- 菜单条件为声明式无法表达 OR 逻辑，有效性门槛在执行端（<2 文件且未启用空白页时提示）。

## 7. 办公批处理

**组件与模块**：Rust `office` 模块 + `fs/textops.rs` + 批量重命名 `lib/batchRename.ts`（纯函数配单测）+ DialogHost「批量重命名」面板。

- **Office/WPS 转 PDF**：PowerShell COM 派发（MS Office 优先、WPS ProgID 回退；转换引擎不打包——AGPL 系硬红线），旁写 `<stem>.pdf`，需已装 Office/WPS。
- **隐私属性清理**：zip 重打包抹 docProps（作者/公司/修订/时间等），旁写 `*_清洁.ext`，仅 OOXML 容器。
- **导出文本 TXT** 复用预览抽取管线；**编码转换**（utf8bom/utf8/gbk，encoding_rs）旁写 `_<后缀>.ext`；**CSV 合并**去重复表头、**文本合并**空行分隔，输出 UTF-8 BOM。
- **Excel 合并**（2026-11-12 参数集扩展，对标 WPS/Kutools/Power Query 调研定案）：双通道——全部源 .xlsx/.xlsm 且分表保留时走 **umya 保真通道**（跨簿克隆工作表，样式/合并单元格/列宽/冻结窗格/图表/图片原样迁移；载体簿 = 首个源文件清空后并入，规避 umya「空簿 + add_sheet」不登记克隆格样式的怪癖；图表公式随表名重命名经 `PlotArea::formula_mut` 统一重映射，写出 catch_unwind 兜底未建模结构）；否则 **calamine 数据通道**（xlsx/xlsm 源逐格迁移样式与数字格式 + 合并单元格回贴 + 日期写真实日期值，xls/xlsb/ods 纯值）。参数：模式（分表保留/纵向拼接）× 工作表范围（仅可见/含隐藏）× 表名规则（智能·仅表名/仅文件名，multi 按过滤后并入表数判定）× **表头行数**（拼接，默认 1，0 = 无表头全部按数据）× 去重复表头 Switch（0 行表头时禁用；去重 = 后续文件前 N 行整块与首文件相同才跳过——引擎此前未读开关值，2026-11-12 用户反馈修正）× 来源列（拼接：文件名/文件名·表；列头文案在表头首行，其余表头行留空）；关联禁用 = 整行降灰 + 控件真 disabled（is-off 仅样式可误点，2026-11-12 用户反馈「来源列没法选择」根因 = 默认分表模式下灰行仍可点且无效果）；模块 `fs/xlsx.rs` + `fs/xlsx_style.rs`（calamine Style→rust_xlsxwriter Format 映射 + FormatCache 指纹缓存）+ `fs/xlsx_split.rs` 共用；run_merge_core 配 cargo test。
- **Excel 拆分**（2026-11-12 新功能，对标 WPS 智能拆分/Kutools Split Workbook & Split Data）：四模式——按工作表（批量支持；xlsx/xlsm 走 umya 保真通道每表独立重读剥表，xls/xlsb/ods 数据通道）/ 按行数（每 N 行一份）/ 按列值（按显示值分组，空值归「(空)」组，首现顺序）/ 均分 N 份；**表头行数**（rows/value/parts，默认 1，0 = 不带表头；源前 N 行含样式复制到每份顶部，xlsx/xlsm 样式逐格迁移）；输出 = `<stem>_拆分` 子文件夹（可关直落源目录），重名 (2) 递增绝不覆盖；护栏 = 500 份/200 组/200 份、ROW_CAP/CELL_CAP；表信息轻命令 `xlsx_sheet_info`（表名/可见性/行列数/首行 48 格样本，50 万格预算）驱动拆分对话框选表与依据列选择器；对话框四段式 §4.9（清单/参数/note/页脚），rows/value/parts 强制单文件（Rust 命令层兜底）；模块 `fs/xlsx_split.rs`（run_split_core 配 cargo test：保真拆分回读断言合并格/列宽/冻结/表头加粗，数据级拆分断言日期保真与 numFmt 迁移、双行表头块）。
- **批量新建文件夹**：名单/序号模板（`{}` 占位按止号位数补零）两输入模式；预演纯函数 `lib/folderBatch.ts` 配单测（非法名/名单内重名标红、与磁盘重名按 (2) 递增与 `jobs::pick` 同语义）；执行 `create_dirs`（同步轻命令不入任务引擎，单次上限 500，Rust 端 available_name 兜底竞态）。
- **压缩**（菜单「压缩…」，格式 np-seg 三档）：
  - **智能默认名** `smartArchiveStem`：单对象用对象名（文件去扩展名/文件夹全名）、多对象用所在目录名，冲突自动 (2) 递增，手动改名即冻结（纯函数配单测）。
  - zip = 进程内 Deflate + **并行管线**（见下「速度实测定案」）+ 智能存储（图片/音视频/办公容器等已压缩扩展名 STORE_EXTS 直存提速）+ 条目显式带源 mtime（zip crate 缺 time feature 时默认 1980 纪元）+ AES-256 密码加密（WinZip AE-2 写侧；接收方需 7-Zip/WinRAR 等，Windows 自带解压不支持任何加密 zip）。
  - 7z = 经内嵌 7-Zip（-t7z LZMA2，可选 AES-256 密码 -p + 加密文件名 -mhe=on；密码缺失/错误以 FailReason::Password 回执）。
  - tar.gz = tar::Builder 叠 flate2 GzEncoder 进程内流式（条目 mtime 由 tar 头自带）。
  - **进度字节化同解压**（walk_stats 预扫 total_bytes + 64KB 分块拷贝取消点）；**压缩进度逐块真发（2026-12-16 用户反馈「压缩可以展示具体进度百分比吗？速度感觉也比直接用 7z 慢很多」，两问同根）**：zip 逐 64KB 块、tar.gz 经 `ProgReader` 在 append_data 读取途中、7z 经 `-bsp1` 百分比回调直发（三引擎此前只在每个源完成后发事件、run_zip_7z 干脆不接 em——单大文件/整目录压缩全程 0% 后跳 100%，进度僵死即「感觉慢很多」的主因）；逐文件 current_path 跟进（任务卡显示内层文件名）；7z 成功出口 done_bytes 收口到分母（7z 收尾以「99% + 空格清行」结束，不保证补发 100%）。**run_7z 切行修复**：7z.exe 进度输出用 `\r` 原地刷新（pipe 下整段无 `\n`），旧 read_until(b'\n') 把全部进度行滞留到进程结束且整块 blob 解析不出百分比——百分比回调全程不触发（7z 压缩与 rar/xz/bz2 解压进度恒 0 的第二根因），改 \n/\r 双分隔逐行分拣 `feed_line`（配单测）。**速度实测定案（2026-12-17 用户实测 4.2G/15533 文件「x-dir 压缩数分钟、7z 仅 40 余秒」驱动 redo，zip_bench 真机基准 #[ignore] 手跑）**：旧管线单线程 flate2，全量 4.2G 93.5s（45MiB/s）vs 7z.exe -tzip 44.0s——两病根：①**flate2 后端实为 miniz_oxide**（比 zlib-rs 慢一倍以上；旧定案「zlib-rs 经 lopdf/png feature 统一已生效」系误判从未激活），②单线程跑全程。修复 = ①Cargo.toml 给 flate2 显式开 `zlib-rs` feature（flate2 ffi 后端优先级 zlib-rs > miniz_oxide，zip crate 强制的 rust_backend 不挡路，纯 Rust 零 C 工具链，deflate/inflate 全局生效——tar.gz 压缩与全部解压同享）；②**run_zip 并行管线**：确定性遍历收集任务 → (核数-1) worker 条目级压缩（各自产出单条目内存 zip）→ 写线程按收集序 `raw_copy_file_rename` 合并（CRC/尺寸/方法/mtime 随源 central directory 原样保留，输出与顺序流式逐条目同构，三路径同构对拍由 zip_parallel_parity_with_sequential 锁定）；>64MiB 大文件写线程内联流式不驻内存；前瞻窗（head 推进驱动的 2w+4 任务窗口）限在途产出——首版字节额度记账有「后领任务抢光额度 → head 任务饿死」死锁（真机万级目录暴露、小树测试未踩中），窗内必有 head 产出 = 结构性无死锁（回归 zip_parallel_lookahead_no_deadlock）；单 worker panic 经 catch_unwind 降级条目失败不拖垮整包；AES 密码路径维持顺序流式（加密×合并叠加未经对拍）。**实测：全量 4.2G 93.5s → 22.2s（191MiB/s，4.2 倍），反超 7z.exe -tzip 44.0s（2 倍）与 -t7z 73s**；481MB dll 密集子集 5.6s → 2.7s（178MiB/s）。取消语义不变（半成品清理、条目级失败隔离继续整包）。**「压缩 100% 卡住」修复（2026-12-17 用户实测反馈）**：首版并行两处缺陷——①前瞻窗允许 worker 认领 >64MiB 大文件入内存队列（GB 级产物整驻 RAM 且与写线程内联双倍压缩，debug 构建放大成分钟级卡顿观感），worker 现按 inline_max 跳过大文件只走写线程内联；②done_bytes 记账在 worker 读侧（producer 抢跑 → 未落盘先显示 100%），记账移到写线程合并/内联侧（进度 = 真实落盘进度），写线程 File 分支改「先收已产出缓冲一律合并、绝不先内联再合并同条目双写」；BufWriter 8KB→4MB；XDIR_ZIP_TRACE=1 常驻轨迹日志（worker 认领/产出 + 写线程合并/内联分时打印，排障用）。**同名输出冲突** = 对话框内联红字（listDir 现有名集合）+ Rust 端 E_EXISTS 全量兜底；半成品 `<output>.tmp` 原子改名口径三引擎统一。**收尾段进度钳制（2026-12-17 私测6 实测「100% 卡住」观感复发修复）**：done 在最后一条目合并（纯内存操作）即到顶，而 BufWriter 4MB 冲刷 + fsync + 改名还在跑——大包收尾段进度停在 100% 十几秒（用户晨间反馈同观感残段）；sync_progress 上报口径钳 done ≤ total−1，管线在途永不上报真 100%，任务终态由完成事件呈现。
- **按规则归类**：前端编排（扩展名/修改年月分组建子夹 + 既有 transfer 移动）。
- **批量重命名 = 规则链范式**（参考 Smart File Renamer / Advanced Renamer 定案）：
  - 规则链可堆叠按序生效；4 大类 20 规则：添加（前缀/后缀/插入文字/加序号/加日期/父文件夹名）、替换（查找替换/替换扩展名）、删除（删除文字/删除指定字符/掐头去尾/去首尾空白）、转换（大小写/扩展名小写/简繁转换/转拼音/中文数字/补齐位数/数字加减乘除/日期格式化）；每条规则独立作用域三档（主名/整名/扩展名，ext 段更新跨规则链维护）。
  - 替换支持字面/正则全局匹配 + `$1` 捕获组；非法正则 = compileRegex 与引擎同源判定内联红字 + 该规则静默跳过。
  - 布局：上 = **四列文件表**（np-bren-grid：原文件名/新文件名预览/结果/路径；结果列 90px 定宽人话（将改名/无变化/错误，省略+title）；单一 grid 容器，表头 sticky，内容超宽整列撑宽 + 整表横向滚动；行级勾选参与、只看变更、改动片段 diff 高亮——`diffFragments` 最长公共前后缀标 accent 底色；添加文件 = 原生多选 → Rust `stat_paths` 补全元数据；删除选中 = 移除勾选行）；下 = 规则链（np-rchain 弹性内滚）；整体高度 min(58vh, 560px) 钳制，两区独立滚动；常用任务 chips 驻列表下方工具行。
  - 规则栏 = 添加规则/方案两触发钮（标准主操作蓝 + 计数对齐）；**添加规则 = 两栏二级分类面板 np-rp**（左 4 大类色点+数量，右名称+词槽句式预览，点规则加链尾）；**语句卡 np-rs 单行** = 把手+序号+类型词+启用开关+删除与词槽句式同卡一行（句式超宽行内横滚；**词槽句式即效果**，随参数自动切换）；**卡片指针拖拽排序**（setPointerCapture；NpSelect/输入交互不触发；React portal 冒泡防护：contains 守卫放行防 pointerup 被捕获吞菜单项 onClick；is-over 上缘指示线）；卡内字号统一正文 13px（高特异性 `.np-rchain` 前缀压 Emotion 运行时注入）；卡内控件辨识 = surface+发丝描边配方；空态 = 模板库 4 按钮。
  - **转换类引擎**：中文数字互转（进位+零位折叠+节间补零，≤1e12）、数字补齐 padNum、四则 arith（遍历名称内数字，除法两位小数）、日期格式化 reformatDates（识别 20261107/2026-11-07/2026年11月7日/带时间等写法统一重排）、简繁转换（opencc-js，子路径按方向）、转拼音（pinyin-pro，first=首字母、nonZh consecutive 原样保留）——两依赖均开源白名单，转换器惰性单例。
  - **删除指定字符 removeCls**：8 类字符勾选（空格/数字/汉字/大小写字母/中文符号/英文符号/非法字符）+ 删除/保留双模式；词槽 = ClsSlot 勾选面板 createPortal 到 body + fixed 定位随视口翻转。
  - **错误人话**：「改完后会与第 N 行重名」（批内冲突语义升级：改后撞未变更行 = 撞磁盘现有文件也提前报告）、「含有不允许的字符「?」」（illegalChars 定位）；扩展名保护、批内重名/非法名检测。
  - **方案保存/套用**：规则链存 `settings.renameSchemes`（随 settings.json 持久化与配置导出）；「方案」面板 = 列表套用（withFreshIds 深拷贝重发 id 防串）/删除 + 方案名保存当前链。
  - **撤回入口**：footer「撤回上次重命名」常驻（无可撤回时 disabled + data-tip）——撤销栈顶为 rename 批条目且本次对话框会话未用过时可用，**只能撤回一次**（undoUsed 落锁，重开对话框恢复）；执行走 applyRenames（整批成功项合并为一条撤销栈条目，一次 Ctrl+Z 全撤）。
  - 规则纯函数 `lib/batchRename.ts`（RenameOp 判别联合 + newOp 泛型工厂 + planRenames 链式应用 + describeOp/diffFragments/illegalChars + REN_TEMPLATES 配 30 例单测）；对话框经 `useUi.openDialog({type:"batchRename"})`；输出一律旁写不覆盖原文件。

## 8. 图片处理

**组件与模块**：Rust `img/mod.rs`（image 底座 + oxipng 无损优化 + color_quant PNG8 量化——libimagequant GPL 红线不采用；kamadak-exif EXIF 方向烘焙；文字水印复用 `pdf/stamp.rs` ab_glyph 光栅化）+ `commands/img_cmds.rs`（任务引擎串行槽）+ `components/ImgDialogs.tsx` 五对话框（表单行复用 np-bren-* 基类）+ `lib/imgOps.ts`（IMG_EXTS/拼图输出名纯函数配单测）+ 功能库「图片处理」组五条目。

- **压缩**：Auto（JPEG→JPEG@质量、PNG→PNG8、其余→JPEG）/ JPEG / PNG8 / 无损优化，旁写 `*_压缩.*`；质量档在 PNG8/无损/非 JPEG 目标下禁用降灰（Rust 端本就不读）；「智能」策略遇纯 PNG 清单禁用质量行。
- **水印**：文字/贴图 × 平铺45°/九宫格角标（`img::stamp_at_pos` 复用 pdf::stamp::WmPos，对角线码回落右下）× 不透明度 0–10 滑杆（与 PDF 水印统一口径）× 大小三档 × 8 色板（WatermarkOpts rgb/pos IPC 双端同步，色码经 `pdf::stamp::parse_color` 同源解析），输出保持原格式旁写 `*_水印.*`。
- **格式转换**：PNG/JPEG/BMP/TIFF/ICO(≤256px)/WebP 无损；EXIF 方向可烘焙（默认开，顺带抹除位置元数据），旁写 `*_转换.*`。
- **尺寸调整**：百分比(1–800)/指定宽/指定高(≤20000px)，宽高比恒定，Lanczos3/Triangle 两档 + 仅缩小开关，旁写 `*_缩放.*`。
- **宫格拼图**：4–36 张 → 列数 2–4 × 格子 512–1024 × 间距 0–16 网格画布；裁切填满/完整留白；白/黑/透明底（透明强制 PNG，JPEG 项禁用降灰不再静默回退）；输出 `拼图_yyyymmdd_hhmmss.png` 重名自动 (2)；清单即拼合顺序（超 36 张截断提示）。
- 全部功能旁写不覆盖原文件、批处理上限 200 张（拼图 36）；参数界面统一规范见 13.3/13.4。

## 9. 压缩解压与工具箱

**组件与模块**：Rust `fs/archive.rs`（zip/7z/tar 系逐条目）+ `fs/sevenzip.rs`（内嵌 7-Zip 兜底引擎，防 zip-slip）+ `fs/analyze.rs`（SHA-256 重复指纹/目录体积/双文件夹比较）+ `commands/archive_cmds.rs`/`analyze_cmds.rs`（async + spawn_blocking）+ `components/AnalyzeDialogs.tsx` + `preview/ArchivePreview.tsx`（解压工具行）。

- **解压**：格式 = zip/7z/tar/tar.gz/tgz/gz 进程内 + **rar（含 .partN.rar 分卷）/xz/bz2 经内嵌 7-Zip**（官方未修改 7z.exe/7z.dll 25.01 随 resources 分发，例外资产已备案——见 opensource.md §4）；多文件包解到 `<dest>/<包名>/`（gz/xz/bz2 单文件流旁写内层名，重名自动 (2)，走任务引擎）。
- **解压集中修复批（2026-12-16 用户反馈「很多用户提出解压有问题」+ 高强度测试暴露，6 处）**：①**加密 zip 完全不可解**——引擎不带密码参数、错误不分类（need_pw 恒 false）永不弹密码框，现 zip AES-256/ZipCrypto 经 `by_index_decrypt` 解密（自家加密 zip 可自解），无密码/错密码（CRC 失败归并密码档）结构化 reason=password 驱动弹框重试；②**.tar.xz/.txz/.tar.bz2/.tbz2 必败**——单流旁写名按剥全链 stem 猜（x.tar.xz→x）与 7z.exe 实际产物（x.tar）错位报「旁写失败」，改解包后**探测包装目录实际产物名**旁写（不猜测，同类错位免疫）；③**Windows 非法字符条目整包失败**——Linux/macOS 打包合法含 `? * " < > |`/冒号/段尾点空格/保留设备名，File::create 失败 = 整包中断，现 7-Zip 同语义净化落盘（`safe_entry_rel`：非法字符→`_`、段尾点空剥离、CON/COM1 等加 `_` 前缀；仅 `..` 段维持跳过计数回执）；④**父目录推导错位**——条目名恒 `/` 分隔而 `parent_of` 按 `\` 找父（target 混合分隔符错位），无显式目录条目的包（Linux/macOS 常见）解压必报「找不到路径」，改从 rel 自身 `/` 结构推导父链；⑤**目录条目尾斜杠误拒**——净化把 `src/层0/` 的空尾段判非法跳过 = 空目录丢失/目录 mtime 失还原，改剥尾斜杠保留（目录语义由 is_dir/entry_type 判定）；⑥**解压进度从未上报**——`run_extract` 未接 EmitterState，前端进度恒 0%，现接 `filetools::ProgressSink`（EmitterState 实现之，测试 NullSink 同 filetools 口径）节流真发 + 64KB 分块拷贝内取消点（此前巨条目中途无法停）。另：**解压产物 mtime 还原**（zip DOS 时间/tar 头秒/7z 条目 FILETIME→SystemTime；目录后置按创建逆序回写防子项写入覆盖；此前恒为解压时刻，Explorer/7-Zip/WinRAR 同语义保留）。解压 IO 全程 256KB 缓冲（BufReader/BufWriter）。
- **完成后窗格定位（2026-12-16 用户需求「压缩或者解压成功之后，窗格要直接定位到结果文件」）**：后端 ZipFiles/Extract 分支经 **JobDone.items 回传产物路径**（复用 copy/move 的 TransferPair：from=压缩包、to=输出包/包目录/旁写文件；zip 仅零失败回传——7z 失败路径输出已删、部分归档交失败回执交代；取消不回传；items 对 copy/move 撤销栈语义不变，zip/extract 无既有消费方互不影响）。前端 `stores/jobs.ts::revealArchiveResults`（job-done 主监听 + done 先于 register 补漏两路共用）→ `lib/reveal.ts::revealJobOutputs`：**正在浏览目标目录的窗格标签整组置选并滚动定位（首个可见）**，无窗格浏览时导航活动窗格过去；落点选取纯函数 `pickRevealTabIds`（normKey 归一，配 vitest）；时序沿用 reveal.ts 单点口径（选中先行不依赖分页、pollRevealEntry 3s 窗口）。灵动岛回执「打开」按钮保留。
- **高强度往返测试基线（cargo test，archive.rs）**：①多层深树 zip 往返（3×3×3 分支 + 每层散文件 + 空目录保留 + CJK/空格名 + 超长路径 >260 字符）走完整 `run_zip`→`run_extract` 任务管线，逐文件 SHA-256 + 目录集合 + 大文件 mtime（±2s DOS 粒度）全等；②大体积不可压 48MB 随机（xorshift 确定性生成）+ 可压 32MB 全零往返一致；③tar.gz 往返同口径 + 条目 mtime 秒级；④7z.exe（LZMA2）压缩往返（缺失跳过）；⑤加密 zip 三态（正确/无/错密码）+ mtime 还原 + 非法字符净化 + run_extract items 回传/取消静默回归。测试临时目录带启动清残（Windows pid 复用 + 失败测试未清理 = %TEMP% 残骸撞名，available_name 偏名抖动）。
- **入口三处** = 右键「解压到此处」/「解压到…」（目标记忆 `settings.extractDestDir`）+ 预览面板工具行双钮。
- **进度字节化** = 解压前预扫清单求 total_bytes（zip central directory / 7z 两遍开包 / tar 流式无分母 / 7z.exe -ba -slt 声明尺寸 + -bsp1 百分比映射），64KB 分块拷贝取消点（单大条目可即时停）。
- **条目级回执** = zip-slip/解码失败条目计数经 JobProgress.note → JobDone.note 回执「已跳过 N 项非法条目」不再静默。
- **加密闭环** = 解压失败 reason=password → np-input 掩码密码框带密码重试一次；成功回执带「打开」目标目录动作（IslandReceipt.action）。
- **查找重复文件** = 同体积粗分 → SHA-256 指纹成组，统计头 + 导出 CSV，默认勾选每组副本、删除走回收站。
- **清理空文件/空文件夹** = `scan_empty` 递归扫描（0 字节文件 + 字面空目录——只含空子目录的父目录不算，防误删），两组默认全选勾删走回收站、上限 MAX_FILES 护栏。
- **空间分析 = WizTree 式矩形树图改版**：上色块图（`lib/treemap.ts` squarified 纯函数〔面积 ∝ 体积、最差长宽比不劣化的行扩充判据，零尺寸项不入图〕配 vitest 5 例；主题蓝单色 + 浓淡随体积占比分级——sqrt(占比) 压缩动态范围注入 `--tm-bg/--tm-bd`，color-mix 按 `--np-accent` 取色；ResizeObserver 测量容器重排；点击文件夹色块下钻〔面包屑栈回退〕、点击文件色块选中）+ 下体积条清单（TreeSize 式一行读全 + Checkbox 勾选 + 类型图标跟随「真实图标」设置〔realIcons 开 = Rust 提取位图，关 = fileIcon 语义色〕+ 体积占比列）；footer「删除选中（回收站）」走 deletePaths（弹窗内已确认跳过二次确认）；标题行合计体积与项数；Rust dirSizes 零改动（下钻即重查子目录）。
- **文件夹比较** = 相对路径对齐三段差异（A 独有/B 独有/内容不同，体积+mtime 判据），独立勾选 + 双向覆盖复制同步（走 transfer 冲突流程）+ 删除多余回收站动作；上限护栏（MAX_FILES/MAX_HASH/MAX_GROUPS）防病态目录。

## 10. 截图与贴图

### 10.1 架构与会话

**组件与模块**：Rust `commands/shot.rs`（常驻覆盖窗：启动 2.5s 后预热建 `shot` 窗隐藏 idle，会话经 `shot-session` 事件下发、`shot_ready` 回执 show，收场=hide 不销毁，热键重按=就地重拍）+ `shot_dxgi.rs`（DXGI Desktop Duplication 捕获 ~110-160ms 失败回落 xcap/GDI）+ EnumWindows 窗口枚举 + clipboard-manager 写位图 + global-shortcut 热键；前端轻量入口 `shot.html`+`shot/boot.tsx`（截图族四窗共用，不加载主界面 bundle，按 `window.__BOOT__` 分流）+ `shot/ShotOverlay.tsx` + `shot/PinWindow.tsx` + `shot/annot.ts`（选区/箭头/命中纯函数配 vitest）。

- 选型定案见 REQUIREMENTS §3.6（GPL 系截图应用全被红线打回，截屏引擎 xcap + 交互自研）。
- **会话数据**走 `%TEMP%/xdir_shot/` 唯一名 `session_{seq}.bmp`（BMP 编码 memcpy 级 + 唯一名防 WebView2 资源缓存）+ asset protocol 加载，不经 IPC 传大图，收场即清；全链路物理像素（×`__BOOT__.scale` 换算）。
- **贴图建窗必须放专用线程**：`WebviewWindowBuilder::build()` 在主循环自身执行路径上（同步命令内联 / run_on_main_thread 投递均实证）与 WebView2 建窗握手互等永挂——曾致贴图静默无效果 + WebView2 线程拥塞 + 覆盖窗看门狗连挂全挂；修复 = `std::thread` + 60ms 让 end_session 停靠先落地，build 内部派发落到空闲主循环完成。
- **贴图时序「蒙层在场盖住建窗期」**：spawn_pin_window 不先 end_session，贴图窗 show 后发 pin-shown 事件，前端先挂监听再触发建窗、事件到达（或 2.5s 兜底）才收蒙层——贴图原地顶替选区、遮罩随后退场。
- 热键注册由前端驱动（启动 + 设置变更调注册命令，冲突回执）；`hotkeys_sync` 单点全量重建（截图 + cliphist 回调按 id 分发，前端组装统一走 `lib/hotkey.ts` 的 `hotkeySpecs()` 防漂移）；scope `"system"` = 系统级热键不经 onGlobalKeyDown（keyboard.test 不强制覆盖）。
- 共用核心 `spawn_pin_zoomed(app, &PinSpawn{..})`——滚动长图 `shot_pin_file` 同走（命令内联建窗的死锁隐患一并消除）。
- **启动性能批**：shot 覆盖窗（2.5s）与 cliphist 浮窗（+1s）预热拆两个 run_on_main_thread 派发（同闭包连续建两窗停顿叠加成一次长卡顿）；`shot_save_prefs`/`cliphist_save_size` 改 async + spawn_blocking（settings.json 可达上百 KB，RMW 不占主线程）。

### 10.2 标注工具

**组件与模块**：ShotOverlay（进会话默认预选光标下窗口/选区/标注/马赛克/模糊）+ composite 离屏画布（底图+标注按序压平，马赛克/模糊取其像素）。

- 标注色板 = 画布内容色随图保存，非 UI 语义色不适用 `--np-*` 禁令（同 fileIcons 逻辑）；阴影/边框宽度 = 数字滑块连续调节（阴影 0~30px、边框 0~10px）并持久化；边框颜色独立色板（黑默认，与标注色板解耦）。
- **工具栏定案：设置类一律点击即弹面板，不做图标随动切换**；画笔/马克笔合并一钮（点击 = 激活笔族并弹 pen 面板）；**马赛克/模糊合并为一钮**（点击 = 激活打码族 + mask 面板：首行类型 + 次行区域形状）；箭头样式 = `Shape.head`（line/solid/hollow）× `Shape.line`（solid/dashed/curve），ArrowGlyph SVG 预览与 drawShape 几何同源（arrowWingsAt/arrowCurveCtrl 纯函数配 vitest）。
- **空心箭头**：杆止于翼基线（`arrowBaseAt` = 尖沿轴回退 headLen×cos25°）、两翼开放描边不画底边（旧画法空腔被底边闭合填满看不出空心）；面板预览同口径。
- 图标定案：滚动截图 = 自绘 `ScrollShotGlyph`（「竖屏圆角矩形 + 内嵌上下双向箭头」，lucide 无此组合）；序号 = 自绘 `StepMarkGlyph`（居中纯单徽①，无 + 号）；箭头工具 ArrowUpRight→MoveUpRight（视觉尺寸一致性）——自绘均按 lucide 风格（24 viewBox/stroke 2/圆角端点/currentColor），先例非 lucide 不走 AppIcon。
- 行 2 顺序 = 颜色/线宽/阴影/边框/贴图/滚动/OCR + 行尾三钮 = 保存→关闭（红 X 常显 np-shot-danger）→复制并关闭（Enter/双击同效）。
- **选区 OCR 文字识别（2026-11-19 新功能）**：`shot_ocr(x,y,w,h)` 命令（与 shotCopyCrop 同口径 = 选区整数物理矩形）从 SESSION_FRAME 进程内裁剪 → `encode_png_fast` → `spawn_blocking` 跑 `cliphist::ocr_png_text`（Windows.Media.Ocr 系统组件零新依赖；纯识别**不写剪贴板**）；**结果面板可编辑**（2026-11-19 用户定案）：识别完成弹出浮层卡片锚定工具栏正下方（渲染后钳屏，下方放不下翻上方），textarea 自动聚焦可编辑，「复制全文」经 navigator.clipboard 写入 + HUD「已复制 N 字」，Esc 收面板不退出截图；快捷键 Ctrl+O（shortcuts.ts `shot-ocr` scope=system）；识别中按钮 Loader2 转圈（复用 `np-spin`）disabled 防重复；错误 HUD 2.5s（无会话/矩形不合法/未识别出文字/无引擎——无引擎提示加语言包指引）；面板开着 Esc 优先收面板。无帧路径 cargo test 锁定（`ocr无会话帧时报错不panic`），识别本体真机测试 `ocr_recognizes_rendered_text` 门闸。**结果文本规整 + 等宽呈现（2026-11-23 用户反馈「字符间距有点大，是不是空格太多了」）**：Windows.Media.Ocr 对中文截图常在汉字/全角标点乃至西文与汉字之间吐出成串 ASCII 空格（识别噪声，非排版语义）——`cliphist::normalize_ocr_spaces` 在识别出口统一规整（连续空格段任一侧邻接 CJK〔汉字/扩展/兼容/假名/谚文/CJK 符号标点/全角形式〕即整段去除，两侧均非 CJK 的西文词间空格原样保留，全角空格 U+3000 视为显式排版意图不碰，换行结构不动），面板显示与复制全文、剪贴板通道同受益；结果面板 textarea 换等宽字体栈（Consolas/Cascadia Mono/monospace，与 kbd/代码预览同源）字符列位对齐；`normalize_ocr_spaces_rules` cargo test 锁定规则。
- **选区 GIF 录制（2026-11-19 新功能）**：工具栏「录制 GIF」钮（滚动截图旁，lucide Film）两段式入口（`shot_gif_begin/launch` 镜像滚动，选区 ≥96×80）；**参数定案 = fps 8/12/15 浮条可切默认 12（待命/录制中点击循环切档下一帧起生效）+ 选区原始物理尺寸不缩放 + 单次 120s 上限自动收场（计时从点开始起只计真实录制时间，待命/暂停不计时）+ 底部进度条可选默认开（待命态可关）+ **停顿保留秒数可设**（2026-11-20 用户需求「录制前可设置」：浮条「停顿 Ns」chip 循环 1/2/3/5/10，`keep:N` 动作 + `GIF_STATIC_KEEP` 原子，收尾静止段压缩读取，收尾时生效）**。**四态浮条（2026-11-19 用户定案「点开始才录」；2026-11-20 用户需求「增加暂停、取消、保存按钮」扩暂停态）**：待命态（遮罩框定区域不抓帧不计时，Enter=开始）→ 录制态（红点脉冲 + 时长/帧数/实时体积 + **暂停/保存/取消** 三钮）→ 暂停态（红点静止降透明 + 「已暂停」+ 计时冻结不抓帧，继续/保存/取消）→ 生成中态（开启进度条时逐帧合成期间禁操作）。录制循环（`shot_gif.rs`）= xcap `capture_region` 实时抓选区 → `gif::Frame::from_rgba_speed`（ NeuQuant 逐帧独立调色板，speed 10）→ `gif::Encoder` 流式写 `%TEMP%/xdir_shot/gif_{millis}.gif`（内存只持一帧）；帧延迟 10ms 厘秒取整的漂移经余数累加补偿（`gif_delay_cs` 纯函数 + 编码解码 roundtrip 配 cargo test）；帧延迟下限 2cs（浏览器对 <2cs 按 10cs 处理的通行约定）。**暂停计时口径**：录制时长 = 已落账时长 + 当前段起点（暂停时落账、恢复重开段），恢复时 `last_cap=None` 重置帧延迟基点（暂停时长不得计入首帧延迟，否则回放卡一大拍）；`GIF_PAUSED` 原子 + `pause`/`resume` 控制动作，跃迁即时发 `shot-gif-progress`（带 `paused` 字段）供浮条换面。**浮条窗宽 480**（2026-11-20 用户反馈「开始按钮被遮挡/tooltips 不完整」：滚动条 310 固定宽装不下 GIF 按钮组，`bar_layout_sized` 参数化定位算法单一来源、滚动条默认 310×44 不变）；**busy 只作防双击、命令回执即复位**（同日反馈「点开始后无法退出」根因：start 成功后 busy 恒 true → 录制态按钮全 disabled 且 Esc/Enter 通路被拦；状态权威 = Rust phase/progress 事件）。浮条复用 shot-bar 常驻窗（boot 换装 `gifbar` → `GifBar.tsx`），Enter=保存、Esc=取消；每秒 `shot-gif-progress` 事件。结果窗复用 shot-result（boot kind="gif"）：img 原生播放动画，按钮组 = 打开所在文件夹（`shot_result_reveal` opener reveal）+ 保存（`shot_result_save` kind="gif" 走 GIF 过滤器默认名 GIF录制_{stamp}.gif），复制/贴图对动画不适用不显示；窗销毁清临时文件（保存的是副本）。互斥 = `GIF_ACTIVE`/`SCROLL_ACTIVE` 双向拒绝（共享 shot-frame/shot-bar 窗与抓屏）。依赖合规：gif 0.14（MIT OR Apache-2.0，原传递依赖转直接声明）+ color_quant（MIT）零新增树版本；gifski（AGPL）红线打回（opensource.md §2）。**智能剔除重复帧（2026-11-20 用户需求「体积小很多」）**：静止帧（与上一**写入**帧精确字节等值）默认不写盘，时长并入下一变化帧的帧延迟（GIF 静止 = 帧停留，视觉完全一致）；静止超过 1s 兜底上限（`DUP_FLUSH_MS` = 1000，2026-11-20 用户第二轮定案「重复帧延迟 1 秒其余删除，节奏更连贯」，初版 2s 后收紧）补一帧 1×1 近零体积兜底帧，帧延迟全程 ≤1s——**用户提议的「重复帧保留 5fps」不采纳字面方案**：全帧编码下 5fps 重复帧仍要逐帧量化+占满帧体积（静止段体积收益仅 ~58%），延迟合并口径收益 ~96% 且视觉相同（决策纯函数 `dedup_delay` 配 cargo test）；暂停时长经基线平移不计入延迟（恢复时 `last_written` 前移暂停段）；录制停在静止段收尾时补 keepalive 把尾巴时长分段并入（每段 ≤1s，回放时长与节奏 = 录制所见，<100ms 微尾巴不补）；比对 = 上一写入帧原始 RGBA 克隆留存（量化原地消费缓冲，单帧 memcpy 预算 <1ms）。**鼠标指针叠画（2026-11-20 用户需求「指针录制开关」，市场惯例默认开）**：浮条「指针 开/关」chip（待命/录制中可切，下一帧起生效，`cursor:on|off` 控制动作 + `GIF_CURSOR` 原子）；实现 = `GetCursorInfo`（句柄 + 屏幕物理坐标，per-monitor DPI aware 下与选区坐标系同源）→ `GetIconInfo`+`GetDIBits`（32bpp top-down）解码光标位图 → SrcOver 叠进选区帧（`blend_cursor` + `cursor_clip` 越界裁剪纯函数配 cargo test）；**句柄未变走 `CursorCache` 缓存**（免每帧 GetIconInfo/GetDIBits 建读位图）；彩色光标（Vista+ ARGB）直接混合、alpha 全 0 旧式光标用 AND mask 兜底透明度、单色光标（I-beam）按 ICONINFO 上 AND 下 XOR 经典公式绘制；叠画先于重复帧判定（光标动 = 帧变化语义正确，光标静止画面静止仍可剔除）；hbmMask/hbmColor 用完 DeleteObject；系统隐藏光标（flags 无 CURSOR_SHOWING）不画。浮条窗宽 560（指针 chip 入列后 480 偏紧）。**结果窗播放与尺寸适配（2026-11-20 用户反馈「预览要适合 gif 尺寸、支持播放」）**：① 编码器必须 `set_repeat(Repeat::Infinite)` 写 NETSCAPE2.0 循环块——**缺省不写循环扩展 = 浏览器只播一遍**，结果窗等进度条合成弹出时已播完呈静止帧（「不支持播放」表象根因）；录制与进度条合成两处编码器都要写（`encoder_writes_netscape_loop_block` 单测锁定）；② 结果窗尺寸按 GIF 宽高比开窗（旧版高恒取 80% 屏高 → 矮 GIF 大片空白）：内容 = 图 CSS 像素 + 视口 padding 24 + 状态条 43，宽钳 [520s, 屏宽-32]、高钳 [160, 屏高-120]，钳小后靠前端初始缩放兜底；③ 预览播放控制 = `GifPlayer.tsx` Canvas 播放器（WebView2 内置 `ImageDecoder` 逐帧解码 + rAF 时间轴，零新依赖）：暂停停当前帧、恢复从当前帧继续不重头（空格/按钮），**逐帧解码不缓存**（千帧级长录制缓存位图上 GB；单帧 LZW 2-10ms，15fps 预算充裕）；`typeof ImageDecoder` 探测缺失回退 `<img>` 原生动画；首帧绘出才 `shotReady`（提前 show 闪黑屏同 img 口径）；初始缩放 GIF 分支整体适配（高也进视口），长图仍只适配宽（2026-10-29 定案不变）。比对基线与子帧状态内聚于 `DeltaEncoder`（基准测试复用同管线）。**帧间差异编码（2026-11-20 用户需求「帧间差异编码」= 空间维去重，gifsicle -O 同源思路）**：`DeltaEncoder` 维护观看画布（上一写入帧量化 RGB 3B/px = 解码呈现色）+ 画布索引 + 当前调色板 + 上次捕获 RGB（真静止快判定基线）；变化盒 = **双口径交集**「内容变化（raw vs 上次捕获，量化 ε 不算）∧ 观看变化（raw vs 画布量化色）」——只用观看口径会让高熵内容的 ε 误差铺满全幅（子帧退化为全帧，基准场景 B 实测暴露后修正）；盒 <70% 画幅且调色板不陈旧（真变像素平均平方距离 ≤1728 ≈ 每通道 24）→ 子矩形帧（disposal=Keep 保留画布，**盒内未变像素复用画布索引逐位零闪烁**、真变像素最近邻旧调色板、调色板按实际用索引压缩 768B→几十字节），否则全帧重建调色板；静止兜底帧/录制尾巴 = 1×1 画布同色帧（近零体积，替代全帧重量化）+ **静止段压缩收尾**（2026-11-20 用户三轮定案收敛为「**重复帧保留 1 帧 + 支持设置停顿几秒**」——初版每帧 1s 口径下 10s 静止拖 11s，第二轮段首单帧 ≤1s 压得太狠显快进，第三轮定稿）：收尾对临时盘文件做 GIF 块级字节重写（`scan_gif_frames` + `compress_keepalive_runs`，不解码像素零量化损失）——连续 keepalive 段（1×1 尺寸识别）**每段只留段首 1 帧、其 GCE 延迟原位改写为设置的停顿秒数**（字节级补丁不解码像素），内容帧与其余字节原样保留；顺序 = flush → 压缩 → 进度条合成（合成以压缩后文件为输入，帧数/进度语义自洽）；**合成速度与预估**（2026-11-20 用户需求「提高导出速度或给预估时间」）：合成变化被构造性限定在「输入帧矩形 ∪ 底条增量」内 → `DeltaEncoder.push_hint` 只扫描提示矩形（小子帧输入扫描成本从全画布降到盒级，录制路径传 None 全扫描），`shot-gif-synth` 事件逐帧（≥250ms 节流）下发 done/total/**ETA 预估**（已耗均速外推剩余帧耗时），浮条生成中态实时显示「合成中 N/M · 预计 Xs」；解析异常保守保留原文件（`compress_keepalive_runs_collapses_static_runs` 单测锁定）；保留秒数经 `GIF_STATIC_KEEP` 会话原子参数化（录制浮条可设，见参数定案）。**实测（480×300@12fps 10s，`dedup_size_benchmark` 基准）**：静止为主 -98%（11627→139KB）、局部动态（光标/拖选语义）-98%（11602→140KB）、全帧动态持平零劣化；CPU 同步受益（子帧免 NeuQuant 免全帧 LZW）。配套：进度条合成链路 = 组合画布（子帧按 left/top 叠画、disposal Background 兜底清矩形）逐帧喂**生产 DeltaEncoder**（2026-11-20 用户需求「进度条平滑度可设」：底条步进三态 `bar:on`=平滑 40 级 / `bar:low`=跳进 10 级 / `bar:off`=关闭，浮条进度条 chip 循环切换 + `GIF_BAR_STEPS` 原子随 boot 下发；**实测步进粗细对体积影响 ±0.4%**——拖拽成本由「变化盒垂直拖到画布底缘」支配、条宽非主导，档位价值 = 视觉平滑度选择）——旧合成把每帧重编码为全画布，录制期子帧/兜底帧全部膨胀回全帧（2026-11-20 用户反馈「一个 gif 5.9M」，1323×739 × 73 帧实测）；新合成首帧全帧、后续自动产出「内容变化盒 ∪ 填充增量条」子帧，底条按 BAR_QUANT_STEPS=40 级画增量（连续微增量会把每帧变化盒拖成全宽×到底），无增量帧保持纯内容子帧；用户同文件实测 6.19MB→1.27MB（-79%）；前端 GifPlayer 走 Chromium ImageDecoder（组合帧）+ 原生 img 回退（均支持 disposal=Keep 子帧，标准能力）。**底部进度条**（待命态开关，默认开）：完成开启后逐帧合成——画布向下扩 8px（护栏 = min(8, 帧高)），第 i 帧填充宽 = w×i/total（回放到末帧恰好满格），accent 填充 + 深色轨道；两遍扫描（skip_frame_decoding 计帧 → RGBA 解码合成流式重编码），失败保留原 GIF 出结果；合成期间浮条「生成中」禁操作（`append_progress_bar` + `encode_with_bar` 配单测：扩高/半填充→全填充/延迟保留）。**体积三旋钮（2026-11-21 用户选定市场调研项 1/2/3「色数/lossy/缩放」）**：待命态新增三 chip——① **色数 chip**（`{256}色` 循环 256/128/64，`colors:N` 动作 + `GIF_COLORS` 原子，**开始录制后生效**）：自定义色数量化镜像 from_rgba_speed 语义（alpha 归一 + 独特色计数，≤档位走**精确调色板零损失**，超出 color_quant NeuQuant（MIT）；encoder 自动补齐 2ⁿ 表宽、LZW 最小码长随档收窄；进度条合成链路同档收窄）——实测 128 色 -18%/64 色 -32%（合成高熵内容，纯色 UI 收益更高）；② **有损 chip**（`有损 关/低/中/高` 四态循环，`lossy:off|low|mid|high` 动作 + `GIF_LOSSY` 原子，下一帧起生效）：giflossy --lossy 同思路自研零 GPL 代码——DeltaEncoder 双口径扫描的距离比较收敛进 `dist2_beyond` 单路径（平方距阈 0/64/256/900，0=字节级精确与旧语义逐位等价），容差内帧间微变按未变处理（画布保持上一帧呈现）；ViewerIdentical 跳过累计 ≥1s 补兜底帧（「帧延迟全程 ≤1s」不变式与重复帧剔除同口径）——场景 D 亚像素抖动（±2/帧模拟 ClearType/抗锯齿闪烁）字节级 11.7MB → 有损低 138KB（**-98%**，dedup_size_benchmark）；③ **缩放 chip**（`缩放 100%` 循环 100/75/50，`scale:N` 动作 + `GIF_SCALE` 原子）：**待命设定、会话开始定档**（GIF 头尺寸场中固定不可中切）——捕获后 `downscale_rgba` 区域平均重采样（分区法 floor..floor 每源像素恰计一次亮度无漂移），光标位图 `nearest_downscale_rgba` 最近邻缩放保线条锐度（CursorCache 缓存键 = 句柄+档位）、落位坐标随档折算——缩放50%+128色+有损中组合实测 -60%；三参数 begin 复位默认（256 色/容差关/原尺寸），boot 事件全量随发对齐常驻窗复用；浮条宽 640→840（三 chip 入列）。**浮条图标化 + 设置收纳（2026-11-22 用户需求「gif/长截图工具栏样式与截图主区域工具栏一致；gif 设置项收纳进设置图标，每项带图标」）**：① 动作钮全量切主工具栏图标语言（`np-shot-tool`，iconLg=20 + 语义色 primary/danger/ok 同源）——GIF 待命 = Play 开始/X 取消、录制/暂停 = Pause|Play/Save/X，滚动控制条 = Check 完成（ok 绿）/X 取消（danger 红），标签全走 data-tip（遮罩窗外渲染通道不受影响）；② 七个设置项（帧率/进度条/色数/有损/缩放/停顿/指针）收纳进齿轮钮（lucide Settings，开态 = sel 淡染 `on`）展开的 `np-shot-gset` 面板：行 = 图标 + 名称 + 当前值（muted 右对齐 tabular），整行点击循环切档（复用原 chip 回调），相位门控随原 chip（录制态只剩 帧率/停顿/指针），Esc 优先收面板再取消会话、生成中自动收起；③ **面板朝远离选区一侧展开**：boot 初始载荷/换装事件随发 `flipped`（`bar_flips_above` 纯函数 = `bar_layout_sized` 上翻分支单源化 + cargo test 与布局函数互证），下方停靠面板向下（窗顶锚定长高）、上翻场 `.is-up` column-reverse 面板在上 + 发丝线换边（`shot_bar_resize` 增 `h`/`up` 参数：up = 底缘锚定、顶缘上移差值并钳屏，行面屏幕位置不变）——面板永不遮进录制选区（遮罩/面板若盖选区会被 capture_region 拍进帧）；④ 测量链路扩展：宽仍取行实宽 16px 档量化（同相位只增不减），高取容器实高逐值比对（面板开合即变、无抖动源），boot 换装与相位切换双基线重置；⑤ **`shot_bar_resize` 旧宽度上限 = 当前窗宽（只能缩）修复**：录制文本逐秒增长/面板展开均需涨宽，上限改显示器宽-16（防逐秒抖动仍由前端 sentW 基线把关）；行高 42 + 边框 = 窗高 44 不变，`np-shot-gbar-fps` chip 样式族随收纳退役删除。**同日复报「浮条要居中；四周圆角样式与主截图工具栏不一样」二轮修复**：① **居中根因 = ready 落位覆盖自适应缩窗**——launch 预置 x 按 840/310 全宽计算，前端缩窗先于 ready 执行（同 webview IPC 顺序 + 主线程串行），ready 原子落位把已缩窄的窗口按全宽基准摆放，浮条停在左缘（设置收纳后内容 ~840→~380，偏移 (840-宽)/2 从不可见变显著）；修复 = `SESSION_WINDOW_POS` 扩三元组 (x, y, 预置宽)，ready 落位时右移「预置宽 - 当前实宽」的一半回中（缩窗/落位全程罩内无可见跳动；缩窗未落地时差值 0、其后的缩窗自带居中重定位，两种顺序殊途同归；滚动控制条同款同修）。② **圆角阴影对齐主工具栏**：浮条窗与卡片完全贴合 → CSS 阴影整圈被窗缘裁掉呈硬边无晕开——卡片四周加透明环留（margin 顶4/侧16/底28，纵横和均为 32）+ 专属紧凑阴影 token `--np-shadow-float(-up)`（0 ±4px 16px，浅 rgba(20,28,40,.16)/深 rgba(0,0,0,.45)，2026-11-22 新增 token）；上翻场 `.is-up` 整环镜像（顶28/底4）+ 阴影向上背向选区——**环留恒在选区外**（贴选区侧仅 4px），绝不吞录制区域点击（2026-11-20 tooltip 带教训口径的分寸：环贴边不进选区 vs 带悬在录制区内）；前端测量随之 w+32（左右环）/h+32（上下环），Rust 窗高全链 44→76（`BAR_CARD_H`/`BAR_RING` 常量 + 预热占位 840×76 + bar_layout 系列单测 76 口径）。**同日三轮复报「还是没有居中，工具栏背景太大」**：① **复用场尺寸重设竞态（真根因，二轮居中补偿被它吞掉）**——预热使首场即走复用路径，launch 40ms 等待后 `show_gif_bar_window`/`show_bar_window` 无条件 `set_size(840/310 全宽)`，把前端在 boot 换装时刚缩好的窗口**弹回全宽**（缩窗先执行、重设后执行），随后 ready 读到的是被重置的全宽 → 居中补偿差值归零 → 浮条停左缘；修复 = 复用场**绝不重设尺寸**（窗口尺寸自 2026-11-21 起归前端自适应链路所有：boot 换装 → 重测 → shot_bar_resize 回传，全程罩内；冷建分支才设初始全宽占位），gif/scroll 两处同修。② **窗体大底色**：`shot.html` 内联透明背景被 index.css `body { background: var(--np-bg) }` 按注入顺序盖掉（ScrollFrame 早有运行时强制先例）——环留区域透出的是 --np-bg 实底呈「大背景」；GifBar/ScrollBar 挂载即置 html/body inline background transparent。③ 宽度测量改量卡 offsetWidth（含 1px 描边，旧量行宽差 2px 右缘裁边；设置面板更宽时随卡），GifBar rowRef 退役。**同日四轮实测定位真因（PowerShell 驱动 Ctrl+Alt+A→拖选区→点 GIF→CopyFromScreen 截屏 + logs/x-dir.log 诊断行取证，此后 `shot_bar_resize`/`shot_ready` 保留「浮条自适应/伴生窗落位」日志行）**：① **居中真因 = `bar_layout(_sized)` 返回元组解构错位**——launch 预置落位宽度传了第 4 元素（高 152）而非第 3 元素（宽 1680），ready 补偿算出 `(152-480)/2 = -164` 把浮条往**左**推；修正解构 `(bar_bx, bar_by, bar_bw, _)`（gif/scroll 两处），实测预置 1680 实宽 480 → 落位 2029，选区中心偏差收敛到 ±16px 量化档内（上翻/下方两场截屏复核）。② **长截图浮条消失回归（11-21 预热引入）**：预热 `__BOOT__` 固定 gifbar 占位，boot.tsx 按 `__BOOT__` 一次性挂载组件——预热后首场 scroll 会话发 `shot-bar-boot` 时 GifBar 不监听、ScrollBar 未挂载 → 浮条永远罩内 → 长截图没有工具栏也无法退出；修复 = boot.tsx 增 `BarHost` 宿主常驻监听 `shot-bar-boot`/`shot-gif-bar-boot` 两路事件按载荷切换组件（异类会话重挂=状态全量重置，同类换装仍由组件自身 boot 监听处理），实测 GIF→滚动跨类切换浮条正确换装且居中。**同日五轮「工具栏底部白色区域」**：环留区画的白不是页面 CSS——**shot-bar/shot-scroll 的 WebviewWindowBuilder 漏了 `.transparent(true)`**，WebView2 表面本体白色、页面再透明也透不出去（预热 + gif/scroll 冷建共 5 处 builder 补旗；贴图窗 11 月起就有先例，「四周余量区透出桌面承载阴影」注释即此意）；前端 html/body inline 透明强制保留（防 index.css body 规则回填）。裁剪放大实拍复核：GIF/滚动两浮条环留区桌面透出、圆角阴影正常悬浮。
- **十字辅助线开关** `shotCrosshair`（默认开，设置 → 截图区 Switch；关闭时两条 DOM 跟随线整体不渲染，零元素零合成层；放大镜/取色不受影响）。
- **WASD/方向键微调**：跟随态/拖拽中 = Rust `shot_nudge_cursor`（GetCursorPos+SetCursorPos 移动真实光标，生成的 WM_MOUSEMOVE 由覆盖窗 pointermove 自然接管，前端零手动重绘）；已确认选区 = 前端整体平移选区框；Shift=10 物理像素大步，带修饰键组合不劫持；清单入 shortcuts.ts（scope system）。

### 10.3 序号标记与滚轮编辑

**组件与模块**：`shot/annot.ts` 纯函数群（nextStepSeq/shapeAt/adjustShapeProp/shapeBounds/stepBadgeColor/stepBadgeSize 等配 vitest）。

- **序号标记 step**：选区内点按即落（无拖拽草稿，徽标尺寸由线宽档决定）；数字按 `nextStepSeq(shapes)` 同一会话自动递增，撤销摘掉后自动回退复用；徽标 = 实心圆（标注色）+ 反差描边与文字（`stepBadgeColor` 按 WCAG 相对亮度 <0.6 配白/近黑）+ 直径随线宽档**与位数无关**（多位数收缩字号入圈）。
- **滚轮编辑（悬停指哪调哪）**：`shapeAt` 命中测试（线形命中**描边带**而非包围盒——大包围盒整面命中会遮挡下层标记；椭圆沿射线取边界点；曲线箭头贝塞尔 8 段采样折线；文字按 CJK 全宽 bbox；序号圈按直径圆域）+ `adjustShapeProp` 逐档调节（线宽 1~30、字号 10~80、序号 1~20、马赛克格 2~20、模糊不透明度 15%~100% = `Shape.alpha`）；滚轮上 = 增大；HUD 900ms；原生 wheel 监听（passive:false）；带 Ctrl/Meta/Alt 的滚轮不劫持。
- **撤销模型 = 快照栈**（旧「摘最后一个图形」在滚轮编辑后语义错误）：每次变更前完整快照，600ms 内连滚合为一阵；重新框选/跟随态按下清栈。
- **悬停选中框 + HUD**：live 层画 accent 虚线包围盒（`shapeBounds` 描边感知：线形半线宽/马克笔 3.5 倍/箭头含翼展/序号圈直径/文字 bbox/面形不外扩）；HUD 锚定选区内部中上方（无选区回退窗顶）。
- **滚轮记忆持久化**：逐类型默认值会话内立即生效 + 按键防抖 400ms 持久化（`shotStrokeW`/`shotTextFont`/`shotStepW`/`shotMosaicW`/`shotBlurAlpha`，挂载读回并按量程钳制）；宽度模型从三档预设索引迁移为逐类型连续值；`shot_save_prefs` 签名 = 单 JSON 参数白名单键补丁合并（规避 clippy 参数上限）；finish() 收场前 flushPrefs 立即冲刷未落盘的防抖批量。
- **标记增强批（样式全量 + 交互九项 + 显隐）**：矩形/椭圆空心↔半透明实心（filled 30%）、虚线扩展、矩形圆角（radius 0~24css）、箭头双向（two）、文字高亮底色/粗体/斜体、序号徽标三形（badge circle/square/plain）、马赛克/模糊圆形区域（round 内切椭圆）；交互 = 拖动移位（`translateShape`）、Alt+拖动克隆、Del/Backspace 删除悬停标记、1~8 换色（同步为新图形默认色）、双击已落文字回编辑态、Shift 绘制约束（正方/正圆/45° 吸附）、拖拽实时尺寸 HUD、Z 序置前/置后、悬停右键菜单 np-shot-markmenu；**按住 Tab 隐/放显全部标注**（按住制防忘恢复；隐藏态禁交互；隐藏仅显示层，导出仍含标注）。

### 10.4 贴图（Pin 窗）

**组件与模块**：`shot/PinWindow.tsx` + `spawn_pin_zoomed` 共用核心 + `shot_pin_drag_start/stop`。

- **贴图内容 = cropCanvas 精确选区**（含标注），不用 exportCanvas（阴影/边框装饰外扩会让贴图大一圈且偏移；装饰只属于复制/保存导出）；img CSS 尺寸 ÷ boot.scale（物理像素直接当 CSS 宽在 150% 缩放下 1.5× 溢出）。
- **视觉定案**：无可见描边（仅近不可见淡边给浅色内容边缘定义）+ 8px 圆角 + 双层柔和阴影（近距贴附 + 远距空间感）；阴影扩散 ≈52px → `pin_shadow_pad` 余量（图像区落位不受影响）；贴图页挂载时把 html/body 背景置 transparent（阴影余量区透明）。
- **拖动终案 = Rust 线程 6ms 轮询 GetCursorPos 直接驱动 set_position**（125Hz、读 OS 权威光标、与 WebView 事件投递完全解耦；JS 侧逐 pointermove 发 setPosition 的坐标快照过期抖动不可避免）；JS 只发会话起止两条 IPC，左键松开 GetAsyncKeyState 自动收场；滚轮缩放（Alt+滚轮 = 不透明度）。
- 右上角悬停浮现单关闭钮（圆形 20px 半透明黑底白 X，离开 180ms 退场；按下 stopPropagation 不抢拖拽）+ 右键菜单 np-shot-pinmenu 并存；Ctrl+P = 贴图快捷键；右键菜单点击放行（closest 守卫，防根节点 onPointerDown 先吞导致按钮 click 落空）。

### 10.5 快捷键清单浮层

**组件与模块**：`keysSide` 纯函数（配 vitest 5 例）+ np-shot-keys 覆盖层。

- 选区确认后展示半透明黑底键帽两列（10 行 = Esc/Enter/Ctrl+P/Ctrl+Z·Y/Del/Tab/1-8/滚轮/Shift/WASD）；按右→左→上→下取第一个放得下的边（侧边垂直居中、上下边水平居中，均钳屏内；下方末选且左对齐避让工具栏），四边放不下（近乎全屏选区）不展示；面板先隐藏渲染量实测尺寸再定角；pointer-events:none 不挡画布。

## 11. 剪贴板历史

### 11.1 架构与选型

**组件与模块**：Rust `cliphist.rs`（SQLite 存取/ingest/清理/watcher 启停/浮窗管理/直接粘贴）+ `commands/cliphist.rs` 七命令薄封装 + `clip.rs` 扩展（set_text/get_text/get_dib/read_block/parse_dib 纯函数配 cargo test）+ 轻量入口 `clipboard.html`+`src/clip/boot.tsx`+`ClipHistWindow.tsx`（独立浮窗不加载主界面 bundle）+ `lib/cliphist.ts`（纯函数配 vitest）+ 设置「剪贴板」页（HotkeyRecorder 复用）。

- 选型定案见 REQUIREMENTS §3.7 与 opensource.md §2（Ditto/CopyQ/PasteBar 全打回；clipboard-rs MIT 只作监听信号，内容读写走自有 clip.rs 保 CF_HDROP DropEffect 与 CF_DIB 性能先例；rusqlite bundled SQLite = 项目首个数据库，config/clipboard.db WAL，磁盘库失败降级内存库）。
- 监听 = clipboard-rs `ClipboardWatcherContext`（AddClipboardFormatListener 真事件，watcher 专用线程 + WatcherShutdown.stop() + 代际号防旧线程误清登记）；回环 guard = sha256 内容 hash + 3 秒窗一次性消费；去重命中置顶（Ditto 行为）。
- 护栏 = 文本 1MiB / 位图 20MB / 文件 500 条 + 容量（默认 500 钳 50–10000）+ 保留天数（默认 30，0=永不清），置顶豁免清理；敏感内容高置信跳过（PEM/AWS/JWT/GH·Slack·Google 令牌，手写匹配器零依赖）；排除应用 `cliphistExcludeApps`（watcher 前台进程比对命中即不入库）。
- 图片条目存 PNG 原图 + 缩略（image crate thumbnail，THUMB_EDGE 320 只缩不放；**不透明图编 JPEG q80**——比 PNG 小一个量级，随分页 dataURL 下发不撑 IPC；任一像素带透明才编 PNG，按**实际像素**扫描判透明而非颜色通道——剪贴板位图恒为 RGBA 源，按通道判定永远走 PNG），dataURL mime 按实际编码标注；`parse_dib` 接受 32bpp BI_BITFIELDS 标准掩码（WinForms SetImage/GDI 合成 DIB 常态布局）。
- 文件条目入库细分 kind：全部为目录 → dirs（fs::metadata is_dir 判定，失败归 files；write_back files|dirs 同臂回写 CF_HDROP）；链接/路径细分（is_url/is_existing_path 纯函数配 cargo test，回写仍按纯文本）。
- FTS5 全文 = clip_fts trigram 分词优先（任意子串含中文，触发器同步；**计数漂移才 rebuild**——不每次启动全量重索引）；≥3 字符走索引，短查询/拼音/来源 LIKE 不回归；拼音首字母搜索（py 列复用 `fs::search::pinyin_initials` 惰性 ALTER+回填）；来源应用记录 source 列。
- **过滤档图标化（2026-11-24 用户需求「剪贴板分类换成图标」）**：KIND_TABS 八档（全部/收藏/文本/链接/路径/图片/文件/文件夹）文字 chip 换 lucide 图标胶囊（Layers/Star/Type/Link2/Route/ImageIcon/File/Folder，iconSm 档），文字语义由 data-tip + aria-label 承载（§4.8 图标钮必须有可访问名）。
- 富文本保真 = html 列 + CF_HTML build/parse，回写双格式 CF_UNICODETEXT+HTML Format（`cliphistRichText` 默认开）；收藏分组 fav 列（豁免清理/排最前/「收藏」过滤档）；备份导入导出（Backup JSON，image base64 往返）；OCR 取字（Windows.Media.Ocr 零新依赖，识别文本写回剪贴板自然入库；2026-11-12 跑通修正——Buffer cast IDataWriter 必然 E_NOINTERFACE = OCR 此前从未真正出过结果，改 IBufferByteAccess 直写像素 + SetLength（直写不更新 Length，不设报 0xC00D7170）；blocking 裸线程补 CoInitializeEx(MTA)；引擎创建加已装语言包枚举兜底（statics 需 Globalization feature）；超 OcrEngine.MaxImageDimension 先等比缩到限内；真机单测 ocr_recognizes_rendered_text = PowerShell System.Drawing 渲染中文数字 → 真识别断言，无语言包机器经 create_ocr_engine 门闸自动跳过）；多选合并粘贴（merge_texts 按列表序连接，`ids IN` 精确取行）。

### 11.2 浮窗交互

- 常驻停靠屏幕外（-32700 防闪白；**伴生窗无感上屏体系（2026-11-21 用户报告「三入口黑屏闪烁，低配更明显」）**：截图主覆盖窗的「屏外停靠 + 首帧就绪才上屏」下沉到全部伴生窗——① 收场一律停靠不 hide（shot_gif `park_windows` / shot_scroll `park_session_windows`：SW_HIDE 令 WebView2 合成器离场，再 show 呈现旧白面 = 每场闪白的根因，GIF/长截图此前一直踩）；② 启动预热三伴生窗（`ensure_session_windows`：遮罩 shot-frame / 控制条 shot-bar / 长图预览 shot-scroll，占位 boot + 停靠 + 可见，首场即暖场）；③ 就绪门控（`shot_ready` 扩 shot-frame/shot-bar/shot-scroll 三标签 + `SESSION_WINDOW_POS` 落位目标在 launch 线程**换装事件前**预置防竞态；前端 ScrollFrame/ScrollBar/ScrollPreview/GifBar 首绘/换装双 rAF 回执 `api.shotReady()`；控制条焦点移入回执分支，预热首绘回执不抢焦点）；④ **主覆盖窗上屏反转**（低配黑屏实证修复）：「画好再长距离移动」在低配 DWM 有呈现间隙 → 移动/缩放前置到会话开场的透明空壳期（`begin_session` dispatch：set_ignore_cursor_events(true) + set_size + set_position，空壳期移动不可见），`shot_ready` 只恢复穿透 + 焦点；`SESSION_POS` 退役。取证：`flash_probe`（#[ignore] 手跑，30fps 区域连拍 + 亮度/帧差分析 + 异常帧落盘 %TEMP%/xdir-flash-probe/；本机实测上屏瞬间干净，UIA Invoke 截图按钮可做无接触触发）。**RDP 复测追加（同日用户远程实测仍一次黑闪，单帧级探针抓不到）**：上屏机制升级为 **DWM Cloak**（`set_cloak` = `DWMWA_CLOAK`，PowerToys 防闪同款）——窗口常驻罩内（DWM 持续合成不呈现），移动/缩放/换装全部罩内完成，`shot_ready` 只做一次「去罩」原子呈现：上屏瞬间零窗口系统调用、零移动、零 show/hide、不依赖 WebView2 透明（透明在部分远程会话渲染为黑）；`end_session` 与伴生窗收场（gif `park_windows` / scroll `park_session_windows`）改**原位罩住**不再位移，冷建回退亦然；90fps 探针（480×300 区域）复测触发→上屏→Esc 全程零暗帧，绝不用 hide()）；**长截图/GIF 启动提速 + 浮条样式统一（2026-11-21 用户需求「启动速度太慢；浮条与主截图工具栏统一规范」）**：启动慢双重根因 = ① 滚动/GIF launch 的「蒙层停靠确认」轮询仍查 outer_position ≤ -32000——Cloak 时代 end_session 原位罩住不再位移，条件永不成立，每场白等 500ms 超时；② begin 里「僵尸销毁」循环把预热窗每场全数销毁，迫使 launch 走 webview 冷建（300ms+/窗 + 120ms 冷建 sleep），预热体系形同虚设。修复 = 停靠确认改查 DWMWA_CLOAKED（`shot::is_cloaked`，原位罩住即摘离合成输出与「已离屏」同语义，10ms 轮询 500ms 兜底不变）、僵尸销毁循环删除（收场一律罩内待命无僵尸可言，复用 + 换装 + 回执门控旧内容零闪现），launch 开场对复用窗防御性罩住（收尾异常残留的可见窗先摘屏再回执上屏）——启动从 ~1.5s 级进入 ~100ms 级；浮条样式统一 = 值 chip（np-shot-gbar-fps）改主工具栏钮语言（透明底无边框 + 悬停 np-hover 浮现，min-width 56 防切档推挤保留）、状态 chip（np-shot-sbar-dir）去描边纯文字、动作钮（np-shot-btn）底色 np-hover→surface-2 悬停 sel→hover 对齐全局阶梯；**首帧确定性完整（同日用户复报「激活仍一次闪屏、然后才出十字线」，PixPin 观感定案）**：根因 = 首绘挂在 [ready] passive effect 上与去罩竞速——十字线/放大镜/胶囊 CSS 初始 opacity:0、由 redrawLive 尾部 updateFollowDom 点亮，去罩（双 rAF 后 shot_ready）先落地则窗口 surface 还是透明空壳，呈现次序 = 蒙版压暗先行、十字线晚 1-2 帧（用户感知的「闪一下再出十字线」两段观感）→ ShotOverlay 加载 effect 在 setReady 前**同步** redrawBase+redrawLive（comp 先压平定格帧，放大镜取像即有真像素；updateFollowDom 以 boot.cx/cy 点亮跟随层），蒙版与十字线同帧原子呈现；同轮就地重拍捕获余量 140ms→30ms（Cloak 原位摘离合成输出，不需要合成器追赶位移，旧余量纯叠加重拍感知延迟）；**预热首绘回执误去罩回归修复（同日用户报告「桌面左上角两块灰色区域」实绩）**：Cloak 重构把伴生窗预热从停靠屏外改为默认级联位+罩内隐匿，但 `shot_ready` 对伴生标签无条件去罩+show——预热首绘回执（`SESSION_WINDOW_POS` 无落位目标 = moved=None）也照去罩，三个预热窗（遮罩/控制条/长图预览）直接亮在主屏左上角，且会被后续截图捕获污染定格帧；修复 = 去罩/show/焦点全部收进 `moved.is_some()` 分支（moved=None 一律原位罩内待命），预热建窗补 `set_position(park_position())` 兜底（Cloak 万一失效也只落在屏外））；热键呼出 = 光标显示器居中上屏 + 抓取前台窗口为粘贴目标，失焦自动收（Ditto 惯例）；**置顶常驻态豁免失焦收窗**（np-clip-pinbtn，会话级不持久化；常驻态回写一律仅复制不关窗并页脚回执）。
- **直接粘贴**（默认开，可关）= 回写剪贴板 → SetForegroundWindow 恢复目标焦点（先转让再收窗）→ 60ms 后 SendInput Ctrl+V；恢复失败（管理员窗口/UAC）保持打开提示「已复制」降级。
- 键盘与搜索（2026-11-12 用户定案「折叠搜索」，取代早前焦点自卫方案）：**呼出默认折叠 = 顶栏右端一枚搜索图标（np-winbtn 基底 + np-clip-searchtoggle 右对齐与窗口钮成组）、不聚焦**——列表模式即刻全效（↑↓/WS 选择 · Enter 粘贴 · 1-9 取条 · Space 勾选 · Ctrl+P 置顶 · Del 删除 · Esc 关窗）；**键入任意字符或点图标展开**搜索框并聚焦（首字符经 pendingChar 补进搜索词；IME 组合首键 keyCode 229 = 仅展开承接组合文本、不插字符）；展开后 = 输入模式：可打印字符/空格/数字进搜索词，↑↓/Enter/Alt+1-9/Ctrl+P 仍作用列表；**Esc 收起并清词**（回列表模式），再按关窗；每次呼出复位折叠态并清词。**Tab/Shift+Tab 循环切换分类过滤**（2026-11-12 用户需求；全部/收藏/文本/链接/路径/图片/文件/文件夹八档循环，kind 变更经防抖效应自动重拉）。行内动作钮点击后持有的焦点由 keydown 路由回列表语义（Enter=合并/粘贴、Space=勾选，防二次触发按钮）。**全程不做焦点抢夺**——「快捷键与搜索框冲突」自折叠化起根除（焦点自卫宽限期方案整体退役）；页脚快捷键清单随状态切换（搜索聚焦中显示「输入即搜索 · Esc 收起搜索」）。
- **紧凑双行卡（2026-11-12 用户三方案比选选定方案二）**：卡片 padding 8/10→4/8、卡距 8→4（row shell padding-bottom）、body 行距 3→2，短文本卡 58→47px；动作钮 20→18px = meta min-height 同步 18px（gap×4.5，承袭 2026-11-07「display 切换不撑高卡片」口径）；缩略图上限 2.4→3 行高（fitThumb capH 与 CSS max-height 同步改）。**同日用户再定案「标签右上角、功能按钮右下角」**：类型 chip（紧凑 padding 2/5）+ 置顶/收藏标记在内容行右上角（np-clip-crow 行，chip 由预览 flex:1 顶到行右端），动作组独守 meta 行右下角（margin-left auto）；**挤压修正（用户报超宽缩略图裁掉悬停动作组）**：fitThumb 可用宽按 meta 行预算让位（现 180，chip 移回内容行后 meta 只剩 时间+动作组）；置顶/收藏标记悬停/选中态 display:none 退场（动作组含同款状态钮防双星并列，display 切换不占高）。
- 行 = 选中行对齐文件列表 np-row 口径（sel 淡染底 + accent 文字）；类型徽章 = 左缘 3px 类型色条（np-clip-kbar-*，透明占位统一缩进）+ 灰线性图标；序号列居中 + 斑马纹（`--np-stripe`，按数据序号挂 is-alt——虚拟列表 nth-child 随滚动翻转闪烁）；**图片行缩略图等比 + 尽可能大（fitThumb onLoad，2026-11-12 用户两次反馈定稿）**：在 行高 3（2026-11-12 紧凑双行卡定案 2.4→3）/ 卡片可用宽（卡片内容宽 − 序号列与间距 26 − meta 行预算 180（chip 移回内容行后 = 时间+动作组悬停态+间隙）− 卡片水平 padding 16，下限 120）上限内等比放大到最大，scale ≤ 1 保证**不超过图片本身尺寸**（自然 CSS 像素；早前 1:1 物理像素方案过保守——1068×197 只显示成小细条，弃）；旧版固定 95×67 盒 + object-fit cover 裁切变形亦弃；CSS 仅留 max-height 加载前兜底，宽度上限由 JS 权威——双重钳制会让 inline 尺寸失配变形；行高变化由虚拟列表 measureElement 自动重测；行悬停 = 主题蓝淡染；行内动作钮（置顶/删除）悬停与选中行常显。
- **自绘顶栏 np-cliptb** = 拖动区 + 双击最大化 + **条目计数徽标（np-cliptb-count，2026-11-12 自底栏移入：muted 小胶囊，多选时切换为「已勾选 N/total」）** + 置顶/最小化/最大化/关闭四钮（窗口钮 28px 密排成组，原生标题栏钮连排惯例）；最大化 = Rust MonitorFromWindow+GetMonitorInfoW rcWork 手动撑满工作区 + 记录恢复矩形（cliphist_set_maximized）；底栏 = **描边键帽快捷键说明（2026-11-12 用户三方案比选选定方案二：去外层 surface-2 胶囊容器、素底直接铺在页脚）**——每条快捷键 = np-kbd 键帽 + muted 动作词成组（np-clip-key，flex wrap 最多两行、column-gap 14），键帽经 `.np-clip-keys .np-kbd` scoped 覆盖为透明底 + `--np-border` 描边 + fg 字（编辑器提示风；设置页/全盘搜索等其余场景仍 surface-2 填充式 np-kbd 基方不变），**清单固定不随焦点态跳变（2026-11-12 用户反馈「快捷键又变化了」）**——常态清单（列表/搜索聚焦共用）键位一律取「任意状态都生效」口径：取条 = Alt+1-9（裸 1-9 仅列表模式生效，不作展示）、勾选 = Ctrl+点击（Space 列表模式同样生效）；仅勾选态与常驻态（Enter 语义不同）各自成清单，共三套；清空钮已退役（2026-11-12）——清空功能移至 设置 → 剪贴板「清理历史条目」：最近 N 天输入（默认 3，0 = 全部非置顶/收藏）+ danger 清空钮（confirmDialog 二次确认），Rust `clear_recent`（pinned/fav 豁免与容量清理同口径，`cliphist_clear_recent` 命令替换原 `cliphist_clear`）配 cargo test。
- **尺寸持久化** = 建窗 resizable(true)+min_inner_size(360×300)，页面 resize 防抖 600ms 经 cliphist_save_size 白名单补丁落盘（钳 360–1200×300–1500；最大化态跳过并锁 resizable）；上屏定位用实际窗口尺寸。**呼出安全钳制（2026-12-03 用户报「一激活占满整屏」）**：持久化尺寸曾把撑满态尺寸当普通值落盘、读回被保存侧上限钉死（实拍毒值 1200×1500 = 上限值本身，上限逻辑高比多数屏幕高 = 呼出必占满整屏）——呼出前按光标屏工作区（MonitorFromPoint+rcWork）钳到 90% 宽 / 80% 高（`cap_to_workarea` 纯函数配 cargo test；「撑满」语义由顶栏最大化按钮专门承担，浮窗常驻尺寸不应到屏级），钳后值就地回写 cliphist_save_size 自愈毒值；最大化态关窗 park 复位改读持久化尺寸（旧硬编码 460×540 出厂默认会冲掉用户拖拽值）。
- **焦点链**：开窗**不聚焦任何控件**（折叠搜索定案，2026-11-12）——原生焦点留在浮窗自身，点击窗外 Focused(false) 即失焦停靠；键入/点图标才聚焦搜索框（focus 与渲染同 tick 落位）；收窗把焦点还给呼出前窗口；顶栏设置钮 = 唤主窗直达设置面板「剪贴板」页（**park_clip_window 不做焦点归还且置于聚焦主窗之前**——顺序颠倒会被归还抢走前台，面板压在别的窗口后面）。**焦点看门狗（2026-11-12 用户反馈「点顶栏空白后点外部不再自动收」兜底）**：顶栏拖拽区的原生拖拽会让 WebView2 焦点状态错乱——浮窗可见但前台已易主，Focused(false) 可能不触发 = 事件路径单点不可靠。Rust 侧 400ms 看门狗：**gating = 呼出时刻（CLIPHIST_SUMMONED_AT）+ 宽限 1.2s，不吃 Focused(true) 置位**——实测 set_focus 已使窗口持前台（GetForegroundWindow 命中）时无焦点切换发生、事件不回调，以事件置位 gating 会永久 disarm（首版 SEEN_FOCUS 方案即因此失效，已弃）→ 前台非本窗 → 光标不在窗内 → close_clip_window；光标悬窗内不收（交互中）。Focused(false) 事件路径保留并加**光标在窗内豁免**（拖拽中「伪失焦」不误收——点顶栏移动浮窗不再被关，真实点离窗外才收）。复现/回归脚本 verify-out/_e2e_clip_autohide.mjs（真实 OS 点击：PowerShell 须 SetProcessDPIAware——DPI 不感知进程的 SetCursorPos/GetWindowRect 坐标被系统虚拟化缩放，点击会落错位置）+ `cliphist_debug_state` 诊断命令（状态位/前台/矩形/光标 + v 二进制代际标记，防测到旧二进制）。
- 「粘贴到当前窗格」= cliphist_paste_to_pane 回写 CF_HDROP → 唤主窗 → 活动 FileList.onPaste 同 Ctrl+V 路由。
- **预热不预取**：armed 门闸——停靠态挂载不拉整页 50 条（含缩略图 base64 MB 级 IPC），首次获得焦点才放行数据通道。
- 设置五键 cliphistEnabled/Hotkey/DirectPaste/Capacity/KeepDays（settings.json + toPlain 白名单）；np-clip-* 类全部在 index.css 定义（cssClasses 审计）。

### 11.3 性能与回归批

- **watcher 两阶段入库**：短锁查重（命中即置顶）→ 锁外编码（encode_image_payload，4K PNG 数百 ms）→ 短锁复核+落库+清理——旧路径持 conn Mutex 编码会冻住全部 cliphist 命令乃至主线程。
- **混合类型条目（2026-11-24 用户反馈「同时复制图片和文本没有处理混合类型」）**：Excel/WPS/Word 一次复制会同时放位图与文本两种格式，旧 `read_clipboard` 按 Files > Text > Image 硬优先只入一半（图或文丢一半）。现双格式合为**一条** image 条目（图为主、文本随行存 text 列）：随行文本参与 hash（同图不同文 = 不同条目）、可搜索（search_text + 拼音）、列表预览显示文本首行（缩略图仍显示视觉）；`ClipContent::Image` 变体加 `text: Option<String>` 字段。**回写双格式恢复**：clip.rs 新增 `set_image_and_text`（单次 EmptyClipboard 落 CF_DIB + CF_UNICODETEXT，失败窗口纪律同 set_image）——目标应用各取所需（Excel/WPS 取位图保格式，记事本取文本）。敏感凭据跳过对混合条目随行文本同口径；位图不可解析（罕见 DIB 变体）时随行文本不陪葬回落为文本条目。配 `mixed_image_text_entry_semantics` cargo test。
- **重命令 async + spawn_blocking**：list/write_back/ocr/get_image/export/import/merge_paste 全部离开主线程与 runtime worker（JS 侧 API 签名不变）。
- 四列惰性迁移（py/source/html/fav）合并为一趟 pragma_table_info；capabilities windows 必须含 cliphist（漏列致浮窗页核心事件 API 被拒）。

## 12. 全局功能

### 12.1 设置面板

**组件与模块**：Dialog 浮窗（np-settingsdlg）+ `components/SettingsPanel.tsx`（左分类导航 + 内容页）。

- 十三类 tab（2026-12-07 起）：外观/性能/浏览/文件操作/全盘搜索/截图/剪贴板/日历/着色规则/快捷键/配置/**更新历史**/命令参数（状态在 useUi.settingsTab，设置钮开「外观」页，开合与直达分类经同一状态驱动）。
- 行 = 标题+说明 ▸ 控件（`.np-set-row`）；分段选择走通用 np-seg；规则编辑区 = surface-2 凹陷面板；快捷键页数据源 = `lib/shortcuts.ts`（键帽 np-kbd）；配置导出/导入走原生保存框。
- 主题切换圆形扩散特效：View Transitions 从触发点 clip-path 圆形揭示新主题（`setThemeWithFx`），减少动效偏好/不支持时直切。
- 索引模式开关已移出设置（入全盘搜索面板状态条，见 4.3）。
- **缩放恒比外框（2026-12-07 用户需求「设置界面与主窗口界面的比例保持一致：内部缩放、外框尺寸比例不缩放」；同日审定推广至全部二级对话框，规范成文 ui-standards §4.7）**：WebView 缩放（`applyZoom` → setZoom）会等比放大固定 px 外框，占窗比例随缩放漂移——修复 = `applyZoom` 同步下发 `--np-ui-zoom` 根变量（缩放因子），设置浮窗宽度 `min(calc(720px / var(--np-ui-zoom,1)), 92vw)`、内容区高度 `min(calc(520px / var(--np-ui-zoom,1)), 66vh)` 按 1/zoom 补偿（vw/vh 项本就是视窗比例不参与补偿）：缩放只作用于内容，外框物理占窗恒定，与主窗口比例逐档一致。**同日推广**：DialogHost 四档宽度（批量重命名 1200 / 宽分析·PDF 族 680 / 解锁 560）与关于浮窗 680 同口径补偿；默认参数对话框经 token 半补偿 `--np-dialog-w: max(320px, calc(460px / var(--np-ui-zoom,1)))`（320px = 双列参数最小可用宽，§4.9 placeholder 预算护栏）；内容自适应浮层（菜单/Popover/tooltip）明确禁用补偿、独立 WebView 窗不适用。**同日三补（用户实测 175%「设置页不能看了」）**：设置/关于浮窗宽度改 `min(max(560px, calc(<720|680>px / zoom)), 92vw)`——≤125% 严格恒比、>125% 起保底 560 CSS（可用性优先于恒比）（2026-12-18 更新：关于浮窗升 880 基准/下限 640 与设置浮窗同宽档——用户「关于界面宽一点」，125% 档双栏各仅 258px 简介/URL 严重折行，详见 ui-standards §4.7）；`.np-settings` 挂 `container-type: inline-size`，框宽 <560 时左导航经 @container 折叠成 48px 图标列（搜索框/文字标签隐藏，导航钮带 data-tip 承载可发现性），把宽度还给内容区（175% 内容区 205→405 CSS）。
- **更新历史页（2026-12-07 用户需求「展示每一个版本的更新内容、版本号、更新时间」；同日增版本目录与致谢标记）**：tab id `uhist`（lucide History 图标），渲染 `lib/updateHistory.ts` 的 `UPDATE_HISTORY`（版本号/发布日期/notes 清单，新版本在前；notes 条目自带 ✨/⚡/🐛 分类前缀直接展示）；当前运行版本经 `getVersion()` 对比打「当前版本」sel 淡染 accent pill。**版本目录**：页首版本 chip 行（`.np-uhist-toc`，surface-2 pill、当前版本 chip accent 高亮、data-tip 带日期），点击 `scrollIntoView` 平滑跳转对应版本块（section 挂 id `uhist-<版本>`）。**仓库跳转（2026-12-07 用户需求「右上角留 gitee 和 github 图标，点击跳转开源地址」）**：目录区右上角两枚品牌图标钮（`.np-uhist-srcs`，GiteeIcon/GithubIcon），`openUrl(REPO_URLS.*)` 打开系统浏览器；品牌图形为 AppIcon 本体特例（lucide 已移除全部品牌图形，Gitee/GitHub 官方 logo 填充式内联 SVG 收编唯一出口，§4.5 品牌例外）。**目录区域结构性固定（2026-12-07 用户需求「版本目录区域固定住」）**：说明行 + 目录 chip 不参与滚动、版本清单放独立内滚容器 `.np-uhist-list`（`.np-settings-page:has(.np-uhist)` 定向改不滚动 + flex 布局，定制页「页面本体不滚动」同款）——内容永不经过目录下方，无穿透之虞。⚠ 实测教训：首版用 `position: sticky` 覆盖式方案，对话框滚动容器内部 backdrop-filter **采样失效**（computed blur(11px) 在位但滚过文字清晰穿透，transparent/渐变两背景皆然）——对话框内浮层勿依赖自身 backdrop-filter，改结构性布局规避。**日期紧跟版本号**（用户需求，去右缘 margin-left:auto 推挤）。**双语 notes（2026-12-07 用户需求「更新内容按中英文选择切换」）**：数据升级 `notes = { zh, en }`——生成器双语化：zh 行 = 分类前缀 + 双语短标题 + 中文描述；en 行 = EN 前缀（✨ Added/⚡ Improved/🐛 Fixed）+ 短标题尾部拉丁 token + 发行说明英文描述行（致谢（感谢@x）译作 (Thanks @x)；英文行缺失回落 zh；早期版本 EXTRA 直接给双语），渲染按 `settings.lang` 选择。**致谢标记**：条目内「（感谢@名字）」/(Thanks @名字) 经 `splitNoteCredit` 纯函数拆段、以 accent 主题色单独渲染（`.np-uhist-credit`）——致谢写在发行说明条目标题尾部（docs/release.md §3 约定），生成器透传；⚠ 生成器以模板字符串发射正则，ASCII 括号须双写反斜杠（模板转义吃掉单反斜杠，实测踩过）。**条目两行结构（2026-12-07 用户需求「标题和描述换行分开，描述小一些浅一些」）**：`splitNoteHeadDesc` 纯函数按分隔符拆行（zh = 「——」、en = 「— 」，无分隔符整条作标题）——标题行正文 13px（含分类前缀与致谢），描述行独立一行降辅助档 11px muted（`.np-uhist-note-title/.np-uhist-note-desc`）。**数据为生成物勿手改**：`node tools/gen-update-history.mjs` 扫 `dist-release/v*/release-notes.md` 重建（无说明的早期版本走脚本内 EXTRA 事实映射；日期取 latest.json pub_date 回退 git tag）；发布流水线 §1 已纳入重跑步骤（docs/release.md）。设置搜索索引 `settingsSearch.ts` 补「更新历史/版本发布记录」两条目。顺手修正 np-set-path 引用未定义 token `--np-font-aux` → `--np-font-sm`（原回落继承字号，辅助档失效）。

### 12.2 顶栏灵动岛

**组件与模块**：`lib/island.ts`（通道仲裁纯函数 `resolveIsland`/`summarizeJobs` 配单测）+ `stores/island.ts` + `components/IslandPill.tsx`（TitleBar 挂载）。

- **顶栏布局 = grid 1fr auto 1fr 三段居中**：左 = 品牌 + 三组图标（2026-11-14 用户定案，每组三个、组分隔线分簇）：弹层组（浏览记录/收藏/布局预设）| 视图与捕获组（导航树/全盘搜索/截图）| 会话工具组（剪贴板/工作日历/定制；2026-12-03 用户需求「使用统计顶栏入口」起第 4 钮 = 使用统计，3/3/3 定案在会话组修订为 3+4）；中 = 岛严格水平居中；右 = 设置/关于 + 系统态（缩放/主题/语言）+ 窗口控制；段容器与段首/段尾弹性补白均带拖拽区（拖动窗口/双击最大化）。
- 空闲回落 = 活动窗格路径 pill（静态态 `pointer-events:none` 透传拖拽区，有选中带「已选 N 项」后缀）；**空闲态不做轮播**。
- 通道优先级（高→低）：任务 > 交换窗格模式 > 全盘搜索进行中 > 事件回执（全部 toast 路由至此，同文本去重，驻留 `DENSITY.islandReceiptMs`）> 剪贴板持有（纯指示不响应点击）> 路径；回执 1s 心跳驱动过期。

### 12.3 暂存区

**组件与模块**：Sidebar 下方 `.np-shelf` 卡（`data-shelf` 投放区）+ `settings.staging`（`lib/shelf.ts` 纯函数配 vitest）+ 菜单功能 shelfAdd。

- 边栏 = 透明沟槽容器：收藏夹卡 `.np-side-card`（2026-12-08 起主位，布局方案卡已迁顶部条带 SchemeStrip）与暂存区卡两张独立卡片，中间 `.np-side-split` 横向把手上下拖动调比例（比例存 `settings.sideSplitRatio`，0.2–0.8 钳制）。**侧栏独立开关与卡头关闭钮（同日用户需求三修终态：「三个按钮图标统一找关闭钮；收藏夹和暂存区的开关是独立的」→ 同日四修「四开关合并成单钮悬浮面板」）**：导航树/收藏夹/暂存区/布局方案栏四枚独立按钮合并为**单枚「面板显示」钮**（LayoutPanelLeft，悬浮弹出 np-qs 同款面板，四行 Switch 各管各面板——`navTreeVisible`/`favVisible`/`shelfVisible`/`schemeStripVisible`，默认全开，面板挂紧凑变体 `np-qs-panel-sm`（200px，纯开关行场景收紧中部空白——同日用户需求「宽度窄一点，中间空白多」；显示与外观面板维持 272px）；data-tb=tree 同组收纳 ≤380 入更多菜单，菜单内四条独立开关项保留）；导航树头同增关闭钮（X，刷新钮右侧——2026-12-08 用户需求「与收藏夹/暂存卡同一关闭语言」，点击整树隐藏，顶栏「面板显示」开关开回）；**卡头统一关闭钮（X，同日五轮「图标统一找关闭钮 + 关闭图标放到右侧」终态：关闭钮置于卡头右端动作组末位，布局方案条带折叠钮同换 × 图标）**点击整卡直接隐藏消失，顶栏对应开关开回——折叠收起模型（标题行+飞出面板/np-side-count/fav-foldtitle/fav-flyout）整体退役；只剩一张卡时其占满侧栏全部高度（不受 0.2–0.8 比例上限），分割把手仅两卡同显时出现，两卡全关时侧栏不渲染；旧 sidebarCollapsed/sidebarVisible 单钮字段删除（legacy localStorage 键仅清理不迁移）。
- `lib/shelf.ts`：路径大小写不敏感去重、上限 200 整条忽略、无扩展名≈文件夹的展示类型启发。
- 布局方案卡行操作 = 点击应用 / 拖动排序（workspaceOrder）/ 悬停重命名（`rename_workspace`：同名冲突拒绝不静默覆盖）/ 删除。
- 拖入 = `oleDispatch.handleDrop` 前置分流（命中 `[data-shelf]` 即入库返回，Explorer 拖入同管线）；OLE 悬停高亮 = 组件订阅 `useDnd` 坐标与自身矩形判定；拖出 = 行 mousedown 位移 ≥5px 触发 `api.startDrag`，落点语义由 `settings.stagingMode` 决定（移动=move+移出暂存【默认】/复制=copy+条目保留）；**暂存条目拖回暂存区 = 完全无操作**；`start_drag` Rust 端返回 `"drop"`（WebView2 网页落点不回写 effect 标志，据 hr 区分「已放置/取消」）。
- **行多选（2026-12-07 用户需求「暂存区要支持多选」）**：选中模型纯函数在 `lib/shelf.ts`（`ShelfSel` 小写键集合 + anchor，配 vitest），状态由 `useShelfSel` 钩子持有（展开卡/折叠飞出面板各自实例，两者不同时挂载）。Explorer 口径：plain 点击 = 单选（未选中行按下即选；已选中行 up 未拖拽才折叠到该条，保住多选拖出）；Ctrl 点击 = 增减选（减选延迟到 up 未拖拽才生效，Ctrl+拖拽仍带整份选中）；Shift 点击 = anchor 连选区间；Esc / 列表空白按下 = 清选；条目变动后 `shelfPruneSel` 修剪选中集。**≥5px 拖出载荷 = 整份选中**（顺序同暂存列表），Explorer 落点回传 move 成批移出（`removeShelfMany` 一次 staging 回写；应用内落点仍由 handleDrop 统一成批决策）。右键行 = 应用菜单「全选 / 移出所选 {n} 项 / 清空暂存区」，作用于当前选中集（右键落在未选中行先单选该条）；选中态 `.np-shelf-row.is-sel` 与 `.np-row.is-sel` 同语言（`--np-sel` 淡染底 + accent 文字），标题行几何不动（modeseg 对齐契约不破）。

### 12.4 界面语言

**组件与模块**：`lib/i18n.ts` 轻量 i18n。

- 中文源串为键、en 词典映射，未收录串回落中文（渐进接入）；语言存 `settings.lang`（zh/en），组件经 `useT()`/模块级 `t()` 取译文（支持 `{x}` 占位符）；切换钮 = 顶栏系统态区。
- 已覆盖：顶栏、边栏、内置功能标签（menuCommands label 走词典）、窗格工具提示复合串；列表状态栏/设置面板/各对话框按域补词典；按钮提示文本规范见 ui-standards §4.8（原生 title 已由自绘 np-tip 承载）。

### 12.5 应用内覆盖更新

**组件与模块**：Tauri 官方 `tauri-plugin-updater` + `tauri-plugin-process`（协议见 opensource.md）+ AboutDialog 一键更新钮 + build-release.ps1 latest.json 生成 + 重启看门狗。

- 流程 = 关于浮窗「发现新版本」区「一键更新（自动安装）」主操作：updater.check() 拉 `latest.json`（端点 = 仓库 raw 双源）→ 比对版本 → downloadAndInstall（进度事件 → 按钮内「下载中 N%」）→ 静默安装**同路径覆盖**（无卸载界面、settings.json/workspaces/clipboard.db 保留、任务栏固定图标存活）→ **自动重启**；latest.json 未发布时报错回落手动下载按钮（update.json 双源检查不变）。**Windows 重启口径（2026-11-15 排障定案）**：updater 插件 install 是「拉起安装器后 `std::process::exit(0)`」——应用当场退出，前端 `relaunch()` 与 `downloadAndInstall` 的 await 永远到不了；重启唯一正主 = NSIS 模板 `.onInstSuccess` 的 `/R` 自启（`nsis_tauri_utils::RunAsUser`），看门狗只是 /R 失败时的兜底。
- **签名链**：minisign 私钥 tools/keys/xdir_updater.key（gitignored 绝不入库；发布机经 build-release.ps1 注入 TAURI_SIGNING_PRIVATE_KEY）+ createUpdaterArtifacts=true（构建产出 `*-setup.exe.sig`）+ plugins.updater.pubkey 入库；**发布日动作**见 docs/release.md（latest.json 必须无 BOM——BOM 令 updater JSON 解析失败）。
- **安装包双击静默直通**：vendor NSIS 模板 `src-tauri/nsis/installer.nsi` 改动——① 升级/降级默认「不卸载直接安装」（覆盖）；② .onInit 升级检测 → 自重启 /S 静默实例（零界面，运行中旧版经 RestartManager 强制收尾）→ ExecWait 装完 → 自动启动 → 退出。**直通只许纯 GUI 运行触发**（2026-11-15 修正：旧条件只判 `${Silent}`，漏判了 updater 插件 Passive 模式 `/P /UPDATE /R /ARGS` 的调用——/R 被剥掉、注册表 InstallLocation 又带引号致 Exec 路径失效 → 曾致 v0.1.9→v0.2.0「更新成功但永不重开」；现条件 = 非静默且 `$PassiveMode != 1` 且 `$UpdateMode != 1`，读 InstallLocation 后剥引号再用）；**升级 tauri CLI 时需同步官方模板并保留这些改动**。
- **重启看门狗** `spawn_update_watchdog`：兜底路径——一键更新下载前由前端拉起分离 PowerShell（CREATE_NO_WINDOW，随父退出存活）：通配等安装器进程出现（钳 120s）→ 等退出（钳 240s）→ 落定后应用未运行则启动新版（插件 /R 自启成功时检测到实例即静默退出绝不多开）。**安装器进程名口径（2026-11-15 修正，旧口径从未命中过）**：插件把下载的安装器落 `%TEMP%\{产品名}-{版本}-updater-*\{产品名}-{版本}-installer.exe`（产品名 = tauri productName `X-Dir`），故匹配 `X-Dir-{版本}-installer*` + `X-Dir_{版本}_x64-setup*`（旧口径）+ `X-Dir-*-installer*`（通配）三重兜底；version 字段先过 ASCII 白名单防 PS 注入。全程写 `config/update-watchdog.log`（远程排障入口）。
- **全链路自测**：`tools/update-selftest.ps1`——本地 `--config` 覆盖构建旧版（0.2.1）/新版（0.2.2）双测试包 + `tools/selftest-update-server.mjs` 本地清单服务器（latest.json 指向 127.0.0.1）→ 静默装旧版 → `x-dir.exe --self-update-test` 走与一键更新完全相同的链路（`maybe_self_update_test`：check → 看门狗 → download_and_install）→ 断言旧进程退出、新版自动重启且 ProductVersion 正确；测毕静默恢复真机 v0.2.0。发版前回归「更新后自动重开」用。
- **更新完成感知**：`config/update-state.json` 记录上次运行版本（运行态，不随 export_config 导出），启动时变化即发 `app-updated` 事件 → 灵动岛回执「X-Dir 已更新到 vX（原 vY），配置全部保留」。

### 12.6 配置与工作区（持久化）

- 用户偏好统一存 `settings.json`（含侧边栏/列宽/导航树等 UI 偏好；**UI 偏好禁止再直写 localStorage**）；工作区 = `workspaces/*.json`。
- **升级配置延续与备份（2026-12-09 用户需求「安装新版本不要覆盖掉原有用户的已有设置，包括右键菜单、窗格顶栏、所有设置项等，要注意不同版本之间配置的延续」「安装新版本之前给旧版本的配置文件保留一个备份，备份文件最多保留 20 份」）**：三条升级链路经审计本就不覆盖用户配置——NSIS 安装 = 纯覆盖语义只写自己的文件（`nsis/installer.nsi` 无任何 `RMDir /r $INSTDIR`）；卸载 = `RMDir` 不带 /r，非空目录（含 config/）静默保留（「删除应用数据」为显式勾选项且只清 $APPDATA/$LOCALAPPDATA 的 BUNDLEID 目录）；应用层 = TS 侧 `{ ...DEFAULTS, ...saved }` 全量合并、仅对非法脏值回落默认（右键菜单/窗格顶栏/工作区随 settings.json 键全量保留）。**兜底保险 = 升级配置备份 `src-tauri/src/config_backup.rs`**：新版本首次启动（= 安装/升级落位后、任何配置写入前，此刻磁盘配置与安装前逐字节一致）整份快照 `config/` → `config/backups/<旧版本>_to_<新版本>_<时间戳>/`，超 20 份按目录名时间戳淘汰最旧；版本标记 `config/app-version.txt`（与用户数据分离，原子写）。排除项：`backups/` 本体、标记、`index/`（NTFS 索引库可自动重建，体积可达数百 MB）、`clipboard.db`（运行期热写 SQLite 快照易撕裂且非配置）、`*.tmp`/`*.log`。挂 `lib.rs::run()` CLI 解析之后、一切初始化之前（`--config` 覆盖已生效，仅基础实例到达，单实例无竞态）；全程 best-effort 失败不阻断启动。纯逻辑配 cargo test（备份创建/同版本幂等/全新安装跳过/易变存储排除/升级链旧版本入名/轮换淘汰最旧/MAX_KEEP=20 七测）。
- **配置备份扩展：手动备份 + 清单 + 恢复（2026-12-09 用户需求「设置里面要支持手动备份配置文件……备份记录要支持在设置中查看备份清单，并选择其中一个恢复」）**：设置 → 配置新增「配置备份」区（`np-cfgbak` surface-2 凹陷清单 + §4.1 防压内滚配方；设置搜索索引同步）——「立即备份」= `config_backup_create`（先 `settlePendingSave` 冲刷防抖待写，最新改动进备份）→ `manual_<版本>_<时间戳>/`；清单 = `config_backup_list` 按内嵌时间戳新到旧，行 = 类别 chip（升级＝`<旧> → <新>` / 手动 / 恢复前）+ 时间 + 体积（`formatBytes`）+ 恢复钮；「恢复」= `config_backup_restore`：目录名严格校验（sanitize 逐字相等 + 必须可解析为三类备份名，防 `..` 穿越与路径注入）→ **当前配置先自动快照 `prerestore_<版本>_<时间戳>/`（恢复动作本身可逆）** → 备份回灌（同名覆盖、多余保留，与「导入配置」同语义；settings.json 最后经 `write_settings_doc_at` 原子写 = 提交点，坏档拒绝时主档不动）→ 置顶缓存刷新 + 广播 `config-imported`（主窗热重载、剪贴板浮窗跟随）→ 前端 `settlePendingSave(true)` 丢弃挂起批量 + `useSettings.load()` + 方案事件 + 换档重放。**三类备份共用 `backups/` 与同一轮换上限**：轮换与清单排序键 = 目录名末段内嵌时间戳（三类前缀并存时整名字典序 ≠ 时间序；时间戳不可解析的名字按最旧处理最先淘汰；恢复前经 `prerestore` 快照回灌）。**设置页「配置」标签改「配置与备份」（2026-12-12 同批，备份能力扩容后名实相符）**；**备份明细收编「备份管理」对话框（2026-12-12 用户需求「云端备份区域的这些备份明细都是本地的，可以不用展示这种明细列表，可以在本地备份区域用一个备份管理的按钮来打开一个新的界面去管理」）**：设置页备份区不再内嵌清单（云端区域同理），改「配置备份」行双钮 = 立即备份 + **备份管理…**（`DialogSpec backupManager` → `BackupManagerDialog`）：清单（新 zip/旧文件夹混排）+ 每行 恢复/删除 + 工具行（计数+保留上限回显/刷新/立即备份）+ 底部语义说明；删除 = 新命令 `config_backup_delete`（名字校验同恢复、zip/文件夹按形态删除，不做 prerestore——删除备份本体不属配置变更）；恢复/删除/创建与设置页共用抽出的 `lib/backupFlow.ts`（确认/冲刷/热重载换档重放/toast 单源）；**本地自动备份（2026-12-12 用户需求「支持本地自动备份，默认关闭自动备份，支持设置启动 xdir 后每隔多久备份一次，默认 3 小时，最小 3 分钟，最大 24 小时」）**：settings.json `autoBackupEnabled`（默认 false）+ `autoBackupMinutes`（默认 180，钳 3–1440）；Rust `spawn_auto_backup_scheduler` 常驻线程 30s 切片读盘偏好（主窗防抖落盘后 ≤30s 跟随改动），累计运行时长达标即产出 `auto_<版本>_<戳>.zip`（计入同一轮换上限），关闭开关即清零计时；备份失败仅 log 不打断；**备份区拆「本地备份设置 / 云端备份设置」两段（同批用户需求「区分两个部分……后续我再来做云端的，这两种方式可以同时运行」）**：本地段 = 内容说明行（settings.json+workspaces+工作日志；不含剪贴板库/全盘索引/日志）+ 自动备份开关/间隔 + 立即备份 + 保留上限 + 清单，云端段 = 规划中占位说明；新增分区标题 `.np-set-sec`/说明 `.np-set-sec-note`/行降灰 `.np-set-row.is-off` 三类；清单 kind 增 `auto`（chip「定时」）；settingsSearch 增 自动备份/自动备份间隔 两行；**备份形态改单个 ZIP 压缩包（2026-12-12 用户需求「把备份文件改为一个压缩包形式，方便后续进行云同步。当前之前版本备份的文件夹也要兼容支持」）**：三类备份全部产出 `<头>_<时间戳>.zip`（snapshot_zip 递归打包，Deflated，条目相对路径与旧文件夹结构逐字同构），恢复前安全快照同走 zip；**旧版文件夹备份全兼容**——清单/恢复/轮换对 .zip 文件与目录双格式一视同仁（旧备份继续可见可恢复），轮换双格式同池按时间戳淘汰按形态删除；zip 条目名严格校验（绝对路径/`..` 穿越 = 整包拒绝 + 主档不动），zip 元信息 bytes=文件大小、files=包内条目数（损坏包回落 0 仍进清单）。**剪贴板库边车排除补漏（同日实测驱动）**：旧排除清单只挡 `clipboard.db` 主库名，`-wal`/`-shm` 运行期边车漏网——单 `-wal` 4.5MB 占备份 96%（3.3MB 备份里真配置仅约 100KB），且旧 WAL 混配新主库会污染剪贴板历史；排除改为 `clipboard.db` 前缀全家。**保留上限可配置（同日用户需求「默认 20 份，可以在设置中修改」）**：settings.json `backupMaxKeep`（Settings/DEFAULT_SETTINGS 于 ipc.ts、合法域常量 `BACKUP_KEEP = {1, 100, def: 20}` 于 stores/settings，load 整数钳制 1–100；设置 → 配置「备份保留上限」数字输入，字体大小输入同款缓冲模式）——Rust 端 `config_backup::max_keep_pref(_at)` 在备份发生时（启动升级备份/手动/恢复前安全快照三路）读档钳制 1–100、缺档非数字回落 20、超界钳边界；配 cargo test。导入/恢复共用的「热键重建 + 剪贴板重推 + 自启拉齐」抽为 `SettingsPanel::replayAfterConfigSwap`。cargo test 扩至 16 测（三类名解析与垃圾名拒绝/时间戳形状校验/上限偏好钳制/手动备份命名与元信息/清单时间戳排序/跨前缀时间戳轮换/恢复同名覆盖多余保留+安全快照/非法名与缺失目录拒绝且不动磁盘/坏档 settings.json 拒绝主档不动）。
- **WebDAV 云端备份（2026-12-12 用户需求「参考 Cherry Studio 做一个通用的 WebDAV 云端备份的功能」+「日历相关的所有数据也要纳入备份文件中」+「本地备份和云端备份共性的配置可以放在通用的位置」）**：**分层口径与 Cherry Studio 同构**（其坚果云扫码登录实证=凭据层应用无关、数据层即普通 WebDAV；扫码 SSO 是坚果云逐家合作提供的闭源 SDK，非公开 API，`open.jianguoyun.com` 已 404，故凭据层走应用密码表单、数据层完全对齐 WebDAV，将来谈妥 SSO 只换「凭据怎么来」一步）——`src-tauri/src/cloud_backup.rs` = PROPFIND 列目录 / PUT 上传 / GET 下载 / DELETE 删除 / MKCOL 建目录（`reqwest::blocking` + rustls ring provider 进程级幂等安装，与遥测/updater 同款；quick-xml 解析 multistatus，命名空间前缀不敏感 + href 百分号解码；全零新增依赖）。**凭据绝不进 settings.json**（其本身会被打进备份 zip=随备份上云即泄露）：密码单独存 `config/cloud-dav.secret`（base64 淡混淆 + 原子写，`config_backup::is_skipped` 排除清单隔离），settings.json 只存非敏感 `webDavEnabled/webDavUrl/webDavUser/webDavDir`（恢复备份可带走服务器与账号，密码本机重填）。**同步语义**：手动「立即备份」与本地定时备份产出 zip 后同步上传（升级/恢复前快照仅本地——启动早期触网不可靠、prerestore 与恢复源互为冗余，调度线程经 `maybe_upload_after_backup` fire-and-forget 失败仅 log）；云端与本地各自按同一 `backupMaxKeep` 轮换（`prune_cloud` 上传后淘汰远端最旧，`select_stale` 纯函数与本地同口径：时间戳升序淘汰头部；**2026-12-13 用户定案「不限云端备份数量限制没有什么用」废止——见同日条目**）；恢复 = 下载 zip → 临时落盘 → 复用本地 `snapshot_then_restore_zip`（prerestore 安全快照 + settings.json 原子写提交点语义完全一致）→ 热重载广播；名字校验复用 `parse_backup_name`（sanitize 逐字相等 + 可解析为备份名，防 DAV URL 穿越）。**设置页三区**（通用/本地/云端，共性配置收编通用区）：通用备份设置 = 备份内容说明（**日历数据明示**：settings.json 含日历分类与定期任务模板等设置 + 工作日志 worklog.json = 工作日历全部条目，cargo test `calendar_worklog_and_settings_included_secret_excluded` 锁定两者进备份、secret 反向排除且恢复不回灌）+ 备份保留上限（原本地区移入）；云端区 = 云端备份开关 + 服务器地址（预填坚果云 `https://dav.jianguoyun.com/dav/`）/ 账号（登录邮箱）/ 应用密码（密码框失焦即存 secret，placeholder「已保存——输入可覆盖」回显有无）/ 远程文件夹（缺失自动 MKCOL，空回落 `X-Dir-Backup`）/ 测试连接（探测网盘根 + 目录在位，行内 success/danger 语义色结果，401=提示用应用密码非登录密码、429=限流、507=空间不足、404=路径核对）/ 云端备份管理…；**云端备份管理对话框**（`CloudBackupManagerDialog`，DialogSpec `cloudBackupManager`）= 复用 np-bkmgr 家族样式：清单（PROPFIND 远端备份文件夹 + 本地同名法解析出 kind/版本/时间戳/远端实际字节数）+ 每行 恢复/删除 + 工具行（计数+刷新+立即备份；保留上限回显于 2026-12-13 随云端不限数量移除）+ 底部语义说明（删除仅移除云端副本本地不受影响）。`backupFlow.ts` 增 `cloudBackupRestoreFlow/cloudBackupDeleteFlow` 与本地流同构（确认→冲刷→恢复+热重载换档重放 / warn 确认删除），`backupCreateNow` 云开关开启时创建后顺路上传（回执「已创建备份并同步云端」/ 失败「本地备份已创建，云端同步失败」——本地成功事实不因上传失败否定）。七条新命令 `cloud_backup_status/password_set/test/list/upload/restore/delete`（全部 spawn_blocking 防卡 UI）。cargo test 扩至 553（URL 拼接与 RFC3986 段编码解码/PROPFIND 解析 d:·ns0:·无前缀+CJK href/备份名→清单元信息/云端轮换淘汰/穿越名拒绝），CDP 端到端真机验收：本地 DAV 测试服务器（tools/_dav_test_server.py，Basic 认证 + 207 multistatus）全流程=测试连接→MKCOL 建目录→立即备份上传→对话框清单→上限 2 轮换 3 淘 1→恢复（确认框时间匹配+回执成功）→删除（远端文件消失），测试配置已恢复默认。
- **云端定时备份（2026-12-13 用户需求「云端备份也要支持设置自动备份和间隔时间」）**：与本地自动备份同构的独立计时器——settings.json `cloudAutoBackupEnabled`（默认 false）+ `cloudAutoBackupMinutes`（默认 180 = 3 小时，钳 3–1440，前端 store load 整数钳制 + Rust `cloud_auto_backup_pref_at` 读档同口径双保险）；`spawn_auto_backup_scheduler` 升级为**双独立计时器**（同一线程 30s 切片各自计时、各自清零，本地/云端间隔互不影响）。到期触发 `cloud_backup::auto_cloud_backup_tick`：云端已配置（`dav_config_at`）且有用户配置才动作——**复用窗口去重**：最新 auto 类别本地备份在 120s 窗口内产出（= 本地定时备份同一切片刚完成，两计时器等间隔时同拍触发）直接上传该份避免重复产出（`stamp_cutoff` 纯函数固定宽戳字典序比较，跨日回滚成立，cargo test 锁定；只认 auto 类别——manual/升级备份各有上传链路），否则本地产出一份 auto 备份（本地份计入本地保留上限轮换）再上传（**2026-12-13 同日用户定案「不限云端备份数量限制没有什么用」：云端不限数量**——`upload_backup` 不再做远端轮换，`prune_cloud`/`select_stale` 连同其 cargo 测删除，清理走云端备份管理手动删除；本地备份仍按 `backupMaxKeep` 独立轮换）；任一步失败仅 log 不打断循环。真机验收（坚果云 dav.jianguoyun.com 用户真实凭据）：测试连接成功 → 云端清单 PROPFIND 0 份 → 立即备份 → 云端清单 1 份（手动 0.7.0），上传/清单/计数全链路通。**云端上传三入口去重**：手动（`backupCreateNow` 顺路）/ 本地定时（`maybe_upload_after_backup` 顺路，**仅当云端定时关闭时**——开启后定时上传由云端计时器接管，避免同拍双 PUT）/ 云端定时（本 tick）。设置页云端区在开关下新增「云端自动备份」开关 + 「云端自动备份间隔」输入（同本地段的 `np-fontsz` 缓冲输入模式与 `is-off` 联动降灰）；settingsSearch 增两行；云端备份开关与区域说明文案同步（「定时上传由其接管」口径）。cargo test 增偏好钳制回落 + 截止戳窗口/跨日两测；vitest 增 `settings.cloudbak.test.ts`（缺档默认/脏档钳制三段）。零新增依赖、零新增 token。
- **是否展示文件夹的大小（2026-11-17 用户定案，两次迭代措辞+语义）**：设置 → 文件操作「是否展示文件夹的大小」（`settings.showFolderSize`，默认开；旧档 `folderSizePlaceholder` 由 load 同布尔迁移）。**开启 = 窗格列表异步计算并显示文件夹递归体积**：列表就绪后 `useDirSizes.request(parent)` 整批拉取直接子项体积（复用 `analyze::dir_sizes`，spawn_blocking + 单文件夹 20 万文件上限 best-effort），LRU 500 条缓存（`stores/dirSizes.ts`），到位前留空；导航/刷新（refreshTick）即重算，在飞去重防连发重复拉。**关闭 = 大小列留空**。全盘搜索/压缩包预览无逐项计算，开启显示「—」、关闭留空；FolderPreview 的「—」是递归体积未算出的槽位（不同语义，不受此开关管）。`lib/path.ts::normKey`（去尾反斜杠+小写，与 Rust norm_key 同语义）为缓存键单源。
- **导出** = 设置 →「配置」区：`export_config` 打包两者为单 JSON（version 字段供导入对齐）；**导入** = `import_config` 校验 app/version 后整体覆盖 settings.json 与 workspaces/*.json（前端热重载设置 + 事件刷新方案列表）；成功后广播 `config-imported` 事件——常驻剪贴板浮窗重读设置热同步主题/直接粘贴（浮窗是独立 WebView 不随主窗重载）。
- **不随导出**：剪贴板历史 = config/clipboard.db（SQLite 单独存储）、全盘索引 = config/index/（可重建缓存）、update-state.json（运行态）。
- **布局方案边栏默认宽 136→168（2026-11-25 用户反馈「布局方案」标题折两行）**：标题行
  最小需求 ≈146（卡 padding 12 + 行 padding 10 + 「布局方案」四字 52 + 三钮 70 + gap），136 必折。
  DEFAULT → 168；旧档恰为 136（未拖动过）由 settings.load 一次性迁移，拖过其他宽度视为偏好保留；
  拖拽下限 W_MIN 120→168 同步（拖不进折行区）；越界脏值回落新默认。
- **主窗 save_settings = 合并落盘并保留补丁键**：截图八键 + cliphistWinW/H 由轻量窗直写磁盘，主窗 store 启动后不重读——整对象覆盖会把它们回滚到启动旧值（settings 落盘另有 800ms 防抖 + pagehide 冲刷）。
- **开机自启（2026-11-15）**：设置 →「配置」页开关，`autostart_set` 命令经 tauri-plugin-autostart（MIT/Apache-2.0）写 Windows HKCU Run 键。**单一事实源 = settings.json `autostart` 字段**（随导出迁移），注册表是派生态：每次启动 `apply_autostart_pref` 幂等回放（手动删键/清理工具漂移自动拉齐），导入配置后前端显式重放；开关写注册表失败回滚 UI 并 toast。
- **打开配置保存位置（2026-11-15）**：设置 →「配置」页按钮，`open_config_folder` 命令 Rust 侧直调 opener 插件 `reveal_item_in_dir` 在资源管理器定位 settings.json（不经前端 JS 通道，无 ACL/权限面），返回路径供灵动岛回执。
- **选中布局方案持久化（2026-11-17 用户反馈「重启回到默认方案」定案）**：`settings.activeScheme`（string | null，null = 未选/显示回落内置默认方案）= 侧栏高亮与启动回退的单一事实源，Sidebar 不再有本地 `current` state（旧实现初始硬编码默认方案，重启永远高亮默认；且选中名悬空时「保存到当前方案」会把会话树误写进默认方案）。启动回退链定案：上次会话（restoreLastSession 开）→ 选中方案档 → 默认方案档 → 出厂 2×2——关闭「恢复上次会话」后重启回到用户选中的方案而非默认方案。方案列表刷新（含导入事件）时发现 activeScheme 指向的档已不存在即回落 null 防高亮悬空；Rust 侧 settings 为 Value 直通，新字段零后端改动。
- **settings.json 原子写 + 单份 .bak 自愈（2026-11-26 设置审计修复）**：四条写路径（`save_settings` / `shot_save_prefs` / `cliphist_save_size` / `winstate::write_patch`）统一收敛到 `config::write_settings_doc`——临时文件 + rename 原子落盘（§6.9 口径；旧为直写，写入中途断电即全档损坏且无备份，下次启动按默认档兜底后一次 update 就把默认值固化覆盖）；写前把磁盘上**能解析**的旧档快照到 settings.json.bak（当前档损坏/缺失不动 bak，bak 恒为最近一份好档；快照 best-effort 不阻断主写）。读侧 `get_settings` / `winstate::load` / `autostart_pref` 统一走 `config::load_settings_doc`——主档缺失或解析失败时自动从 .bak 恢复并原子回写主档（不恢复则 autostart 回放会把注册表键误抹 false）。cargo test 锁定：快照/坏档不顶备份/自愈修复主档/主档缺失复活/全缺 None 五用例。
- **导入配置顺序定案（2026-11-26 设置审计修复）**：`apply_bundle` 写入顺序 = 方案 → worklog → **settings 最后（提交点）**——方案/日志写失败时主档不动，前端不会 load 半包状态、也不会拿旧态把半包盖回磁盘（旧序 settings 先落，中途失败即设置已换方案缺失的不一致态，且前端下次防抖写盘会静默回滚）；方案名清洗碰撞预检（手改包内两个不同原名清洗出同一文件名）直接整包拒绝，不静默后者覆盖前者。导入成功后前端补推 `hotkeysSync` + `cliphistConfigure`——热键/剪贴板监听只在启动与设置页显式改动时推送，导入换档不重推则旧键位仍生效、已禁用的剪贴板继续采集，直到重启才对齐；导出前 `settlePendingSave()` 冲刷防抖批量（export_config 读磁盘，不冲刷则 800ms 窗口内最新改动不进包）、导入前 `settlePendingSave(true)` 丢弃挂起批量（防旧态写盘落在「导入已覆盖磁盘、load 未读到」窗口内把导入整体回滚）。vitest 锁定冲刷/丢弃两口径。

### 12.7 工作日历

**组件与模块**：`components/CalendarPage.tsx`（整页 `np-menupage` 壳 + `np-cal-*` 类族）+ `components/WorklogExportDialog.tsx`（DialogSpec `worklogExport`）+ `lib/calendar.ts` 纯函数（月矩阵/副标题合并/导出构建/统计，配 vitest）+ `lib/holidays.ts`（班休数据）+ Rust `worklog.rs` + `commands/worklog_cmds.rs` 两命令。

- **定位与交互（2026-11-13 用户定案，design/calendar-plan.md；2026-12-08 二态化增强批 + 飞书式药丸修订）**：月视图工作日历——格子首行单行收纳 公历日（今日 accent 实心圆）+ 农历/节日副标题（法定与传统节日红 / 节气蓝 / 农历灰，`calendarShowLunar` 可关）+ 班休徽标（休红·班蓝）；其下条目**全量渲染不截断**（旧 ≤2 条 + 「还有 N 条」截断已退役），每条为**低饱和彩色药丸**（2026-12-08 用户参考飞书月视图定案：圆角彩底 20px 条，竖条色棒退役——状态维度 待办 accent 蓝 / 已完成 success 绿划线淡化，分类维度 tag 色同款低饱和底，未分类回落待办色；文字**最高 2 行**（2026-12-17 用户需求「日历单元格的任务条目最高展示2行」：单行截断改折行钳制，超 2 行省略号，.np-shelf-name 同款范式 index.css np-cal-logtext）；勾选钮药丸内 hover 显示），行高 = 周内最忙格子的内容高（np-cal-grid auto 行）。单击选中 → 右栏任务清单编辑；**双击格子 / Enter = 聚焦快速添加框**（格内右下角悬浮 ＋ 钮退役——2026-12-09 用户需求「日历单元格不需要新增工作任务的按钮」，快速添加统一走右栏添加卡，键盘 Enter 与双击入口保留）；早于今天且未完成的条目右栏标红「已过期」（格子内不变色防泛红）。
- **状态模型（2026-12-08 用户定案「任务状态就分两种，完成和未完成；新建的工作任务默认是未完成的状态」）**：一天多条 `{text, status: todo|done}`，新建默认 **todo**（旧版默认 done 为误设已修）；**遗留 "doing" 由 Rust 端单点归一迁移**——`worklog.rs::norm_status`（doing→todo / 白名单外回落 done）在读（get_month/search 下发）写（set_day sanitize）两路生效，旧档首次读取即完成迁移；全部清空 = 删日。
- **页头（2026-12-08 用户需求「今天按钮放左上角并变主题蓝」）**：「今天」accent 实心钮（intent=primary 走全局 accent 规则）置于页头左上角（返回主界面之后、标题之前），T 键同效；跳年月面板内保留一枚旧式「今天」文字钮。**「工作日历」标题可点击 = 回到今天（2026-12-09 用户需求「点击工作日历，直接回到今天」）**：页头标题自纯文本改可点按钮，点击与「今天」钮 / T 键同效（gotoToday 同源）；观感保持标题语言（muted 13px），悬停转 accent + data-tip「回到今天所在月份」键帽 T（镜像钮同款），样式类 `np-cal-title` 复合于 np-menupage-title（index.css，无新增 token）。
- **右栏任务清单（2026-12-08 用户需求「添加任务更便捷友好，参考滴答清单添加界面逻辑」重设计；同日二次迭代「添加卡三行 + 分组展示 + 悬停操作钮 + 跨组拖拽」；同日三次迭代「留间距 + 滚动条不压条目」）**：① 顶部**快速添加卡**——三行任务文本输入（textarea），底行左 = 分类选择（默认未分类，添加后保留便于同分类连续录入）、右 = accent「添加」钮；回车或点添加即建；**日期前缀智能解析** `lib/calendar.ts::parseQuickTask`（「今天/明天/后天/大后天/M月D日」前缀指定目标日，中文免空格直连，M月D日已过自动顺延一年，配 vitest；跨月目标自动扩窗 + 选中跳转）；② 任务清单**按分类分组展示**（分组头 = 分类色点 + 名称 + 计数，命名分类按注册表序在前、未分类节固定最后——未分类即新建任务的默认归属；单节时无节头平铺）；③ 任务行**悬停显形修改（铅笔）/删除（X）按钮**，点击文本仅选中、不再直接进入编辑（编辑走修改钮行内输入：Enter·失焦提交、Esc 取消、清空 = 删条）；④ **拖拽支持组内排序 + 跨组移动**：目标 = 任务行（上缘 accent 插入线，随目标行分类，calMoveEntry row 语义）或分组头（整条移入该分类、落该分类末尾，cat 语义）；`lib/calendar.ts::calMoveEntry` 纯函数配 vitest；拖后 300ms 吞点击防误触；**编辑态不参与拖拽**（行内输入按下不武装拖拽会话，输入框内拖选文字不受扰——2026-12-09 用户需求「任务在修改状态下，不要支持拖拽」）；⑤ **间距与滚动条（同日用户反馈「任务列表不用这个紧凑；滚动条不要遮挡条目」）**——行距/组距只由容器 gap 供给（组内 = `--np-gap`、组间 = `--np-gutter`，分组头自带 margin-top 退役）；清单滚动容器 = `scrollbar-gutter: stable` + 4px 右内距，胶囊滚动条浮出落在槽内不压任务条目（配方已入 ui-standards §4.1 防压条款）。**⑥ 编辑态自动增高（2026-12-10 用户反馈「当前修改是变成一行，修改只能是移动光标了，可以让文字换行到第二行，方便修改，或者修改状态下，不展示右侧两个图标」两案并做）**：行内编辑 input 改**自动增高 textarea**（`np-cal-tedit`，行高 20px/字号与显示态 span 同值——单行时文字与 span 行盒完全同位，换行随内容长高：组件 layout effect 写 `style.height = scrollHeight`，禁 resize 把手、overflow hidden 防增高瞬间滚动条闪现，换行口径同显示态 `word-break: break-word`）；Enter 仍 = 提交（任务文本为单段正文，换行不进数据——显示 span 白空格折叠）、Esc 取消、失焦提交；**编辑态两悬停钮（修改铅笔/删除×）均不渲染**（修改钮 2026-12-09 已隐，删除钮本轮并入同条件——右键菜单仍可删除），行尾 mask 渐隐不再作用于编辑框（无图标浮压，编辑悬停时文本尾端不再淡出）。**⑦ 昨日未完成顺延钮（2026-12-15 用户需求「直接把昨天未完成的工作移动到今天」）**：快速添加卡与任务清单之间的整行动作条 `np-cal-carry`（surface-2 填充 + accent 文字，FastForward 图标 +「把昨天 N 条未完成移到今天」），**仅选中日 = 今天且昨天存在待办条目时出现**，搬完无可搬条目即自行消失——`lib/calendar.ts::carryOverUnfinished` 纯函数配 vitest：昨天全部 todo 条目（保序，分类/定期溯源 gen 字段随迁）搬到今天末尾，已完成条目留在昨天；昨天清空 = 删日（既有口径），两日经 mutate 同批防抖落盘；昨日数据随月窗口按需拉取（打开页面的初始窗口今天 ±2 月已覆盖昨天，含 1 号跨月场景）。
- **数据链路**：`worklog_get_month(year, month)` 按月下发（铁律 3）/ `worklog_set_day(date, entries)` 单日 RMW（进程内互斥锁 + tmp+rename 原子写 + 坏档回落空档）；`config/worklog.json` 随 `export_config`/`import_config` 打包迁移（包内无 worklog 键则不动现有日志）；翻月/关页/卸载前冲刷未落盘修改。**跨格拖拽改期（2026-12-08 重构为指针会话）**：旧 HTML5 DnD（draggable/onDragOver/onDrop）在 Tauri Windows 下被原生文件拖放监听吞掉事件、功能从未生效（用户实测）——改指针会话（同收藏夹语言）：任务药丸按下 ≥4px 起拖（源药丸半透明），落点格 `is-drop` 上缘描边高亮，松手 moveEntry 改期；HTML5 DnD 属性与处理器全清。**药丸文本禁选（2026-12-10 用户反馈「拖动条目到其他单元格的时候，同时也会选中文字，有点干扰」）**：`.np-cal-log` user-select:none——药丸即拖拽按下起点，禁选使起拖不成选区（同标签/收藏条目禁选口径）；格内条目无行内输入框，无豁免回补。
- **数据源**：班休 = holiday-cn（MIT）2024–2027 打包 `lib/holidays.ts`（唯一事实源；次年安排 11 月发布后随发版刷新，papers 出处入文件头注释）；农历/节气/干支 = solarlunar（ISC，纯算法 1900–2100，ESM 仅默认导出 + 包缺 types 条件 → `src/solarlunar.d.ts` 收窄声明）；传统节日/公历纪念日常量表自算（不消费库节日字段，防双源冲突；闰月不庆、除夕按下一天为正月初一判定、初一显月名）。
- **导出**：三档范围（月度年月步进 / 年度 Seg / 自定义起止 `yyyy-MM-dd` 内联校验，倒置或非法禁主操作 + 红字）+ 统计面板四格（记录天数/条目数/已完成/待办，按需逐月拉取聚合）；`buildExport` 生成 Markdown（统计头 + 按日期升序逐日小节带节假日尾注 + 任务清单语法 `- [x]`/`- [ ]` + 状态词，无记录日不占篇幅）；原生保存框（默认名 `工作日志-{y}-{m}.md` 等）+ `save_text_file` 写出。
- **唤起与快捷键**：系统级热键（默认 Ctrl+Alt+D，`hotkeys_sync` 单点注册，回调 show+focus 主窗后 emit `calendar-open`，App.tsx 监听开页）；顶栏模式组日历钮（CalendarDays，开合态 + 键帽随设置）；设置「日历」分页（启用开关 + HotkeyRecorder + 农历开关 + 格子着色维度 + 数据说明）；整页互斥纳入 `openCalendar`/`exitPages`，Esc 关页（输入框先失焦）入 keyboard.ts 页面分支；页内键盘 ↑↓←→ 移格（跨月自动翻页）/ Enter 新增 / T 今天 / PgUp PgDn 翻月；shortcuts.ts「工作日历」组 + keyboard.test 覆盖对齐。**顶栏钮/热键点击语义 =「打开并回到今天」（2026-12-09 用户需求「点击这个就要回到日历的今天单元格」）**：`openCalendar` 每次自增 `calendarTodayReq` 请求计数（stores/ui.ts），CalendarPage 订阅执行 gotoToday 同源落位（滚到今天月块顶部 + 选中今天）——顶栏钮 / 更多菜单日历项 / 系统热键三入口统一；日历已开时再点**不再关闭整页**而是 snap 回今天（tooltip 转「回到今天」），关闭只走 Esc / 返回主界面。
- **合规**：solarlunar 与 holiday-cn 已入 opensource.md §3.1 台账并随 `tools/gen-third-party-notices.mjs` 进 THIRD-PARTY-NOTICES（generator 的 BUNDLED_ASSETS 支持 licenseFile 缺省 = 许可证已收录附录）。

- **增强批（2026-11-13 用户「全做」定案）**：① **搜索**——页头搜索框（Rust `worklog_search`：大小写不敏感子串 + 纯 ASCII 查询走 `fs::search::pinyin_initials` 拼音首字母通道，可按分类过滤，命中上限 200），结果浮层列 日期+状态竖条+命中加粗，点击跳月选中，Esc 收起；② **任务分类**——`settings.calendarCategories`（id/名称/`--np-tag-*` 六色），条目挂可选 `category`（旧档缺字段自动未分类，零迁移），详情条目卡分类 NpSelect + 导出条目行 `[分类名] ` 前缀 + `calendarColorBy` 着色维度切换（按状态=绿蓝灰默认 / 按分类=tag 色，未分类回落灰）；③ **拖拽改期**——格子条目 HTML5 draggable（应用内不出窗），目标格 accent 描边高亮（is-drop），落格 = 源删目标加两条 `worklog_set_day`；④ **条目右键轻菜单**——三态标记 / 迁移到昨天·明天·下周同一天·指定日期（`useUi.openDialog` input + `parseKey` 校验）/ 删除，`useUi.openMenu` 基建；格子空白右键 = 添加工作 / 添加定期任务… / 粘贴；⑤ **键盘补全**——Ctrl-C 复制当日全部条目 / Ctrl-V 粘贴到选中日 / Delete 删除右栏选中条目（条目卡单击选中 is-sel 描边，输入控件聚焦时让位）；⑥ **本周小结一键复制**——导出对话框 footer ghost 钮，`weekRangeContaining` 周区间取数 → `buildExport` → `set_clipboard_text` 新命令进剪贴板；⑦ **定期任务（模板生成式）**——`settings.calendarRecurrence` 模板（weekly 多选星期 / workdays / monthly D 号月末钳制 / yearly M-D + `postponeHoliday` 命中法定休日顺延——班休数据驱动的中国日历正确性差异化），`dueDatesInRange` 纯函数配 vitest（闰年/钳制/顺延去重/倒置区间），保存即往后 90 天生成实例（`WorkEntry.gen` 模板溯源防重，删除即永久跳过，实例独立可改可删），规则引擎调用 `dayKind` work/on 实现工作日口径；模板管理驻日历页头部「定期任务」钮（2026-11-18 自设置「日历」分页迁入），格子右键「添加定期任务…」同入口（`recurrenceEdit` DialogSpec，编辑走 templateId 预载）；⑧ **导出 XLSX 档**——导出对话框格式 Seg（Markdown/Excel），`worklog_export_xlsx` 命令（rust_xlsxwriter 统计+明细两表，rows 为前端组装的中文展示串，路径校验同 save_text_file）；⑨ **年视图热力图**——页头 月/年 Seg，全年 12 月拉取，周列 × 7 行格密度五档（l0-l4 accent 派生 color-mix），悬停 N 条、点击跳月选中；⑩ **数据自动备份**——`rotate_if_changed`：内容变化落盘前 .bak.1←当前、逐级顺移保留 3 份（与 .bak.1 比对防重复 churn，cargo test 覆盖）。
- **连续滚动布局（2026-11-14 用户定案）**：月视图改月块纵向无限流——窗口（上限 15 块）随滚动双向扩展，头部 prepend 与裁剪经 `prevFirstRef`/`headCutRef` 在布局效应按块高补偿滚动位置（月块等高 = 栅格固定 84px 行高，是补偿的前提），焦点月（视口中心所在块）驱动页头标签；月份标题 sticky 吸顶（monthblock 禁 overflow:hidden——会破坏 sticky）；页头年月改按钮弹智能跳转面板（年份 ±4 网格 + 12 月网格 + 回到今天）， `jumpTo` 在窗内直接落位、窗外重置窗口经 `pendingScroll` 落位；选中日滚动 = 格子级可见性判断（centerDayCell：完整可见〔8px 内边距〕不动，不可见才居中滚入；依赖只挂 sel/view，扩窗不触发重判）——2026-11-14 用户反馈：点击日历底部的格子不得自动跳转置顶。落位统一矩形差值（getBoundingClientRect 相对滚动容器；offsetTop 在 offsetParent 非滚动容器时会随布局语境漂移 ~100px）。周末列收窄（工作日 1.25fr / 周末 0.75fr ≈ 62%，2026-11-14 用户定案：休息日任务少，宽度让给工作日）。分类即席创建（2026-11-14 用户反馈「分类支持自定义添加」）：条目卡与定期任务编辑的分类下拉末项「＋ 新建分类…」→ categoryNew 对话框（名称 + 六色点）→ 保存写入 settings.calendarCategories 并经 resolveDialog(新 id) 回传调用方直接选中（管理/改名/删除驻日历页头部「分类」钮弹窗，2026-11-18 自设置「日历」分页迁入）。
「今天」行为定案（2026-11-14，两次反馈收敛）：点击 = 滚到当前月块顶部（不做格子居中）；落位不依赖 sel 效应（sel 已是今天时 setSel 不变、效应不重跑 = 用户实测「点了没反应」），gotoToday/stepMonth 直接落位月块顶部；今天格子特殊样式已定案 = 方案 A「描边高亮」（整格 2px accent 描边 + 6% 底染，与选中态叠加时底染加深到 10%、描边保持 2px；周末 today 圆标白字显式规则；三方案对照预览 design/calendar-today-proposal.html 留档）——**2026-12-09 用户需求「今天单元格不需要整体加蓝色边框和蓝色背景，只需要左上角日期的数字有蓝色圆圈就行」整体退役**：`.np-cal-cell.is-today` 三条规则（描边/底染/悬停加深）全删，今天态只由日期数字 accent 实心圆（`.np-cal-dnum.is-today`）承担；今天格被选中时回落标准选中态（is-sel inset 1px + sel 底），无特殊叠加；周末 today 圆标白字显式规则保留（压周末 muted 字色）。jumpTo 落位加固：目标月两侧余量不足（头 <2 / 尾 <3 块）时重置窗口 ±3 居中经 pendingScroll 落位，防落位后扩窗补偿打架。星期行吸顶（2026-11-14 用户定案）：紧贴月份标题下方（标题定高 28px、星期行 sticky top 28px 不透明底），滚动中星期对位始终可见。「月/年」Seg 保留：年 = 全年热力图。
- **增强批回归**：`verify-out/_e2e_calendar_enh.mjs`（本地件）——右键开定期对话框→保存→磁盘 gen 实例验证（每周一 90 天 13 天落位）、搜索命中跳月、右键迁移改期磁盘挪动，全通过；E2E 注意事项：React 受控输入须原型 setter 先清后设（value tracker 去重），ContextMenu 条目为 .np-ctx 叶子节点（非 button），外部改盘后须关-开页面强制重拉。
- **页头收纳梯度（2026-11-19 用户反馈「日历顶栏挤成两行」）**：头部内容总宽（~1100px：返回 95/标题 45/提示 284/导航簇 554）超容器时全体 flex 子项等比压窄 → 文本竖排（返回主界面/工作日历/今天/导出逐字换行）。根治 = `.np-menupage-head` 挂 `container-type: inline-size`（同顶栏 np-tb 范式）+ 四级 @container 收纳——**≤1200 收键盘提示文案**（np-cal-hint，tooltip 无损失）→ **≤1000 返回钮退化图标**（data-tip 保留；共用 menupage-head 的定制/全盘搜索页同享此退化）→ **≤860 搜索缩 190→130** → **≤760 收搜索**；导航簇（月/年·年月·今天·分类/定期图标·导出）任何宽度不收。配套全头部 `button { white-space: nowrap }` + 标题/年月钮 nowrap+flex:none 防竖排。⚠ 容器规则须带 `.np-menupage-head` 前缀压过文件后部基础规则（@container 块位置在前、同特异性时后者胜——首轮 860/760 两档因此未生效，CDP sweep 抓到）。CDP 六档宽度 sweep（1600/1280/1024/900/760 + 默认 1016）：全部零竖排。

### 12.8 性能模式（设置 → 性能，2026-11-17 用户定案）

**组件与模块**：`lib/perf.ts`（detectTier/integratedOnly/resolvePerf 纯函数 + PERF_PRESET/PERF_TABLE 配 vitest）+ `stores/settings.ts`（perfMode/perfTier/perfApplied/fxGlass/fxAnim 五字段 + applyPerfMode 预设应用 + applyPerfFx 根类切换）+ Rust `system_info.rs`（SystemInfo 增 cpu_threads + 新命令 is_remote_session）+ 设置新 tab「性能」。

- **低配置界定**：远程会话（`GetSystemMetrics(SM_REMOTESESSION)`）一票低配；否则硬件信号命中 ≥2 = 低配——CPU 逻辑线程 <4 / 物理内存 ≤8GB / 仅核显（独显关键词 NVIDIA·GeForce·RTX·GTX·Radeon RX·Pro·Arc 命中即非；空表 = 软件渲染已滤，保守按核显）。**判定只在首启做一次**（结果缓存 `perfTier`），模式解析 = perfMode 为 auto 取判定档否则显式档（`resolvePerf`）。
- **联动预设（切换模式真实写盘，高性能 = 出厂默认）**：真实图标 / 文件夹大小（递归计算 IO）/ 截图十字辅助线（全屏覆盖层）/ 剪贴板历史（常驻浮窗第二个 WebView 进程）/ 右键菜单毛玻璃 / 主题与浮层动画，六项低配全关。对比表在 性能 tab 以三列（设置项/高性能/低性能）呈现，表数据 = `PERF_TABLE` 单源。
- **应用机制**：App 启动检测（先于 hotkeys/cliphistConfigure，保证按应用后偏好配置服务）→ `applyPerfMode(resolved)` 与 `perfApplied` 不同才写预设（幂等，用户改回的项不会被启动循环改回去）；首次落低配发灵动岛回执提示可调整。**幂等门禁只能守在 App.tsx 启动调用点**（2026-11-24 回归修复「手动关闭磨玻璃重启后又自动打开」：11-18「点击档位切换相应设置项」定案把守卫从 applyPerfMode 本体移除——设置页同档重按须覆盖手动改动，语义正确——但启动路径随之失去门禁，每次重启无条件重应用预设，把用户手动关闭的 windowGlass（及全部预设内项）改回去；守卫收敛回启动处 `resolved !== perfApplied` 判断，applyPerfMode 本体保持每次点击重新应用）。毛玻璃/动效经 `applyPerfFx` 挂根类 `nofx-glass`/`nofx-anim`：玻璃实底脸与 @supports 兜底同款、主题揭示在 setThemeWithFx 直切（fxAnim 与 prefers-reduced-motion 同口径），功能性指示（进度扫动）保留。
- **检测失败的兜底**：system_info/is_remote_session 任一失败 = 保守按高性能档（默认值即高性能预设，不误降级）。

### 12.9 窗口毛玻璃（设置 → 外观，2026-11-17 用户定案 = 渐变底 + 窗格霜玻璃，纯 CSS）

- **背景图案：极光基座 + 自定义图片（2026-11-18 用户定案收敛；曾六案比选）**：设置 → 外观 →「背景图案」NpSelect——极光（默认基座）+ 自定义图片两项；云隙晨光 dawn / 几何构成 geo / 绸缎流波 silk / 点阵蓝图 blueprint / 暮山层影 mountain 五案同日删除（用户「颜色差异大」诉求下五案色相挤在蓝紫带内无辨识度；10 套高色差候选〔v5 现代精致版：低饱和灰调系中性锚底 + 水彩晕染随机碰撞，调色取代被否决的 v4 糖果高饱和，构图沿用 v4 不对称随机〕浅/深预览 design/glassbg-proposals-v5.html 待比选回灌，旧档值经 GLASS_BG_KEYS 守卫回落极光；曾为七选一，data-glassbg 切 `--np-bg` 图案块的机制不变）+ 自定义图片（`glassBgCustom` 存本机绝对路径，asset 协议 `convertFileSrc` 转 `--glassbg-img` 铺画布 + `glassBgVeil` 0-60 可调蒙版并入画布背景合成层〔浅白/深黑保可读性；body 与顶缘盖板成对规则，2026-11-19 根治重构见下〕；设置行行尾显示当前路径——`.np-set-path` 自动换行完整展示（word-break: break-all 适配无空格路径），未选择时灰字占位，2026-11-19 用户需求「自定义图片时在设置中显示路径」+ 同日两轮排版反馈定稿〔先省略号截断后改自动换行〕）；三字段 `settings.glassBg*` 经 `applyGlassBg` 统一下发（load/update 两挂载点）。2026-11-18 二次修订：删「极光绸带」（与基座极光/绸缎流波质感重叠，深色下尤甚）；深色画布浓度全员加强至与极光基座同级可见；每图案专属弹窗染色 `--np-dialog-glass`（消除深色下弹窗极光色相与主界面当前图案的不同调；新案回灌必须随案配置浅/深弹窗染色 + 深色卡片同 hue 霜面）。设计预览 design/glassbg-proposals-all.html（六案切换画廊 + 单案六文件，历史存档）。仅毛玻璃模式生效（rows 门禁 windowGlass === on）；图案为纯 CSS，无外部资源、离线可用。

**组件与模块**：`stores/settings.ts`（windowGlass off/on 字段 + `applyWindowGlass` 纯根类切换）+ `lib/ipc.ts`（Rust 侧 settings.json 为无类型 JSON blob，新字段免改 Rust）+ index.css `html.glasswin` 段（渐变画布 + backdrop-filter 卡片家族）。已试作并撤除 OS 路线（tauri windowEffects Mica/Acrylic + window-vibrancy 直连）：WebView2 子窗口合成下 DWM backdrop 不透出、调度层 `let _ =` 丢错误不可诊断、叠加能力权限门禁三重静默失效——用户真实设想是应用内渐变底 + 窗格模糊，纯 CSS 即可完整达成。

- **机制**：glasswin 根类下画布 `--np-bg` 换极光渐变（径向色斑 + 线性基底，深浅主题各一套），主卡片（顶栏 .np-titlebar / 窗格 .np-pane / 边栏三卡 .np-side-card·.np-navtree·.np-shelf）+ Dialog + 全部菜单（.bp6-menu）经 token 换 `--np-glass` 半透明底并挂 `backdrop-filter: blur(22px) saturate(1.4)` 实时模糊渐变底——backdrop-filter 只采样页内内容，渐变在页内所以有效，不依赖 OS 合成器；填充输入面 `--np-surface-2` 保持实底保证可读。
- **成本与兜底**：模糊对象 = 卡片背后的静态渐变，列表滚动不触发重模糊（合成层缓存，开销一次性）；性能 tab 低配预设强制 `windowGlass: "off"`（PERF_TABLE「窗口毛玻璃」行）；2026-11-18 用户定案「点击档位切换相应设置项」：两档对称切换——高性能档 `windowGlass: "on"`（背景图案为用户审美选择不随档重置），低性能档关，低配自动关对冲性能铁律。
- **细节坑**：`.np-winedge` 窗缘盖板原写法 `linear-gradient(var(--np-bg), var(--np-bg))` 在渐变值下非法（渐变不能作 color 停靠点），glasswin 下改涂渐变边缘近似实色（浅 #e8edf5 / 深 #14181f）。
- **二轮深度打磨（2026-11-17）**：画布换 Big Sur 风色板（浅：白云带/天空蓝/橙浪/珊瑚粉；深：navy/青蓝板岩/紫晕/绯红底，对照用户壁纸亮暗对应取色）；卡片玻璃配方升级（glass-ring 边 + glass-shadow 光晕投影、深色顶缘受光高光）；强霜层 Dialog 0.7（可读性优先）；门禁 = 仅高性能档可用（外观页低配档「开」钮禁用 + desc 提示，探测提为共享 usePerfDetect hook）；规范成文 ui-standards §4.10；窗缘盖板随新画布改 #f0e9ee/#1e2233。三轮（同日）：surface-2 玻璃子面化（地址 pill/缩放钮/chip/空态徽标，浅白 0.45/深白 0.07）+ .np-nav 玻璃条 + Popover 内容面/np-tip 入浮层强霜（修复自定义内容弹层半透明无模糊的文字穿透重叠）+ 地址双层面遮盖依赖修复（未聚焦输入文字转透明）。四轮（2026-11-18）：CDP 截图验收基建（WebView2 --remote-debugging-port + puppeteer-core --no-save 驱动真实窗口），定位并修复 Dialog 白板穿透（blur 下沉 body 滚动容器）；窗缘盖板改磨砂玻璃边框（blur 采样渐变边缘，消除实色条错色）；常驻卡片去外阴影（沟槽积灰）光晕只留浮层；**系统级窗口四角圆角**（DWMWCP_ROUND，主窗 + 剪贴板浮窗，shot 覆盖层排除，Win10 静默忽略）——修复四角直角不一致。
- **「顶栏白条」根治（2026-11-19 用户三度反馈后结构重构）**：顶缘盖板 `.np-winedge-top`（顶缘 ~2px 合成器毛刺覆盖物）与画布是两层独立绘制，靠克隆背景保像素一致——11-18 的 custom 模式独立克隆规则被 166aaeb 重写五案深色时连带删除（提交说明未提及），白条复发。根治 = custom 模式画布（蒙版 + 图片两层合成）改为 **body 与 `.np-winedge-top` 同一条规则逐字同源消费**（fixed 同视口坐标系 → 像素逐点一致，漂移结构性不可能），蒙版从 `body::before` 并入背景合成层；同批恢复 166aaeb 连带丢失的卡片 blur32 / 浅色白描边 / 中性弹窗染色，并把 ③④ 补上 body 直声明锚点（原版只挂 html，`--np-dialog-glass` 深色块挂 body 直声明压过继承，深色弹窗实际仍极光染色——双锚点陷阱又一实例）。新增审计测试 `winedgePair.test.ts`（第五条规范审计：glasswin 作用域 body 画布规则必须与盖板成对 + custom 克隆必须含图与蒙版浅深各一 + aurora 基座克隆在位；对修复前 HEAD 实测能抓 3 条违规）。

- **玻璃参数可调（2026-11-19 用户需求；同日追加二级弹层独立参数；再同日用户调定值固化为出厂默认）**：设置 → 外观新增**四滑条**（毛玻璃开启时显示，跟背景图案同组）——**模糊强度**（`glassBlur` 0-48px 默认 10）/ **霜面浓度**（`glassFrost` 20-80% 默认 40）作用主界面卡片家族；**弹层模糊**（`glassPopBlur` 0-64px 默认 20）/ **弹层浓度**（`glassPopFrost` 40-95% 默认 50）作用二级弹层（弹窗/菜单/气泡/下拉），与卡片解耦；蒙版默认同步 35→40。**默认口径**：参数化当日原档 22/55/40/78（菜单 blur 22/强霜 0.78），用户实机调轻透后（10/40/20/50 + veil 40）固化为 DEFAULT_SETTINGS 并四处同步 CSS 回落值（pre-load 首帧即用户定档）——`applyGlassParams` 四参内联下发 `--np-glass-blur`/`--np-glass-alpha`/`--np-glass-pop-blur`/`--np-glass-pop-alpha`，仅 glasswin 作用域消费：弹窗三载体模糊直接随、强霜浮层按 0.55 比例联动（默认档菜单 blur 11/强霜 0.5）；弹窗染色渐变各档 calc 系数缩放（rgba 斜杠语法，调回 0.78 即原档）；全部 backdrop-filter 8px 下限；surface-2/蒙版/窗缘盖板固定。custom 模式 blur32 定档退役（详见 ui-standards §4.10）；剪贴板浮窗 lastTune 四参同步（同 windowGlass 两取值路径模式）；load 钳制脏数据回落默认；性能预设不含（用户审美不随档重置，同 glassBg）。**功能库面板收编（同日用户反馈「右键菜单点击功能库以后的磨玻璃效果和二级弹窗不一致」）**：`np-palette` 旧版走 `--np-surface` 卡片霜面且无 blur——glasswin 下经 token 继承拿到半透明底即穿透病，且不带 glasswin 作用域的规则扫描抓不到此漏法；收编入强霜浮层家族随弹层两参数，家族成员资格由新增第六条规范审计 `frostFamily.test.ts` 锁定（AGENTS §6 五条→六条）。CDP 实机驱动真实滑条验证：弹层模糊 50%→32px（菜单 computed blur 17.6px = 32×0.55）、弹层浓度 60%→73%（菜单底 alpha 0.73、弹窗染色 0.796/0.67 = 0.73×custom 系数）、3px 时载体钳 8px 下限；功能库面板与右键菜单玻璃 computed 逐字段一致（blur(11px) + alpha 0.5，默认档）。

### 12.10 主窗几何持久化（2026-11-25 用户需求「窗口尺寸和位置要持久化，重启之后要还原到退出前的尺寸和位置状态」）

- **定案 = settings.json `windowState` 键（物理 px {x,y,width,height,maximized}）+ Rust 侧全权托管，前端全链无感**：模块 `src-tauri/src/winstate.rs`（解析/屏内判定纯函数配 cargo test）——关窗即存（主窗 `on_window_event` `CloseRequested` 钩子），`app.exit`/更新静默重启等不经窗口 close 的退出路径由 `.build()+app.run` 回调的 `RunEvent::ExitRequested` 兜底（改自 `Builder::run(context)` 直跑；`App::run` 返回 `()` 不能挂 expect）。最大化/最小化态落盘时读 **Windows 恢复矩形**（`GetWindowPlacement` rcNormalPosition，物理 px，windows crate `Win32_UI_WindowsAndMessaging` 特性本已在树零新依赖）——此时 `outer_position/size` 是最大化框 / -32000 离屏最小化坐标，直接存会把「退出前的尺寸位置」存错。启动还原 = setup 内 `winstate::restore`：settings.json 有档且**屏内有效**（rect 与任一显示器交叠双向 ≥100px 判定，显示器拓扑变更/拔扩展屏后旧坐标视同失效，回落默认 1280×800）→ 先落正常矩形再 `maximize()` 回放（Windows 自动把普通矩形记为恢复矩形，取消最大化即回退出前尺寸位置）→ `show()`；主窗 tauri.conf.json 增 `"visible": false`（防默认位置先闪现，几何就绪再显示，首启无档行为与旧版一致）。写入方唯一：前端 `toPlain` 只挑固定字段，windowState 永不经前端回写；仍入 `PATCH_OWNED_KEYS`（config_cmds）与 cliphistWinW/H 同口径防回滚。裁档容错：解析接受浮点四舍五入、尺寸钳 [200, 16384]、坐标越 i32 域收敛不回绕、字段缺失/类型不符整体回落默认。

### 12.11 工具使用统计（2026-12-03 用户需求「为工具增加一个统计功能，让用户了解自己使用工具的情况」）

**组件与模块**：`components/StatsPage.tsx`（整页 `np-menupage` 壳，App.tsx 条件挂载）+ `lib/toolStats.ts`（统计键/分组定义表 + 页面聚合纯函数含热力图档位，配 vitest）+ Rust `stats.rs`（bump/prune/snapshot 纯函数配 cargo test）+ 命令 `stats_bump`/`stats_get`/`stats_reset`（config_cmds）。指标/图表/入口定案经用户四选：**范围 = 工具箱 + 全局功能；指标 = 次数与 Top 排行 + 近 30 天每日趋势 + 分组占比与活跃度（处理文件量落选不展示、结构不存）；入口 = 二级整页 + 顶栏会话工具组第 4 钮**（用户报告「开发环境中没有看到」当日修正：首版入口只放「更多」菜单，而更多钮仅在快捷组收纳档 ≤900 出现，宽窗口下无入口可见——会话工具组自 2026-11-14 的 3/3/3 定案改为 3+4，更多菜单恒在项保留作收纳档接管）。**图表定案两轮迭代**：首版自绘经一次对齐/现代化打磨后，用户实机截图确认仍不满意并拍板「使用专业的图表套件」+「加一个类似 github 热力图的显示使用动态」→ 引入 **recharts**（MIT，opensource.md §3.1 台账 + THIRD-PARTY-NOTICES 重生成；约 +100KB gzip）：近 30 天趋势 = 面积图（accent 渐变填充）、Top 排行 = 纵向条形图（前三 accent 实色、其余 52% 淡染、tooltip 附最近使用相对日）、分组占比 = 环形图（--np-tag-* 六色 + 中心总量 overlay）；**使用动态热力图 = 格子网格自绘**（recharts 无日历热力图图型）：周列 × 周一..周日、窗口 = 保留天数（0 永久 → 365 一年视图）、四档 accent color-mix 梯度（阈值四分位、分母下限 8 防小数据顶格）、月份标签列首跨月标注、周一行标一/三/五、少→多图例、未来格透明；`heatGrid`/`heatLevel` 纯函数配 vitest。recharts 文字/tooltip 经 `.np-stats-chart` 作用域 CSS 覆盖到 np-token（tick 11px muted、tooltip surface 卡），数字卡保留 HTML 卡（图标底座 + hover 浮起），内容区 max-width 1060 居中。**布局修订（同日用户反馈「图表都占满整个宽度没有必要，热力图用一半宽度就够；再考虑首次使用与数据稀疏时的展示尴尬」）**：四面板改 12 列网格双行双列（宽列 7/12 = 热力图/Top 排行，窄列 5/12 = 趋势/占比，容器 ≤840px 单列退化）——图表不再全宽拉伸，热力图一年视图格子区横向滚动（GitHub 同款）；**热力图窗口定案两轮**：先成长窗口（clamp(首用至今, 28, 保留窗口)）后经用户实拍复评拍板「默认展示完整的方格和横纵坐标」撤回——窗口 = 完整保留窗口（0 永久 → 365 一年视图），纵坐标补全为周一..周日（源串避开与「日」日期格式词条的撞键）；占比环形加 surface-2 轨道底环（`tooltipType="none"` 不入 tooltip）单组满环有衬托；累计 <15 次显示首用轻引导 muted 一句。**后两图重选型（同日用户复选「环形排行 + 夜莺玫瑰」，此前平面条形/平环「太简单」）**：Top 排行 = **自绘环形排行**（同心弧条 rank1 最外向内，弧长 = 次数/maxTop × 360°，色 = 组 tag 色，整圈轨道衬托，中心累计总量，右侧排名清单 = 排名徽标（前三 accent）+ 组色点 + 名称 + 次数；自绘原因 = recharts RadialBarChart 极坐标域自动加 padding 致最长弧不满圈，Sector 角度自算精确满圈，SVG data-tip 与空间分析树图同通道）；分组占比 = **夜莺玫瑰**（Pie `shape` 定制扇形：角度 = 占比、半径随次数 0.58–1.0× 递增双重编码，轨道底环同步内缩，中心总量 + 图例保留）。**再换装（同日用户看过实装后定案）**：Top 排行落定 **HTML 预览方案一「深色数据大屏」的发光渐变横条**（token 化：渐变填充 + accent 淡光投影，浅/深主题自适应，前三名徽标强调，行网格 rank/名/条/值，flex 均布填充等高面板）；**功能分组占比环形图整体撤销**（用户定案「这个图表可以不需要」），改 **功能分组构成雷达图**（recharts RadarChart：6 组辐条闭合成使用构成形状，组间量级直接可比——平环只能看占比；PolarGrid/PolarAngleAxis/半径刻度全走 token 作用域覆盖；新词条「功能分组构成」「{n} 组 · 雷达对比」，删死词条「功能分组占比」）。**雷达再撤换（同日用户定案「功能分组构成这个展示内容换一个，不需要展示功能分组构成」；候选曾给最近使用动态/深度分布/星期节奏/月度环比，用户未选按推荐落定）**：改 **最近使用动态清单**（`lib/toolStats.ts::recentTools` 纯函数配 vitest：按 lastUsed 倒序取 Top 8，行 = 工具名 + 累计次数 + 相对时间今天/昨天/N 天前，`statDef` 查询标签；「我最近在用什么」实时刷新视角，与现有四面板零信息重叠）；删词条「功能分组构成」「{n} 组 · 雷达对比」新增「最近使用」，雷达相关 recharts 导入与极坐标 CSS 全量回收。**间距统一批（同日用户反馈「窗格四周间距统一、内部空白不能太大、合理调整大小与展示比例」）**：面板内边距四周统一 14px + flex 列（网格行默认拉伸 = 配对面板等高）；热力图格子列改弹性均分铺满面板宽（`.np-heat-col` flex 均分 + 格子 aspect-ratio 正方自适应，列 min-width 9px 兜底一年视图横滚），少→多图例并入标题行右端（面板内零底部空档）；趋势/Top 图表容器 `flex:1` + ResponsiveContainer height="100%" 在等高面板内填充（Top 条形随高度自然分布）；占比面板内容垂直居中。**成果量指标 + 时间范围切换（2026-12-03 用户定案「最近使用的图表改成成果量指标；统计数据支持切换展示时间」）**：存储升级 **v2**——`byTool` 条目 number → `{c,f,b}`（旧档 number 读端 `normEntry` 归一、Rust `entry_upsert` 写端自动升级）、新增 **`dailyTool`**（按日按工具 `{c,f,b}`，时间切换数据源，随保留窗口裁剪并清空日期空壳）；`stats_bump`/`record` 增 files/bytes 参数（clippy too_many_arguments allow）；任务引擎完成上报 `totalFiles/totalBytes`（jobs 登记信息现成），非任务工具带各自处理量（重命名=成功数、归类=移动数、链接=成功数、清单导出=条数、哈希=文件数、校验=核对数、时间属性=应用数、查重=组数、清空=项数；分析类 0），剪贴板=1；`record("cliphist", 1, 0)` 同步。**页头管理区新增展示时间范围下拉**（`settings.toolStatsRange`：30/90/180/0=窗口内全部默认，白名单脏档回落）：作用于热力图/趋势/Top 排行/处理成果四个时间敏感面板（窗口 = `rangeDaysOf(range, keepDays)`），数字卡 2/3 跟随范围。**处理成果面板**（替换最近使用清单，`recentTools` 移除）：范围聚合 `aggDailyTool` → `outcomeFromAgg`（字节降序明细，零处理量工具不入）——双 KPI（处理文件数 / 处理字节量 formatBytes）+ 分工具明细行（N 个文件 + 字节量），零记录显示 muted 提示；新纯函数 `aggDailyTool`/`topFromAgg`/`outcomeFromAgg`/`normEntry`/`rangeDaysOf` 配 vitest（Top 排行改范围内聚合——range 档下与全时累计本就不同口径）。**实时刷新（2026-12-03 用户自推荐清单选定「统计页实时刷新」）**：`stats.rs` 新增 `stats-updated` 广播事件（`notify(app)` 推送落盘后的完整快照，`record_and_notify` 封装）——`stats_bump` 命令与剪贴板入库两条写入链路在落盘后广播，统计页挂载 `listen` 收到即 `setStats`（事件驱动零轮询；无监听窗口时 `emit` 为低成本空操作）；跨窗口生效（剪贴板线程/截图窗写入同样触发）——统计页开着时在**其他应用**复制内容，剪贴板拾取数字实时 +1。**坐标轴对齐批（同日用户反馈「热力图横纵坐标要对齐和完善」）**：格子正方自适应后行距随列宽变化，纵坐标周标签原固定 12px 行高逐行上漂——改为与格子列共用同一拉伸高度的 flex 行距（span flex:1 + align-items center，右对齐贴近格子），逐行严格对齐；月份轴列首跨月标注，**跨年列带年份**（「2025年11月」/「Nov 2025」，Intl 生成不入词条）消长窗口跨年歧义。**页头管理区开关对齐（同日用户实拍「记录工具使用按钮没有和顶栏其他组件对齐」）**：Blueprint `.bp6-control` 默认 block + 轨道 -3px 上移在居中行里错位——配方同 np-search-row 穿透子文件夹开关（2026-11-03 实拍验证）：`.np-stats-manage .bp6-switch` inline-flex + 24px 行高 + margin 清零 + indicator margin-top 0（两轮 absolute/static 自创定位干预均失败已回滚，教训 = Blueprint Switch 布局问题一律照搬搜索行已验证配方）。窗口截图调试口径：vite 文件监听偶发失灵（python 写入后无 hmr 日志）→ `touch src-tauri/src/main.rs` 触发 tauri dev 重启应用拉最新模块（curl vite 模块 URL 验证内容版本）。页面级调试定案：窗口截图走 PrintWindow + PW_RENDERFULLCONTENT（GDI CopyFromScreen 对 WebView2 硬件合成内容截出全黑），主窗按标题 "X-Dir" 枚举定位（同进程有剪贴板浮窗/截图常驻窗）。

- **数据本体 = settings.json `toolStats` 字段，Rust 端独有写权（多 WebView 写入安全的定案关键）**：主窗/截图覆盖窗/结果窗是独立 WebView、剪贴板拾取在 Rust 监听线程——四处写入统一汇到 `stats::record` 读改写单通道（读档 → 判开关与保留天数 → bump → `write_settings_doc` 原子落盘），前端 store 不持有该字段（`toPlain` 不含、`Settings` 类型不含），`save_settings` 经 **`PATCH_OWNED_KEYS` 回填磁盘值**防整对象覆盖回滚（同 cliphistWinW/H / windowState 口径）；读取走 `stats_get`（统计页挂载拉取，含缺字段归一化不落盘）。
- **结构 = 聚合计数无明细事件流（体积有界）**：`{v:1, firstDay 首次使用日, byTool 键→累计次数, lastUsed 键→最近使用 epoch ms, daily 日期键(本地 YYYY-MM-DD)→次数}`；daily 按保留天数滚动懒裁剪（`toolStatsKeepDays` 90/180 默认/365/0 永久，Rust 写入时读档执行；`shift_day` 日历日位移配测试）。
- **统计口径 = 只记成功完成**：任务引擎在 `job-done` 且非取消非失败处计一次（`stores/jobs.ts` 单点漏斗，`JOB_MODE_KEYS` 29 模式映射，**copy/move/delete 不在范围**；pdfMerge 与按文件夹合并共用 pdfmerge 通道统一计 pdfMerge，extract/解压到… 统一计 extract）；非任务工具在成功回调埋点：批量重命名/按规则归类/创建链接/导出清单（`lib/operations.ts` 四函数）、计算校验值（首算完成 ref 防算法切换重计）/校验核对/修改时间与属性（FiletoolsDialogs）、查重/清空扫描/空间分析/文件夹比较（AnalyzeDialogs）；全局功能：全盘搜索 = 一次有效搜索完成（GlobalSearch `.then` 非过期分支）、快速预览 = 每次唤起（`stores/preview.ts::openPreview`）、截图 = 确认选区收尾（ShotOverlay finish 漏斗）+ GIF/长图落盘（ShotResult 保存成功）、剪贴板拾取 = 新条目入库成功（cliphist.rs handle_clipboard_change 收尾，Rust 侧 `stats::record`）。上报 `bumpTool` fire-and-forget 失败静默，统计永不影响主流程。
- **统计键/分组单一来源 = `lib/toolStats.ts` `STAT_DEFS`**（42 键 × 6 组：pdf/img/office/organize/tool/global；键为稳定字符串持久化，改名 = 旧数据悬空）；标签多数复用既有功能名 EN 词条，新增词条见 i18n「工具使用统计整页」块。分组色 = `--np-tag-*` 六色（GROUP_COLORS 映射，与日历分类同 token 源）。
- **统计页**：数字卡行（累计使用/近 30 天/活跃天数（窗口内有记录天数）/连续使用（streak：今天无记录自昨天起算不断签，纯函数配测））+ 最常用 Top 8 横向条形（名称/条形/count/最近使用相对日）+ 近 30 天迷你柱状（悬停 data-tip 回显日期与次数，零值日轨道色矮格）+ 分组占比堆叠条与图例 + 口径尾注；空态两分支（已关闭 / 暂无记录）。页头管理区 = 「记录工具使用」Switch（`toolStatsEnabled` 脏档回落开）+ 保留天数 NpSelect + 清空钮（confirmDialog 二次确认 → `stats_reset` 幂等移除 toolStats 字段）。整页互斥：`ui.statsOpen` 入 `exitPages` 与其余三页互斥，欢迎/更新自动弹层的占用判定同步纳入；Esc 关闭走 np-menupage 既有 Esc 返回链。
- **依赖合规**：`time` crate 补 `local-offset` 特性（本地今日键；同树内 MIT/Apache-2.0 仅加特性零新依赖）；前端零新依赖、零新增 token（复用 accent/tag/surface 族）。

### 12.12 使用量遥测（2026-12-08 用户需求「统计有多少用户在使用工具」）

**组件与模块**：Rust `telemetry.rs`（门闸/安装 ID/payload 纯函数配 cargo test + reqwest blocking 上报，lib.rs setup 后台线程延迟错峰）+ 欢迎引导合并弹窗 `components/WelcomeDialog.tsx`（2026-12-08 同日用户需求「两个弹窗优化成一个」：功能亮点卡与使用统计选择块同窗分段按需渲染，原 ui.telemetryOpen 串行通道删除）+ 设置 → 配置页「使用统计」Switch + 契约文档 `docs/telemetry-api.md`（双端唯一依据）。端点 = 维护者自建 `https://xlsj.net/x-dir/ping`（国内轻量服务器；路径内嵌工具名、无版本号，演进「只加不减」）。

- **opt-in 三态（定案核心）**：settings.json `telemetryEnabled`——`null`/缺键 = 未询问 = 不上报（Rust 门闸 `as_bool` 落空），合并弹窗一次性询问（**开关默认开**〔2026-12-08 用户定案「开启使用统计，默认打开」〕，任意关闭路径一次落盘 `welcomeSeen=true` + `telemetryEnabled=开关值`，永不再问），true/false = 用户选择；脏档清洗回落 null。未询问前零网络请求；选择经 `settlePendingSave` 立即冲刷，防「选完即崩重复询问」。弹窗打开门闸 = `!welcomeSeen || telemetryEnabled === null`（升级用户只看紧凑「使用统计」卡；设置 → 配置「查看…」重开时已决定项不再出现）。
- **上报口径（契约 §2/§7）**：每日一次（UTC 日期桶 = 服务端同口径，与 stats::today_str 本地时区刻意不同）、启动延迟 15s 错峰、5s 超时失败静默不重试（成功才 RMW 写 `telemetryLastDay`，失败下次启动自然重试）；字段仅 `installId`/`appVersion`（CARGO_PKG_VERSION）/`os`（std::env::consts::OS），无任何路径与隐私数据。
- **写权分界**：`telemetryId`/`telemetryLastDay` = Rust 独有写权（PATCH_OWNED_KEYS 防前端整对象保存回滚，安装 ID 落不了盘则不发送防每次启动换 ID 污染统计）；`telemetryEnabled` 归前端（对话框/设置页写入）。接口验证七项全过（204/400×3/405/404/未知字段兼容）+ 限流护栏实测（单 IP 每秒 >2 即 429）。
- **依赖合规**：reqwest（blocking + rustls-no-provider）与 uuid（v4）均 MIT/Apache-2.0 且已在依赖树（TLS 组合镜像 tauri-plugin-updater：rustls 0.23 ring provider 进程级幂等安装——reqwest 0.13 的 `rustls` 特性默认绑 aws-lc-sys 需 cmake/NASM 构建不采用；Cargo.lock 零新增 crate，opensource.md §3.2 台账已录）；CSS 仅新增 `.np-welcome-tel` 布局块，披露清单复用 `np-dialog-note`，零新 token。

### 12.13 快捷键速查浮层（2026-12-14 界面友好度批）

**组件与模块**：`components/ShortcutSheet.tsx`（App 常驻挂载，`useUi.shortcutsOpen` 驱动）+ `lib/keyboard.ts` 路由。

- **数据同源**：渲染 `lib/shortcuts.ts` SHORTCUT_GROUPS 全量（与设置 → 快捷键页同一清单，键帽 np-kbds/np-kbd 同款结构）——清单单一来源，改一处两处同步；新增快捷键仍走「先改清单再实现」既有铁律。
- **触发**：Ctrl+/ 呼出（清单 id `shortcuts-sheet`，scope global）、再按关闭、Esc 关闭、点空白遮罩关闭；路由在模态守卫**之前**（浮层开着时守卫拦下其余全局键不路由背后列表，开关本身穿透），但呼出尊重其余模态——对话框/整页/菜单/功能库面板在场不呼出（浮层 z 落契约 90 档低于对话框 100，开在下面不可见）。keyboard.test.ts 用例锁定（开关/守卫互斥/Esc）。
- **层级与玻璃**：z 90（功能库面板同档，ui-standards §4.7 浮层层级契约）；glasswin 下卡片入强霜浮层家族（index.css 家族规则 + frostFamily.test.ts 名单锁定），普通模式 surface 实底 + pop-ring 环；进场动画复用 np-drop-panel-in keyframes（时长 token，动效统一守卫双清单已收录）。
- **双列布局**（columns: 2，组 break-inside: avoid），标题行带 Ctrl+/ 与 Esc 键帽提示。

### 12.14 字体族（2026-12-14 界面友好度批；同日增强「直接加载电脑已有字体」）

- **取值语义 = "default" 或家族名**（`lib/fonts.ts`）：`settings.fontFace` 存 `"default"`（不覆盖，body 走 index.css 回退链字面量）或 CSS font-family 直用的家族名（DirectWrite 枚举 `list_system_fonts` 的 name）；初版五档预设 id（yahei/simsun 等）经 `sanitizeFontFace` 迁移为家族名（LEGACY_FONT_IDS 表），未知值原样透传（未安装字体在 font-family 链静默回落系统默认——清洗不回改，避免「重启后选项丢失」体感），空/非法/仅引号回落 default、超长截断 80。
- **下发链同 accent 预设口径**：`applyFontFace` 内联写 `--np-font-face-user` → index.css body font-family `var()` 回退链消费（default = CSS 字面量，首帧无跳变）——全界面文字含 Blueprint 控件（继承 body）即时联动。栈构造 `buildFontStack` = 所选字体主名 + "Microsoft YaHei"（CJK 兜底，纯 Latin 字体也能渲染中文）+ system-ui 兜底。
- **数据源（Rust `commands/fonts.rs`）**：DirectWrite `GetSystemFontCollection` 全量家族（含每用户安装与 Store 分发字体，比注册表 Fonts 键口径全），每族两名——`name`（en 名优先，CSS 直用跨 UI 语言稳定）/ `display`（zh 本地化名优先，界面显示「微软雅黑」而非 English）；**`cjk` 中文支持判定（2026-12-15 用户需求「只要展示同时支持中英文的字体」）**：`IDWriteFont::HasCharacter` 三汉字探针全命中（U+4E00 一 + U+9F99 龙 + U+56FE 图）——后两字是 GB2312 简体特有字，纯日文字体（JIS 汉字与中文常用字重叠，「一」必有）被正确排除，选上不会出现大量简体字回落兜底字体的混杂观感；代表面（GetFont(0)）判定即族判定（同族共享 cmap）。`prefer_name` 纯函数配 cargo test + 真机探针（空集合环境自然跳过；cjk 双向断言：雅黑 true / Arial false / 中文族=全集非空真子集）。单族枚举失败静默跳过；按 display 排序。windows crate 加 `Win32_Graphics_DirectWrite` feature（同 crate 零新增依赖）。
- **FontPicker（设置 → 外观「字体族」行）**：NpSelect 同款触发钮语言 + PopoverNext bottom-end 弹层（载体已入强霜家族，内容面自理）——搜索框（display/en 名大小写不敏感过滤）+ 滚动清单，**清单只列 cjk 命中的中英双语字体**（2026-12-15 收敛；本机 217 族 → 约 20 族量级），**每项以自身字体渲染预览**（内联 font-family，选前见实际观感）；预设 + 系统默认保留为「常用」快选区（预设是「栈」概念——纯 Latin 主名 + 雅黑 CJK 兜底，不受清单收敛影响）；单次渲染上限 200（超限截断引导继续输入）；清单数据前端会话级模块缓存（字体是静态安装集，多次开合不打 IPC）。**`list_system_fonts` = async + spawn_blocking（2026-12-17 私测6 实测修复）**：原为 sync 命令跑在 Tauri 主线程——第二次枚举（重开下拉）把事件循环卡死后**全部 IPC 永久挂起**（save_settings/list_dir 一并停摆、页面侧无从感知、设置不再落盘）；DirectWrite 全量枚举 + 逐族 HasCharacter 探针耗时不可控，移出主线程后前端契约不变（清单模块缓存使常规开合本就不打 IPC，此修复保底）。

## 13. 横切改造记录（跨功能域批量改造，按时间倒序）

### 13.0 顶栏显示快捷面板（缩放/主题/语言/毛玻璃四钮合一）

**组件与模块**：`components/TitleBar.tsx`（合并钮 + PopoverNext 四行面板，交互完全复用弹层组 hoverEnter/hoverLeave/hoverProps 约定）+ `index.css` np-qs 面板族 + 设计预览 `design/quick-settings-popover-proposal.html`（图标选型交互稿，用户选定面具图标 lucide `VenetianMask`）。

- **三钮合一 + 新增项（2026-11-23 用户需求「缩放/主题/语言融合为一个功能图标，悬浮弹出界面直接设置，再增加磨玻璃开关」）**：顶栏右段退役 缩放胶囊(np-zoompill)/明暗切换钮(np-theme-btn)/语言钮(np-langbtn) 及其渐进收纳 CSS，改为单一「显示与外观」钮（data-tip 同名，np-pop-trigger 载体）+ 悬浮面板四行直设：① 界面缩放 = −/+ 步进（`zoomStep` 档位表与 Ctrl+滚轮同源）+ 点数值重置 100%；② 主题 = 浅色/深色/跟随系统三态 np-seg（`setThemeWithFx` 圆形揭示特效保留；比旧按钮多出显式「跟随系统」档）；③ 语言 = 中文/EN 二态 np-seg；④ **窗口毛玻璃 Switch**（新增直设入口）——回执与设置页逐字一致（镜像文案 §4.8）。全部控件与设置浮窗同一 store 双向同步（面板底 hint 注明）。
- **交互口径**：悬浮即开/离开宽限关闭/点击切换（与浏览记录/收藏夹/预设弹层完全同约定），`placement="bottom-end"` 右对齐防溢出；顶栏渐进收纳档随三钮退役更新（≤640 收关于钮、≤380 收快捷面板钮与 data-tb=sys）。
- **行为备注**：主题切换的 View Transition 圆形揭示期间指针边界事件可能令面板按宽限期自动收起——操作意图已完成，再悬停即重开，不做复杂化处理。
- **问题反馈入口（2026-12-10 用户需求「顶栏右侧增加反馈图标，图标颜色用主题蓝，旁边两个字『反馈』，悬停展示反馈面板引导用户主动反馈和提需求，可选 Gitee/GitHub 提问区提 Issue」；同日二轮「换一个图标 + 移动到设置按钮的左边」——图标 lucide `Send` 纸飞机经三案比选（对话气泡 MessageCircleMore / 灯泡 Lightbulb / 纸飞机 Send）用户选定）**：右段**设置钮左侧**反馈钮（`np-fb-btn`，lucide `Send` 经 AppIcon `colorVar="--np-accent"` 主题蓝染 + 文字「反馈」，Blueprint minimal Button 载体）+ 悬停展开引导面板（`np-fb-panel` 272px，np-qs 弹层语言——强霜面由 PopoverNext 容器家族规则承载）：① 引导文案（accent 图标 + 「反馈与需求」标题 + muted 说明「你的建议会直接帮助 X-Dir 变得更好」）；② **Gitee/GitHub 提问区双跳转项**（`GiteeIcon`/`GithubIcon` 品牌图标 + 名称 + 平台说明「国内访问更快 / 国际网络推荐」，`lib/update.ts::ISSUE_URLS`（`{repo}/issues`，与 REPO_URLS/RELEASE_URLS 同源单源）+ `@tauri-apps/plugin-opener openUrl` 系统浏览器打开——更新历史页仓库跳钮同管线）；③ 提示行「提 Issue 时附上复现步骤与截图」。**Star 引导行（同日用户需求「温馨提示用户帮忙点一下 Star」）**：提示行下方第四行——accent `Star` 图标 + muted 文案「觉得好用的话，欢迎点一个 Star 支持作者」+ 双仓库跳转小胶囊（Gitee/GitHub 品牌名裸字面量不入 i18n 词典，accent 描边 pill 语言同灵动岛回执动作钮 np-island-act，`lib/update.ts::REPO_URLS` 系统浏览器开仓库主页）。交互完全复用弹层组 hoverEnter/hoverLeave/hoverProps 约定（hoverEnter 互斥集收编 fbOpen）；收纳档 ≤880（`.np-fb-btn`，icon+文字较宽先于 tb-sys 收；不入更多菜单——关于/显示与外观右段前例，Issue 入口关于浮窗可达）；i18n 八词条收录（反馈/反馈与需求/引导语/Gitee·GitHub 提问区/两平台说明/提示行）。

### 13.1 PDF/图片参数界面优化批

**组件与模块**：`pdf/mod.rs`（rotate_pdf_file + 六出口 available_name）+ `pdf/stamp.rs`（WmRange::Spec）+ `img/mod.rs`（WatermarkOpts rgb/pos + stamp_at_pos）+ 共享组件 `components/WmPosGrid.tsx`（位置九宫格双水印共用）+ `lib/dialogPrefs.ts`（sanitize/merge 纯函数配 vitest）。

- P1：PDF 旋转改旁写（原地覆盖退役）；旋转菜单三项收敛；水印对角线选中时字号/边距行禁用；Seg 支持逐项 disabled；旁写防覆盖统一 available_name (2) 递增（推广到全部 PDF 出口）；输出文案与模板对齐。
- P2：**对话框参数记忆** = `settings.dialogPrefs`（Record<对话框名, 参数子集>，确认时写回、打开时与内置默认浅合并，类型不符键回落默认防坏档；密码/路径类永不入存；**用户点名"某项为默认"的参数不持久化**）；水印页面范围加「自定义」档；压缩/转换质量加「自定义」档（滑杆 1–100）；图片水印补颜色 8 色板 + 九宫格位置 + 不透明度滑杆（IPC 双端同步）；字号/边距改自由输入 + 即时校验；工具对话框裸中文收编 t()。
- 未做（P3 待产品/依赖决策）：水印效果实时预览、PDF 重压缩档位、有损 WebP（需 webp crate）。

### 13.2 右键功能参数对话框规范全量对齐

**组件与模块**：共享组件 `components/FileQueue.tsx`（DragFileList + QueueSection，自 ToolsDialogs 抽出防循环依赖）+ ToolsDialogs/ImgDialogs + DialogSpec（xlsxMerge entries、filesMerge(flavor)、pdfPages(mode)）+ `lib/pdfOps.ts`（parsePageSpec/pagesToSpec 与 Rust parse_page_ranges 逐字对齐含错误文案）。

- 图片五件套/Excel 合并/通用合并（图片转 PDF、CSV、文本、zip 四口味）/PDF 提取删页全部对齐 ui-standards §4.9 三段式：清单置顶可拖动定序（处理顺序随清单）+ 内联校验（主操作 disabled + 红字，弃 alert）+ 输出预览；布局规范补三条定案入 ui-standards §4.9。

### 13.3 解除占用

**组件与模块**：Rust `locks.rs`（NtQuerySystemInformation 枚举全系统句柄表 + DuplicateHandle 远程关闭）+ `commands/locks_cmds.rs`（find/release async + spawn_blocking）+ `jobs/mod.rs` FailItem 增 `reason`（inUse/accessDenied/missing）+ 前端 `stores/jobs.ts` offerUnlock 收尾钩子 + UnlockDialog。

- 删除撞上占用：job-done 收尾发现 failed[].reason=inUse → 弹「解除占用」列出占用进程（Win32 无官方"谁开着这个文件"API，handle.exe 同款：句柄表枚举 + 按文件索引比对）；确认后远程关闭并按原语义（回收站/Shift+Del）重删。
- **弹窗覆盖主路径（2026-11-17 修复）**：offerUnlock 此前只挂在 register 的「done 先于 register 到达」补漏分支——小文件删除快于 invoke 往返才弹得出，大文件夹删除（done 晚到的主路径）永远不弹；job-done 监听器失败分支补挂 offerUnlock（info.mode=delete 时）。
- **实现坑**：探针句柄必须先于表快照开（借其在快照内自身条目取「文件」类型索引）；只碰 GetFileType=DISK 的句柄（"File" 类型涵盖命名管道/设备，挂未决读会永久阻塞）；病态句柄单次查询实测卡 33s——按 pid 分桶 + 并行 worker（≤8）+ 5s 预算截断，truncated 标记随结果下发、卡死线程不 join（有界泄漏，handle.exe 同款取舍）；本应用自身句柄排除；AppError 新运行时码 E_LOCKS。
- **权限类失败的人话归因 + 树内深探测（2026-11-17 用户反馈「需管理员权限才能删的文件夹提示不清晰」）**：① trash（IFileOperation + FOF_NO_UI）对顶层被拒回 Os 码可归因，但对**树内嵌套被拒**只回无语义 `Unknown{"Some operations were aborted"}`，顶层 DELETE 探测（句柄能开）随即失灵 → 用户直接看到英文调试串；永久删除 remove_dir_all 同场景虽归因正确却不知堵在哪个子项。② 定案 = `probe_delete_open`（探测泛化为返回原始 Win32 码）+ `probe_tree_denial` 树内深探测：顶层探测不出时逐项 DELETE 探测定位第一个被拒子项（深度优先、预算 500 条防超大树拖慢回执、跳过 reparse 防联接环），explain_trash/explain_permanent 双链路接入，回执形如「文件夹内的「sub\deeper\f.txt」需要管理员权限才能删除（拒绝访问），请以管理员身份重试或修改该项的安全权限」。③ 文案口径定案：Win32 5 = 「需要管理员权限才能删除」（不再说「没有删除权限」），32/33 = 占用、2/3 = 已消失保持不变；文案不带主语——顶层失败 toast 前缀自带文件名，树内失败由 explain_* 加「文件夹内的「子项」」前缀。④ 测试用 icacls `*S-1-1-0:(D)`（Everyone 拒绝删除，deny ACE 对含管理员的一切令牌生效 = allow-only 型 ACL 的同码模拟）真实落 ACL 锁行为：回收站嵌套被拒归因子项、永久删除归因子项、顶层被拒走无前缀管理员文案。

### 13.5 便利性增强十一连批（2026-11-25 用户点名全做，逐项截图验收）

**范围**：文件管理主链路与全局工具的 11 项用户友好性改造；全部带回归测试。

1. **F2 重命名 Tab 跳转**：行内重命名输入框 Tab/Shift+Tab = 提交并跳下一个/上一个文件继续改名（Explorer 惯例，首尾循环；非法名原地 toast 不跳；stopPropagation 防全局 type-ahead Tab 循环抢键）。FileList np-rename onKeyDown。进入编辑态预选口径 = 文件夹整名选中、文件选词干（`stemOf` 去最后一个扩展名，隐藏文件 `.gitignore` 整名）——2026-12-04 用户反馈「文件夹名『编制6.0』的点被当扩展名点、预选只到 6」修复：文件夹没有扩展名概念，与批量重命名 `splitName` 同口径。
2. **删除回执「撤销」**：register 增可选 `paths`（delete 任务寄存原始路径清单，JobInfo.paths），成功回执 `doneReceiptAction` 对 delete&&!permanent 附「撤销」动作钮（与解压/压缩「打开」同通道，含 late-done 补漏分支）——`restore_trash` 按原路径精确还原，独立于撤销栈顶不受期间其他操作影响；回执人话计数（含已不在回收站的缺失项）。
3. **长任务 ETA**：`lib/jobsEta.ts`（etaSeconds/etaText 配 vitest）比例外推 `elapsed×(1-f)/f`——f≤2%、f≥1、启动 <2s、非 running 不估算；JobInfo 增 `startedAt`；JobList 行内「剩余约 X」（进度事件驱动重渲染免定时器）。
4. **拖拽落点语义角标**：窗格落点徽标从「释放以放入」升级为「释放移动到此处 / 释放复制到此处」（`components/DropBadge.tsx` 的 useDragCtrl = OLE 拖拽期间 window keydown/keyup 捕获跟踪 Ctrl，Chromium 拖拽循环转发键盘事件）；暂存卡落点新增同款「释放加入暂存区」徽标（.np-shelf 加 position:relative）。
5. **强调色自定义**：`lib/accent.ts` 七套预设（默认蓝/青碧/苔绿/黛紫/玫红/琥珀/石墨，浅/深成对取值，vitest 锁 default 与 CSS 回退链字面量一致防漂移）；index.css `--np-accent` 改 `var(--np-accent-user(-dark))` 回退链消费，`--np-sel`/`--np-glass-hover` 从硬编码 rgba 改 accent color-mix 派生（逐值等价）——换色 143 处直用 + 33 处 color-mix 全链联动；`settings.accent` + `applyAccent` 内联下发浅/深两变量；设置 → 外观「强调色」色板行（圆点随浅/深主题切档）。
6. **首次启动欢迎引导**：`WelcomeDialog`（AboutDialog 式独立 Dialog，useUi.welcomeOpen）四亮点卡片（多窗格/空格预览/全盘秒搜/菜单定制 + kbd）；`settings.welcomeSeen` 门闸（App 启动延迟 900ms + 占位守卫同更新提示口径），任何关闭路径落 welcomeSeen；设置 → 配置页「欢迎引导」可重开；文案模块级 t() 定值（动态键防漏翻）。
7. **设置页搜索框**：`lib/settingsSearch.ts` 手维护跨分类行索引（~53 行，vitest）；SettingsPanel 导航栏顶部搜索框，非空查询切命中清单（标题+分类徽标，点击直跳分类页，Esc 清词）。
8. **剪贴板来源筛选**：`cliphist_list` 增 `source` 精确等值参数（COUNT/SELECT 共用 where_sql，?3/?4 占位补零）；新命令 `cliphist_sources`（DISTINCT source 计数降序，LIMIT 24，cargo test source_filter_and_distinct_sources）；浮窗过滤行尾「应用窗口」pill + 自绘下拉（点开现拉清单、呼出复位、点外收起）；`.np-clip-srcmenu` 入强霜家族（frostFamily 名单 +1）。
9. **网络位置**：drives.rs DRIVE_REMOTE=4 → `drive_type:"remote"`（原 `_=>None` 整盘滤除），此电脑页网络映射盘可见、类型列「网络磁盘」；std fs 全链对 UNC 天然支持（path.rs parent_of/to_extended 早已 UNC-aware 配测试），地址栏键入 `\srv\share` 直达；全盘搜索根列表（fixed_drive_roots）继续不扫网络盘。
10. **回收站虚拟页**：Rust `recyclebin.rs` 直读各盘 `$Recycle.Bin\<SID>\$I*` 元数据（v1 定长名/v2 带长度两代格式，parse_i_file 配 4 组 cargo test；其他用户 SID 桶 ACL 拒读自然跳过；MAX 2000 护栏）——还原 = $R 移回原路径（原父目录逐级补建、原名被占 available_name (2) 旁写、$I 同步清理），永久删除 = $R 递归删除；命令三件 `recyclebin_list/restore/delete`（async spawn_blocking）。前端 `RECYCLE_BIN` 哨兵虚拟页（FileList 全套守卫：load/search/free/watch/分页/计数/entryAt；列组 = 名称/原位置/删除时间/大小；右键还原/永久删除、空白清空回收站 danger 确认；Delete/F2/Enter 全禁用防误操作）+ 导航树第二固定根（Trash2）+ 此电脑页首行入口行。
11. **图片缩略图视图**：ViewMode 增 `"grid"`（Ctrl+Shift+1/2/3 三档直选〔2026-12-07 移自 F3，Windows 视图模式 Ctrl+Shift+数字 家族〕，Pane 视图下拉点击循环 + 设置默认视图三选）；Rust `get_thumbnails` = IShellItemImageFactory::GetImage 96×96（SIIGBF_BIGGERSIZEOK，系统预览处理器对 PDF/视频同样出图）→ hbitmap_to_png 复用图标管线，IconStore.thumbs LRU 200 键含 mtime 自动失效（铁律 2）；前端可见窗口批量拉取（≤40/批，tried 集防无图类型反复重试，换目录即清），单元格 = 72px 缩略图盒（surface-2 凹陷）+ 名标签，行高 104（DENSITY.cellWGrid/rowHGrid）。

**验收**：vitest 721 / cargo test 430+ / clippy -D warnings / build 全绿，CDP 真实窗口逐项截图（verify-out/x11-*.png）。
**验收实绩与后续修复（同日截图验收批）**：CDP 驱动 release 单体（--features custom-protocol 嵌入前端，WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 直跑，绕开 tauri dev 包装链的进程管理不稳定）真实窗口逐项截图 19 张（verify-out/x11-*.png）。验收中发现并修复：① **$I 格式实测定案**：trash crate 与资源管理器实删样本均为「header u64=2 → size u64 → filetime u64 → v2: u32 名长 + 名字 / v1: 定长 520B 名」，**无独立版本字段**（初版误读 +4 为版本号致列表恒空）——parse_i_file 改按「名长合法性」判别 v2/v1（+24 的 u32 若为 v1 名字前两 wchar 拼合必超剩余容量），测试向量同步重写（4 组 cargo test）；② **sanitizeColWidths 对 ≤0 回落默认**：窗格级 colWidths 旧档脏值 loc=0 使回收站页「原位置」列渲染成 0 宽消失（clampColWidth w<=0 → 默认，配 columns.test 用例）；③ **.np-cell-grid 高度选择器升 .np-row.np-cell-grid**（(0,2,0) 压过 .np-row 的 height:28），网格行高 104 才真正生效。

### 13.4 本体整体审查修复批（数据安全 / 性能 / 安全加固）

**范围**：`fs/*` / `jobs/mod.rs` / `commands/*` / `index/` / `stores/icons|settings|jobs` / FileList/Pane/NavTree。

- **数据安全批**（全部带回归测试）：7z zip-slip 修复（弃整包 decompress_file——sevenz-rust 内部裸 join 可被 `..\` 条目写穿，改逐条目落盘 + 同源净化）；解压总量硬闸 10GiB（条目尺寸可谎报，按实际解出字节计）；**复制引擎联接防护复活**（旧判定在 std 语义下恒 false 从未生效——junction 的 symlink_metadata().is_dir()=false，提升为共享工具 `fs::path::is_reparse_dir` 按原始属性 REPARSE_POINT+DIRECTORY 判定，复制/移动含联接树防无限递归；zip 打包对联接静默不入包）；同卷覆盖移动去预删（旧「先删目标再 rename」失败时文件凭空消失——std rename 自带原子替换）；PDF 旋转 temp+rename 原地保护；永久删除先清树内只读位；move 删源目录失败显式报出；内容搜索单文件根补 2MB 护栏。
- **性能批**：列目录热路径两阶段重构（needs_scan 判定 → 锁外 scan_dir → 锁内纯切片回调 + spawn_blocking——旧在全局缓存锁内做整目录扫描，所有窗格/任务排队等锁）；natural_cmp 栈缓冲（10 万条目录一次翻页 ≈340 万次堆分配 → 栈缓冲）+ 平局追加名称自然序；analyze 全域 N+1 消除（DirEntry 自带元数据，旧每文件开句柄）；任务线程 catch_unwind（panic 补发失败回执，防 job-done 永不发出）；cache 锁中毒归一（旧 14+ 处 .unwrap() 连环瘫痪）；前端：icons 负缓存投毒修复（成功路径也被拉黑成死局）+ flush 批次续排 + search-batch 引用守卫 + **Pane.tsx 条件 Hook 修复**（坏档 workspace 即 React 白屏）+ jobs lateDone 窗口收敛 + settings 落盘 800ms 防抖 + save_settings 合并落盘保留补丁键（见 12.6）。
- **安全加固批**：CSP 上线（script-src 'self' 关死 XSS 通道；worker-src blob 供 pdf.js；devCsp:null 保 HMR）；索引守护 UAC TOCTOU 收窄（副本与当前 exe SHA-256 比对不一致拒绝提权）；save_text_file 整路径逐段拒 `..`；AppError.code 补 E_TRASH/E_PDF/E_CANCELLED/E_JOB_FAILED 四个运行时码 + listDir extFilter 接线。
- **审查误报澄清**（实测证明）：junction 在 std 语义下 symlink_metadata().is_dir()=false——textops zip 打包与内容搜索两处「联接环」原判不成立（遍历从不进联接，仅复制引擎因 fs::metadata 跟随式才真实中招）。

### 13.6 缩放分层与布局交互批（2026-12-08 用户反馈四连，雪之下/路漫漫 提出）

**范围**：缩放语义分层（界面缩放 ≠ 字号 ≠ 预览内容缩放）、全局置顶、左侧栏收藏夹化 + 方案条带、窗格布局交互三连（拖拽交换/极限移除/临时放大）。

1. **字体大小设置（只放大字体）**：settings `fontUi`（px，11–18，默认 13；设置 → 外观「字体大小」自定义数字输入，脏档钳制回落）；`applyFontScale` 以 值/13 下发 `--np-font-scale` 根变量，index.css 的 `--np-font-ui/--np-font-sm` 两档字号 token 改 `calc(基准 × scale)`——只缩文字、行高/控件高等密度度量不随（与 uiZoom 的 WebView 等比全局放大分层）。
2. **预览内容缩放接管 Ctrl+滚轮**：悬停可缩放预览时 Ctrl+滚轮只缩放预览内容、不再放大整个软件——ImagePreview 滚轮处理器补 `stopPropagation`（阻断 App 级 `onZoomWheel`）；PdfPreview 增内容缩放（0.4–4，`--np-pv-pdf-zoom` 经 calc 放大内容列宽，超宽走滚动容器既有横滚；换文档归零）；DocPreview 增 CSS zoom 缩放（0.5–3，换文档/类型归零）；**SheetPreview 表格族（xlsx/xlsm/xls/csv/ods，同日用户反馈「xlsx 不支持」补齐）**：度量缩放而非 CSS zoom——列宽/行高数组消费端统一乘 zoom（列窗口/冻结层/表头条/虚拟化估计的坐标数学保持真实像素，TanStack 测量不受干扰），折行估算仍按 100% 列宽 = 原版式等比放大不重排，文字与行距经 `--np-pv-sheet-zoom` 在 index.css calc 联动（格子字号继承根级、单行档 `--np-row-h`、换行档 `--np-sheet-line-h`；UI 控件〔sheet 切换 chip/坐标条/footctl〕与详情浮层显式字号不随），0.5–3 切 sheet 归零。覆盖面小结：图片族/PDF 及 doc·ppt·pps 转 PDF 兜底/文本·代码·Markdown/Word·PPT 结构化/邮件/EPUB/OFD = 内容缩放；表格族 = 同上（度量缩放）；压缩包/字体/文件夹/媒体 = 维持全局界面缩放语义。
3. **全局置顶**：settings `pinnedFiles`（绝对路径，尾部追加、上限 200、小写去重；随配置导出迁移）；右键菜单 `pinFile`（标记与系统组，多选整批、标签随态翻「置顶/取消置顶」）；行名称前置 accent 图钉标。**排序在 Rust 端**（铁律 3）：`build_page` 增 `pinned` 参数——置顶命中恒排最前（组内按 `pinnedFiles` **数组序** = 用户指定序，见下；未置顶组内沿用既有比较器，分页切片视图与置顶序一致）；数据源 = `AppState.pinned` 进程内缓存（settings.json `pinnedFiles` 小写归一），**启动 / save_settings / import_config 三处刷新**；`save_settings` 在返回前刷新缓存 = 前端改动方经 `settlePendingSave()` 即时冲刷**并等回执后**再触发软刷新，回执后的 `list_dir` 必读到新序（时序契约；2026-12-17 修复：冲刷不等待回执就软刷新 = save_settings 与 list_dir 两条 IPC 并发，`list_dir` 可能先到读到旧缓存；重排路径则连冲刷都缺——update 只排 800ms 防抖，首次刷新必然旧序，即用户反馈「拖动排序后没有立即体现出来，还要刷新一次」）。**置顶顺序拖拽（2026-12-12 用户需求「文件置顶后，能自己随意调整置顶文件间的顺序」）**：行名称前置图钉 `.np-pin-mark` 即排序握把（cursor grab，tooltip「已置顶 · 拖动调整顺序」）——图钉起拖 = 置顶组内重排指针会话（reorderAnim 幽灵胶囊，reflow:false 护虚拟列表），落点 = 可见置顶行中线前/后（末尾插槽 = 最后行之后），落点行 `np-pin-drop` accent 指令式高亮；`lib/pinnedOrder.ts::movePinned` 纯函数（路径大小写不敏感）写回 `pinnedFiles`（尾部追加/上限口径不变），update 后 `settlePendingSave()` 冲刷并等 save_settings 回执 → Rust 缓存新序 → 软刷新重排（与 togglePinned 同一时序契约，2026-12-17 等回执修复见上）；行体起拖仍走 OLE 拖出零变化。cargo test：`pinned_entries_lead_the_page`（置顶先于未置顶文件夹/大小写不敏感/分页一致）+ `pinned_order_follows_array`（数组序与名称/大小排序无关）。
4. **左侧栏收藏夹化 + 方案条带**（用户定案「左侧布局方案的空间换成收藏夹；方案收进最上面功能栏」）：左侧栏主位 = 收藏夹卡（`Sidebar.tsx::FavoritesCard`，行 = 类型图标+名称+完整路径两行〔类型启发同暂存区〕；点击分流——文件夹导航进入、文件走 `lib/reveal` 真定位〔所在文件夹+选中+滚动〕；悬停移除、标题行「＋」收藏当前文件夹；空态引导），暂存区与上下分割/折叠保留（折叠态简化为 展开钮+暂存 mini）。**拖入收藏（同日用户需求「顶栏的收藏夹功能取消」）**：oleDispatch 落点分流新增 `[data-favcard]`——文件/文件夹拖入收藏卡逐条 addFavorite（已在收藏中静默跳过，整批重复无操作；Explorer 拖入同管线），悬停高亮同暂存卡配方（淡染+accent 虚线框 `.np-favcard.on`）+ 落点徽标「释放加入收藏夹」（np-drop-badge）；**顶栏收藏夹弹层按钮与更多菜单收藏子菜单同步拆除**（KNOWN/known/drives/favOpen 孤儿代码全清，弹层组剩 浏览记录/布局预设）。**侧栏独立开关与卡头关闭钮（同日三修终态：「三个按钮图标统一找关闭钮；开关是独立的」）**：顶栏**两枚独立开关**（收藏夹 FolderBookmark /暂存卡 Inbox，active 各管各卡，同组收纳档）；**卡头统一关闭钮（X）**整卡隐藏，顶栏开关开回——折叠收起模型退役；单卡在场占满全部高度，把手仅两卡同显时出现，两卡全关侧栏不渲染；sidebarCollapsed/sidebarVisible 单钮字段删除。**增强管理全量（同日用户需求「增强方案全做」，D3 分组缓议）**：A1 拖拽排序（指针会话同方案条带，仅手动档+未过滤可用，上缘 accent 指示线，落位写 favorites 数组序）；A2 排序档循环钮（`settings.favSort` manual/name/type，展示排序不动数组序，切回手动恢复自定义序）；B1 行右键菜单（打开/新标签/定位/复制路径/重命名/移除）；B2 显示名行内重命名（双击名称或右键进入，只改显示名）；B3 失效降灰+一键清理（`stat_paths` 对缺失路径过滤返回，差集探测，收藏变化/30s 轮询，卡头清理条）；C1 卡内过滤（>10 条出现过滤钮，名称/路径收窄）；C2 折叠态飞出面板（点折叠卡标题弹出右侧清单，跳转不展开）；C3 命令面板集成（`paletteItems` 泛化 `PaletteItem.fav` 可选字段，收藏条目排内置功能后可搜可执行）；D1 颜色标记联动（colorTags 同源色点+着色）；D2 右键收藏放开到文件（cond target:dir → 全体）。**D3 分组落地（同日用户反馈三连「分组功能没看见；过滤钮没有用；行不用展示完整路径」）**：favorites 条目可选 `group` 字段；分节渲染——未分组节固定最前、命名分组按首次出现序，单节平铺时无节头（不用分组观感不变）；行右键「移动到分组 ▸」（未分组/现存分组/新建分组…输入框即建）+ 分组头右键重命名/删除（条目移回未分组）；拖拽落位随目标——行落位排序到目标位并随目标分组、节头落位移入该分组；排序/过滤在节内生效；过滤钮去掉 >10 条门槛常开；行去掉完整路径行只留收藏标题（路径保留在 tooltip）。新组件 `SchemeStrip.tsx` 挂顶栏下方（整页打开时随主界面让位）——内置默认方案 chip 恒在前、自定义方案按 workspaceOrder 顺排，chip = 描线缩略图+名称，点击应用 / 右键重命名删除 / 拖动排序（指针会话同原侧栏口径），两侧箭头横向滑动（端点禁用）；`activeScheme` 单一事实源与启动回退链不变（App.tsx）。**二轮打磨（同日用户实机截图反馈）**：① 方案缩略图收小一档（sideThumbMd 24 → sideThumbSm 18）；② 悬停条带竖滚轮转横滑（同标签条口径，溢出判定先行不吞滚轮）；③ 「另存为新方案 / 保存到当前方案」改纯图标钮（24px 同规格对齐、全文案走 data-tip）移至条带左端（caption 之后）；④ 条带改**导航栏范式开合**：settings `schemeStripVisible`（默认开，脏档回落）单源驱动——顶栏「布局方案栏」钮（PanelsTopLeft，active 态，与导航树钮同组 data-tb=tree 收纳 ≤380 入更多菜单）与栏尾折叠钮（X，悬停 danger 染）共用同一开关。**四轮反馈（同日「分组折叠四连」提交后，用户再三连「未分组也要支持折叠+放最下 / 新建分组换图标 / 顶栏左边按钮 3个3个一组」）**：① 分节序翻转——命名分组按 favGroups 注册表序在前、**未分组节固定最后**；未分组节头换真实 chevron 参与折叠（折叠态键 = 分组名 / **null = 未分组**，会话级；无右键菜单），对齐占位符 `.np-fav-gchevron` 退役；② 新建分组卡头钮图标 FolderPlus → **Folders**（双叠文件夹贴合「分组」语义）；③ 顶栏左段**回正 3×3**——弹层组（浏览记录/布局预设/**面板显示**）| 搜索与捕获组（全盘搜索/截图/**剪贴板历史**）| 会话工具组（工作日历/定制/使用统计），两道组界分隔线随移且 data-tb 同档同收（弹层组线 ≤780、快捷组线 ≤900）；面板显示钮随 np-pop-trigger ≤780 收纳，更多菜单四开关合并为「面板显示」子菜单并同档（morePop）出现——修复旧档 380–780 按钮已藏而菜单项未出的入口断层；TB_MORE_TREE 档退役，index.css ≤380 的 `[data-tb=tree]`/`.np-qs-btn` 死选择器一并清理（导航树/主题钮已分别并入面板显示与显示与外观两弹层）。**五轮反馈（同日用户三连「分组整行都要支持点击折叠 / 折叠分组按钮和文件图标对齐 / 分组字号和收藏条目的字号保持一致」）**：节头**整行点击折叠**（chevron 钮不再单独接管点击——点击冒泡到节头一行折叠，aria-label 保留；cursor 同条目行 pointer）；节头字号辅助 11px → **正文 13px**（与 `.np-fav-name` 同档，同「各级标题一律正文 13px」口径；计数 badge 仍辅助 11px 小附属档）；折叠钮在节头作用域收窄到图标槽位宽 `var(--np-realicon)`（18px）并居中——与条目行文件图标列（8px padding + 18px 槽 + 7px gap）**逐像素同轴线**（图标列与名称列双双对齐），节头 gap 同步 6 → 7px（同一语义同值）；未分组节头 tooltip 改「点击折叠/展开」（新 EN 词条）。**六轮反馈（同日用户需求「对顶栏与窗格导航栏两个区域的图标渐进式隐藏进行优化，随宽度减少逐个收纳/隐藏」）**：两区域由旧「按组同收」改为**逐钮/逐工具阈值**——顶栏 `TitleBar.tsx::TB_HIDE_AT` 逐钮阈值表（低频先收：使用统计 1120 → 定制 1040 → 工作日历 960 → 剪贴板 880 → 截图 800 → 面板显示 720 → 布局预设 640 → 浏览记录 560 → 全盘搜索 280；「更多」钮出现档 = 表内最大值即首个被收纳档 1120——同日用户实测「隐藏的图标要放入更多按钮里面，不然无法打开」定案：出现档取 min 会迟到最深档 280，首个被藏图标整段无入口；更多菜单**逐项门控** tbHidden(key)（取代旧 morePop/moreSearch 组门控），项序 = 顶栏钮序，组间分隔线按两侧并入情况出现；三道组界/段首分隔线各自随右邻组清空档同收（tb-sep-lead ≤560 / tb-sep-cap ≤800 / tb-sep-sess ≤960，孤儿线防护）；显示与外观 tb-sys ≤780（原 np-pop-trigger 组收档平移）、关于 ≤640 不变）；窗格导航 `Pane.tsx::NAV_HIDE_AT` 逐工具阈值表（在终端打开 660 → 收藏 610 → 复制路径 560 → 放大 520 → 交换 480 → 纵分 440 → 横分 410 → 搜索 380；<299 极简档不变），工具钮挂 `data-navtool` 供 CSS 逐档命中，tier 三档类退役（.np-nav-mid 仅剩 always 组极简档语义），「更多」钮出现档提前至首个收纳档 ≤660；两表均为 TSX/CSS 双源（改一处必须改另一处）。**条目行悬停钮对齐日历任务行（2026-12-09 用户需求「收藏夹的条目修改和删除与任务条目的按钮保持一致」）**：条目行悬停显形两枚裸图标钮——**修改（铅笔，`np-fav-mod`，hover accent）= 进入 B2 行内重命名**（行内输入态自身隐藏铅笔，同任务行编辑态）、**删除（×，`np-fav-del`，hover danger）= 移除收藏**；基形/行尾几何（right 21/3px）共用 `.np-cal-tmod`/`.np-cal-edel` 共享规则（`.np-fav-item` 作用域特异性覆盖旧 `.np-fav-del` 基形），可读性同任务行走行尾 mask 渐隐（`np-fav-name` 省略号截断的尾端不再钻钮底；行内重命名 `.np-rename` 为实底字段框不入 mask）；两钮补拖后 300ms 吞点击守卫（同任务行 `swallowed` 口径）；过滤行清除钮（`.np-fav-filter .np-fav-del`）不在条目作用域保留旧观感。**编辑态自动增高（2026-12-10 用户需求「收藏夹的条目也是如此优化」，同日历任务行编辑态同口径）**：B2 行内重命名 input 改**自动增高 textarea**（仍挂 `np-rename` 类——FileList 文件改名 input 不受影响，`.np-fav-item .np-rename` 作用域覆盖盒型：height auto + min-height ctl-h + 纵向 4px padding，单行 28px 与旧观感同位，换行随内容长高——layout effect 写 `style.height = scrollHeight`，禁 resize/overflow hidden，换行口径同显示态）；Enter = 提交 / Esc = 取消 / 失焦提交不变（显示名单段文本换行不进数据）；**两悬停钮（铅笔/×）编辑态均不渲染**——长显示名编辑时整名可见不被图标浮压。**分组头拖拽排序（2026-12-12 用户需求「收藏夹之间和收藏夹分组之间能自己随意调整顺序」）**：命名分组头整行即排序把手（未分组节固定最后不参与，tooltip 补「拖动排序」）——pointer 会话挂 reorderAnim 幽灵胶囊（reflow:false），落点 = 命名分组头中线前/后（末尾插槽 = 注册表末尾 append），拖拽高亮复用 `np-fav-grouprow.drag-over`；`lib/favorites.ts::favMoveGroup` 纯函数重排 `favGroups` 注册表（分节渲染序随之；配 vitest）；折叠钮让位按钮语义、过滤态禁拖、松手 300ms 吞点击防误折叠（既有 swallowClick 链）。收藏行间/跨组排序 = 既有 single/block 拖拽路径（2026-12-08 D3）不变。**外部拖入直接落分组（2026-12-12 用户需求「从文件列表拖动到收藏夹，支持直接拖动到收藏夹的具体分组；如果没有设置分组，那就直接拖就行」）**：oleDispatch 收藏卡落点分流升级——`favDropTargetAt(cssX,cssY)` 命中 `data-fav-sec` 节键（命名分组名；未分组节/卡头空白区 = `__ungrouped__`；不在卡上 = undefined 交回窗格传输管线），`addFavorite` 增第三参 `group` 收进落点分组（回执分档「已收藏 {n} 项到「{group}」」/ 普通拖入文案不变；重复拖入口径不变），无分组注册表时节头不渲染、整卡恒未分组 = 旧「直接拖」行为零变化；拖拽悬停高亮跟随——dnd store 增 `favDrop` 节键（over 节流事件现算/leave·drop 清），FavoritesCard 节头外部命中挂既有 `np-fav-grouprow.drag-over` 悬停染（与卡内重排同视觉）；折叠分组照收（节头仍在可命中）。`favDropTargetAt` 导出配 `favDrop.test.ts` 四落点语义单测 + `settings.favdrop.test.ts` addFavorite 分组参数四用例；真机 E2E = `tools/_fav_drag.ps1`（SendInput 合成鼠标走真实 OLE DoDragDrop）三路径实测：文件行→「工作」分组头（入组+带分组名回执）/ 已收藏行重复拖入（「已在收藏中」无重复）/ 未收藏行→未分组节头（未分组+普通回执），测试数据已清理。
5. **窗格拖拽交换**：标签条**空白处**按下（target = 标签条本体，与标签拖拽互斥）位移超 6px 入会话——`ui.paneDragFrom/paneDragOver` 跨实例广播，源窗格半透明、悬停目标 accent 内描边，up 命中他窗格 = `exchangePanes`（互换 tabs/activeTab，几何位置不动）。**常显把手（同日用户反馈「顶栏没有空白处可拖拽」——导航栏被地址框占满、标签条空白区随标签数缩水）**：标签条右端 GripHorizontal 把手（margin-left auto 吸右缘 + grab 光标 + 悬停提示），把手发起同会话；**双击把手 = 临时放大/还原**（同标签条空白处双击口径，同日用户需求）。**落点动效（同日用户需求）**：`ui.paneSwapFx`（nonce 递增防重触发）信号，拖拽落位与交换模式点选两个交换调用点共用——涉及窗格播 0.32s 内容淡入（0.25→1）、落点窗格另加 0.6s accent 描边脉冲（`np-swap-fx`/`np-swap-fx-target` keyframes）；nofx-anim 根类与 prefers-reduced-motion 双守卫。**落点徽标（同日用户需求「类似文件拖放的组件」）**：悬停目标窗格时居中 accent pill「释放交换到此窗格」（复用 `np-drop-badge` 配方 + ArrowLeftRight 图标，pointer-events none；`.np-pane` 补 position:relative 定位上下文）。**动效语言统一（同日用户需求「窗格之间的动效统一」）**：`paneSwapFx` 泛化为 `ui.paneFx { ids, kind: swap|receive|create, nonce }` 一套三类——swap（拖拽落位 + 交换模式点选：双方淡入、落点脉冲）/ receive（**两新增挂点**：① jobs 收尾 `bumpAffectedOf`——凡带 destDir 的任务〔copy/move/extract/zip/pdf 族/导出等〕收尾时浏览目标目录的窗格播淡入+脉冲，「哪里落了文件哪里的窗格提示一下」；② 标签拖入目标窗格 moveTab 落位）/ create（**splitAt 改返回新窗格 id**，分裂出的窗格播 0.26s 淡入+微缩放 `np-pane-enter`）；nofx-anim 与 prefers-reduced-motion 守卫覆盖三类。
6. **分割线拖到极限完全移除**（用户定案「完全移除」）：`layoutTree.squeezeVictimIndex` 纯函数（配 vitest）按分割线两侧邻居选取被挤压方（仅叶窗格——嵌套 split 组不做整组移除防误删多窗格）；组件层用邻居**实时 DOM 占比**判定（树内 sizes 拖拽中不更新）：降到 `SQUEEZE_NEAR_MIN_PCT`（**15%**，2026-12-08 同日用户定案「窗格自动消失的比例改为 15%」；高于库 minSize 8%——贴墙前必然先进入臂展窗口）进入臂展态、开放区同向再拖满 `SQUEEZE_ARM_PX`（24px）才 `close`（防快速划过误删），反向回拖解除；**触 `SQUEEZE_AT_WALL_PCT`（9%，库地板 8% 上沿）贴墙线立即 `close`（同日用户三度实测「拖到底这么窄了还是没有消失」的定案：地板钳住分割线后用户自然停手松开，行进臂展永远差口气——「极限」即是墙本身，臂展态触墙 = 移除意图成立，无需继续位移）**。**消失动效（同日用户需求「挤压消失时增加消失动效」）**：臂展提交改两段式——先 `firePaneFx("close", [victimId])` 在被挤没的窗格上播 `np-pane-exit` 退场（淡出 + 微缩放 0.24s，与 np-pane-enter 镜像；`forwards` 定格全透明防回闪），280ms 延时提交 `close` 从树中移除（回调经 `paneIds` 守卫——等待期间窗格已被其他路径关闭则跳过）；`html.nofx-anim` 与系统 `prefers-reduced-motion` 双路径跳过动效立即移除不等待。`ui.paneFx` kind 联合扩展 `"close"`（Pane.tsx 消费映射 `np-pane-exit` 类）。
7. **单窗格临时放大**：工具栏新窗格工具 `zoomPane`（功能库「窗格」组，仅工具栏能力位）+ 双击标签条空白处 + **Ctrl+M（同日用户需求补快捷键，M = Maximize 助记，再按还原；TOOL_KBD 键帽/shortcuts `pane-zoom` 条目/keyboard.test 对齐）**；`ui.zoomPaneId` 驱动 `.np-pane-zoom`（DOM 原位 fixed 铺满整窗，组件不重挂，列表/选中/滚动全保；z 80 压顶栏，portal 弹层仍在其上）；还原 = Esc（keyboard Esc 链置于预览关闭/交换取消之后，shortcuts `pane-zoom-close` 条目 + keyboard.test 对齐）/ Ctrl+M 再按 / 再点工具钮 / 导航栏尾端还原钮（放大态才出现）；窗格关闭时组件卸载清理全局态。**放大态浮层遮挡修复（2026-12-13 用户报告「双击临时放大窗格，右键菜单被遮挡了，检查下放大窗格的其他功能是否正常」）**：放大窗格 fixed z 80 会压过全部 app 级浮层旧档——右键菜单（mask z-30/菜单 z-40，标签右键/列头/功能行右键同通道）整个不可见、功能库命令面板 np-palette z 45 同压、island 回执展笺与放大窗格同层 80 但顶栏 DOM 在前仍输（放大态内复制/移动等回执不可见）、整页页面（全盘搜索/定制/日历/统计/设置）是普通文档流被 fixed 窗格整个盖住。修复 = ①层级契约补定（放大 80 < island 85 < 功能库面板 90 < 右键菜单 mask 90/本体 95 < bp6-overlay 100 < np-rfloat 1000 < tooltip/窗缘盖板巨值；ui-standards §4.7 补条款 + index.css .np-pane-zoom 注释块为权威清单）；②ContextMenu 两层 Tailwind 升 z-[90]/z-[95]（仍低于对话框 100，菜单开不过对话框）；③np-palette 45→90、np-island-sheet 80→85；④ui store 六个开页函数（openGlobalSearch/exitPages/openSettings/openMenuPage/openCalendar/openStatsPage）统一还原 zoomPaneId（开页即退出放大态）。放大态内其余功能审计正常：对话框/快速预览（bp6-overlay 100）、tooltip、拖拽幽灵、窗格内自绘下拉（地址补全/搜索浮层/typeahead 随窗格子树整体升降）、工具栏 PopoverNext 下拉（门户 z 100）、Esc/Ctrl+M/还原钮。vitest 增 ui.zoom.test.ts 三测（toggle 开关/再调还原/换 id 切换、closeZoomPane、六开页清放大）。全绿：tsc / vitest 915 / npm build。零新增依赖、零新增 token。

**验证**：vitest 848 / cargo 490 / clippy -D warnings / tsc --strict / npm build 全绿。

### 13.7 动效整体优化批（2026-12-10 用户需求「对动效进行整体优化」，P0→P3 四轮推进）

**范围**：全应用装饰性动效补课。基建先行（motion token 单源 + 双守卫纪律），
按感知优先级 P0（高频核心面）→ P1（浮层反馈面）→ P2（二级页面与数据展示）
→ P3（锦上添花）分轮提交，规范定案见 ui-standards §4.12（明令禁止清单同在）。

**P0（高频核心面，2026-12-10）**：

1. **motion token**：index.css `:root` 新增五枚——`--np-dur-fast: 0.15s` /
   `--np-dur-med: 0.18s` / `--np-dur-slow: 0.26s` + `--np-ease-std` /
   `--np-ease-out`；新增装饰性动效一律引用，存量九种裸时长口径不回改。
2. **按钮/菜单项动效**：全局 `.bp6-button` hover 底色/文字色 0.15s 平滑 +
   `:active` 按压 scale(0.96)（覆盖顶栏/窗格导航栏/对话框页脚/NpSelect 触发
   钮/分段 chip 全部 Blueprint Button 用点）；`.bp6-menu-item` hover 染底平滑
   （右键菜单/NpSelect 下拉项通用）；nofx-anim 与 prefers-reduced-motion
   双守卫。
3. **文件行 hover/选中过渡**：`.np-row` 补 background-color/color 0.15s
   （虚拟滚动只渲染可见行成本可忽略；排序拖拽会话引擎行内 transition 接管
   无冲突）；is-drop 拖放落点淡染同享平滑。
4. **目录硬切换进场**：`.np-rows` keyframes `np-list-in`（opacity 0.35→1 +
   translateY(5px→0)，0.18s ease-out）；FileList 加载 effect **硬切换分支**
   行内重播（none→reflow→复位，行内样式不经 React className diff 可靠存续）——
   换目录/换排序/过滤切换播；挂载/切标签/软刷新（watcher 自动/手动刷新钮）
   不重播不打断（同 2026-12-10 剪切态刷新不打断口径）；nofx/reduced-motion
   守卫 `!important` 压行内。cssClasses 白名单收 `np-list-in`（keyframe 名
   非 DOM 类，新成员注释理由）。
5. **标签条动效**：`.np-tab` hover/激活底色与文字色 0.15s + `.np-tab-close`
   关闭钮淡显平滑。
6. **树 chevron 旋转**：`.np-tree-chev svg` transform 0.15s ease-out（旧版
   rotate(90deg) 瞬时跳变）；树行不加高度动画（§4.12 禁止②）。
7. **右键菜单入场**：`np-ctx-in`（opacity + scale 0.97→1，0.15s ease-out，
   origin top left）挂 `.np-ctx .bp6-menu` 霜面**本体**——同元素 transform+blur
   采样正常，挂祖先 `.np-ctx` 即 glasswin 组隔离白雾陷阱（§4.12 glasswin
   口径，新增玻璃浮层入场照抄）。

**P0 验证**：vitest 889 / npm build 全绿（仅前端 CSS+FileList 触发点；
新增 motion token 五枚，零新增依赖）。

**P1（浮层与反馈面，2026-12-10）**——新增动效集中收进 index.css 尾部
「动效统一段」（keyframes + 统一双守卫一段管理，`!important` 同时压过行内
重播样式）：

1. **灵动岛通道切换进场**：岛按钮按**通道身份 key 重挂**（`channelKey` =
   receipt 带 id 级粒度 / 其余按 kind）即播 `np-island-in`（opacity +
   scale 0.94→1，0.18s ease-out）——进度百分比重渲染 key 不变不重播，同键
   心跳续渲染不重挂；岛为常驻元素（回落态即路径），无退场动画维护成本。
2. **回执展笺展开**：`np-sheet-in`（opacity + translateY(-4px→0)，0.15s）——
   展笺基规则自带 `translateX(-50%)` 居中，keyframes 必须合成该位移。
3. **任务面板开合 + 任务卡入场**：`.np-joblist` 开面板 `np-drop-panel-in`
   （自上落入）；`.np-job-row` 新任务卡 `np-row-in`（fade + translateY(4px→0)，
   0.18s）——进度刷新不重挂不重播，仅新任务出现播。
4. **命令面板/功能库面板入场**：`.np-palette` 共用壳挂 `np-drop-panel-in`
   （0.18s）；glasswin 下该壳自带 backdrop-filter，同元素 transform+opacity
   采样正常（§4.12 口径）。
5. **拖放落点徽标 pop**：`.np-drop-badge` 挂 `np-badge-in`（translate 合成
   基规则居中位移 + scale 0.9→1，0.15s）——窗格落点徽标与交换徽标共用配方
   同时受益。
6. **行内重命名框微浮现**：`.np-rename` 挂 `np-drop-panel-in`（0.15s）——
   文件行 input 与收藏行自动增高 textarea 共用类同享。
7. **预览条目切换淡入**：PreviewBody `.np-pv-body` 行内重播 `np-fade-in`
   （纯 opacity 0.15s；大图/PDF 内容切换不做位移）——path 变化播、首挂不播
   （开预览进场由宿主 Dialog 承载）；快速预览与全盘搜索内嵌面板共用组件
   同时生效。cssClasses 白名单收 `np-fade-in`（keyframe 名非 DOM 类）。

**验证**：vitest 889 / npm build 全绿（本轮仅前端；新增 keyframes 七组，零新增依赖）。

**P2（二级页面与数据展示，2026-12-10）**：

1. **JS 侧动效闸**：settings.ts 新增 `fxMotionOk()`（fxAnim 总闸 + 系统
   prefers-reduced-motion 同口径问询，与 CSS 双守卫等价）——JS 驱动动画
   （跳月伺服/计数上卷）开跑前统一调用，false = 直取终值。
2. **设置内容页切换**：`.np-settings-page` 容器按 tab **key 重挂即播**
   `np-page-in`（fade + translateY(4px→0)，0.18s）——页内状态都在面板组件
   层级，重挂无状态丢失（页内容本就随 tab 条件渲染全量换血）。
3. **整页壳进场**：`np-menupage`（定制/日历/统计共用壳）与 `np-gsearchpage`
   （全盘搜索）挂 `np-page-in`——整页互斥条件渲染，进入即播，只做进场
   不做退场（切换节奏优先）。
4. **日历跳月平滑滚动**：仅「目标月在窗且两侧余量充足」分支启用**闭环
   rAF 伺服**——每帧重测目标块现位再以 30% 步长趋近（飞行中若发生扩窗/
   裁剪补偿，重测自校正到同一锚点；400ms 上限 + 0.5px 收敛落定），滚轮/
   触摸即断（用户意图优先），fxMotionOk 不满足维持瞬时落位；窗口重置分支
   （远月跳转，内容瞬换）保持原瞬时口径无平滑语义。
5. **统计页数字上卷**：`CountUp` 组件（挂载 600ms rAF 计数，ease-out
   cubic，中断/范围切换从当前显示值续滚；fxMotionOk 恒显终值）——大数卡
   四枚 + 处理成果「处理文件数」消费；字节格式串（单位随值变）不上卷。
6. **Top 排行条生长**：`.np-glow-fill` width 0.5s ease-out 过渡 + StatsPage
   `grown` 态（挂载下一帧落目标宽，从 0 长出；范围切换宽度变化同享过渡）。
7. **侧边栏折叠平滑**：`.np-sidebar` flex-basis/padding/background-color
   0.2s 过渡（156px 卡片组 ↔ 52px mini 条）；卡片组↔mini 内容随状态瞬时
   替换不参与过渡（窄宽中间态文字回流跳动防避）。
8. **工具对话框模式切换淡入（评估后放弃，定案留档）**：三处模式分支
   （水印 文字/贴图、批量新建 多行/模板、哈希 busy）全部位于
   `np-bren-form.is-cols` / `np-pdfmform.np-two-col` 网格内且 FormRow 为
   display:contents（无盒不可动画）——包 FadeSwap 容器会破坏 §4.9 七轮
   迭代的网格对齐（标签列轨随内容定轨），收益不抵回归风险；key 整体重挂
   DialogBody 则有焦点丢失/滚动归零副作用。模式切换维持直切。

**P2 验证**：vitest 889 / npm build 全绿（仅前端；settings.ts 增 fxMotionOk
助手，零新增依赖）。

**P3（锦上添花，2026-12-10）**：

1. **低频 hover 平滑统一**：方案条带 chips/箭头/功能钮 + 侧栏树行/树
   chev 钮/收藏行/暂存行/mini 钮，background/color/border-color 三属性
   0.15s 过渡统一声明（动效统一段一处管理）；排序拖拽会话引擎行内接管
   无冲突。
2. **索引阶段标签淡入**：IndexMode 弹层标题按 phase key 重挂即播
   `np-fade-in`（off/starting/building/ready/error/down 切换即播）。
3. **日历任务药丸进场**：`.np-cal-log` 挂 `np-row-in`（fade +
   translateY(4px→0)，0.18s）——月窗滚动挂载/翻月/新建写入同播（格子全量
   渲染，挂载淡入在三种场景观感一致）；勾选改状态 key 稳定不重播，删除后
   同格后继药丸索引移位重挂淡入 = 列表落定观感。

**P3 验证**：vitest 889 / npm build 全绿（仅前端，零新增依赖）。

**四轮收官合计**：P0 六项 + P1 七项 + P2 七项（一项评估放弃留档）+ P3 三项；
motion token 基建（三档时长两档缓动）+ JS 侧 fxMotionOk 闸 + 动效统一段
（index.css 尾部集中管理全部新增 keyframes 与双守卫）；规范沉淀 ui-standards
§4.12（含 glasswin 采样口径与四条明令禁止）。全程零新增依赖、功能指示
（扫光/呼吸点/spin/进度条）不在守卫之列口径不变。


### 13.8 重命名共享冲突重试 + 占用溯源探针（2026-12-12 用户报告「打开xdir的时候，有的时候系统会认为xdir进程占用这个文件或文件夹。重命名就失败」驱动）

- **排查结论（探针实证，句柄面干净）**：x-dir 自身全部原生句柄站点逐一核验——目录 watcher（notify 8.2.0）句柄 = `FILE_SHARE_READ|WRITE|DELETE` 全共享（**watch 存活期间被监控文件夹可改名**，探针通道实测）；占用锁定探测 = DELETE 访问 + 全共享微秒级即关；`CreateFileW` 其余站点（CLI 管道/句柄扫描/云 pin）全共享或与用户文件无关；图标/缩略图提取（SHGetFileInfo / IShellItemImageFactory::GetImage）与 shell 属性读取（IShellItem2 System.IsShared / FilePlaceholderStatus）即用即释放；std 读全共享；rename 走 MoveFileEx 自身无句柄。真机探针 `fs/occupancy_probe.rs`（`#[cfg(all(test, windows))]` + `#[ignore]` 手跑：`cargo test --lib occupancy_probe -- --ignored --nocapture`）= 九通道（基线/std 读/占用探测/共享标记/云占位状态/overlay 挨个问/真实图标/缩略图/watch 存活期重命名）+ **同步根内变体**（坚果云两根 + OneDrive 两根——第三方处理器只对同步根出手；进程内 DLL 若持句柄，占用者即显示为 xdir.exe）逐通道落探针文件后 rename 试探，本机全过零持有。
- **根因判定（残余瞬时窗口）**：浏览瞬间的分页 enrich 风暴——overlay「挨个问」（全量处理器 IsMemberOf 逐路径，含**进程内第三方 shell 扩展**，个别处理器查库/联网数百 ms 级）/缩略图提取/云占位状态逐条查询；扩展 DLL 装在 x-dir 进程内，其查询期间握住的条目被重命名恰好撞上即 `ERROR_SHARING_VIOLATION(32)`/`ERROR_LOCK_VIOLATION(33)`，占用者显示为 xdir.exe——「有的时候」= 恰好落进查询窗口。
- **修复**：`rename_with_retry`（`commands/files.rs`，rename_item/rename_items 共用 rename_one）= 共享冲突短退避重试 0/300/600ms（仅 32/33 重试；权限类拒绝 5 不重试立即失败），耗尽仍 32/33 时错误信息附「文件可能正被占用，请稍后重试」。真锁死文件（Excel/Word 打开中）语义与 Explorer 同款失败，代价 ≤0.9s。cargo test：`rename_retry_exhausts_on_real_lock`（FILE_SHARE_READ 拒删共享句柄 = Word 同款锁法，重试耗尽 32 + 提示在位）/ `rename_retry_absorbs_transient_lock`（句柄 100ms 内释放 = 第二拍成功，重试吸收瞬时冲突）。
- **边界如实**：进程内第三方扩展若**泄漏句柄**（持到 x-dir 退出才放），重试无法挽回——与 Explorer 同款报占用，只能关程序解；探针入库作为日后任何「重命名显示占用」问题的第一排查点（先跑探针分辨 x-dir 通道 vs 真他进程锁）。
