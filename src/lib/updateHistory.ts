// ⚠ 生成文件（tools/gen-update-history.mjs 扫描 dist-release/*/release-notes.md
// 重建）——勿手改；发布新版本后重跑生成器并在发布提交中一并入库。
// 设置 → 更新历史 的数据源：版本号 / 发布日期 / 更新内容（update.json notes
// 口径 = 「分类前缀 + 双语短标题 —— 中文描述」，英文行不收录）。

export interface UpdateHistoryEntry {
  /** 标签形如 v0.5.0（与发行 tag 一致） */
  version: string;
  /** 发布日期 YYYY-MM-DD（取 latest.json pub_date，早期版本取 git tag 日期） */
  date: string;
  notes: string[];
}

/** 全部已发布版本，新版本在前 */
export const UPDATE_HISTORY: UpdateHistoryEntry[] = [
  {
    version: "v0.5.0",
    date: "2026-12-05",
    notes: [
      "✨ 新增 工具使用统计 Usage Stats —— 全新使用统计整页：成果量指标卡、最常用功能 Top 排行、近 30 天趋势、分组占比环形图与 GitHub 风格全年热力图，支持切换统计时间范围",
      "✨ 新增 统计实时刷新 Live Stats —— 统计页开着时，在任何应用里复制或使用工具，数字与图表即时更新",
      "⚡ 改进 搜索结果真定位 True Reveal —— 全盘搜索「打开所在文件夹」升级：导航到目标目录后自动选中该条目并滚动到可见",
      "🐛 修复 剪贴板浮窗占满整屏 Clip Window Oversize —— 浮窗呼出前按目标屏工作区自动钳制尺寸，「一呼出就占满整屏」根治，拖拽调过的自定义尺寸不再被重置",
      "🐛 修复 文件夹重命名整名选中 Folder Rename Selection —— 行内重命名文件夹时整名选中，「编制6.0」这类名字里的点不再被误当扩展名分隔点",
      "🐛 修复 长右键菜单飞出窗顶 Long Menu Overflow —— 超高右键菜单改为限高滚动，头部条目不再整段飞出窗顶看不到",
    ],
  },
  {
    version: "v0.4.1",
    date: "2026-11-28",
    notes: [
      "⚡ 改进 开关状态更醒目 Clearer Switch Off-State —— 开关关闭态改实底深灰轨道并带悬停反馈，浅深主题与实底/毛玻璃下都清晰可辨",
      "⚡ 改进 索引守护更可靠 Daemon Reliability —— 索引守护笔记本电池下不再被终止，也不再被计划任务 72 小时强制结束",
      "⚡ 改进 全盘搜索热键单一入口 Unified Search Hotkey —— 系统级热键（默认 Ctrl+Alt+F，可录制）成为唯一快捷键，设置清单与顶栏键帽跟随实际键位",
      "⚡ 改进 收藏夹图标焕新 Favorites Icon —— 顶栏收藏夹换为带书签的文件夹图标，语义更贴切",
      "🐛 修复 全盘搜索索引卡死 Frozen Index —— NTFS 日志位点失效不再引发无限重载（索引冻结、内存 CPU 异常升高），改为自动重建恢复实时同步",
      "🐛 修复 索引模式开关复活 Daemon Resurrect —— 关闭索引模式后，守护不再于每次开机被计划任务静默拉起",
      "🐛 修复 更多系统选项菜单不显示 Missing Menu —— 修复 v0.4.0 右键菜单提速引入的回归，二级系统菜单恢复显示",
      "🐛 修复 更多系统选项菜单位置漂移 Menu Position —— 二级系统菜单重新锚定右键位置，不再弹出在无关位置",
      "🐛 修复 搜索面板磨玻璃穿透 Frost Bleed-through —— 窗格搜索浮层加入二级弹层强霜家族，毛玻璃下不再背景透字",
      "🐛 修复 快捷键显示不一致 Hotkey Mismatch —— 设置快捷键清单、录制器与顶栏键帽三处统一显示实际键位",
      "🐛 修复 设置搜索词残留 Stale Settings Query —— 设置页搜索词每次打开时自动重置，不再停留在上次命中清单",
    ],
  },
  {
    version: "v0.4.0",
    date: "2026-11-26",
    notes: [
      "✨ 新增 表格预览全面增强 Spreadsheet Power Tools —— 超宽表列虚拟化流畅滚动、冻结首列（底栏可开关）、搜索命中横向跟随、合并区滚动不再消失、截断角标、表头行数手动纠正、列宽手拖",
      "✨ 新增 单元格选中与详情 Cell Selection & Detail —— 点击选中显示 A1 坐标，方向键移动，双击或回车浮层查看全文，Ctrl+C 一键复制",
      "✨ 新增 回收站管理 Recycle Bin Manager —— 导航树回收站页支持还原/永久删除/清空，真实元数据解析，长列表流畅滚动；真实图标模式下空/满图标随系统自动翻面",
      "✨ 新增 缩略图视图 Thumbnail View —— F3 在图标/缩略图/列表三档间循环，图片视频等直接出图",
      "✨ 新增 全局搜索热键 Global Search Hotkey —— Ctrl+Alt+F 唤起主窗直达搜索框，设置中可录制自定义",
      "✨ 新增 窗口几何记忆 Window Geometry Memory —— 重启还原退出前的窗口尺寸/位置/最大化状态，更换显示器自动回落安全默认",
      "✨ 新增 PDF 页码跳转 PDF Page Jump —— 预览底栏输入页码回车即达，嵌入底栏不再悬浮遮挡内容",
      "✨ 新增 删除可撤销 Undo Delete —— 删除成功回执附「撤销」按钮，一键还原误删文件",
      "✨ 新增 重命名 Tab 跳转 Rename Navigation —— F2 行内重命名后 Tab/Shift+Tab 提交并跳到下/上一个文件，与资源管理器同惯例",
      "✨ 新增 任务剩余时间与拖拽角标 Job ETA & Drag Badges —— 任务列表估算显示「剩余约 X」；拖拽落点显示移动/复制徽标随 Ctrl 切换",
      "✨ 新增 快捷键全面升级 Shortcut Overhaul —— 所有带快捷键的按钮 tooltip 显示键帽；全面对齐资源管理器惯例（Ctrl+L 聚焦地址栏、Alt+↑ 上级、Alt+←/→ 后退前进）",
      "✨ 新增 强调色自定义 Accent Colors —— 七套预设色板一键换装，全界面强调色联动",
      "✨ 新增 设置搜索与欢迎引导 Settings Search & Welcome Tour —— 设置页搜索直达目标分类；首启亮点导览，配置页可重看",
      "✨ 新增 剪贴板来源筛选 Clipboard Source Filter —— 来源下拉精确筛选条目",
      "✨ 新增 网络位置 Network Locations —— 此电脑页显示网络盘与类型列",
      "⚡ 改进 表格列宽更聪明 Smarter Column Width —— 按 P90 分位收窄列宽，离局长文本不再撑宽整列；合并区感知估算，标题行/列不再虚肥挤占正文",
      "⚡ 改进 表格控件入底栏 Controls in Footer —— 行高单行/换行/宽松三档切换驻底栏零遮挡，选择跨会话记忆",
      "⚡ 改进 预览窗默认更大 Bigger Preview by Default —— 恒占窗口 92%×86%，视觉占比不随窗口缩水，拖拽记忆随主窗等比缩放",
      "⚡ 改进 右键菜单提速 Snappier Context Menu —— Shell 扩展常驻预载、枚举移出主线程，重型扩展不再卡界面；出厂默认菜单即含「更多系统选项」",
      "⚡ 改进 列宽上限放宽 Wider Columns —— 列宽上限 480→1200，长文件名完整展示",
      "⚡ 改进 边栏细节统一 Sidebar Polish —— 边栏三卡标题升正文字号与窗格标题一致；布局方案卡默认宽加至 168 标题不再折行",
      "🐛 修复 设置档防损坏自愈 Self-Healing Settings —— 设置写入原子化并自动备份，断电坏档自动从备份恢复；导入配置后热键/剪贴板设置立即生效",
      "🐛 修复 回收站列表恒空 Empty Recycle Bin —— 回收站元数据 $I 文件按真实格式解析，列表不再为空、还原可靠",
      "🐛 修复 会计负号错位 Accounting Sign Order —— 表格预览「71,275-」尾负号恢复为正确的前缀负号",
      "🐛 修复 回收站图标闪动 Bin Icon Flicker —— 回收站图标轮询改为值变才刷新，不再周期性闪动与整表重渲染",
      "🐛 修复 缩略图被裁切 Thumbnail Clipping —— 网格行高选择器修复，缩略图视图行高真正生效",
      "🐛 修复 回收站列宽消失 Vanishing Column —— 旧档 ≤0 的脏列宽自动回落默认宽度",
    ],
  },
  {
    version: "v0.3.1",
    date: "2026-11-24",
    notes: [
      "✨ 新增 会话 GIF 录制 GIF Recording —— 截图框选后一键录制 GIF：三态浮条点「开始」才录，支持暂停/保存/取消与底部进度条，鼠标指针可选拍入",
      "✨ 新增 GIF 体积优化 Smart GIF Size —— 智能剔除重复帧 + 帧间差异编码，另有色数/有损/缩放三个压缩旋钮，导出提速并带进度与耗时预估，常见场景体积降 70%–90%",
      "✨ 新增 截图选区 OCR Text Recognition —— 框选区域即识文字，结果面板可编辑复制，等宽字体呈现并自动清理中文字间噪声空格",
      "✨ 新增 预览文件旋转 Preview Rotation —— PDF 与图片预览均可旋转方向，预览与对话框中的文本一键复制",
      "✨ 新增 表格预览增强 Spreadsheet Preview —— Excel 预览支持会计数字格式、自动裁掉四周空行列、滚动时冻结表头",
      "✨ 新增 剪贴板图文混合条目 Mixed Clipboard Entries —— Excel/WPS/Word 一次复制同时带图和文，合并为一条可搜索条目，粘贴时各应用各取所需",
      "✨ 新增 显示与外观快捷面板 Quick Appearance Panel —— 顶栏缩放/主题/语言/毛玻璃三钮合一，悬浮即可直接设置",
      "✨ 新增 索引模式优化 Index Mode Upgrades —— 全盘搜索页新增索引价值说明条；登录自启任务不再弹 UAC，守护功耗自适应，离线一键恢复",
      "⚡ 改进 分段控件槽式重做 Segmented Control Redesign —— 全部分段改一体凹槽 + 选中 accent 胶囊，切换时胶囊左右平移，磨玻璃与实底两模式统一",
      "⚡ 改进 开关滑杆化 Switch Slider Look —— 开关开启态改实心 accent 滑杆语言，切换/滑杆类组件全面无描边",
      "⚡ 改进 截图工具栏对称布局 Symmetric Shot Toolbar —— 上下两行 10+10 等宽对称，GIF/长截图浮条同语言图标化，tooltip 不再遮挡图标",
      "⚡ 改进 截图无感上屏 Flicker-Free Capture —— 伴生窗停靠/预热/就绪门控 + DWM Cloak 去罩即现，长截图与 GIF 启动更跟手",
      "⚡ 改进 剪贴板与预览细节 Clipboard & Preview Polish —— 分类过滤改图标胶囊，预览图片边界阴影加重更清晰",
      "⚡ 改进 工具图标颜色统一 Unified Tool Icons —— 导航栏等工具图标不再随窗格激活翻蓝，全表面一致",
      "🐛 修复 GIF 浮条居中与消失 Bar Centering & Vanish —— 解构错位、复用场尺寸竞态、窗体透明缺失三因全修，浮条稳定居中不再消失",
      "🐛 修复 截图启动黑屏闪烁 Capture Black Flash —— 预热首绘回执误去罩与落位竞态修复，蒙版与十字线同帧原子呈现",
      "🐛 修复 点击后焦点蓝环 Focus Rings —— 菜单项、开关等组件点击后不再残留蓝色描边",
      "🐛 修复 清空钮暗色文字 Danger Button Text —— 危险按钮恢复实心红底白字，不再渲染成红字幽灵钮",
      "🐛 修复 按钮逐字竖排 Button Text Wrapping —— 长描述挤压按钮时文字不再逐字竖排",
      "🐛 修复 下拉溢出与菜单双霜 Dropdown Overflow & Double Frost —— 宽下拉不再溢出设置浮窗，菜单体不再双重泛霜",
      "🐛 修复 毛玻璃重启复开 Glass Preset Idempotency —— 手动关闭的毛玻璃重启后不再被性能预设自动改回",
      "🐛 修复 顶栏细节修复 Titlebar Details —— 灵动岛居中于按钮群间空白、分隔线随玻璃渐变显色、右段合并一组、tooltip 不再永久消失",
    ],
  },
  {
    version: "v0.3.0",
    date: "2026-11-19",
    notes: [
      "✨ 新增 窗口毛玻璃 Frosted Window —— 整窗换极光渐变底，全部窗格实时霜玻璃模糊；模糊强度、霜面浓度、弹层模糊、弹层浓度四条滑条随喜好调校，低配置设备自动关闭",
      "✨ 新增 性能设置页 Performance Tab —— 依据远程会话、CPU、内存与核显自动判定低配置，高性能 / 低性能两档差异一目了然，点击即切换",
      "✨ 新增 文件夹真实体积 Real Folder Sizes —— 开关打开后文件夹行实时递归计算体积，后台进行不卡界面；关闭则大小列留空",
      "✨ 新增 开机自启 Launch at Startup —— 设置 → 配置新增开机自启开关，随配置导出迁移；另附「打开配置保存位置」一键直达",
      "✨ 新增 回执展笺 Receipt Sheet —— 超长回执悬停向下展开全文展笺，可复制详情、可固定不消失，顶栏搜索与缩放不再被遮挡",
      "✨ 新增 快速预览拖拽调尺寸 Resizable Quick Preview —— 预览窗右下角拖拽调整宽高，尺寸持久记忆，重开精确还原",
      "✨ 新增 布局方案记忆 Scheme Memory —— 侧栏选中的布局方案持久落盘，重启直接回到所选方案",
      "✨ 新增 功能库相关度排序 Relevance Ranking —— 功能库按当前所选对象动态排序，PDF、图片等专精工具自动排到前列",
      "⚡ 改进 深色玻璃文字提亮 Brighter Dark Text —— 深色毛玻璃下的正文与辅助文字提亮两档，轻霜面浓度下依旧清晰",
      "⚡ 改进 操作后零延迟刷新 Instant Refresh —— 复制 / 移动 / 重命名 / 撤销完成即刷新相关窗格，无需等待防抖窗口",
      "⚡ 改进 更新界面重设计 Update Screen Redesign —— 发行说明改时间线呈现，按钮按主次分区，层级更清晰",
      "⚡ 改进 界面细节打磨 UI Polish —— 文件列表选中底色收敛到列区自然宽度；性能页完整显示 CPU 型号、窄窗口自动折行无横向滚动",
      "🐛 修复 一键更新后不自动重开 Auto-Relaunch Dead —— 三因叠加修复，更新安装完成后稳定自动重启",
      "🐛 修复 多级撤销重做损坏 Undo Stack Corruption —— 重做不再清空剩余重做分支，撤销提示与移动落点回写同步修正",
      "🐛 修复 任务队列卡死 Job Queue Stall —— 任务异常毒化串行槽导致后续任务永久排队，现已自动恢复",
      "🐛 修复 新建与合并静默覆盖 Silent Overwrites —— 新建文件遇同名明确报错；Office 转 PDF、OOXML 清洁、CSV / 文本 / Excel 合并输出撞名自动 \"(2)\" 顺延，不再无提示覆盖",
      "🐛 修复 顶栏白条 Titlebar Streak —— 画布与顶缘盖板同源绘制逐像素一致，并以 CI 成对审计防复发",
      "🐛 修复 全盘搜索卡岛 Search Island Stuck —— 关闭搜索页即在途取消扫描，灵动岛不再永久停留「全盘搜索…」",
      "🐛 修复 剪贴板热键冲突 Hotkey Conflict —— 浮窗默认热键让出 Ctrl+Shift+V（纵向窗格分裂），改用 Ctrl+Alt+V，两者互不吞键",
      "🐛 修复 重 IO 界面冻结 UI Freezes —— 大文件哈希、校验核对、清单导出移入后台线程，操作期间界面保持流畅",
      "🐛 修复 日历修复 Calendar Fixes —— 月首尾灰格按真实相邻月日期渲染（农历 / 假日 / 条目不再错乱）；保存失败如实提示；窄窗口页头不再竖排挤行",
      "🐛 修复 导航与刷新正确性 Navigation & Refresh —— 「返回上一级」以标签显示路径为基点，会话恢复后稳定可达；文件夹删除后外部同名重建不再显示陈旧快照，手动刷新一律强制重扫",
      "🐛 修复 删除权限归因清晰 Delete Permission Clarity —— 删除失败定位到具体被拒子项并给出管理员权限提示，解除占用弹窗覆盖主路径",
      "🐛 修复 自定义壁纸路径完整展示 Wallpaper Path Visible —— 设置中的壁纸路径自动换行完整展示，不再省略号截断",
      "🐛 修复 全面质量审查 Quality Audit —— 系统性审查全库另修复十余处：水印日期跨日、长路径预览失败、emoji 高亮错位、网络路径导航报错、1024.0 KB 体积显示、深目录分析静默为空等",
    ],
  },
  {
    version: "v0.2.0",
    date: "2026-11-14",
    notes: [
      "✨ 新增 工作日历 Work Calendar —— 月视图工作日志全新功能域：班休角标、农历节气、当日条目三态记录（待办/执行中/已完成），月块长图式连续滚动跨月浏览，点年月直达任意年月",
      "✨ 新增 条目搜索与任务分类 Entry Search & Categories —— 子串与拼音首字母全量搜索命中跳月；自定义分类六色标注，下拉即席创建，格子竖条支持按状态/分类着色切换",
      "✨ 新增 定期任务 Recurring Tasks —— 每周/每工作日/每月/每年四种档位模板生成式，命中法定休日自动顺延，实例独立可改可删",
      "✨ 新增 三档范围导出与 XLSX Range Export & XLSX —— 按月度/年度/自定义日期区间导出 Markdown（任务清单语法）或 Excel（统计+明细两表）",
      "✨ 新增 年视图热力图 Year Heatmap —— 全年记录密度五档着色，悬停看条数，点击跳月",
      "⚡ 改进 连续滚动与双层吸顶 Continuous Scroll —— 月份长图式连续滚动，月标题与星期行双层吸顶，焦点月标签与星期对位始终跟随",
      "⚡ 改进 今天一键回位 Today Button —— 滚到本月顶部，今天格子 accent 描边高亮；点底部格子不再自动跳顶",
      "⚡ 改进 条目快捷操作 Quick Entry Ops —— 双击格子新增、悬停 ＋ 与勾完成、右键迁移菜单、Ctrl-C/V 跨日复制粘贴、Delete 删除选中条目",
      "⚡ 改进 顶栏图标三分组 Toolbar Groups —— 顶栏左侧九钮按 弹层/视图捕获/会话工具 三组分簇",
      "⚡ 改进 数据自动备份 Auto Backup —— 工作日志每次内容变化自动轮换保留最近 3 份 .bak 备份",
      "🐛 修复 今天按钮无响应 Today Button Dead —— 选中日未变化时点击今天不再无响应，稳定落位本月顶部",
      "🐛 修复 底部格子点击跳顶 Bottom Cell Yank —— 点击视口底部的格子不再自动跳到月块顶部，视图保持原位",
    ],
  },
  {
    version: "v0.1.9",
    date: "2026-11-12",
    notes: [
      "✨ 新增 右键菜单玻璃拟态 Glass Context Menu —— 右键菜单换装 Win11 亚克力玻璃质感：毛玻璃模糊、内高光描边与悬停强调色指示条，无毛玻璃能力的旧环境自动回退实底卡片",
      "✨ 新增 英文界面全量覆盖 Full English UI —— 英文界面补齐约 600 处漏翻：文件类型列、设置说明、全部工具对话框、布局预设与快捷键清单不再夹中文",
      "✨ 新增 截图文字识别可用 Screenshot OCR —— 系统级 OCR 链路修复跑通，截图可直接识别并复制图内文字，未装语言包的机器会自动提示",
      "✨ 新增 「新建」菜单扩容 New File Formats —— 新建子菜单新增 CSV 表格、RTF 富文本与 Python 脚本，Office 文档继续由最小合法模板落盘",
      "✨ 新增 功能库入库与出厂默认布局 Function Library Defaults —— 功能库成为可拖拽配置的普通功能进入默认菜单，出厂工具栏布局同步收编验证过的现用方案",
      "✨ 新增 更新自动重启与完成感知 Auto-Relaunch —— 一键更新装完自动拉起新版且绝不重复开窗，灵动岛提示「已更新到新版本，配置全部保留」",
      "⚡ 改进 剪贴板浮窗紧凑重构 Compact Clipboard Cards —— 条目卡紧凑双行化，缩略图按源尺寸锐利显示、只缩不放，宽图不再被裁切挤压",
      "⚡ 改进 剪贴板浮窗搜索折叠 Collapsible Search —— 呼出默认只显示一枚搜索图标，列表快捷键即刻全效，键入任意字符即展开搜索框",
      "⚡ 改进 导航树恒展开 Nav Tree Always Open —— 「此电脑」根节点不再折叠、盘符恒可见，整树更省左侧空间",
      "⚡ 改进 拖放徽标居中 Centered Drop Badge —— 「释放以放入」徽标移至窗格正中，拖放落点更醒目",
      "⚡ 改进 开源文档体系整理 Docs Overhaul —— 贡献者文档重构为分域结构，新增文档总索引与依赖合规清单",
      "🐛 修复 玻璃菜单子菜单裁切 Glass Submenu Clipping —— 子菜单飞出层不再被菜单滚动区裁剪，浅色描边、分割线与强调色指示条垂直居中一并校准",
      "🐛 修复 剪贴板缩略图变形发糊 Thumbnail Sharpness —— 缩略图改等比缩放不裁切，高清源不再放大发虚",
      "🐛 修复 剪贴板快捷键与搜索冲突 Hotkey Conflict —— 1-9 取条、空格勾选、WASD 移动等列表快捷键不再被搜索框吞掉",
      "🐛 修复 剪贴板与截图连用闪退 Focus Crash —— 修复浮窗收窗时焦点归还误抢自家截图覆盖窗导致的偶发闪退",
      "🐛 修复 全局悬停提示文案校对 Tooltip Copy Pass —— 全量 193 处悬停提示逐条校对口径与措辞，快捷键统一键帽展示，导航树标题对齐等界面细节一并修正",
    ],
  },
  {
    version: "v0.1.8",
    date: "2026-11-11",
    notes: [
      "✨ 新增 功能库快速命令面板 —— 右键菜单新增「功能库…」，全部内置功能即搜即执行，右键选中的文件/文件夹与所在窗格自动作为功能运行的上下文",
      "✨ 新增 折叠边栏的暂存区 —— 折叠后收为带计数的迷你按钮，拖文件到按钮上即可暂存，点击弹出条目面板，拖出/移出/清空一应俱全",
      "⚡ 改进 窗格标签页图标 —— 目录、盘符、此电脑各有专属图标，开启真实图标设置时跟随真实图标",
      "⚡ 改进 布局方案行更省空间 —— 重命名/删除按钮悬停该行才显示，方案名可用宽度全额归还",
      "⚡ 改进 剪贴板浮窗更紧凑 —— 右上角窗口按钮连排成组，快捷键清单放不下时最多折两行",
      "🐛 修复 剪贴板条数去重 —— 顶栏「共 N 条」与底栏重复，现只在底栏展示一处",
      "🐛 修复 折叠暂存区面板修复 —— 空暂存不再弹出空面板，面板不再被窗口底缘裁切",
    ],
  },
  {
    version: "v0.1.7",
    date: "2026-11-11",
    notes: [
      "✨ 新增 安装包升级改覆盖安装 —— 升级安装不再要求先卸载，任务栏固定图标与配置全保留",
    ],
  },
  {
    version: "v0.1.5",
    date: "2026-11-09",
    notes: [
      "早期版本 —— 压缩三档与 AES-256 密码、RAR/XZ/BZ2 解压（内嵌 7-Zip）、批量重命名语句卡规则链大改版、PDF/图片参数界面优化批（发行说明未留存，摘要取自版本 bump 记录）",
    ],
  },
];

/** 条目内致谢标注（（感谢@名字））：splitNoteCredit 拆分后由渲染端以主题色单独标记 */
export const NOTE_CREDIT_RE = /（感谢@([^）]+)）/g;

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
