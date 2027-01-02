// ⚠ 生成文件（tools/gen-update-history.mjs 扫描 dist-release/*/release-notes.md
// 重建）——勿手改；发布新版本后重跑生成器并在发布提交中一并入库。
// 设置 → 更新历史 的数据源：版本号 / 发布日期 / 更新内容（notes = { zh, en }
// 双语行，中文随界面语言切换；条目可含（感谢@名字）致谢标注，EN 为
// (Thanks @名字)，由渲染端 splitNoteCredit 拆分后主题色单独标记）。
// summary = 版本简介（发行说明头部「📌 本版简介」块，2026-12-19）：
// 关于浮窗更新区与更新历史页版本块顶部的简短摘要；早期版本无此字段。

export interface UpdateHistoryEntry {
  /** 标签形如 v0.5.0（与发行 tag 一致） */
  version: string;
  /** 发布日期 YYYY-MM-DD（取 latest.json pub_date，早期版本取 git tag 日期） */
  date: string;
  /** 版本简介（双语一行，zh 随界面语言切换；仅 2026-12 起的版本携带） */
  summary?: { zh: string; en: string };
  /** 更新内容（中文行随界面语言切换为英文行；条目可含（感谢@名字）致谢标注） */
  notes: { zh: string; en: string }[];
}

/** 全部已发布版本，新版本在前 */
export const UPDATE_HISTORY: UpdateHistoryEntry[] = [
  {
    version: "v0.11.0",
    date: "2027-01-02",
    summary: { zh: "本版新增下载文件夹日期分组与 Word 文档分页预览，落地草莓贴纸皮肤与诊断日志；OneDrive 云状态显示不稳连根修复、云根识别扩展两级来源，全盘搜索排序全面收口，预览窗与状态图标细节打磨。", en: "This release adds Explorer-style date grouping for Downloads and high-fidelity paginated Word preview, introduces the Strawberry Sticker skin and a diagnostic log, root-fixes unstable OneDrive status display with cloud-root detection extended to registry and cloud-driver sources, overhauls global-search sorting, and polishes preview windows and status icons." },
    notes: [
      { zh: "✨ 新增 下载文件夹日期分组 Date Grouping in Downloads —— 下载文件夹默认按修改日期分组展示（今天 / 昨天 / 本周早些时候 / 上周 / 本月早些时候 / 上月 / 很早以前，Windows 11 资源管理器同款），组头可点击折叠展开；右键「按日期分组」可在任意文件夹开关，选择随标签记忆", en: "✨ Added Date Grouping in Downloads — The Downloads folder now groups files by modified date — Today, Yesterday, Earlier this week, Last week, Last month and so on, just like Windows 11 Explorer — with collapsible headers; a \"Group by date\" toggle brings the same view to any folder, remembered per tab" },
      { zh: "✨ 新增 Word 文档分页预览 Paginated Word Preview —— docx / docm 文档（50MB 内）在预览窗按真实版式分页还原：纸张页边距、标题样式、多级编号、合并表格、图片、页眉页脚与超链接，不再是连续长页；编号列表逐段续排不再全部显示为 1，其余格式沿用原有预览", en: "✨ Added Paginated Word Preview — Word documents (.docx/.docm up to 50MB) now render page by page in the preview pane with real paper layout, styled headings, multilevel numbering, merged tables, images, headers/footers and hyperlinks; numbered lists continue across paragraphs instead of resetting to 1" },
      { zh: "✨ 新增 诊断日志 Diagnostic Log —— 常开结构化事件日志记录浏览、云状态、刷新链路等关键事件，「设置 → 诊断日志」可筛选、标记问题位置并一键导出报告（自动遮蔽用户名），方便反馈问题时附带现场数据；默认保留 7 天、可选 3–90 天", en: "✨ Added Diagnostic Log — An always-on structured event log records browsing, cloud status and refresh chains; filter, annotate and export a report (usernames auto-masked) from Settings → Diagnostic Log to attach when reporting issues, kept 7 days by default (3–90 selectable)" },
      { zh: "✨ 新增 草莓贴纸皮肤 Strawberry Sticker Skin —— 第五套内置皮肤「草莓贴纸」（可爱贴纸风，浅色 / 深色两版）加入主题方案预览卡，全套窗口与组件换装", en: "✨ Added Strawberry Sticker Skin — A fifth built-in skin, Strawberry Sticker — a cute, playful theme with light and dark variants — joins the theme preset cards and restyles every window" },
      { zh: "⚡ 改进 全盘搜索排序收口 Search Sorting Overhaul —— 搜索结果支持按类型 / 大小 / 修改时间排序并记住偏好，大小与时间是全库真排序而非已加载批次内排序，中文条目按拼音序对齐资源管理器，重排后选中与预览仍停在原文件；扫描截断时如实提示并可一键开启索引模式，窗格「类型」列同步按显示类型名归组排序", en: "⚡ Improved Search Sorting Overhaul — Global search results sort by type, size and date with remembered preferences — size and date sort the whole corpus, not just the loaded batch — Chinese entries order by pinyin to match Explorer, selection stays on the same file after re-sorting, and a truncated scan now says so with a one-click index-mode switch; the pane's Type column groups by display type name as well" },
      { zh: "⚡ 改进 云根识别更全 Wider Cloud-Root Detection —— OneDrive / 坚果云同步根识别扩展两级来源：系统「同步根管理器」注册表 + 云文件驱动直接问询，重定向盘符、多账号与自选同步文件夹的机器也能正确识别云根与状态列", en: "⚡ Improved Wider Cloud-Root Detection — Cloud-root detection gains two more sources — the system SyncRootManager registry and direct queries to the cloud-files driver — so relocated drives, multi-account setups and custom sync folders now show cloud roots and status correctly" },
      { zh: "⚡ 改进 预览更快 Faster Preview —— PDF 首开与页间切换明显提速，缩放防抖不再闪白，查找文本按需抽取不再空耗，相邻图片预取让翻图近乎瞬时", en: "⚡ Improved Faster Preview — PDFs open and flip noticeably faster, zooming debounces without flashing, text extraction runs only when searching, and neighbouring images prefetch so flipping through pictures feels instant" },
      { zh: "🐛 修复 OneDrive 云状态消失 OneDrive Status Disappearing —— 「刚打开能显示、过一会儿或一次卡顿后就没了」连根修复：云根清单短时读取失败进入十分钟宽限、临时变慢的处理器不再被永久停用、属性查询超时止损，状态列与角标不再互相拖垮", en: "🐛 Fixed OneDrive Status Disappearing — The long-standing \"status shows at first, then vanishes\" issue is fixed at the root: a failed cloud-root read now gets a ten-minute grace window, slow shell handlers are benched temporarily instead of banned forever, and property queries stop before they stall the list" },
      { zh: "🐛 修复 状态图标模糊 Blurless Status Icons —— 提供商状态图标按屏幕分辨率逐档提取至高清源，状态列云朵 / 绿勾不再发虚", en: "🐛 Fixed Blurless Status Icons — Provider status icons are extracted from high-resolution sources scaled to your screen, so the cloud and check marks in the status column stay crisp" },
      { zh: "🐛 修复 云状态角标重复 Duplicate Cloud Badges —— 详情视图里状态列已显示云状态的行，文件图标左下角不再叠加一层相同角标", en: "🐛 Fixed Duplicate Cloud Badges — In the details view, rows whose status cell already shows the cloud state no longer carry a duplicate badge on the file icon" },
      { zh: "🐛 修复 预览窗缩放热区遮挡 Preview Resize Hotzone —— 预览独立窗四周缩放热区收窄为贴边细带，不再劫持顶栏按钮点击、右上角关闭钮周围不再出现缩放光标", en: "🐛 Fixed Preview Resize Hotzone — The preview window's resize hotzone shrinks to a thin edge band — it no longer hijacks toolbar clicks or shows resize cursors around the close button" },
      { zh: "🐛 修复 皮肤细节审查 Skin Detail Fixes —— 六套皮肤全面审查逐处修复：终端主题同步芯片与告警行对比度、「始终保留」徽章在直角主题变方块、蓝图侧栏标题竖排与深色成对色、仓库深色按钮悬停对比度等", en: "🐛 Fixed Skin Detail Fixes — A full audit of all skins fixes them one by one: contrast on the Terminal sync chip and warning rows, the pinned badge turning square on squared-corner themes, Blueprint sidebar title wrapping and dark-mode color pairs, Repo dark button hover contrast, and more" },
    ],
  },
  {
    version: "v0.10.0",
    date: "2026-12-27",
    summary: { zh: "本版统一主题方案并新增蓝图 / 终端 / 仓库 / 暖纸四套皮肤，落地 Quicker 接入协议；回收站删除与并行复制大幅提速，截图、占用查询同步跟进，同窗格粘贴改为直接生成副本，并重划快捷键家族、根治搜索缺档。", en: "This release unifies theme presets and adds four new skins (Blueprint, Terminal, Repo and Warm Paper), lands the Quicker file-manager protocol, speeds up recycle-bin deletes, parallel copy, screenshots and lock lookups, makes same-pane paste produce copies directly, remaps the shortcut family and fixes missing search results." },
    notes: [
      { zh: "✨ 新增 Quicker 接入协议 Quicker Protocol —— 新增 --quicker-fm describe / call 命令行入口，效率工具 Quicker 可按协议打开目录、定位文件、读取当前窗格的位置与选中项、一次枚举全部窗格；设置「命令参数」页置顶新增「Quicker 接入」分组，协议入口与四个操作的说明直接可见", en: "✨ Added Quicker Protocol — A documented file-manager protocol lets Quicker open folders, reveal files, read the focused pane and list every pane in one call; the entry commands sit in a dedicated group atop the command-line arguments settings page" },
      { zh: "✨ 新增 四套界面皮肤 Four New Skins —— 主题方案新增「蓝图」（工程图纸线框风）、「终端」（TUI 风）、「仓库」（GitHub Primer 风）、「暖纸」（米白纸衬线风），各含浅色 / 深色两版，主窗、菜单、弹窗、预览窗整套换装", en: "✨ Added Four New Skins — Blueprint (engineering linework), Terminal (TUI), Repo (GitHub Primer) and Warm Paper (serif on cream) join the theme list, each with light and dark variants applied across every window and popup" },
      { zh: "✨ 新增 搜索结果复制剪切 Copy from Search —— 全盘搜索页支持 Ctrl+C / Ctrl+X 与右键「复制 / 剪切」，窗格搜索框持焦时同键直达列表，把文件本体送入剪贴板，可粘贴到本应用窗格或资源管理器；全盘搜索页未勾选时取焦点行", en: "✨ Added Copy from Search — Ctrl+C / Ctrl+X and the context menu now copy or cut files from both search surfaces to the clipboard, ready to paste into any pane or Explorer" },
      { zh: "⚡ 改进 主题方案统一管理 Theme Presets —— 外观页的「窗口毛玻璃」开关与「背景图案」下拉合并为「主题方案」预览卡，素笺 / 极光 / 鼠尾草 / 蓝图 / 终端 / 仓库 / 暖纸 / 自定义图片共八套一览即选；毛玻璃参数跟随方案各记一套，不用磨砂的方案不再显示参数；顶栏快捷面板同步", en: "⚡ Improved Theme Presets — The glass toggle and background-pattern dropdown merge into one row of live preview cards — eight presets, each remembering its own frosted-glass parameters — mirrored in the titlebar quick panel" },
      { zh: "⚡ 改进 剪贴板浮窗跟随主题 Clipboard Follows Theme —— 主窗切换明暗、皮肤或毛玻璃后剪贴板浮窗即时跟随，无需重开浮窗；四套皮肤为浮窗给出专属画法", en: "⚡ Improved Clipboard Follows Theme — The clipboard flyout now follows light/dark, skin and glass changes live, with hand-tuned styling for each of the four skins" },
      { zh: "⚡ 改进 回收站删除再提速 Recycle Bin Fast Lane —— 本地 NTFS 磁盘上符合条件的项直接移入回收站目录并写入还原记录，散文件删除再快约 3.8 倍；不符合条件的自动回落原有引擎，还原与撤销与此前一致", en: "⚡ Improved Recycle Bin Fast Lane — Eligible items on local NTFS volumes move straight into the Recycle Bin with a matching restore record — about 3.8× faster on scattered files — while everything else falls back to the existing engine, restore and undo unchanged" },
      { zh: "⚡ 改进 并行复制引擎 Parallel Copy Engine —— 固态盘到固态盘的复制自动多线程并行（实测吞吐约 2 倍），机械盘保持原有串行策略；8 MiB 以上大文件改走内核拷贝，备用数据流与加密属性随文件保留", en: "⚡ Improved Parallel Copy Engine — SSD-to-SSD copies now run on parallel worker threads (about 2× throughput in tests) with HDDs kept serial, and files over 8 MiB use kernel-side CopyFile2 that keeps alternate data streams and encryption attributes" },
      { zh: "⚡ 改进 同窗格粘贴直接生成副本 Same-Pane Paste Copies —— 在同一窗格里复制后再粘贴，不再弹出冲突对话框，直接按资源管理器的习惯生成「文件名 - 副本」，再粘贴递增为「文件名 - 副本 (2)」(3)……文件夹与多选同理；英文界面下后缀为 Copy；剪切后在本窗格粘贴仍不产生任何操作，跨窗格 / 跨目录粘贴的行为不变", en: "⚡ Improved Same-Pane Paste Copies — Pasting into the pane you copied from no longer raises the conflict dialog — it creates \"name - Copy\", then \"name - Copy (2)\", \"(3)\" and so on, for files, folders and multi-selections alike; cut-and-paste in the same pane stays a no-op and cross-folder pastes are unchanged" },
      { zh: "⚡ 改进 启动加载重组 Leaner Startup Loading —— 设置、硬件探针、启动参数并发加载，工作区回退链并发读取；设置 / 全盘搜索 / 菜单编辑 / 工作日历 / 统计五块重组件改为按需加载，主包缩小 21%", en: "⚡ Improved Leaner Startup Loading — Settings, hardware probes and launch arguments load concurrently, secondary pages lazy-load on demand, and the main bundle shrinks by 21%" },
      { zh: "⚡ 改进 截图激活与拖框更跟手 Snappier Screenshot —— 静态桌面下截图激活复用已有画面，省去轮询等待且光标不再晃动；拖拽选区只重画边沿环带，放大镜合帧渲染，4K 大选区收益最明显", en: "⚡ Improved Snappier Screenshot — Screenshot activation reuses the still frame instead of polling (no cursor jitter), and dragging repaints only the selection ring with the magnifier folded into each frame — biggest gains on 4K" },
      { zh: "⚡ 改进 占用进程查询提速 Faster Lock Lookup —— 删除撞占用时查找占用进程明显加快，卡死的进程识别一次后不再拖慢后续查询；解锁弹窗即时出现，占用者逐条上屏不再整批干等", en: "⚡ Improved Faster Lock Lookup — Lock lookups after a blocked delete are noticeably faster, a hung process is skipped after its first hit, and the unlock dialog shows lockers as they are found instead of waiting for the whole batch" },
      { zh: "⚡ 改进 快捷键家族重划 Shortcut Remap —— 低频布局类改用 Ctrl+Alt：横向 / 纵向分裂由 Ctrl+Shift+H / V 改为 Ctrl+Alt+H / B，临时放大由 Ctrl+M 改为 Ctrl+Alt+Z，新增交换窗格 Ctrl+Alt+S；顶栏常用操作归入 Ctrl+Shift：新增复制当前路径 Ctrl+Shift+P、切换隐藏文件 Ctrl+Shift+H，刷新增补 Ctrl+Shift+R 别名", en: "⚡ Improved Shortcut Remap — Layout shortcuts move to the low-frequency Ctrl+Alt family (split H/B, zoom Z, new swap-panes S) while toolbar actions take Ctrl+Shift (new copy-path P and toggle-hidden H, plus a Ctrl+Shift+R refresh alias)" },
      { zh: "⚡ 改进 上行锚定出发文件夹 Up Anchors Origin Folder —— 返回上一级后出发文件夹置选并滚动到可见（资源管理器同款），面包屑隔级返回同样锚定到原路径所在的子文件夹，不再每次回到列表顶端", en: "⚡ Improved Up Anchors Origin Folder — Going up a level now selects and scrolls to the folder you came from — Explorer-style — including multi-level jumps from the breadcrumb bar" },
      { zh: "⚡ 改进 灵动岛回执卡片 Island Receipt Card —— 回执详情收敛为点击展开卡单面，悬停展笺退役；展开卡比折叠态更宽并改横排，正文 3 行上限内滚，复制 / 固定图标钮竖排靠右，点卡片空白处即收起", en: "⚡ Improved Island Receipt Card — Receipt details now live in a single click-to-expand card — the hover sheet is retired — wider than the pill, text capped at three lines, icon-only copy/pin buttons on the right, and a tap on empty space to collapse" },
      { zh: "🐛 修复 搜索缺档与静默截断 Search Index Gaps —— 索引重建期间新建、改名或删除的文件可能永久搜不到，以及解析中断静默丢档，两个根因拔除；命中超过 500 条时状态条如实提示已截断", en: "🐛 Fixed Search Index Gaps — Files created, renamed or deleted during an index rebuild no longer go permanently missing, and results capped at 500 are now flagged as truncated" },
      { zh: "🐛 修复 升级后索引守护自愈 Index Daemon Self-Heal —— 索引格式随本版升级：已开启索引的用户升级后首次启动会提示重新启用一次索引（确认一次权限提示即可），旧版后台守护自动退出、索引随即全量重建；此前旧守护可能在升级后继续运行，界面显示索引在线却永远不再重建", en: "🐛 Fixed Index Daemon Self-Heal — The index format is upgraded in this release: with indexing enabled, the first launch after upgrading asks you to re-enable it once (a single permission prompt), the old background daemon exits on its own and the index rebuilds in full — previously the old daemon could keep running and never rebuild" },
      { zh: "🐛 修复 云占位文件搜不到 Cloud Placeholder Search —— 遍历搜索不再整类跳过重解析点条目，OneDrive 等云占位文件与目录联接（junction）正常出现在结果中；联接目录仍不递归，与文件列表口径一致", en: "🐛 Fixed Cloud Placeholder Search — OneDrive placeholders and junctions no longer vanish from traversal search results; junction folders still aren't recursed, matching the file list" },
      { zh: "🐛 修复 大目录定位不丢选中 Locate in Large Folders —— 从全盘搜索「打开所在文件夹」、命令行 --select 等入口定位大目录里靠后的条目时，目标若不在已加载的分页内，会出现只选中不滚动、片刻后选中也丢失的情况；现在自动翻到目标所在页，选中并居中显示，多选定位整批保留", en: "🐛 Fixed Locate in Large Folders — Revealing an entry near the end of a large folder — from global search, the --select command line or any other entry point — used to select without scrolling and then drop the selection when the target sat outside the loaded pages; it now pages to the target, selects it and scrolls it into view, multi-selections included" },
      { zh: "🐛 修复 截图重拍不再闪退 Re-shoot Keeps the Overlay —— 截图覆盖层显示时再按一次截图热键或截图钮（就地重拍），覆盖层可能闪一下直接消失，随后几次按键也可能跟着失效约 5 秒，个别情况下还会误触发覆盖窗重建造成短暂卡顿；根因是上一场迟到的收场事件把刚重拍的新会话关掉了，收场与超时判定现在精确对应到各自那一场", en: "🐛 Fixed Re-shoot Keeps the Overlay — Pressing the screenshot hotkey again while the overlay is up (re-shoot) could make it vanish instead, with the next few presses failing for about five seconds and an occasional stray overlay rebuild; a late \"session ended\" event was closing the fresh session — end events and the readiness timeout are now matched to their own session" },
      { zh: "🐛 修复 英文模式「剪贴板」分类名 Clipboard Tab in English —— 英文界面下设置侧栏「剪贴板」分类名回落为中文的问题修复", en: "🐛 Fixed Clipboard Tab in English — The Settings sidebar's \"Clipboard\" category no longer falls back to Chinese in English mode" },
    ],
  },
  {
    version: "v0.9.6",
    date: "2026-12-22",
    summary: { zh: "本版全面改版设置页——每个标签按二级分类分组卡片呈现、行说明迁入问号悬浮提示、行高统一基线、分类名称全面校对；同时根治预览窗「一点就收回」「置顶失效」与深色模式输入框等一批交互病灶。", en: "This release overhauls the settings page — group cards per sub-category, row explanations moved to tooltips, uniform row heights, re-checked category names — and fixes a batch of interaction issues: the preview window tucking away on a stray click, a broken always-on-top pin, and dark-mode input fields." },
    notes: [
      { zh: "⚡ 改进 设置页分组改版 Settings Group Cards —— 设置页每个标签内按二级分类分组卡片展示，行说明迁入标题旁问号悬浮提示（命令参数与快捷键页同口径），分类名称全面与内容对齐（「日历」更名「工作日历」等 7 处）", en: "⚡ Improved Settings Group Cards — Each settings tab is now organized into group cards by sub-category; row explanations moved to hover tooltips (same for the shortcut and CLI pages), and category names were re-checked against their content (e.g. \"Calendar\" → \"Work Calendar\")" },
      { zh: "⚡ 改进 设置行统一高度 Unified Row Height —— 全部设置行统一 40px 基线，行高不再随控件类型在 32–47px 间漂移；快捷键条目说明迁提示后回归单行", en: "⚡ Improved Unified Row Height — Every settings row now sits on a uniform 40px baseline instead of drifting 32–47px by control type; shortcut entries return to single lines with explanations in tooltips" },
      { zh: "⚡ 改进 毛玻璃设置动线 Glass Settings Flow —— 开启「窗口毛玻璃」后自动平滑滚到页底亮出全部 7 行玻璃参数；「自定义图片」「蒙版浓度」上移至「背景图案」紧邻位置", en: "⚡ Improved Glass Settings Flow — Turning on window glass now smooth-scrolls to reveal all seven glass parameters; custom image and mask opacity moved right beneath the background pattern" },
      { zh: "🐛 修复 预览窗一点就收回 Preview Click-Recede —— 点预览窗顶栏或右上角落偏一格即被收回的问题根治；置顶的预览窗失焦不再被拽回主窗背后；预览窗与剪贴板浮窗的图钉激活态不再带底色板", en: "🐛 Fixed Preview Click-Recede — Clicking the preview window's title bar or top-right corner no longer tucks it behind the main window; a pinned preview stays put on focus loss, and the pin's active state drops its colored plate" },
      { zh: "🐛 修复 预览顶栏列不对齐 Toolbar Column Alignment —— 预览界面顶栏按钮组与下方窗格工具栏右起逐列对齐，此前逐列最多漂移 9px", en: "🐛 Fixed Toolbar Column Alignment — The preview window's title-bar buttons now align column-for-column with the pane toolbar below, fixing drift of up to 9px" },
      { zh: "🐛 修复 深色模式输入框黑洞 Dark Input Fields —— 深色模式下设置页等输入框呈「黑框深洞」的样式对抗根治，输入框回归项目填充语言、聚焦亮出主题色描边", en: "🐛 Fixed Dark Input Fields — Dark-mode inputs no longer render as black pits — they return to the project's filled style with an accent focus ring" },
      { zh: "🐛 修复 设置滑块错位 Slider Misalignment —— 设置滑块轨道悬在行中心上方 12px、行高虚胖的问题根治，滑块行与控件行同高同轴", en: "🐛 Fixed Slider Misalignment — Settings sliders no longer hover 12px above the row center with bloated rows; slider rows now match control-row height with everything on-axis" },
    ],
  },
  {
    version: "v0.9.5",
    date: "2026-12-21",
    summary: { zh: "本版把空格预览重造为独立的多窗格预览界面——智能布局、拖拽交换与移动插入、连续空格追加；玻璃主题新增「鼠尾草」，玻璃参数按主题记忆自动适应。", en: "This release rebuilds Space preview into a standalone multi-pane window — smart layout, drag to swap or move, streaming Space — and adds the Sage glass theme with per-theme glass parameters." },
    notes: [
      { zh: "✨ 新增 多窗格预览界面 Multi-Pane Preview（感谢@雪之下 路漫漫） —— 空格预览重构为独立「预览界面」：主界面同款多窗格布局，窗格可拖动交换、各带操作顶栏，还可开启「跟随选中」自动预览当前文件；整窗默认按主窗比例居中悬停、可拖出主窗，进任务栏随时找回，Esc/Ctrl+W 一键全关", en: "✨ Added Multi-Pane Preview (Thanks @雪之下 路漫漫) — Space now opens a standalone preview window with the same multi-pane layout as the main window — panes swap by drag, each with its own toolbar, plus an optional follow-selection mode; the window floats over the main one by default, can be dragged anywhere, lives in the taskbar, and Esc closes it all at once" },
      { zh: "✨ 新增 智能布局 Smart Layout（感谢@雪之下 路漫漫） —— 窗格数量自动跟随预览文件数（1–9 格、永无空格），拖窗格边或角其余窗格同步缩放，拖到极限相邻窗格挤压消失，与文件窗格完全同款", en: "✨ Added Smart Layout (Thanks @雪之下 路漫漫) — Pane count follows the files being previewed (1–9, never an empty slot); dragging an edge or corner resizes the neighbors in sync, and dragging to the limit squeezes panes away just like file panes" },
      { zh: "✨ 新增 连续空格追加 Stream with Space —— 连按空格逐格追加、多选按空格一次铺开：键盘留在文件列表继续浏览，已开窗格不再闪重载，再按已在预览中的文件即关闭该格", en: "✨ Added Stream with Space — Keep tapping Space to add panes one by one, or select several files and lay them out at once — the keyboard stays on the file list, opened panes never flash-reload, and Space on a previewed file closes its pane" },
      { zh: "✨ 新增 弹出与收回 Pop & Recede —— 空格把预览界面弹到前台，点击文件窗格或预览外任意位置自动收回主窗背后，再次空格原样弹出", en: "✨ Added Pop & Recede — Space pops the preview window to the front; clicking the file pane or anywhere outside tucks it behind the main window, and Space brings it right back" },
      { zh: "✨ 新增 窗格工具条 Pane Toolbar —— 预览窗格顶栏直达常用操作：F2 重命名、Ctrl+X 剪切、Ctrl+F 查找、定位回所在文件夹、上一/下一个切换，双击顶栏或 Ctrl+M 临时放大单格", en: "✨ Added Pane Toolbar — Each pane's toolbar offers F2 rename, Ctrl+X cut, Ctrl+F find, locate-in-folder and prev/next, plus double-click (or Ctrl+M) to zoom a pane fullsize" },
      { zh: "✨ 新增 四边落点移动 Move-Beside Drop（感谢@雪之下 路漫漫） —— 文件窗格与预览窗格统一拖拽语义：拖到目标格中心 = 交换位置，拖到四边 = 移动插入该侧，落点蓝色阴影与提示角标明示去向", en: "✨ Added Move-Beside Drop (Thanks @雪之下 路漫漫) — Unified drop semantics for file and preview panes: drop on the center to swap, drop near an edge to move beside it — blue shadows and badges show where it lands" },
      { zh: "✨ 新增 四角圆点把手 Corner Grips —— 文件窗格分隔线十字交点新增圆形把手，抓一角横竖两轴同步调整、多条分隔线整线联动；预览窗格角把手同步圆形化", en: "✨ Added Corner Grips — Round grips appear where file-pane dividers cross, resizing both axes at once with linked divider lines; preview pane corners get the same round look" },
      { zh: "✨ 新增 玻璃主题「鼠尾草」Sage Glass Theme —— 新增静奢鼠尾草绿·暖沙·骨白主题：低饱和水彩晕染 + 中性锚底，与极光的鲜艳多彩差异鲜明", en: "✨ Added Glass Theme — A new muted sage-green · warm-sand · bone-white glass theme, watercolor-washed and distinctly calmer than Aurora" },
      { zh: "✨ 新增 玻璃参数按主题记忆 Per-Theme Glass Tune —— 浓度/模糊强度/弹窗参数每套主题独立存档，切换主题自动换用该主题的推荐参数，调过的主题切回原样恢复", en: "✨ Added Per-Theme Glass Tune — Blur, frost and popup parameters are now stored per theme; switching themes applies that theme's tuned values automatically, and your adjustments come back when you return" },
      { zh: "⚡ 改进 置顶图钉行为 Pin Button —— 预览窗格与剪贴板浮窗默认不再置顶，点击图钉置顶后图标变蓝，选择跨会话记忆", en: "⚡ Improved Pin Button — Preview and clipboard windows now start non-topmost; the pin turns blue when pinned, and the choice is remembered across sessions" },
      { zh: "⚡ 改进 反馈链接全量 Issues Full List —— 反馈面板 Gitee/GitHub 链接改列开放与已关闭的全部 issue，不再只显示开放中条目", en: "⚡ Improved Issues Full List — The feedback panel now links to the full issue lists (open and closed) on Gitee/GitHub instead of open-only" },
      { zh: "⚡ 改进 拖拽把手六点竖排 Grip Icon —— 两窗拖拽把手改用 VS Code 同款六点竖排，文件窗格把手固定在窗格顶栏左上角", en: "⚡ Improved Grip Icon — The pane-drag handle becomes the VS Code-style six-dot grip, fixed at the top-left of the file pane toolbar" },
      { zh: "🐛 修复 预览大图甩动黑屏 Image Drag Crash（感谢@雪之下 路漫漫） —— 放大图片后快速拖到窗口边缘甩放不再白屏/黑屏，壁纸也不再被带丢", en: "🐛 Fixed Image Drag Crash (Thanks @雪之下 路漫漫) — Quickly flinging an enlarged image toward the window edge no longer crashes the render to a white or black screen" },
      { zh: "🐛 修复 一键更新「通道不可用」Update Channel Error —— 发版后 Gitee CDN 短暂吐旧清单导致误报「更新通道不可用」，更新检查已按版本号穿透缓存根治", en: "🐛 Fixed Channel Error — Fixed the false \"update channel unavailable\" right after a release, caused by the Gitee CDN serving a stale manifest; update checks now bust the CDN cache per version" },
    ],
  },
  {
    version: "v0.9.1",
    date: "2026-12-18",
    summary: { zh: "本版集中修复社区反馈三处问题：同目录粘贴「保留两者」恢复生效、自定义背景图不再全白、灵动岛旁双击不再闪切。", en: "A community-feedback fix round: \"Keep Both\" on same-folder paste works again, custom backgrounds no longer blank out, and double-clicking near the island no longer flickers." },
    notes: [
      { zh: "🐛 修复 原地粘贴保留两者 Same-Dir Keep Both（感谢@李二） —— 同目录复制粘贴选「保留两者」不再失效，正常生成「名称 (2)」副本", en: "🐛 Fixed Same-Dir Keep Both (Thanks @李二) — Pasting a copy within the same folder with \"Keep Both\" now creates the numbered duplicate as expected" },
      { zh: "🐛 修复 自定义背景图不再全白 Custom Background Fix（感谢@李二） —— 背景图案选「自定义图片」后画布不再变白（未选图时回落极光基座），且会自动弹出选图窗口", en: "🐛 Fixed Custom Background Fix (Thanks @李二) — Picking the Custom Background pattern no longer blanks the canvas — it falls back to the aurora base until an image is chosen, and the file picker now opens automatically" },
      { zh: "🐛 修复 灵动岛旁双击闪切 Island Double-Click（感谢@李二） —— 灵动岛附近双击顶栏不再一放大就缩小，恢复单次最大化/还原", en: "🐛 Fixed Island Double-Click (Thanks @李二) — Double-clicking near the island no longer maximize-restores in one motion; the titlebar toggles once as usual" },
    ],
  },
  {
    version: "v0.9.0",
    date: "2026-12-18",
    summary: { zh: "本版上线灵动岛任务卡与 Ctrl+K 命令面板，新增批量打开、窗格文件对比与覆盖安全网；ZIP 压缩并行提速 4 倍、回收站删除提速 3 倍，解压加密包等一批问题集中修复。", en: "The island grows in-place task cards and Ctrl+K summons a command palette; batch open, pane file-compare and an overwrite safety net land, ZIP compresses 4× faster, recycle-bin deletes run 3× faster, and a batch of extraction bugs is fixed." },
    notes: [
      { zh: "✨ 新增 灵动岛任务卡原地生长 Island Growth Card —— 任务进行时点击灵动岛，胶囊原地生长成大卡片：进度条、暂停/继续/取消全部在卡内完成；折叠与展开同一套皮肤连续变形（弹簧动效），收起平滑回落小胶囊；长报错文本可点击展开全文并确认", en: "✨ Added Island Growth Card — Clicking the island during a task grows the pill in place into a card with progress, pause/resume and cancel — one skin, spring-smooth morphing both ways; long error texts expand in place" },
      { zh: "✨ 新增 功能库命令面板 Command Palette —— Ctrl+K 呼出全部内置功能，可搜索直达执行；面板出现在鼠标位置，选中上下文与右键菜单同源", en: "✨ Added Command Palette — Ctrl+K summons a searchable palette of all built-in commands, appearing at the mouse position with the same selection context as the context menu" },
      { zh: "✨ 新增 此电脑快速访问 Quick Access in This PC —— 此电脑页新增快速访问区：桌面、下载、文档等系统文件夹置顶直达，跟随资源管理器「快速访问」的固定状态", en: "✨ Added Quick Access in This PC — This PC now leads with quick-access system folders — Desktop, Downloads, Documents and more — following your Explorer Quick Access pins" },
      { zh: "✨ 新增 多选批量打开 Batch Open（感谢@Halo） —— 批量选中文件后右键「打开」逐个用系统默认程序全部打开（此前多选时菜单根本不出「打开」项）", en: "✨ Added Batch Open (Thanks @Halo) — Select multiple files and right-click \"Open\" to launch them all with their default apps — the item was previously hidden for multi-selection" },
      { zh: "✨ 新增 窗格间文件对比 File Compare —— 左右窗格各选一个文件即可右键对比，A/B 中性标签直达差异", en: "✨ Added File Compare — Pick one file in each pane and compare them via the context menu, with neutral A/B labels" },
      { zh: "✨ 新增 覆盖安全网 Overwrite Safety Net —— 覆盖前自动进回收站（可恢复）、复制/移动冲突支持逐项策略、「源即目标」等误操作守卫前移", en: "✨ Added Overwrite Safety Net — Overwrites now send the old file to the Recycle Bin first, copy/move conflicts can be resolved per item, and source-equals-target guards fire earlier" },
      { zh: "✨ 新增 恢复关闭标签 Restore Closed Tab —— Ctrl+Shift+T 按浏览器惯例逆序恢复最近关闭的标签", en: "✨ Added Restore Closed Tab — Ctrl+Shift+T reopens recently closed tabs in reverse order, just like a browser" },
      { zh: "✨ 新增 昨日未完成顺延 Carry Over Yesterday —— 工作日历右栏一键把昨天未完成的待办搬到今天（已完成保留原地）", en: "✨ Added Carry Over Yesterday — The work calendar gains a one-click move for yesterday's unfinished todos to today — completed ones stay put" },
      { zh: "✨ 新增 字体族系统全量 System Font Picker —— 字体族下拉直接列出系统已装字体全量可选，并自动筛选仅显示中英双语字体", en: "✨ Added System Font Picker — The font dropdown now lists every installed system font, filtered to those covering both Chinese and Latin" },
      { zh: "✨ 新增 剪贴板直投窗格 Clipboard Paste-Through —— 剪贴板浮窗内的文件条目按 Enter 直接粘贴到活动窗格，不再模拟按键", en: "✨ Added Clipboard Paste-Through — File entries in the clipboard flyout paste straight into the active pane with Enter" },
      { zh: "⚡ 改进 ZIP 压缩并行提速 4 倍 Parallel ZIP —— 多线程并行压缩 + zlib-rs 后端：4.2 GB / 15533 个文件 93.5s → 22.2s（反超 7z）；进度百分比逐块真实推进，收尾不再假停 100%", en: "⚡ Improved Parallel ZIP — Parallel multi-threaded ZIP with the zlib-rs backend: 4.2 GB in 15,533 files drops from 93.5s to 22.2s, beating 7-Zip; progress advances block-by-block and no longer sticks at 100%" },
      { zh: "⚡ 改进 回收站删除提速 3 倍 Faster Recycle Bin（感谢@冰菓） —— 改分片批量系统引擎 118.6 → 365.8 项/秒；开删即显当前项进度，告别「准备中」僵住", en: "⚡ Improved Faster Recycle Bin (Thanks @冰菓) — Recycle-bin deletions run through batched native operations, 3.1× faster (118.6 → 365.8 items/s), with live per-item progress replacing the stuck \"Preparing\"" },
      { zh: "⚡ 改进 万级文件更流畅 10k-File Smoothness —— 大目录列表查看、翻页与并发路径 9 处热点加固，万级文件依旧顺滑", en: "⚡ Improved 10k-File Smoothness — Nine hot spots across listing, paging and concurrent paths are hardened for ten-thousand-file folders" },
      { zh: "⚡ 改进 窗格搜索更稳 Sticky Pane Search —— 搜索态驻留：点击其他窗格、点本窗格空白处都不再退出搜索；0 结果有空态说明", en: "⚡ Improved Sticky Pane Search — Pane search now stays put when you click other panes or blank space, and shows an explicit empty state for zero results" },
      { zh: "⚡ 改进 压缩解压完成后定位结果 Locate Results —— 压缩/解压成功后窗格自动定位到结果文件/文件夹", en: "⚡ Improved Locate Results — After a successful archive job the pane automatically reveals the result file or folder" },
      { zh: "⚡ 改进 界面细节打磨 UI Polish —— 欢迎窗亮点卡点击即真实演示、日历格任务文本两行内折行并移除整格遮挡提示、日历「已完成」开关、悬浮提示糊面宽度收敛、关于浮窗加宽（URL 与设备信息不再挤压折行）", en: "⚡ Improved UI Polish — Clickable welcome cards, two-line calendar task text without the covering tooltip, a completed toggle in the calendar, tighter tooltip blur, and a wider About dialog" },
      { zh: "🐛 修复 搜索结果右键失效 Search Context Menu（感谢@YXM） —— 窗格内搜索后右键复制/剪切等动作会退出搜索态且不生效；菜单交互不再误退搜索，动作正常执行", en: "🐛 Fixed Search Context Menu (Thanks @YXM) — Right-click actions such as Copy in pane-search results no longer exit the search state or silently fail" },
      { zh: "🐛 修复 解压问题集中修复 Decompress Fixes —— 加密 zip（AES-256/ZipCrypto）此前完全不可解；另有 .tar.xz/.tar.bz2 产物名错位、Windows 非法字符条目整包失败、无目录条目包报错、空目录丢失、解压进度恒 0 共 6 处", en: "🐛 Fixed Decompress Fixes — Encrypted ZIPs (AES-256/ZipCrypto) finally extract, plus five more fixes: tar.xz/tar.bz2 naming, illegal Windows characters, missing directory entries, lost empty folders and a stuck 0% progress" },
      { zh: "🐛 修复 双击打不开 Double-Click Race —— 单击改名延迟改用系统双击时窗：快速双击开项不再被改名竞速吞掉", en: "🐛 Fixed Double-Click Race — The rename delay now follows the system double-click time, so fast double-clicks reliably open files" },
      { zh: "🐛 修复 字体下拉卡死 Font List Freeze —— 第二次打开字体下拉曾令全应用 IPC 挂起（枚举已移出主线程）", en: "🐛 Fixed Font List Freeze — Opening the font dropdown a second time could freeze the whole app — enumeration now runs off the main thread" },
      { zh: "🐛 修复 置顶拖拽排序即时生效 Pinned Reorder Refresh —— 拖拽排序落位后列表即时重排，不再需要手动刷新", en: "🐛 Fixed Pinned Reorder Refresh — Drag-reordered pinned files now re-render immediately, no manual refresh needed" },
      { zh: "🐛 修复 错误态同路径重试 Retry After Error —— 目录曾报不存在、外部创建后重敲同路径即可进入（此前必须手动刷新）", en: "🐛 Fixed Retry After Error — Re-entering a path that failed before now retries instead of silently doing nothing" },
      { zh: "🐛 修复 穿透搜索空返回兜底 Index Search Fallback —— 索引通道目录范围零命中/路径过期不再冒充权威结果，一律回退遍历兜底", en: "🐛 Fixed Index Search Fallback — Index-backed pane search falls back to a full walk when the index returns empty or stale results" },
    ],
  },
  {
    version: "v0.8.0",
    date: "2026-12-13",
    summary: { zh: "本版打通云盘生态：WebDAV 云端备份与定时自动备份、Explorer 同款同步角标与占用锁定徽章；置顶与收藏夹支持拖拽排序分组，工作日历胶囊式拖拽改期。", en: "Cloud-drive integration lands: WebDAV backup with scheduling, Explorer-style sync badges and occupancy locks; pins and favorites reorder by drag, and calendar tasks reschedule with a ghost capsule." },
    notes: [
      { zh: "✨ 新增 WebDAV 云端备份 WebDAV Cloud Backup —— 通用 WebDAV 云端备份：坚果云等任意 WebDAV 服务填上地址即可用，配置与工作日历自动同步上云；云端不限数量、完整保留全部备份历史，本地仍按保留上限轮换", en: "✨ Added WebDAV Cloud Backup — Generic WebDAV cloud backup works with any WebDAV server such as Jianguoyun; config and the work calendar sync to the cloud, where backups are kept in full with no count limit — local rotation limits don't apply" },
      { zh: "✨ 新增 定时自动备份 Scheduled Auto Backup —— 本地与云端备份都支持定时自动执行：默认关闭，间隔 3 分钟到 24 小时自由设定，两种备份可同时运行", en: "✨ Added Scheduled Auto Backup — Both local and cloud backups can run on a schedule — off by default, with intervals from 3 minutes to 24 hours, and the two can run side by side" },
      { zh: "✨ 新增 备份管理 Backup Manager —— 备份明细收进独立对话框：清单、恢复、删除、立即备份一站式管理，本地与云端同一入口", en: "✨ Added Backup Manager — A dedicated dialog now manages backups — list, restore, delete and back up now, one entry for both local and cloud" },
      { zh: "✨ 新增 ZIP 备份包 ZIP Backup Archives —— 配置备份改为单个 ZIP 压缩包，方便云同步与转移；旧版的文件夹式备份完全兼容，照常恢复", en: "✨ Added ZIP Backup Archives — Config backups are now a single ZIP archive; legacy folder-style backups remain fully compatible and restorable" },
      { zh: "✨ 新增 文件同步角标 Shell Overlay Badges —— 打通 Explorer 同款角标通道：各云盘软件的同步角标按系统规则出现在文件图标上，与资源管理器所见完全一致", en: "✨ Added Shell Overlay Badges — The Explorer-style overlay channel is in: cloud sync badges appear on file icons exactly as Windows Explorer shows them" },
      { zh: "✨ 新增 占用锁定徽章 Occupied Lock Badge（感谢@小老头） —— 文件被 Excel / Word 等程序占用时状态列出现金色锁定（与坚果云一致），文件关闭后约 2 秒内自动消失", en: "✨ Added Occupied Lock Badge (Thanks @小老头) — A gold lock appears in the Status column when a file is held by apps like Excel or Word, and it clears within about two seconds after the file closes" },
      { zh: "✨ 新增 面包屑同步状态 Breadcrumb Sync Status —— 地址栏首位显示云盘同步状态芯片：提供商本地化文案与图标（「同步已完成」等）一目了然", en: "✨ Added Breadcrumb Sync Status — The breadcrumb leads with a sync chip showing the provider's own label and icon — e.g. \"Up to date\" — at a glance" },
      { zh: "✨ 新增 置顶文件拖拽排序 Pinned Reorder（感谢@雪之下 路漫漫） —— 置顶文件之间随意拖拽调序：图钉即握把，幽灵胶囊跟手，落定即时生效", en: "✨ Added Pinned Reorder (Thanks @雪之下 路漫漫) — Pinned files can be freely reordered by dragging their pin — ghost-pill animation included, persisted instantly" },
      { zh: "✨ 新增 收藏夹分组拖拽 Favorites Group Drag（感谢@雪之下 路漫漫） —— 从文件列表把文件拖到收藏夹的指定分组即直接入组，回执带分组名；分组之间也能拖拽排序", en: "✨ Added Favorites Group Drag (Thanks @雪之下 路漫漫) — Drag files from the list straight into a specific favorites group — receipts name the group — and reorder groups themselves by drag" },
      { zh: "⚡ 改进 备份瘦身 Lean Backups —— 备份不再夹带剪贴板数据库 WAL/SHM 边车，体积从数 MB 降到 KB 级；旧备份恢复时同样自动过滤，防止污染剪贴板历史", en: "⚡ Improved Lean Backups — Backups no longer carry clipboard-database WAL/SHM sidecars, shrinking from megabytes to kilobytes; restores also filter them out of legacy backups" },
      { zh: "⚡ 改进 状态列全面对齐 Explorer Explorer-Grade Status —— 状态列组合渲染与 Explorer 同源（绿勾与金锁并排等高），且不再限于云盘目录：公司加密盘、SVN 工作副本等有认领的场景自动出现", en: "⚡ Improved Explorer Explorer-Grade Status — The Status column renders composite states exactly like Explorer and now appears wherever providers claim files — encrypted shares, SVN working copies and more — not just cloud roots" },
      { zh: "⚡ 改进 日历拖拽胶囊 Calendar Drag Capsule —— 日历格子拖拽改期新增胶囊动效：源任务塌缩、胶囊跟随指针、松手飞抵目标格，取消自动弹回", en: "⚡ Improved Calendar Drag Capsule — Dragging a task between calendar days now animates a ghost capsule that follows the pointer and flies into the target cell, springing back on cancel" },
      { zh: "⚡ 改进 预览紧凑档 Compact Quick Preview —— 无具体内容的预览（dll/exe/ini 详情卡、文件夹信息）自动收成紧凑浮层，高度随内容不再撑大", en: "⚡ Improved Compact Quick Preview — Content-less previews — DLL/EXE/INI detail cards and folder info — collapse into a compact overlay sized to their content" },
      { zh: "⚡ 改进 窗格交换预览随行 Dock Follows Swap（感谢@雪之下 路漫漫） —— 窗格右侧停靠预览后，拖拽交换窗格时预览栏跟着窗格一起走", en: "⚡ Improved Dock Follows Swap (Thanks @雪之下 路漫漫) — A docked preview column now follows its pane when you swap panes by drag" },
      { zh: "🐛 修复 放大窗格遮挡浮层 Zoom Layering（感谢@李二） —— 双击临时放大窗格后，右键菜单、功能库面板、灵动岛回执不再被窗格遮挡；打开新页面自动退出放大态", en: "🐛 Fixed Zoom Layering (Thanks @李二) — Context menus, the command palette and island receipts are no longer hidden behind a temporarily zoomed pane; opening any page exits zoom automatically" },
      { zh: "🐛 修复 右键二级菜单展开 Context Submenus —— 「更多系统选项」中 WinRAR、坚果云等扩展的二级菜单恢复正常展开（补齐 Explorer 同款消息转发）", en: "🐛 Fixed Context Submenus — Second-level submenus from shell extensions like WinRAR and Jianguoyun expand correctly again, matching Explorer's message forwarding" },
      { zh: "🐛 修复 重命名误报占用 Rename Busy —— 启动瞬间重命名偶发「文件正被占用」：对瞬时占用自动短退避重试（Explorer 同款），真锁死时才明确报错", en: "🐛 Fixed Rename Busy — The sporadic \"file in use\" error when renaming right after launch is fixed: transient conflicts retry with Explorer-style backoff, real locks still report clearly" },
    ],
  },
  {
    version: "v0.7.0",
    date: "2026-12-10",
    summary: { zh: "本版适配 OneDrive 与坚果云：云文件状态列、离线保存与释放空间一键直达；新增单击文件名重命名与顶栏反馈入口，全局动效整体升级。", en: "OneDrive and Jianguoyun support arrives with cloud status columns and one-click offline / free-up-space; renaming by clicking the filename, a title-bar feedback hub, and a full motion overhaul." },
    notes: [
      { zh: "✨ 新增 OneDrive 适配 OneDrive Support（感谢@戴小蝉） —— 此电脑页与导航树新增 OneDrive 同步根，个人与企业多账号全收，云端文件和本地磁盘一样直接浏览", en: "✨ Added OneDrive Support (Thanks @戴小蝉) — OneDrive sync roots — personal and business — now appear in This PC and the sidebar, browsable just like local drives" },
      { zh: "✨ 新增 坚果云适配 Jianguoyun Support（感谢@小老头） —— 适配坚果云 7.x 云桥模式与自选同步文件夹，坚果云根出现在此电脑页与导航树，云端文件开箱即用", en: "✨ Added Jianguoyun Support (Thanks @小老头) — Jianguoyun 7.x cloud-bridge mode and custom sync folders are now supported, with Nutstore roots listed in This PC and the sidebar" },
      { zh: "✨ 新增 云文件状态列 Cloud Status Column —— OneDrive / 坚果云（含自选同步文件夹）目录内新增「状态」列，仅联机 / 本地可用 / 始终保留三态与 Explorer 完全一致；默认只显示图标，状态文字可在设置中打开", en: "✨ Added Cloud Status Column — A new Status column in cloud folders mirrors Explorer's Online-only / Locally available / Always keep states; icons by default, text optional in Settings" },
      { zh: "✨ 新增 离线保存与释放空间 Save Offline & Free Up Space —— 云占位文件右键即可「离线保存」（下载并常驻本地）或「释放空间」（内容回收云端留占位），文件夹整树递归生效", en: "✨ Added Save Offline & Free Up Space — Right-click cloud placeholders to save offline (downloaded and kept locally) or free up space (reclaimed to cloud, placeholder kept); folders apply recursively" },
      { zh: "✨ 新增 单击文件名重命名 Rename by Clicking the Name（感谢@小老头） —— Windows 同款的第二改名手势：先选中条目，再单击文件名即进入行内重命名；双击打开互不干扰", en: "✨ Added Rename by Clicking the Name (Thanks @小老头) — Explorer-style renaming: select an item, then click its name to rename inline — double-click still opens, no interference" },
      { zh: "✨ 新增 顶栏反馈入口 Feedback Hub —— 顶栏新增「反馈」按钮，悬停展开引导面板，一键直达 Gitee / GitHub 提问区提需求报问题，附 Star 温馨引导", en: "✨ Added Feedback Hub — A Feedback button in the title bar opens a hover panel linking straight to the Gitee/GitHub issue trackers, with a friendly Star nudge" },
      { zh: "✨ 新增 灵动岛红色警示 Red-Alert Receipts —— 删除完成、操作失败、文件占用等异常回执改为红色警示展示，一眼分辨好坏消息", en: "✨ Added Red-Alert Receipts — Unusual receipts — deletions, failures, file-in-use — now show in red so problems stand out at a glance" },
      { zh: "✨ 新增 界面动效整体升级 Motion Overhaul —— 列表切换淡入、弹层与菜单落定、日历跳月平滑滚动、统计数字滚动、侧栏折叠平滑等一整套统一动效，系统「减少动态效果」开启时自动停用", en: "✨ Added Motion Overhaul — A unified motion system across the app: eased list and menu transitions, smooth calendar month scrolling, counting stats and a collapsible sidebar — all auto-disabled under reduced motion" },
      { zh: "⚡ 改进 云盘真身图标 True Cloud Icons —— OneDrive 蓝云与坚果云松果真身图标取代通用黄色文件夹，此电脑页 / 导航树 / 列表 / 标签页全链路生效", en: "⚡ Improved True Cloud Icons — Real OneDrive and Jianguoyun client icons replace the generic folder glyph across the app" },
      { zh: "⚡ 改进 云根层级对齐磁盘 Cloud Roots Act Like Drives —— 进入 OneDrive / 坚果云根后「返回上一级」直达此电脑页，与磁盘根一致；自选同步文件夹内则照常回到物理上级目录", en: "⚡ Improved Cloud Roots Act Like Drives — Going up from a cloud root lands on This PC like a drive root; custom sync folders still step to their physical parent" },
      { zh: "⚡ 改进 剪切条目变淡 Dimmed Cut Items（感谢@许培铉） —— 剪切后的条目图标与名称变淡（Explorer 同款），粘贴、取消或刷新列表后恢复常色，刷新顺带取消剪切态", en: "⚡ Improved Dimmed Cut Items (Thanks @许培铉) — Cut items now dim their icons and names Explorer-style, restoring after paste or cancel; refreshing the list also clears the cut state" },
      { zh: "⚡ 改进 云桥根内快捷方式直达 In-App Shortcut Navigation —— 坚果云云桥根内的文件夹快捷方式双击后直接在应用内进入目标目录，不再唤起资源管理器；自选同步文件夹也不再在此电脑页与导航树顶层重复占位", en: "⚡ Improved In-App Shortcut Navigation — Folder shortcuts (.lnk) inside the Nutstore bridge root now navigate in-app instead of launching Explorer, and custom sync folders no longer clutter top-level views" },
      { zh: "⚡ 改进 日历与收藏编辑优化 Editing Comfort —— 日历任务与收藏条目行内编辑时输入框随内容自动换行增高，长文本不再挤一行；日历条目拖拽改期不再误选文字", en: "⚡ Improved Editing Comfort — Inline editors for calendar tasks and favorites grow with multi-line text, and dragging calendar pills no longer selects stray text" },
      { zh: "🐛 修复 进程残留致无法启动 Zombie Process Fix（感谢@冰菓） —— 关闭主窗口后进程与后台服务彻底退出：此前隐藏伴生窗口让进程滞留成无头僵尸，命令行打开与再次启动全部失灵", en: "🐛 Fixed Zombie Process Fix (Thanks @冰菓) — Closing the main window now exits the whole process; hidden companion windows used to leave a headless zombie that broke relaunch and CLI opens" },
    ],
  },
  {
    version: "v0.6.1",
    date: "2026-12-09",
    summary: { zh: "本版新增配置备份与恢复，顶栏直达工作日历；修复深色二级界面灰框、部分机器 CLI 查询无响应等问题。", en: "Config backup & restore arrives and the work calendar is one click from the title bar; fixes include dark-mode popup borders and unresponsive CLI queries on some machines." },
    notes: [
      { zh: "✨ 新增 配置备份管理 Config Backup & Restore —— 设置 → 配置新增「配置备份」：一键手动备份整份配置（设置、布局方案、工作日志）；备份清单按时间列出升级 / 手动 / 恢复前三类备份（含版本、时间、体积），选择任一份即可恢复，恢复前会自动快照当前配置、随时可反悔；备份保留数量可在设置中调整（1–100，默认 20），超限自动淘汰最旧", en: "✨ Added Config Backup & Restore — Config backups land in Settings → Config: back up the whole config manually with one click, browse the backup list (upgrade / manual / pre-restore, with version, time and size) and restore any of them — the current config is auto-snapshotted before each restore; retention is adjustable in Settings (1–100, default 20) with the oldest pruned automatically" },
      { zh: "⚡ 改进 顶栏日历直达 Calendar from Title Bar —— 点击顶栏「工作日历」图标：未打开则打开并直接定位到今天；已打开时再点一键回到今天（原来再点一次是关闭整页，容易误触）", en: "⚡ Improved Calendar from Title Bar — Clicking the work-calendar icon in the title bar opens the calendar straight to today — and jumps back to today when it is already open (previously a second click closed the whole page)" },
      { zh: "⚡ 改进 日历格子视觉减负 Calendar Cell Declutter —— 今天格只保留日期数字的蓝色圆圈（去整格描边与底染）；单击选中只留细蓝描边（去蓝色填充）；格内右下角「＋」钮移除，快速添加统一走右栏添加卡（双击格子 / Enter / 右键菜单入口保留）", en: "⚡ Improved Calendar Cell Declutter — Calendar cells get decluttered: today is marked only by a blue circle around the date number, selection shows just a thin blue outline, and the floating \"+\" button in each cell is gone — quick add lives in the right-hand card (double-click / Enter / context-menu still work)" },
      { zh: "⚡ 改进 任务行悬停按钮渐隐 Hover Text Fade —— 日历右栏任务行的悬停「修改 / 删除」图标改为无底色裸图标，行尾文字在图标区自然渐隐（参考 zcode 会话列表），深浅主题下同样清爽", en: "⚡ Improved Hover Text Fade — Hover edit/delete icons on calendar task rows are now bare glyphs while the trailing text fades out gracefully beneath them (à la zcode), staying crisp in both themes" },
      { zh: "⚡ 改进 收藏夹条目悬停钮 Favorites Hover Buttons —— 收藏夹条目行悬停显形「修改 / 删除」两枚裸图标钮（与日历任务行同款）：铅笔进入行内重命名、× 直接删除，行尾文字在图标区自然渐隐不再钻钮底", en: "⚡ Improved Favorites Hover Buttons — Favorites rows now reveal bare edit/delete icons on hover, matching calendar task rows — the pencil opens inline rename and trailing text fades gracefully beneath them" },
      { zh: "⚡ 改进 标签文本禁选 Tab Labels Not Selectable —— 标签文本不再被拖选反白：裸拖划过标签不再选中标签名（同收藏条目口径）", en: "⚡ Improved Tab Labels Not Selectable — Tab labels no longer get text-selected when dragging across them, matching favorites rows" },
      { zh: "🐛 修复 深色二级界面灰框 Dark Popup Borders —— 深色模式下菜单、下拉、弹窗等二级浮层的粗灰边框彻底移除：除七处浮层环退役外，还覆写了 Blueprint 自带的深色描边与内高光（根因修复），层级回归纯明度差", en: "🐛 Fixed Dark Popup Borders — The thick gray borders around dark-mode menus, dropdowns and dialogs are completely gone — including a root-cause override of Blueprint's built-in dark outline and highlights — leaving depth to brightness alone" },
      { zh: "🐛 修复 部分机器 CLI 查询无响应 CLI Pipe Compatibility —— 修复部分机器上管道被安全软件拦截导致 `--get-cwd` 等查询类命令恒报「未在运行」的问题：服务端自动降级管道参数，查询与打开类命令一并恢复", en: "🐛 Fixed CLI Pipe Compatibility — On machines where security software blocks named pipes, query commands like `--get-cwd` always reported \"not running\" — the server now falls back automatically, restoring queries and open commands alike" },
      { zh: "🐛 修复 最近文件夹含虚拟位置 Virtual Locations in Recent Folders —— `--get-recent-folders` 输出不再混入「此电脑」等非文件系统位置，启动器直接可用", en: "🐛 Fixed Virtual Locations in Recent Folders — `--get-recent-folders` no longer lists virtual locations such as \"This PC\", so launchers can consume the output directly" },
      { zh: "🐛 修复 任务行编辑态禁拖拽 No Drag While Editing —— 日历右栏任务行处于修改（行内输入）状态时不再响应拖拽排序：输入框内拖选文字恢复正常选区，不再误起幽灵排序胶囊；点文字选中、修改钮进编辑等入口不变", en: "🐛 Fixed No Drag While Editing — While a task row is being edited inline, drag-reorder is suspended so text selection works normally — no more ghost sort pills; taps still select and the edit button still enters editing" },
    ],
  },
  {
    version: "v0.6.0",
    date: "2026-12-09",
    summary: { zh: "本版重塑多窗格体验：预览停靠栏、窗格拖拽交换/临时放大/挤压消失、文件置顶与收藏夹分组；新增命令行接口与字号缩放，工作日历全面升级为任务清单。", en: "The pane experience is rebuilt — dockable preview, drag-to-swap panes, pane zoom, squeeze-to-close, pinned files and favorite groups — plus a CLI, font-size scaling, and a work-calendar overhaul with task lists." },
    notes: [
      { zh: "✨ 新增 窗格预览停靠栏 Dockable Preview（感谢@雪之下 路漫漫） —— 快速预览可「固定到窗格右侧」（资源管理器预览窗格口径），跟随选中实时联动，宽度每窗格独立（上限窗格宽 80%）并随工作区记忆；设置 → 浏览新增预览模式三档：自动 / 全局共享 / 窗格独立", en: "✨ Added Dockable Preview (Thanks @雪之下 路漫漫) — Quick preview can dock to the right of any pane — following your selection live, with per-pane width (capped at 80% of the pane) remembered per workspace; the setting offers Auto / Shared overlay / Per-pane dock" },
      { zh: "✨ 新增 命令行接口 CLI Integration（感谢@雪之下 路漫漫） —— 全新对外 CLI：从命令行与启动器（Listary / Everything / Quicker）打开 / 定位 / 焦点标签定位 / 当前文件夹内选中（--select / --locate / --set-selection），查询运行中实例（--get-selection / --get-cwd / --json）与最近文件、全窗格目录，另有 --check-updates / --minimized / --config 工具参数；设置 → 命令参数页提供真实路径示例、复制与终端试运行", en: "✨ Added CLI Integration (Thanks @雪之下 路漫漫) — A brand-new CLI for launchers like Listary, Everything and Quicker: open or locate paths, focus a tab, select files in the current folder, and query the running instance (selection, cwd, recent files, pane directories), plus utility flags. The new Settings → CLI page ships copy-ready examples with a try-run terminal" },
      { zh: "✨ 新增 更新历史 Update History —— 设置新增「更新历史」页：逐版本展示版本号、发布日期与更新内容（三段双语），版本目录跳转与 sticky 固定、中英切换、设置搜索直达，右上角 Gitee / GitHub 仓库跳转；条目中的（感谢@…）以主题色单独标记", en: "✨ Added Update History — A new Settings page lists every release — version, date and categorized bilingual changelog entries — with a version index, a bilingual toggle, settings-search reachability and repo shortcut buttons; contributor credits are highlighted in theme color" },
      { zh: "✨ 新增 暂存区多选 Staging Multi-Select —— 暂存区行支持点选、Ctrl 增减选、Shift 连选：多选可整份拖出到资源管理器，右键菜单批量移出", en: "✨ Added Staging Multi-Select — Staging rows support click, Ctrl and Shift multi-select — drag the whole selection out to Explorer or batch-remove it from the context menu" },
      { zh: "✨ 新增 字号大小设置 Font Size（感谢@雪之下 路漫漫） —— 设置 → 外观新增正文字号自定义（11–18，默认 13）：只放大文字、不牵动窗口与布局密度，与 Ctrl+滚轮整体缩放各管各的", en: "✨ Added Font Size (Thanks @雪之下 路漫漫) — A dedicated body font size (11–18, default 13) in Settings → Appearance scales text only — window size and layout density stay put, independent of the Ctrl+wheel UI zoom" },
      { zh: "✨ 新增 预览内容缩放 Preview Zoom（感谢@雪之下 路漫漫） —— 预览内按住 Ctrl 滚轮只缩放预览内容，不再连带放大整个软件：图片 / 文档 / PDF / 表格族全覆盖，切换文件自动复位", en: "✨ Added Preview Zoom (Thanks @雪之下 路漫漫) — Ctrl + wheel inside a preview zooms the content only — images, documents, PDFs and spreadsheets all covered — never the whole app; zoom resets when you switch files" },
      { zh: "✨ 新增 文件置顶 Pin Files（感谢@雪之下 路漫漫） —— 文件右键「置顶」钉在列表最前：带图钉标、多选整批置顶、标签页随态显隐；置顶数据全局生效，实际文件夹保持原样", en: "✨ Added Pin Files (Thanks @雪之下 路漫漫) — Pin files from the context menu to keep them at the top of the listing — a pin badge, multi-select pinning in one go, tabs follow the state; pins are global and the real folder stays untouched" },
      { zh: "✨ 新增 收藏夹侧栏卡与方案条带 Sidebar Favorites & Scheme Strip（感谢@雪之下 路漫漫） —— 收藏夹从顶栏弹层迁入侧栏主位：两行条目、点击导航、悬停移除、一键收藏当前文件夹，支持拖入收藏与真实文件图标；布局方案迁为顶部横向滑动条带：内置在前、自定义顺排，chip 拖拽排序、右键重命名 / 删除", en: "✨ Added Sidebar Favorites & Scheme Strip (Thanks @雪之下 路漫漫) — Favorites move from a top-bar flyout into the sidebar's main slot — two-line rows, click to navigate, hover to remove, one-click saving of the current folder, drag-in support and real file icons; layout schemes become a horizontally scrollable top strip, built-ins first, with drag-to-reorder chips and right-click rename/delete" },
      { zh: "✨ 新增 窗格拖拽交换 Pane Swap（感谢@雪之下 路漫漫） —— 拖住窗格标签条 / 把手甩到另一窗格即交换位置：落点 pill 徽标、落位淡入与接收脉冲一套动效语言，把手常显随处可拖", en: "✨ Added Pane Swap (Thanks @雪之下 路漫漫) — Drag a pane by its tab strip or handle onto another pane to swap places — a target pill badge, landing fade and receive pulse share one motion language; always-visible handles make dragging effortless" },
      { zh: "✨ 新增 窗格临时放大 Pane Zoom（感谢@雪之下 路漫漫） —— 单窗格一键临时放大铺满顶层：图钉钮 / 双击把手 / Ctrl+M 随手可达，Esc 退出还原原布局", en: "✨ Added Pane Zoom (Thanks @雪之下 路漫漫) — Zoom one pane to fill the window on top — pin button, double-click the handle or Ctrl+M — and Esc restores the original layout" },
      { zh: "✨ 新增 窗格挤压消失 Squeeze-to-Close（感谢@雪之下 路漫漫） —— 拖动分割线把窗格挤到贴墙（15% 臂展）即自动收起并带消失动效，挤完即走不残留", en: "✨ Added Squeeze-to-Close (Thanks @雪之下 路漫漫) — Squeezing a pane past ~15% width against the wall via the splitter collapses it automatically with a disappearing animation" },
      { zh: "✨ 新增 拖拽排序全局动效 Reorder Animation —— 全应用统一的排序动效：拖动时源行塌缩、虚线胶囊跟随指针、其余行自动让位、松手飞入落位；日历任务、窗格标签、收藏夹、待处理清单、重命名规则卡、方案条带与定制页全面生效", en: "✨ Added Reorder Animation — One consistent drag-to-reorder animation everywhere: the grabbed row collapses into a dashed capsule following the pointer while other rows make way, then flies into place on drop — across calendar tasks, pane tabs, favorites, queue lists, rename rule cards, scheme chips and the customize page" },
      { zh: "✨ 新增 日历右栏任务清单 Tick-style Tasks —— 日历右栏重构为滴答清单式：快速添加卡选分类一键录入，任务按分类分组、组头点击折叠，悬停即现修改/删除，行内直接编辑，跨组拖拽归组", en: "✨ Added Tick-style Tasks — The calendar side panel is rebuilt tick-checklist style: quick-add with category, collapsible groups, hover edit/delete actions, inline editing and cross-group drag" },
      { zh: "✨ 新增 收藏夹分组与框选 Favorite Groups —— 收藏夹支持分组管理：新增分组、节头整行点击折叠、条目随分组缩进；空白处划选即可框选多条收藏，批量移出一步到位", en: "✨ Added Favorite Groups — Favorites gain group management — new groups, one-click collapsible headers and grouped indentation — plus rubber-band selection for batch removal" },
      { zh: "✨ 新增 截图剪贴板开关 Feature Toggles —— 设置中可一键启用或关闭截图与剪贴板功能本体，不用即关", en: "✨ Added Feature Toggles — Screenshot and clipboard features can now be switched on or off in Settings" },
      { zh: "✨ 新增 匿名使用统计 Anonymous Telemetry —— 可选的匿名心跳上报：仅随机安装 ID、应用版本与系统平台，帮助我们改进功能，永不上报文件与个人隐私；首启询问与欢迎引导合为一窗，默认开启，设置 → 配置 随时更改", en: "✨ Added Anonymous Telemetry — Optional anonymous heartbeats report only a random install ID, app version and platform to help improve features — never files or personal data; merged into the first-launch welcome dialog, on by default and changeable anytime in Settings" },
      { zh: "✨ 新增 升级配置自动备份 Auto Config Backup —— 安装 / 升级新版本后首次启动、写入任何配置前，自动整份备份配置目录（设置、右键菜单、窗格顶栏、工作区、工作日志），config\\backups 最多保留 20 份可随时回滚", en: "✨ Added Auto Config Backup — Auto Config Backup — On the first run of a new version, the whole config folder (settings, context menu, pane toolbar, workspaces, work log) is snapshotted before anything gets written, keeping the latest 20 backups in config\\backups for easy rollback" },
      { zh: "⚡ 改进 月视图药丸任务条 Pill-style Entries —— 月格任务条改为低饱和彩色药丸，格内任务完整展示不再省略，观感更清爽", en: "⚡ Improved Pill-style Entries — Calendar cells now render entries as soft colored pills shown in full, for a cleaner look" },
      { zh: "⚡ 改进 年视图年度一览 Year at a Glance —— 年视图重构为迷你月历矩阵，一行 4–6 个月，全年尽收一屏", en: "⚡ Improved Year at a Glance — The year view is rebuilt as a grid of mini month calendars — 4–6 months per row, the whole year at a glance" },
      { zh: "⚡ 改进 周末列宽伸缩 Weekend Columns —— 周六/周日无任务自动收至最窄，有任务适当拉宽，工作日视野更大", en: "⚡ Improved Weekend Columns — Weekend columns now shrink when empty and widen when they hold tasks, giving weekdays more room" },
      { zh: "⚡ 改进 日历布局细节 Calendar Polish —— 周行高随内容自适应不再截断待办；右栏日期头班休/工作日徽标并入首行省一行高度；分类下拉收紧去留白", en: "⚡ Improved Calendar Polish — Week rows now grow to fit their entries; the date header merges its badges into one line; category dropdowns lose the excess padding" },
      { zh: "⚡ 改进 顶栏图标逐个收纳 Progressive Overflow —— 顶栏与窗格导航栏图标随面板变窄逐个收纳进「更多」菜单，首个被藏图标立即可打开", en: "⚡ Improved Progressive Overflow — Top-bar and pane-nav icons now fold into the \"More\" menu one by one as panels narrow, with the first hidden icon immediately reachable there" },
      { zh: "⚡ 改进 顶栏更新提示徽标 Update Badge —— 发现新版本时顶栏 ⓘ 按钮常驻「新」字徽标，悬浮即见新版本号与查看更新内容入口", en: "⚡ Improved Update Badge — When a new version is found, a persistent \"NEW\" badge appears on the top-bar ⓘ button; hover shows the discovered version and how to view the changelog" },
      { zh: "⚡ 改进 设置浮窗默认尺寸 Larger Settings —— 设置浮窗 100% 缩放默认尺寸放大至 880×640，高倍缩放下内容展示更从容", en: "⚡ Improved Larger Settings — The settings window now defaults to 880×640 at 100% zoom, roomier at high DPI" },
      { zh: "⚡ 改进 快捷键对齐 Windows 键位 Windows-Default Keys —— 全局快捷键全面对齐 Windows 默认键位：Alt+方向键归还资源管理器的后退 / 前进 / 上级导航", en: "⚡ Improved Windows-Default Keys — Global shortcuts now follow Windows defaults — Alt+Arrow returns to Explorer-style back / forward / up navigation" },
      { zh: "⚡ 改进 界面语言入外观页 Language Row —— 设置 → 外观新增语言行，中文 / English 即时切换", en: "⚡ Improved Language Row — A language row in Settings → Appearance switches between Chinese and English instantly" },
      { zh: "⚡ 改进 对话框缩放恒比 Scaled Dialogs —— 缩放恒比外框推广至全部二级对话框，高缩放档下弹窗不再过小或溢出", en: "⚡ Improved Scaled Dialogs — The constant-ratio scaled frame now covers all secondary dialogs, keeping popups sane at high zoom tiers" },
      { zh: "⚡ 改进 日历标题一键回今天 Calendar Title Today —— 点击页头「工作日历」标题直接回到今天：滚到今天所在月块顶部并选中今天格，与「今天」钮 / T 键同效", en: "⚡ Improved Calendar Title Today — Calendar Title Today — Clicking the Work Calendar page title jumps straight back to today — same landing as the Today button and the T key" },
      { zh: "🐛 修复 跨格拖拽改期失效 Drag Reschedule Dead —— 月历拖动条目到其他日期改期重构为指针会话，此前被原生文件拖放监听吞掉事件、拖了没反应", en: "🐛 Fixed Drag Reschedule Dead — Dragging an entry onto another date to reschedule is rebuilt as a pointer session — it previously never responded because native file-drag listeners swallowed the events" },
      { zh: "🐛 修复 标签关闭钮点击失效 Tab Close Dead —— 点标签关闭钮不再误入拖拽会话，标签页恢复正常手动关闭", en: "🐛 Fixed Tab Close Dead — Clicking a tab's close button no longer starts a drag session, so tabs close properly again" },
      { zh: "🐛 修复 更多菜单子菜单打不开 Menu Submenus Dead —— 更多菜单三组子菜单拍平为一级项（React 19 下子菜单静默错位无法展开）；右键菜单子菜单箭头统一由组件渲染，不再出现双箭头", en: "🐛 Fixed Menu Submenus Dead — The three submenus in the More menu become top-level items (submenus silently broke under React 19); submenu arrows are now drawn by the menu itself, no more doubled arrows" },
      { zh: "🐛 修复 收藏夹失效条目 Missing Favorites —— 路径已失效的收藏补语义图标回落，名称加红色删除线明确标识；条目不再整行淡化，文字与文件列表同色清晰可读", en: "🐛 Fixed Missing Favorites — Favorites with missing paths fall back to a semantic icon and a red strikethrough name; rows are no longer dimmed and read as clearly as the file list" },
      { zh: "🐛 修复 重复拖入收藏静默 Silent Duplicate Drops —— 整批条目已在收藏中时不再静默无反馈，回执提示已在收藏中", en: "🐛 Fixed Silent Duplicate Drops — Dropping items that are all already favorited no longer does nothing — a receipt notice tells you they are already saved" },
      { zh: "🐛 修复 深色模式体检 Dark Mode Polish —— 原生控件（复选框/步进/滑杆）随深色主题绘制；对话框滑条全套皮肤化并带数值回显；「返回主界面」不再竖排折行；日历窄列不再截断农历；功能库头部开关不再裁字", en: "🐛 Fixed Dark Mode Polish — Native controls follow the dark theme; dialog sliders get the full skin with a value readout; the back button no longer wraps vertically; lunar text no longer truncates in narrow calendar columns; feature-library header toggles no longer clip" },
      { zh: "🐛 修复 玻璃浮层穿透 Frost Bleed-through —— 规则卡字符面板、灵动岛展笺等五处浮层补入强霜模糊，玻璃模式下不再透出底层内容；方案条带补入常驻磨砂并修正与收藏夹卡标题的对齐", en: "🐛 Fixed Frost Bleed-through — Five floating panels join the heavy-frost family so glass mode no longer bleeds content through; the scheme strip gets proper frosted glass with titles aligned to the favorites card" },
      { zh: "🐛 修复 配置健壮性 Config Robustness —— 配置文件字段损坏时自动兜底不再白屏（收藏/命名索引等 14 类字段）；导入配置自动剥离窗口状态等机器本地数据，不再串设置", en: "🐛 Fixed Config Robustness — Corrupted config fields now fall back safely instead of white-screening (14 field families incl. favorites); importing a config strips machine-local data like window state" },
      { zh: "🐛 修复 二级下拉磨玻璃失效 Dropdown Frost Dead —— 毛玻璃模式下全部 Blueprint 弹层下拉（NpSelect 设置项 / 分类下拉、布局预设等）磨玻璃采样失效呈实底白（popper 定位 transform 隔离了 backdrop 采样）；现随弹层模糊 / 浓度参数正确出霜，与二级弹窗观感一致", en: "🐛 Fixed Dropdown Frost Dead — Dropdown Frost Dead — Blueprint popovers (NpSelect dropdowns, layout presets) rendered as flat white cards under frosted glass because the popper positioning transform broke backdrop sampling; frost now follows the popup blur and frost parameters, matching dialogs" },
    ],
  },
  {
    version: "v0.5.0",
    date: "2026-12-05",
    summary: { zh: "本版新增工具使用统计并实时刷新，搜索结果改为真定位；修复剪贴板浮窗占满整屏等问题。", en: "Tool usage stats land with live refresh, search results reveal files in place, and the clipboard flyout no longer takes over the whole screen." },
    notes: [
      { zh: "✨ 新增 工具使用统计 Usage Stats —— 全新使用统计整页：成果量指标卡、最常用功能 Top 排行、近 30 天趋势、分组占比环形图与 GitHub 风格全年热力图，支持切换统计时间范围", en: "✨ Added Usage Stats — A brand-new usage dashboard: achievement cards, a top-features ranking, 30-day trends, a donut chart of category mix and a GitHub-style year-long activity heatmap, with switchable time ranges" },
      { zh: "✨ 新增 统计实时刷新 Live Stats —— 统计页开着时，在任何应用里复制或使用工具，数字与图表即时更新", en: "✨ Added Live Stats — With the stats page open, copying or using tools anywhere updates its numbers and charts in real time" },
      { zh: "⚡ 改进 搜索结果真定位 True Reveal —— 全盘搜索「打开所在文件夹」升级：导航到目标目录后自动选中该条目并滚动到可见", en: "⚡ Improved True Reveal — \"Open containing folder\" from global search now truly reveals the item — navigating there, selecting it and scrolling it into view" },
      { zh: "🐛 修复 剪贴板浮窗占满整屏 Clip Window Oversize —— 浮窗呼出前按目标屏工作区自动钳制尺寸，「一呼出就占满整屏」根治，拖拽调过的自定义尺寸不再被重置", en: "🐛 Fixed Clip Window Oversize — The clipboard panel is clamped to the target monitor's work area before showing, fixing the stuck-fullscreen summon and preserving your custom size" },
      { zh: "🐛 修复 文件夹重命名整名选中 Folder Rename Selection —— 行内重命名文件夹时整名选中，「编制6.0」这类名字里的点不再被误当扩展名分隔点", en: "🐛 Fixed Folder Rename Selection — Renaming a folder now selects the whole name — dots like the one in \"6.0\" are no longer mistaken for an extension separator" },
      { zh: "🐛 修复 长右键菜单飞出窗顶 Long Menu Overflow —— 超高右键菜单改为限高滚动，头部条目不再整段飞出窗顶看不到", en: "🐛 Fixed Long Menu Overflow — Overly tall context menus now scroll inside the window instead of poking out past its top edge" },
    ],
  },
  {
    version: "v0.4.1",
    date: "2026-11-28",
    summary: { zh: "本版是稳定性批次：修复全盘搜索索引卡死、索引模式开关失效、「更多系统选项」菜单不显示等一批问题。", en: "A stability round: fixes for a frozen search index, a dead index-daemon toggle, missing \"More system options\" menus, and more." },
    notes: [
      { zh: "⚡ 改进 开关状态更醒目 Clearer Switch Off-State —— 开关关闭态改实底深灰轨道并带悬停反馈，浅深主题与实底/毛玻璃下都清晰可辨", en: "⚡ Improved Clearer Switch Off-State — Switches in the off position now sit on a solid dark track with hover feedback, clearly readable in both themes and on frosted glass" },
      { zh: "⚡ 改进 索引守护更可靠 Daemon Reliability —— 索引守护笔记本电池下不再被终止，也不再被计划任务 72 小时强制结束", en: "⚡ Improved Daemon Reliability — The index daemon no longer gets killed on battery or terminated by the scheduler's default 72-hour limit" },
      { zh: "⚡ 改进 全盘搜索热键单一入口 Unified Search Hotkey —— 系统级热键（默认 Ctrl+Alt+F，可录制）成为唯一快捷键，设置清单与顶栏键帽跟随实际键位", en: "⚡ Improved Unified Search Hotkey — One search hotkey to rule them all: the recordable system shortcut (Ctrl+Alt+F by default), with the settings list and toolbar keycap following the actual binding" },
      { zh: "⚡ 改进 收藏夹图标焕新 Favorites Icon —— 顶栏收藏夹换为带书签的文件夹图标，语义更贴切", en: "⚡ Improved Favorites Icon — The favorites button now shows a bookmarked-folder icon that better matches what it does" },
      { zh: "🐛 修复 全盘搜索索引卡死 Frozen Index —— NTFS 日志位点失效不再引发无限重载（索引冻结、内存 CPU 异常升高），改为自动重建恢复实时同步", en: "🐛 Fixed Frozen Index — An invalidated NTFS journal position no longer triggers endless index reloads (frozen results, ballooning memory and CPU); the daemon rebuilds automatically and stays in sync" },
      { zh: "🐛 修复 索引模式开关复活 Daemon Resurrect —— 关闭索引模式后，守护不再于每次开机被计划任务静默拉起", en: "🐛 Fixed Daemon Resurrect — Turning the index mode off now stays off — the daemon no longer resurrects at every boot via its scheduled task" },
      { zh: "🐛 修复 更多系统选项菜单不显示 Missing Menu —— 修复 v0.4.0 右键菜单提速引入的回归，二级系统菜单恢复显示", en: "🐛 Fixed Missing Menu — Fixes a regression from the v0.4.0 context-menu speedup where the extended system menu failed to appear" },
      { zh: "🐛 修复 更多系统选项菜单位置漂移 Menu Position —— 二级系统菜单重新锚定右键位置，不再弹出在无关位置", en: "🐛 Fixed Menu Position — The extended system menu is re-anchored to the original right-click spot instead of popping up elsewhere" },
      { zh: "🐛 修复 搜索面板磨玻璃穿透 Frost Bleed-through —— 窗格搜索浮层加入二级弹层强霜家族，毛玻璃下不再背景透字", en: "🐛 Fixed Frost Bleed-through — The in-pane search popup joins the strong-frost popup family, so frosted glass no longer shows sharp background text through it" },
      { zh: "🐛 修复 快捷键显示不一致 Hotkey Mismatch —— 设置快捷键清单、录制器与顶栏键帽三处统一显示实际键位", en: "🐛 Fixed Hotkey Mismatch — The shortcut list, recorders and toolbar keycaps now all show the same, actually-bound keys" },
      { zh: "🐛 修复 设置搜索词残留 Stale Settings Query —— 设置页搜索词每次打开时自动重置，不再停留在上次命中清单", en: "🐛 Fixed Stale Settings Query — The settings search box resets each time you open Settings, instead of lingering on the previous hits" },
    ],
  },
  {
    version: "v0.4.0",
    date: "2026-11-26",
    summary: { zh: "本版大幅增强表格预览与回收站管理，新增缩略图视图、删除可撤销、强调色自定义与设置搜索，全局快捷键全面升级。", en: "Spreadsheet previews gain power tools alongside a recycle-bin manager, thumbnail view, undoable deletes, custom accent colors, settings search — and a full shortcut overhaul." },
    notes: [
      { zh: "✨ 新增 表格预览全面增强 Spreadsheet Power Tools —— 超宽表列虚拟化流畅滚动、冻结首列（底栏可开关）、搜索命中横向跟随、合并区滚动不再消失、截断角标、表头行数手动纠正、列宽手拖", en: "✨ Added Spreadsheet Power Tools — Wide sheets scroll smoothly with virtualized columns; freeze the first column (toggle in the footer), follow search hits across columns, keep merged cells visible, spot truncated cells at a glance, fix header rows manually, and drag column widths" },
      { zh: "✨ 新增 单元格选中与详情 Cell Selection & Detail —— 点击选中显示 A1 坐标，方向键移动，双击或回车浮层查看全文，Ctrl+C 一键复制", en: "✨ Added Cell Selection & Detail — Click to select a cell with its A1 coordinate shown, move with arrow keys, open full text in a popover via Enter or double-click, and copy with Ctrl+C" },
      { zh: "✨ 新增 回收站管理 Recycle Bin Manager —— 导航树回收站页支持还原/永久删除/清空，真实元数据解析，长列表流畅滚动；真实图标模式下空/满图标随系统自动翻面", en: "✨ Added Recycle Bin Manager — A recycle bin page in the nav tree parses real metadata and scrolls smoothly through long lists, with restore / permanent delete / empty actions; with real icons on, its icon flips between empty and full in sync with the system" },
      { zh: "✨ 新增 缩略图视图 Thumbnail View —— F3 在图标/缩略图/列表三档间循环，图片视频等直接出图", en: "✨ Added Thumbnail View — F3 cycles icon, thumbnail and list views; images and videos render actual thumbnails" },
      { zh: "✨ 新增 全局搜索热键 Global Search Hotkey —— Ctrl+Alt+F 唤起主窗直达搜索框，设置中可录制自定义", en: "✨ Added Global Search Hotkey — Ctrl+Alt+F summons the main window straight to the search box from anywhere; record your own combo in Settings" },
      { zh: "✨ 新增 窗口几何记忆 Window Geometry Memory —— 重启还原退出前的窗口尺寸/位置/最大化状态，更换显示器自动回落安全默认", en: "✨ Added Window Geometry Memory — The window restores its previous size, position and maximized state on restart, and falls back safely when the monitor setup changes" },
      { zh: "✨ 新增 PDF 页码跳转 PDF Page Jump —— 预览底栏输入页码回车即达，嵌入底栏不再悬浮遮挡内容", en: "✨ Added PDF Page Jump — Type a page number into the preview footer and press Enter to jump — embedded in the footer, never floating over content" },
      { zh: "✨ 新增 删除可撤销 Undo Delete —— 删除成功回执附「撤销」按钮，一键还原误删文件", en: "✨ Added Undo Delete — The delete receipt now carries an Undo button that restores accidentally deleted files in one click" },
      { zh: "✨ 新增 重命名 Tab 跳转 Rename Navigation —— F2 行内重命名后 Tab/Shift+Tab 提交并跳到下/上一个文件，与资源管理器同惯例", en: "✨ Added Rename Navigation — After an F2 inline rename, Tab or Shift+Tab commits and moves to the next or previous file, just like Explorer" },
      { zh: "✨ 新增 任务剩余时间与拖拽角标 Job ETA & Drag Badges —— 任务列表估算显示「剩余约 X」；拖拽落点显示移动/复制徽标随 Ctrl 切换", en: "✨ Added Job ETA & Drag Badges — Running jobs show an estimated time remaining; drop targets display a move/copy badge that follows the Ctrl key" },
      { zh: "✨ 新增 快捷键全面升级 Shortcut Overhaul —— 所有带快捷键的按钮 tooltip 显示键帽；全面对齐资源管理器惯例（Ctrl+L 聚焦地址栏、Alt+↑ 上级、Alt+←/→ 后退前进）", en: "✨ Added Shortcut Overhaul — Every button with a shortcut shows its keycap in the tooltip; shortcuts align with Explorer conventions (Ctrl+L for the address bar, Alt+Up to go up, Alt+Left/Right to navigate back and forward)" },
      { zh: "✨ 新增 强调色自定义 Accent Colors —— 七套预设色板一键换装，全界面强调色联动", en: "✨ Added Accent Colors — Seven accent presets repaint the entire interface in one click" },
      { zh: "✨ 新增 设置搜索与欢迎引导 Settings Search & Welcome Tour —— 设置页搜索直达目标分类；首启亮点导览，配置页可重看", en: "✨ Added Settings Search & Welcome Tour — A settings search jumps straight to the right section; a four-card welcome tour greets first launches and can be replayed from Settings" },
      { zh: "✨ 新增 剪贴板来源筛选 Clipboard Source Filter —— 来源下拉精确筛选条目", en: "✨ Added Clipboard Source Filter — A source dropdown filters clipboard entries by their origin app" },
      { zh: "✨ 新增 网络位置 Network Locations —— 此电脑页显示网络盘与类型列", en: "✨ Added Network Locations — The This PC page lists network drives with a type column" },
      { zh: "⚡ 改进 表格列宽更聪明 Smarter Column Width —— 按 P90 分位收窄列宽，离局长文本不再撑宽整列；合并区感知估算，标题行/列不再虚肥挤占正文", en: "⚡ Improved Smarter Column Width — Column widths follow the 90th percentile so one long outlier never stretches a column; merged-cell-aware estimates stop title rows and columns from hogging the viewport" },
      { zh: "⚡ 改进 表格控件入底栏 Controls in Footer —— 行高单行/换行/宽松三档切换驻底栏零遮挡，选择跨会话记忆", en: "⚡ Improved Controls in Footer — The row-height switcher (single/wrap/relaxed) lives in the footer without covering cells, and your choice persists across sessions" },
      { zh: "⚡ 改进 预览窗默认更大 Bigger Preview by Default —— 恒占窗口 92%×86%，视觉占比不随窗口缩水，拖拽记忆随主窗等比缩放", en: "⚡ Improved Bigger Preview by Default — The preview opens at a constant 92%×86% of any window size, and remembered sizes scale proportionally with the main window" },
      { zh: "⚡ 改进 右键菜单提速 Snappier Context Menu —— Shell 扩展常驻预载、枚举移出主线程，重型扩展不再卡界面；出厂默认菜单即含「更多系统选项」", en: "⚡ Improved Snappier Context Menu — Shell extensions stay preloaded and enumeration leaves the main thread, so heavy context menus no longer freeze the UI; new installs ship with \"More system options\" in the menu by default" },
      { zh: "⚡ 改进 列宽上限放宽 Wider Columns —— 列宽上限 480→1200，长文件名完整展示", en: "⚡ Improved Wider Columns — The column width cap rises from 480 to 1200, so long file names display in full" },
      { zh: "⚡ 改进 边栏细节统一 Sidebar Polish —— 边栏三卡标题升正文字号与窗格标题一致；布局方案卡默认宽加至 168 标题不再折行", en: "⚡ Improved Sidebar Polish — Sidebar card titles match the file-pane title size, and the layout-scheme card widens to 168 by default so its title stays on one line" },
      { zh: "🐛 修复 设置档防损坏自愈 Self-Healing Settings —— 设置写入原子化并自动备份，断电坏档自动从备份恢复；导入配置后热键/剪贴板设置立即生效", en: "🐛 Fixed Self-Healing Settings — Settings write atomically with an automatic backup that restores after corruption; hotkeys and clipboard settings now apply immediately after a config import" },
      { zh: "🐛 修复 回收站列表恒空 Empty Recycle Bin —— 回收站元数据 $I 文件按真实格式解析，列表不再为空、还原可靠", en: "🐛 Fixed Empty Recycle Bin — Recycle-bin $I metadata is parsed in its real layout, so the bin list is no longer empty and restores work reliably" },
      { zh: "🐛 修复 会计负号错位 Accounting Sign Order —— 表格预览「71,275-」尾负号恢复为正确的前缀负号", en: "🐛 Fixed Accounting Sign Order — Accounting-formatted negatives like \"71,275-\" now render the minus sign where it belongs, as a prefix" },
      { zh: "🐛 修复 回收站图标闪动 Bin Icon Flicker —— 回收站图标轮询改为值变才刷新，不再周期性闪动与整表重渲染", en: "🐛 Fixed Bin Icon Flicker — The recycle-bin icon refreshes only when its state actually changes, ending periodic flicker and needless re-renders" },
      { zh: "🐛 修复 缩略图被裁切 Thumbnail Clipping —— 网格行高选择器修复，缩略图视图行高真正生效", en: "🐛 Fixed Thumbnail Clipping — A grid row-height selector fix lets thumbnail rows keep their real height instead of being clipped" },
      { zh: "🐛 修复 回收站列宽消失 Vanishing Column —— 旧档 ≤0 的脏列宽自动回落默认宽度", en: "🐛 Fixed Vanishing Column — Corrupted zero-or-negative column widths saved in old settings fall back to their default width" },
    ],
  },
  {
    version: "v0.3.1",
    date: "2026-11-24",
    summary: { zh: "本版新增 GIF 屏幕录制、截图 OCR 文字识别与表格预览增强；分段控件与开关滑杆化重做，截图启动黑屏等一批问题修复。", en: "GIF screen recording, screenshot OCR and stronger spreadsheet previews arrive; segmented controls and switches get a slider redesign, with capture black-flash and more fixed." },
    notes: [
      { zh: "✨ 新增 会话 GIF 录制 GIF Recording —— 截图框选后一键录制 GIF：三态浮条点「开始」才录，支持暂停/保存/取消与底部进度条，鼠标指针可选拍入", en: "✨ Added GIF Recording — After framing a shot you can record it as a GIF: a three-state bar starts recording on demand, with pause/save/cancel, a bottom progress bar, and optional cursor capture" },
      { zh: "✨ 新增 GIF 体积优化 Smart GIF Size —— 智能剔除重复帧 + 帧间差异编码，另有色数/有损/缩放三个压缩旋钮，导出提速并带进度与耗时预估，常见场景体积降 70%–90%", en: "✨ Added Smart GIF Size — Smart duplicate-frame removal plus inter-frame delta encoding, with color/lossy/scale knobs; faster exports show progress and ETA — typical files shrink 70–90%" },
      { zh: "✨ 新增 截图选区 OCR Text Recognition —— 框选区域即识文字，结果面板可编辑复制，等宽字体呈现并自动清理中文字间噪声空格", en: "✨ Added OCR Text Recognition — Recognize text in any selected region; the editable result panel uses a monospace font and strips spurious spaces between CJK characters" },
      { zh: "✨ 新增 预览文件旋转 Preview Rotation —— PDF 与图片预览均可旋转方向，预览与对话框中的文本一键复制", en: "✨ Added Preview Rotation — Rotate PDFs and images right in the preview, and copy text from previews and dialogs with one click" },
      { zh: "✨ 新增 表格预览增强 Spreadsheet Preview —— Excel 预览支持会计数字格式、自动裁掉四周空行列、滚动时冻结表头", en: "✨ Added Spreadsheet Preview — Excel previews render accounting number formats, trim empty edge rows/columns, and freeze header rows while scrolling" },
      { zh: "✨ 新增 剪贴板图文混合条目 Mixed Clipboard Entries —— Excel/WPS/Word 一次复制同时带图和文，合并为一条可搜索条目，粘贴时各应用各取所需", en: "✨ Added Mixed Clipboard Entries — Copying from Excel/WPS/Word keeps image and text together as one searchable entry; each app takes what it needs on paste" },
      { zh: "✨ 新增 显示与外观快捷面板 Quick Appearance Panel —— 顶栏缩放/主题/语言/毛玻璃三钮合一，悬浮即可直接设置", en: "✨ Added Quick Appearance Panel — Zoom, theme, language and the frosted-glass toggle merge into one titlebar icon with a hover panel for instant tweaks" },
      { zh: "✨ 新增 索引模式优化 Index Mode Upgrades —— 全盘搜索页新增索引价值说明条；登录自启任务不再弹 UAC，守护功耗自适应，离线一键恢复", en: "✨ Added Index Mode Upgrades — A note bar explains what index mode does; the startup task no longer triggers UAC, the daemon adapts its power draw, and offline state recovers in one click" },
      { zh: "⚡ 改进 分段控件槽式重做 Segmented Control Redesign —— 全部分段改一体凹槽 + 选中 accent 胶囊，切换时胶囊左右平移，磨玻璃与实底两模式统一", en: "⚡ Improved Segmented Control Redesign — All segmented controls become a single trough with an accent pill that slides on switch, uniform across frosted and solid modes" },
      { zh: "⚡ 改进 开关滑杆化 Switch Slider Look —— 开关开启态改实心 accent 滑杆语言，切换/滑杆类组件全面无描边", en: "⚡ Improved Switch Slider Look — Toggles use a solid accent track like sliders, and switch/slider components drop all borders" },
      { zh: "⚡ 改进 截图工具栏对称布局 Symmetric Shot Toolbar —— 上下两行 10+10 等宽对称，GIF/长截图浮条同语言图标化，tooltip 不再遮挡图标", en: "⚡ Improved Symmetric Shot Toolbar — The toolbar is a symmetric 10+10 two-row grid; GIF/scroll bars adopt the same icon language, and tooltips no longer cover icons" },
      { zh: "⚡ 改进 截图无感上屏 Flicker-Free Capture —— 伴生窗停靠/预热/就绪门控 + DWM Cloak 去罩即现，长截图与 GIF 启动更跟手", en: "⚡ Improved Flicker-Free Capture — Docking, pre-warming, ready-gating and DWM Cloak remove the startup black flash; scroll capture and GIF start faster" },
      { zh: "⚡ 改进 剪贴板与预览细节 Clipboard & Preview Polish —— 分类过滤改图标胶囊，预览图片边界阴影加重更清晰", en: "⚡ Improved Clipboard & Preview Polish — Clipboard category filters become icon pills, and previewed images get a stronger boundary shadow for clarity" },
      { zh: "⚡ 改进 工具图标颜色统一 Unified Tool Icons —— 导航栏等工具图标不再随窗格激活翻蓝，全表面一致", en: "⚡ Improved Unified Tool Icons — Tool icons no longer turn blue in the active pane — consistent across all surfaces" },
      { zh: "🐛 修复 GIF 浮条居中与消失 Bar Centering & Vanish —— 解构错位、复用场尺寸竞态、窗体透明缺失三因全修，浮条稳定居中不再消失", en: "🐛 Fixed Bar Centering & Vanish — Four rounds of on-machine debugging fixed tuple unpacking, window-resize races and missing transparency; the bar stays centered and visible" },
      { zh: "🐛 修复 截图启动黑屏闪烁 Capture Black Flash —— 预热首绘回执误去罩与落位竞态修复，蒙版与十字线同帧原子呈现", en: "🐛 Fixed Capture Black Flash — Fixed premature uncloaking during pre-warm and a positioning race; the mask and crosshair now appear atomically in one frame" },
      { zh: "🐛 修复 点击后焦点蓝环 Focus Rings —— 菜单项、开关等组件点击后不再残留蓝色描边", en: "🐛 Fixed Focus Rings — Clicking menus, switches or any component no longer leaves a blue focus ring behind" },
      { zh: "🐛 修复 清空钮暗色文字 Danger Button Text —— 危险按钮恢复实心红底白字，不再渲染成红字幽灵钮", en: "🐛 Fixed Danger Button Text — Danger buttons are solid red with white text again, no longer rendered as ghost buttons with dark red text" },
      { zh: "🐛 修复 按钮逐字竖排 Button Text Wrapping —— 长描述挤压按钮时文字不再逐字竖排", en: "🐛 Fixed Button Text Wrapping — Button labels no longer wrap character-by-character when squeezed by long descriptions" },
      { zh: "🐛 修复 下拉溢出与菜单双霜 Dropdown Overflow & Double Frost —— 宽下拉不再溢出设置浮窗，菜单体不再双重泛霜", en: "🐛 Fixed Dropdown Overflow & Double Frost — Wide dropdowns no longer overflow the settings panel, and menu bodies no longer frost twice inside their shell" },
      { zh: "🐛 修复 毛玻璃重启复开 Glass Preset Idempotency —— 手动关闭的毛玻璃重启后不再被性能预设自动改回", en: "🐛 Fixed Glass Preset Idempotency — Frosted glass you turned off manually no longer re-enables itself after a restart via performance presets" },
      { zh: "🐛 修复 顶栏细节修复 Titlebar Details —— 灵动岛居中于按钮群间空白、分隔线随玻璃渐变显色、右段合并一组、tooltip 不再永久消失", en: "🐛 Fixed Titlebar Details — The island centers in the gap between button groups, dividers follow the glass gradient, the right cluster is one group, and tooltips stop vanishing forever" },
    ],
  },
  {
    version: "v0.3.0",
    date: "2026-11-19",
    summary: { zh: "本版上线窗口毛玻璃与真实文件夹体积，新增性能设置页与开机自启；一键更新后不重开、撤销栈损坏等问题集中修复。", en: "Frosted windows and real folder sizes land with a performance settings tab and launch-at-startup; core fixes cover auto-relaunch after updates, undo-stack corruption and more." },
    notes: [
      { zh: "✨ 新增 窗口毛玻璃 Frosted Window —— 整窗换极光渐变底，全部窗格实时霜玻璃模糊；模糊强度、霜面浓度、弹层模糊、弹层浓度四条滑条随喜好调校，低配置设备自动关闭", en: "✨ Added Frosted Window — The whole window sits on an aurora-gradient canvas with every pane blurred in real time; four sliders tune blur and frost (including popovers), auto-off on low-end devices" },
      { zh: "✨ 新增 性能设置页 Performance Tab —— 依据远程会话、CPU、内存与核显自动判定低配置，高性能 / 低性能两档差异一目了然，点击即切换", en: "✨ Added Performance Tab — A new tab auto-detects low-end hardware (remote session, CPU, RAM, GPU), lays out the High/Low preset differences, and switches on click" },
      { zh: "✨ 新增 文件夹真实体积 Real Folder Sizes —— 开关打开后文件夹行实时递归计算体积，后台进行不卡界面；关闭则大小列留空", en: "✨ Added Real Folder Sizes — Turn on to show live recursive folder sizes, computed in the background; the size column stays blank when off" },
      { zh: "✨ 新增 开机自启 Launch at Startup —— 设置 → 配置新增开机自启开关，随配置导出迁移；另附「打开配置保存位置」一键直达", en: "✨ Added Launch at Startup — A startup switch in Settings → Config that travels with exported configs, plus one-click access to the config folder" },
      { zh: "✨ 新增 回执展笺 Receipt Sheet —— 超长回执悬停向下展开全文展笺，可复制详情、可固定不消失，顶栏搜索与缩放不再被遮挡", en: "✨ Added Receipt Sheet — Hover a long toast to unfold its full text below, with copy and pin actions; the toolbar is never covered again" },
      { zh: "✨ 新增 快速预览拖拽调尺寸 Resizable Quick Preview —— 预览窗右下角拖拽调整宽高，尺寸持久记忆，重开精确还原", en: "✨ Added Resizable Quick Preview — Drag the corner grip to resize the quick-preview window; its size is remembered and restored on reopen" },
      { zh: "✨ 新增 布局方案记忆 Scheme Memory —— 侧栏选中的布局方案持久落盘，重启直接回到所选方案", en: "✨ Added Scheme Memory — The selected layout scheme persists, so a restart lands you back on your chosen layout" },
      { zh: "✨ 新增 功能库相关度排序 Relevance Ranking —— 功能库按当前所选对象动态排序，PDF、图片等专精工具自动排到前列", en: "✨ Added Relevance Ranking — The tool library re-ranks by what you selected, putting PDF/image specialists up front" },
      { zh: "⚡ 改进 深色玻璃文字提亮 Brighter Dark Text —— 深色毛玻璃下的正文与辅助文字提亮两档，轻霜面浓度下依旧清晰", en: "⚡ Improved Brighter Dark Text — Body and secondary text on dark glass are lifted two steps for clear reading on lightly frosted panes" },
      { zh: "⚡ 改进 操作后零延迟刷新 Instant Refresh —— 复制 / 移动 / 重命名 / 撤销完成即刷新相关窗格，无需等待防抖窗口", en: "⚡ Improved Instant Refresh — Related panes refresh the moment copy, move, rename or undo finishes — no debounce wait" },
      { zh: "⚡ 改进 更新界面重设计 Update Screen Redesign —— 发行说明改时间线呈现，按钮按主次分区，层级更清晰", en: "⚡ Improved Update Screen Redesign — Release notes render as a timeline with clearly separated primary and secondary actions" },
      { zh: "⚡ 改进 界面细节打磨 UI Polish —— 文件列表选中底色收敛到列区自然宽度；性能页完整显示 CPU 型号、窄窗口自动折行无横向滚动", en: "⚡ Improved UI Polish — Selection highlights hug the column area in the file list; the performance page shows the full CPU name and wraps without horizontal scrolling" },
      { zh: "🐛 修复 一键更新后不自动重开 Auto-Relaunch Dead —— 三因叠加修复，更新安装完成后稳定自动重启", en: "🐛 Fixed Auto-Relaunch Dead — Fixed three stacked causes of the app failing to relaunch after an update; it now restarts reliably" },
      { zh: "🐛 修复 多级撤销重做损坏 Undo Stack Corruption —— 重做不再清空剩余重做分支，撤销提示与移动落点回写同步修正", en: "🐛 Fixed Undo Stack Corruption — Redo no longer wipes the remaining redo branch; toast labels and move-undo landing paths are corrected" },
      { zh: "🐛 修复 任务队列卡死 Job Queue Stall —— 任务异常毒化串行槽导致后续任务永久排队，现已自动恢复", en: "🐛 Fixed Job Queue Stall — A failed task poisoned the serial job slot and stalled all later jobs; recovery is now automatic" },
      { zh: "🐛 修复 新建与合并静默覆盖 Silent Overwrites —— 新建文件遇同名明确报错；Office 转 PDF、OOXML 清洁、CSV / 文本 / Excel 合并输出撞名自动 \"(2)\" 顺延，不再无提示覆盖", en: "🐛 Fixed Silent Overwrites — Same-name creation now errors clearly; Office-to-PDF, cleanup and merge outputs auto-suffix on collision instead of overwriting" },
      { zh: "🐛 修复 顶栏白条 Titlebar Streak —— 画布与顶缘盖板同源绘制逐像素一致，并以 CI 成对审计防复发", en: "🐛 Fixed Titlebar Streak — Canvas and top-edge plate now paint from one source, pixel-identical, guarded by a CI pair audit" },
      { zh: "🐛 修复 全盘搜索卡岛 Search Island Stuck —— 关闭搜索页即在途取消扫描，灵动岛不再永久停留「全盘搜索…」", en: "🐛 Fixed Search Island Stuck — Closing the search page cancels the in-flight scan; the island no longer sticks at \"searching\"" },
      { zh: "🐛 修复 剪贴板热键冲突 Hotkey Conflict —— 浮窗默认热键让出 Ctrl+Shift+V（纵向窗格分裂），改用 Ctrl+Alt+V，两者互不吞键", en: "🐛 Fixed Hotkey Conflict — The clipboard window's default hotkey moves off Ctrl+Shift+V (vertical split) to Ctrl+Alt+V; both now fire" },
      { zh: "🐛 修复 重 IO 界面冻结 UI Freezes —— 大文件哈希、校验核对、清单导出移入后台线程，操作期间界面保持流畅", en: "🐛 Fixed UI Freezes — Bulk hashing, checksum verification and listing export run on background threads; the UI stays smooth" },
      { zh: "🐛 修复 日历修复 Calendar Fixes —— 月首尾灰格按真实相邻月日期渲染（农历 / 假日 / 条目不再错乱）；保存失败如实提示；窄窗口页头不再竖排挤行", en: "🐛 Fixed Calendar Fixes — Gray cells now carry true adjacent-month dates (lunar/holiday/entries aligned); failed saves surface honestly; the header no longer wraps vertically in narrow windows" },
      { zh: "🐛 修复 导航与刷新正确性 Navigation & Refresh —— 「返回上一级」以标签显示路径为基点，会话恢复后稳定可达；文件夹删除后外部同名重建不再显示陈旧快照，手动刷新一律强制重扫", en: "🐛 Fixed Navigation & Refresh — Up navigation keys off the tab's displayed folder and survives session restore; folders recreated outside the app no longer show stale snapshots, and manual refresh always rescans" },
      { zh: "🐛 修复 删除权限归因清晰 Delete Permission Clarity —— 删除失败定位到具体被拒子项并给出管理员权限提示，解除占用弹窗覆盖主路径", en: "🐛 Fixed Delete Permission Clarity — Failed deletions pinpoint the blocked child with an admin-rights hint; the file-in-use dialog now covers the main path" },
      { zh: "🐛 修复 自定义壁纸路径完整展示 Wallpaper Path Visible —— 设置中的壁纸路径自动换行完整展示，不再省略号截断", en: "🐛 Fixed Wallpaper Path Visible — The wallpaper path in Settings wraps to show in full rather than truncating" },
      { zh: "🐛 修复 全面质量审查 Quality Audit —— 系统性审查全库另修复十余处：水印日期跨日、长路径预览失败、emoji 高亮错位、网络路径导航报错、1024.0 KB 体积显示、深目录分析静默为空等", en: "🐛 Fixed Quality Audit — A full audit fixed a dozen more issues: off-by-a-day watermark dates, long-path preview failures, emoji highlight misalignment, UNC navigation errors, 1024.0 KB size display, and silently empty deep scans" },
    ],
  },
  {
    version: "v0.2.0",
    date: "2026-11-14",
    summary: { zh: "本版首秀工作日历：条目搜索与分类、定期任务、XLSX 范围导出与年视图热力图；数据自动备份同步落地。", en: "The work calendar debuts with entry search and categories, recurring tasks, XLSX range exports and a year heatmap, plus automatic data backup." },
    notes: [
      { zh: "✨ 新增 工作日历 Work Calendar —— 月视图工作日志全新功能域：班休角标、农历节气、当日条目三态记录（待办/执行中/已完成），月块长图式连续滚动跨月浏览，点年月直达任意年月", en: "✨ Added Work Calendar — A brand-new month-view work journal: holiday/workday badges, lunar dates and solar terms, three-state daily entries (to-do/in-progress/done), continuous scrolling across months, with a year-month picker for instant jumps" },
      { zh: "✨ 新增 条目搜索与任务分类 Entry Search & Categories —— 子串与拼音首字母全量搜索命中跳月；自定义分类六色标注，下拉即席创建，格子竖条支持按状态/分类着色切换", en: "✨ Added Entry Search & Categories — Full-text search over entries with pinyin-initial matching that jumps to the hit day; custom six-color categories created inline from the dropdown, with per-status or per-category bar coloring" },
      { zh: "✨ 新增 定期任务 Recurring Tasks —— 每周/每工作日/每月/每年四种档位模板生成式，命中法定休日自动顺延，实例独立可改可删", en: "✨ Added Recurring Tasks — Template-based recurring tasks in four modes (weekly/workdays/monthly/yearly) that skip statutory holidays automatically; each generated instance stays independently editable" },
      { zh: "✨ 新增 三档范围导出与 XLSX Range Export & XLSX —— 按月度/年度/自定义日期区间导出 Markdown（任务清单语法）或 Excel（统计+明细两表）", en: "✨ Added XLSX Range Export & XLSX — Export entries as Markdown (task-list syntax) or Excel (summary + detail sheets) by month, year, or a custom date range" },
      { zh: "✨ 新增 年视图热力图 Year Heatmap —— 全年记录密度五档着色，悬停看条数，点击跳月", en: "✨ Added Year Heatmap — A GitHub-style year heatmap with five density levels, hover counts, and click-to-jump" },
      { zh: "⚡ 改进 连续滚动与双层吸顶 Continuous Scroll —— 月份长图式连续滚动，月标题与星期行双层吸顶，焦点月标签与星期对位始终跟随", en: "⚡ Improved Continuous Scroll — Months flow as one continuous page with the month title and weekday row pinned on top; the header label follows the focused month as you scroll" },
      { zh: "⚡ 改进 今天一键回位 Today Button —— 滚到本月顶部，今天格子 accent 描边高亮；点底部格子不再自动跳顶", en: "⚡ Improved Today Button — The Today button lands on the month top with the today cell highlighted by an accent outline; clicking cells near the bottom no longer yanks the view" },
      { zh: "⚡ 改进 条目快捷操作 Quick Entry Ops —— 双击格子新增、悬停 ＋ 与勾完成、右键迁移菜单、Ctrl-C/V 跨日复制粘贴、Delete 删除选中条目", en: "⚡ Improved Quick Entry Ops — Double-click to add, hover plus/check for quick ops, right-click move menu, Ctrl-C/V to copy entries across days, Delete to remove the selected entry" },
      { zh: "⚡ 改进 顶栏图标三分组 Toolbar Groups —— 顶栏左侧九钮按 弹层/视图捕获/会话工具 三组分簇", en: "⚡ Improved Toolbar Groups — The nine toolbar buttons are grouped into three clusters of three (popovers / view & capture / session tools)" },
      { zh: "⚡ 改进 数据自动备份 Auto Backup —— 工作日志每次内容变化自动轮换保留最近 3 份 .bak 备份", en: "⚡ Improved Auto Backup — The work journal keeps the three most recent .bak backups, rotated on every content change" },
      { zh: "🐛 修复 今天按钮无响应 Today Button Dead —— 选中日未变化时点击今天不再无响应，稳定落位本月顶部", en: "🐛 Fixed Today Button Dead — Clicking Today now always re-lands on the current month top, even when today is already selected" },
      { zh: "🐛 修复 底部格子点击跳顶 Bottom Cell Yank —— 点击视口底部的格子不再自动跳到月块顶部，视图保持原位", en: "🐛 Fixed Bottom Cell Yank — Clicking a cell near the bottom of the viewport no longer scrolls the view to the month top" },
    ],
  },
  {
    version: "v0.1.9",
    date: "2026-11-12",
    summary: { zh: "本版实现英文界面全量覆盖与右键菜单玻璃拟态，截图 OCR 转可用，更新完成后自动重启应用。", en: "The full English UI ships with a frosted-glass context menu, screenshot OCR becomes usable, and the app relaunches itself after updates." },
    notes: [
      { zh: "✨ 新增 右键菜单玻璃拟态 Glass Context Menu —— 右键菜单换装 Win11 亚克力玻璃质感：毛玻璃模糊、内高光描边与悬停强调色指示条，无毛玻璃能力的旧环境自动回退实底卡片", en: "✨ Added Glass Context Menu — The context menu gets a Windows-11-style acrylic look — frosted blur, inner highlight and a hover accent bar — falling back to solid cards where backdrop blur isn't available" },
      { zh: "✨ 新增 英文界面全量覆盖 Full English UI —— 英文界面补齐约 600 处漏翻：文件类型列、设置说明、全部工具对话框、布局预设与快捷键清单不再夹中文", en: "✨ Added Full English UI — The English UI is now complete across every surface — file type column, settings descriptions, all tool dialogs, layout presets and shortcut lists (~600 strings)" },
      { zh: "✨ 新增 截图文字识别可用 Screenshot OCR —— 系统级 OCR 链路修复跑通，截图可直接识别并复制图内文字，未装语言包的机器会自动提示", en: "✨ Added Screenshot OCR — Screenshot OCR now works end to end via the Windows engine — extract and copy text straight from a capture, with a clear notice when no language pack is installed" },
      { zh: "✨ 新增 「新建」菜单扩容 New File Formats —— 新建子菜单新增 CSV 表格、RTF 富文本与 Python 脚本，Office 文档继续由最小合法模板落盘", en: "✨ Added New File Formats — The New menu adds CSV spreadsheet, RTF rich text and Python script entries; Office files keep their valid minimal templates" },
      { zh: "✨ 新增 功能库入库与出厂默认布局 Function Library Defaults —— 功能库成为可拖拽配置的普通功能进入默认菜单，出厂工具栏布局同步收编验证过的现用方案", en: "✨ Added Function Library Defaults — The function library is now a draggable built-in in the default menu, and the factory toolbar mirrors the proven in-use layout" },
      { zh: "✨ 新增 更新自动重启与完成感知 Auto-Relaunch —— 一键更新装完自动拉起新版且绝不重复开窗，灵动岛提示「已更新到新版本，配置全部保留」", en: "✨ Added Auto-Relaunch — After an in-app update the app relaunches itself (never a second instance), and the island bubble confirms the new version with settings preserved" },
      { zh: "⚡ 改进 剪贴板浮窗紧凑重构 Compact Clipboard Cards —— 条目卡紧凑双行化，缩略图按源尺寸锐利显示、只缩不放，宽图不再被裁切挤压", en: "⚡ Improved Compact Clipboard Cards — Clipboard cards adopt a tighter two-line layout; thumbnails render sharp at native size — scaled down only, never cropped or squeezed" },
      { zh: "⚡ 改进 剪贴板浮窗搜索折叠 Collapsible Search —— 呼出默认只显示一枚搜索图标，列表快捷键即刻全效，键入任意字符即展开搜索框", en: "⚡ Improved Collapsible Search — The popup opens with search collapsed to a single icon so list shortcuts work instantly; typing expands the search box" },
      { zh: "⚡ 改进 导航树恒展开 Nav Tree Always Open —— 「此电脑」根节点不再折叠、盘符恒可见，整树更省左侧空间", en: "⚡ Improved Nav Tree Always Open — \"This PC\" no longer collapses in the navigation tree — drives stay visible and the tree takes less space" },
      { zh: "⚡ 改进 拖放徽标居中 Centered Drop Badge —— 「释放以放入」徽标移至窗格正中，拖放落点更醒目", en: "⚡ Improved Centered Drop Badge — The \"drop to stage\" badge now sits centered in the pane, making the drop target obvious" },
      { zh: "⚡ 改进 开源文档体系整理 Docs Overhaul —— 贡献者文档重构为分域结构，新增文档总索引与依赖合规清单", en: "⚡ Improved Docs Overhaul — Contributor docs are reorganized by domain, adding a docs index and a dependency compliance list" },
      { zh: "🐛 修复 玻璃菜单子菜单裁切 Glass Submenu Clipping —— 子菜单飞出层不再被菜单滚动区裁剪，浅色描边、分割线与强调色指示条垂直居中一并校准", en: "🐛 Fixed Glass Submenu Clipping — Glass-menu submenus no longer get clipped by the menu's scroll area; light-theme ring, dividers and the accent bar are aligned" },
      { zh: "🐛 修复 剪贴板缩略图变形发糊 Thumbnail Sharpness —— 缩略图改等比缩放不裁切，高清源不再放大发虚", en: "🐛 Fixed Thumbnail Sharpness — Clipboard thumbnails keep their aspect ratio, without cropping or upscale blur" },
      { zh: "🐛 修复 剪贴板快捷键与搜索冲突 Hotkey Conflict —— 1-9 取条、空格勾选、WASD 移动等列表快捷键不再被搜索框吞掉", en: "🐛 Fixed Hotkey Conflict — List shortcuts (1–9, Space, WASD) no longer get swallowed by the search box" },
      { zh: "🐛 修复 剪贴板与截图连用闪退 Focus Crash —— 修复浮窗收窗时焦点归还误抢自家截图覆盖窗导致的偶发闪退", en: "🐛 Fixed Focus Crash — Fixed a sporadic crash when screenshotting after using the clipboard — focus return no longer steals from our own overlay window" },
      { zh: "🐛 修复 全局悬停提示文案校对 Tooltip Copy Pass —— 全量 193 处悬停提示逐条校对口径与措辞，快捷键统一键帽展示，导航树标题对齐等界面细节一并修正", en: "🐛 Fixed Tooltip Copy Pass — All 193 tooltips were proofread for consistent wording, shortcuts render as key caps, and pixel-level nits like nav-tree title alignment are fixed" },
    ],
  },
  {
    version: "v0.1.8",
    date: "2026-11-11",
    summary: { zh: "本版新增功能库快速命令面板与可折叠暂存区，窗格标签与剪贴板浮窗更紧凑。", en: "Adds a quick command palette for the function library and a collapsible staging area, with tighter pane tabs and a slimmer clipboard flyout." },
    notes: [
      { zh: "✨ 新增 功能库快速命令面板 —— 右键菜单新增「功能库…」，全部内置功能即搜即执行，右键选中的文件/文件夹与所在窗格自动作为功能运行的上下文", en: "✨ Added Function library palette — search & run any built-in function from the context menu; the selected files/folders and pane are passed in as context" },
      { zh: "✨ 新增 折叠边栏的暂存区 —— 折叠后收为带计数的迷你按钮，拖文件到按钮上即可暂存，点击弹出条目面板，拖出/移出/清空一应俱全", en: "✨ Added Collapsed-sidebar staging — the shelf becomes a count badge: drop files on it to stage, click for a flyout with drag-out/remove/clear" },
      { zh: "⚡ 改进 窗格标签页图标 —— 目录、盘符、此电脑各有专属图标，开启真实图标设置时跟随真实图标", en: "⚡ Improved Pane tab icons — folders, drives and This PC get dedicated icons, following real icons when enabled" },
      { zh: "⚡ 改进 布局方案行更省空间 —— 重命名/删除按钮悬停该行才显示，方案名可用宽度全额归还", en: "⚡ Improved Roomier scheme rows — rename/delete buttons appear on hover only, scheme names get full width" },
      { zh: "⚡ 改进 剪贴板浮窗更紧凑 —— 右上角窗口按钮连排成组，快捷键清单放不下时最多折两行", en: "⚡ Improved Tighter clipboard widget — grouped window buttons; key hints wrap to two lines" },
      { zh: "🐛 修复 剪贴板条数去重 —— 顶栏「共 N 条」与底栏重复，现只在底栏展示一处", en: "🐛 Fixed Deduped clip count — the header count is gone; the footer is the single place showing it" },
      { zh: "🐛 修复 折叠暂存区面板修复 —— 空暂存不再弹出空面板，面板不再被窗口底缘裁切", en: "🐛 Fixed Staging flyout fix — no empty flyout, and no more clipping at the window edge" },
    ],
  },
  {
    version: "v0.1.7",
    date: "2026-11-11",
    summary: { zh: "安装包升级改覆盖安装：升级不再要求先卸载，任务栏固定图标与配置全保留。", en: "Upgrading switches to overwrite-first installs — no uninstalling first, with taskbar pins and all config preserved." },
    notes: [
      { zh: "✨ 新增 安装包升级改覆盖安装 —— 升级安装不再要求先卸载，任务栏固定图标与配置全保留", en: "✨ Added Overwrite-First Upgrade — upgrading no longer requires uninstalling; taskbar pins and all config are preserved" },
    ],
  },
  {
    version: "v0.1.5",
    date: "2026-11-09",
    summary: { zh: "早期版本：压缩三档与 AES-256 密码、RAR/XZ/BZ2 解压（内嵌 7-Zip）、批量重命名规则链大改版、PDF/图片参数界面优化批。", en: "Early releases — three-tier compression with AES-256, RAR/XZ/BZ2 extraction (bundled 7-Zip), a batch-rename rule-chain overhaul and a PDF/image dialog polish batch." },
    notes: [
      { zh: "早期版本 —— 压缩三档与 AES-256 密码、RAR/XZ/BZ2 解压（内嵌 7-Zip）、批量重命名语句卡规则链大改版、PDF/图片参数界面优化批（发行说明未留存，摘要取自版本 bump 记录）", en: "Early releases — three-tier compression with AES-256, RAR/XZ/BZ2 extraction (bundled 7-Zip), a batch-rename rule-chain overhaul and a PDF/image dialog polish batch (notes not retained; summarized from bump records)" },
    ],
  },
];

/** 条目内致谢标注（中文（感谢@名字）/ 英文 (Thanks @名字)）：splitNoteCredit
 *  拆分后由渲染端以主题色单独标记。
 *  ⚠ 本文件由模板字符串发射：正则内的 ASCII 括号必须双写反斜杠（\( / \)），
 *  否则模板转义吃掉反斜杠，发射出的正则退化为裸分组（实测踩过） */
export const NOTE_CREDIT_RE =
  /（感谢@([^）]+)）|\(Thanks @([^)]+)\)/g;

/** 把一条 notes 文本按致谢标注拆分为段（credit=true 的段以主题色渲染） */
export function splitNoteCredit(
  note: string,
): { text: string; credit: boolean }[] {
  const parts: { text: string; credit: boolean }[] = [];
  let last = 0;
  NOTE_CREDIT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NOTE_CREDIT_RE.exec(note))) {
    if (m.index > last) parts.push({ text: note.slice(last, m.index), credit: false });
    parts.push({ text: m[0], credit: true });
    last = m.index + m[0].length;
  }
  if (last < note.length) parts.push({ text: note.slice(last), credit: false });
  return parts.length ? parts : [{ text: note, credit: false }];
}

/** 条目拆解为标题行与描述行（2026-12-07 用户需求：标题/描述换行分开、
 *  描述小一号浅色）。zh 分隔 = 「——」，en 分隔 = 「— 」；无分隔符整条
 *  作为标题（描述为空串不渲染） */
export function splitNoteHeadDesc(note: string): { head: string; desc: string } {
  const zh = note.indexOf("——");
  if (zh >= 0) return { head: note.slice(0, zh).trimEnd(), desc: note.slice(zh + 2).trim() };
  const en = note.indexOf("— ");
  if (en >= 0) return { head: note.slice(0, en).trimEnd(), desc: note.slice(en + 1).trim() };
  return { head: note, desc: "" };
}
