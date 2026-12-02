# X-Dir 宣传引导 · 产品亮点与视频分镜脚本

> 本文是对外宣传的单一母本：既是图文版产品亮点页，也是宣传视频的分镜脚本——
> 每个「镜头」给出卖点文案、实机截图、录屏操作路径、旁白建议与时长，可直接
> 按镜录制或喂给视频生成流程。截图全部为 **界面缩放 150% 的实机采集**
> （`docs/promo/shots/`），演示数据为手册同款虚构目录（`xdir-demo` 树），不含真实文件。
>
> 配套教程：完整图文讲解见 [docs/manual/](docs/manual/README.md)，每个镜头文末都附对应章节。

---

## 一、30 秒认识 X-Dir（开场定调）

**一句话定位**：Windows 优先的轻量级多窗格文件管理器——单窗口里开任意多个窗格，
tmux 式自由分割，再装上 79 项右键即达的内置工具箱。

| 核心数字 | 说明 |
|---|---|
| **不限数量窗格** | 任何窗格可横向/纵向递归分裂，16 种预设网格一键切换 |
| **79 项内置功能** | PDF 12 项 · 图片 5 项 · 办公表格 14 项 · 磁盘 5 项 · 校验分割等 6 项 + 右键基础操作 |
| **约 0.3 s 全盘秒搜** | NTFS 名称索引 458 万条目中文子串全量查询（无索引自动回落遍历扫描） |
| **~300 ms 热键到定格** | 截图：DXGI 捕获 4K 仅 60–100 ms，复制点击 → 剪贴板就绪 ~50 ms |
| **< 350 MB 整机内存** | 按 4GB 内存电脑设计；虚拟滚动 + LRU 缓存 + Rust 端分页下发 |
| **绿色便携** | 不写注册表、免安装、配置随程序目录走；Windows 10/11 即解即用 |

**三句话卖点**（字幕/口播均可直接用）：

1. 「文件夹开四个、开十个都不卡——一个窗口就是一整个工作台。」
2. 「找文件像打字一样快：输拼音首字母，全盘结果秒出，选中按空格立刻预览。」
3. 「PDF 合并加水印、Excel 合并、批量重命名、重复文件清理——右键就有的 79 件工具，全部旁写输出绝不碰原件。」

---

## 二、开场镜头

### 镜头 0 · 主界面：一个窗口，四个工作台

![主界面 2×2 四窗格](docs/promo/shots/main.png)

- **字幕**：`X-Dir —— 把文件管理器装进一个窗口`
- **画面**：出厂 2×2 布局，四个窗格各自浏览演示目录的不同子目录；顶栏灵动岛回显
  「已选 1 项」，边栏是布局方案卡与暂存区。
- **录屏路径**：启动应用 → 鼠标掠过四个窗格 → 单击第一窗格任意文件行。
- **旁白**：这就是 X-Dir。每个窗格都有独立的标签页、地址栏、视图和排序——
  左边看合同，右边看报表，互不打架。
- **时长**：5 s
- **延伸教程**：[02 界面总览](docs/manual/basics/02-interface.md)

---

## 三、五大效率镜头

### 镜头 1 · 任意分割 + 一键布局方案

![布局方案 1+2 三窗格](docs/promo/shots/layout.png)

- **字幕**：`任意分裂 · 16 种预设网格 · 布局方案一键恢复`
- **画面**：1+2 三窗格「演示方案」整体恢复——左列 PDF 报告，右侧上下分别是
  图片素材与报表；边栏「布局方案」卡上带布局缩略图。
- **录屏路径**：边栏点「默认方案」（2×2）→ 点任意窗格的分裂钮演示一次分割 →
  点「演示方案」卡，三窗格连路径一起瞬间复原。
- **旁白**：摆好的窗格组合存成方案，下次一键原样恢复——列宽、路径都记得住。
  复制移动还有专属通道：`Ctrl+Shift+C/X` 直达目标窗格。
- **时长**：8 s
- **延伸教程**：[03 窗格与布局](docs/manual/basics/03-panes-layout.md) · [06 边栏与暂存区](docs/manual/basics/06-sidebar.md)

### 镜头 2 · 全盘秒搜：输拼音首字母，结果立刻出来

![全盘搜索：路径圈定 + 结果 + 右栏预览](docs/promo/shots/gsearch.png)

![拼音首字母检索，命中汉字高亮](docs/promo/shots/gsearch-pinyin.png)

- **字幕**：`Everything 式秒搜 · 拼音首字母/全拼 · ext: size: dm: 查询语法`
- **画面**：全盘搜索页输入路径词圈定范围，状态栏实时回显「已扫描 400 万+ 项 ·
  秒级」；换拼音首字母 `bg`，审计报告/评价报告/演示表格一齐命中，汉字高亮，
  选中行右栏即刻内嵌预览。
- **录屏路径**：顶栏搜索钮（`Ctrl+Alt+F`）→ 输入 `E:\xdir-demo` 看结果流式涌出 →
  改输 `bg` 看拼音命中 → 单击结果行看右栏预览。
- **旁白**：名字检索带拼音：`bg` 就是「报告」，`xs` 就是「销售」。提权开启索引模式后，
  458 万条目 0.3 秒返回；不提权也自动回落多线程遍历，一样能用。
- **时长**：10 s
- **延伸教程**：[09 全盘搜索](docs/manual/basics/09-search.md)

### 镜头 3 · 按一下空格，什么文件都能看

![Space 快速预览 Excel 表格](docs/promo/shots/preview.png)

- **字幕**：`Space 预览：PDF · Office · 图片 · 表格 · 代码 · 压缩包 · 字体`
- **画面**：报表目录选中 `演示表格.xlsx` 按空格——表格网格原地展开（费用汇总/
  各部门季度数据），不必打开 Excel。
- **录屏路径**：↑/↓ 在文件队列上移动，逐个按空格：xlsx 出表格 → png 出大图 →
  pdf 出文档 → zip 出清单；`Esc` 收起。
- **旁白**：四十多种格式，空格即看：Word/Excel/PPT 纯 Rust 抽取文本，
  PDF 逐页虚拟渲染，压缩包直接看清单——预览不落临时文件。
- **时长**：8 s
- **延伸教程**：[10 快速预览](docs/manual/basics/10-preview.md)

### 镜头 4 · 右键菜单：79 项功能排兵布阵

![右键菜单（数据驱动、可定制）](docs/promo/shots/context-menu.png)

![定制页：启用菜单 + 功能库 79 项 + 窗格工具栏](docs/promo/shots/customize.png)

- **字幕**：`右键即达 · 条件可见性 · 拖拽编排`
- **画面**：右键 PDF 文件，菜单从基础操作到 12 项 PDF 工具整列展开；定制页里
  功能库按「文件/窗格/整理/PDF/图片/办公」分组计数，拖拽即编排菜单与窗格工具栏。
- **录屏路径**：右键 PDF 行看 PDF 工具组 → 右键表格文件看 Excel 工具组 →
  打开「定制」页把某工具拖进菜单顶层。
- **旁白**：菜单不是写死的：79 项功能进功能库，按「选中什么文件、选中几个」
  决定出现谁；想常用就拖到菜单顶层或窗格工具栏。
- **时长**：8 s
- **延伸教程**：[08 右键菜单与定制](docs/manual/basics/08-customize.md)

### 镜头 5 · 暂存区：跨窗格搬运的中转站

![暂存区收 3 个文件 + 布局方案卡](docs/promo/shots/sidebar.png)

- **字幕**：`暂存区 · 拖进来集中暂存 · 拖出去落格即移动`
- **画面**：三个表格文件先收进暂存区，再一次性拖去目标窗格；暂存跨会话保留。
- **录屏路径**：依次右键三个文件「添加到暂存区」→ 从暂存区整体拖到另一窗格。
- **旁白**：东一个西一个要归拢的文件，先扔暂存区攒一批，一次拖走。
- **时长**：6 s
- **延伸教程**：[06 边栏与暂存区](docs/manual/basics/06-sidebar.md)

---

## 四、工具箱四连击（重头戏）

> 统一口径：**重活全部走任务引擎（进度/暂停/取消），输出一律旁写新文件、绝不覆盖原件。**

### 镜头 6 · PDF 全家桶（12 项）

![PDF 加水印：占位符 + 四种中文字体 + 九宫格定位](docs/promo/shots/tool-pdf-watermark.png)

- **字幕**：`PDF 合并 / 拆分 / 提取 / 旋转 / 压缩 / 水印 / 加密 —— 右键即达`
- **画面**：多选 4 份 PDF 右键「PDF 加水印」——水印文字支持 `[原文件名]`、`[页码]`
  等占位符，楷/黑/仿宋/等线四种中文字体，九宫格 + 对角线定位，奇偶页范围。
- **录屏路径**：全选 PDF → 右键「PDF 加水印」→ 指着占位符 chip 与九宫格讲参数 →
  「合并为 PDF」弹清单调序、空白页凑偶数。
- **旁白**：批量合同加 confidential、扫描件补页码、几十份报告一次合并——
  不装 Acrobat，右键就办了。
- **时长**：12 s
- **延伸教程**：[PDF 处理 12 篇](docs/manual/tools/pdf/merge.md)

### 镜头 7 · 批量重命名：规则 + 实时预演

![批量重命名：批量编号规则 + 新文件名实时预演](docs/promo/shots/tool-batch-rename.png)

- **字幕**：`批量重命名 · 规则流水线 · 改名前先看结果`
- **画面**：三个表格文件全选进对话框，点「批量编号」常用任务，右列立刻预演出
  全部新名字（蓝色高亮），状态条回显「已变更 N / 共 3 项」，确认才落盘。
- **录屏路径**：全选文件 → 右键「批量重命名」→ 点「批量编号」chip → 指着预览列
  讲两句 → 点「应用」。
- **旁白**：规则从上到下流水线生效，改名前每一行都先看到结果——手滑不了。
- **时长**：8 s
- **延伸教程**：[批量重命名](docs/manual/tools/office/batch-rename.md)

### 镜头 8 · 办公与表格批处理

![宫格拼图：多图一击拼合](docs/promo/shots/tool-img-montage.png)

![Excel 合并：多表合一、分表保留](docs/promo/shots/tool-xlsx-merge.png)

- **字幕**：`Excel/CSV 合并拆分 · Office 转 PDF · 图片压缩拼图 · 格式转换`
- **画面**：宫格拼图对话框（列数/格子/间距/填充/底色/输出一路可选，输出路径
  当场回显）；Excel 合并勾选「分表保留」。
- **录屏路径**：全选 6 张图片右键「宫格拼图」→ 切 3 列/4 列看参数联动 →
  全选 xlsx 右键「Excel 合并」。
- **旁白**：月度报表合并成年表、散图拼长图、Office 批量转 PDF、图片批量压缩——
  都是选中、右键、确认，三步。
- **时长**：10 s
- **延伸教程**：[办公与表格](docs/manual/tools/office/xlsx-merge.md) · [图片处理](docs/manual/tools/images/montage.md)

### 镜头 9 · 磁盘治理：重复文件与空间分析

![空间分析：TreeMap 色块下钻 + 体积条](docs/promo/shots/tool-dirsizes.png)

![查找重复文件：SHA-256 成组](docs/promo/shots/tool-duplicates.png)

- **字幕**：`空间分析下钻 · 重复文件 SHA-256 成组 · 空文件清理 · 文件夹比较`
- **画面**：项目资料目录的空间分析——色块按体积铺排、逐层下钻；查找重复文件把
  两份同名商务标按内容哈希配成组。
- **录屏路径**：右键目录「空间分析」→ 点击色块下钻一层 → 右键「查找重复文件」
  → 指着重复组讲删留策略。
- **旁白**：哪个子目录吃掉了硬盘、哪些文件是双胞胎——两把扫帚，右键开工。
- **时长**：10 s
- **延伸教程**：[磁盘工具 5 篇](docs/manual/tools/disk/dir-sizes.md)

---

## 五、个性化与第一印象（收尾镜头）

### 镜头 10 · 首启引导：打开就懂

![欢迎使用 X-Dir：四特性卡引导（深色主题）](docs/promo/shots/welcome.png)

- **字幕**：`首次启动 · 四张卡片讲清核心`
- **画面**：全新配置首启弹出「欢迎使用 X-Dir」（深色主题）：多窗格 / 空格预览 /
  全盘秒搜 / 右键定制四张特性卡，各带快捷键。
- **录屏路径**：全新目录首启 → 停留扫过四卡 → 点「开始使用」。
- **旁白**：第一次打开不用读文档——四张卡片，把最值钱的四个习惯教给你。
- **时长**：5 s
- **延伸教程**：[01 安装与启动](docs/manual/basics/01-install.md)

### 镜头 11 · 定制与主题：150% 缩放也清晰，深色模式一键切

![设置面板：外观 150% 界面缩放 + 极光毛玻璃](docs/promo/shots/settings.png)

![深色主题主界面](docs/promo/shots/dark.png)

- **字幕**：`界面缩放 50%–300% · 深浅主题圆形扩散切换 · 窗口毛玻璃可调`
- **画面**：设置 → 外观：界面缩放 150%、强调色七选一、窗口毛玻璃 + 背景图案
  「极光」；深色主题下 2×2 主界面整窗。
- **录屏路径**：设置面板滑过四组选项 → `Ctrl -/+/0` 演示缩放 → 点深色看圆形扩散
  切换动画。
- **旁白**：高分屏缩放到 300% 一样锐利；毛玻璃浓度、圆角、间距全是你的。
- **时长**：8 s
- **延伸教程**：[13 设置与配置](docs/manual/basics/13-settings.md) · [14 快捷键速查](docs/manual/basics/14-shortcuts.md)

### 结尾镜头 · 下载引导（纯字幕卡）

- **字幕**：
  `X-Dir · 绿色便携 · Windows 10/11`
  `GitHub Releases：github.com/wwc9/x-dir/releases`
  `Gitee Releases（国内更快）：gitee.com/wwc9/x-dir/releases`
  `完整教程：docs/manual —— 14 篇基础 + 44 篇工具逐项讲解`
- **旁白**：解压即用，配置随文件夹走。X-Dir，把你的文件管理，装进一个窗口。
- **时长**：6 s

---

## 六、视频制作参数建议

- **总长**：全按本脚本约 **104 秒**；短视频版可只取 镜头 0/2/3/6/7/11 ≈ 47 秒。
- **分辨率**：截图均为约 1800×1000 物理像素（150% 界面缩放），适合 1080p/2K
  成片直接使用；特写可对截图局部放大 1.5–2 倍不糊。
- **镜头顺序**：开场(0) → 效率五连(1–5) → 工具箱四连(6–9) → 个性化收尾(10–11) →
  下载卡。节奏建议 2 拍/镜头：先看结果画面，再演示操作路径。
- **录屏注意**：
  - 界面缩放保持 **150%**（设置 → 外观），文字与控件在成片里足够大；
  - 演示数据用手册同款虚构目录，菜单/文件名与截图一致，观众可对照教程跟练；
  - 每个镜头结束回一次主界面（`Esc`），避免弹层穿场。
- **字幕**：每个镜头的第一行「字幕」即贴片短句；旁白为口播稿，均可逐字使用。

## 七、镜头 ↔ 教程对照表

| 镜头 | 截图 | 教程章节 |
|---|---|---|
| 0 主界面 | `docs/promo/shots/main.png` | [02 界面总览](docs/manual/basics/02-interface.md) |
| 1 布局方案 | `docs/promo/shots/layout.png` | [03 窗格与布局](docs/manual/basics/03-panes-layout.md) |
| 2 全盘搜索 | `docs/promo/shots/gsearch.png` · `docs/promo/shots/gsearch-pinyin.png` | [09 全盘搜索](docs/manual/basics/09-search.md) |
| 3 快速预览 | `docs/promo/shots/preview.png` | [10 快速预览](docs/manual/basics/10-preview.md) |
| 4 右键菜单 | `docs/promo/shots/context-menu.png` · `docs/promo/shots/customize.png` | [08 右键菜单与定制](docs/manual/basics/08-customize.md) |
| 5 暂存区 | `docs/promo/shots/sidebar.png` | [06 边栏与暂存区](docs/manual/basics/06-sidebar.md) |
| 6 PDF 工具 | `docs/promo/shots/tool-pdf-watermark.png` | [PDF 处理](docs/manual/tools/pdf/merge.md) |
| 7 批量重命名 | `docs/promo/shots/tool-batch-rename.png` | [批量重命名](docs/manual/tools/office/batch-rename.md) |
| 8 办公图片 | `docs/promo/shots/tool-img-montage.png` · `docs/promo/shots/tool-xlsx-merge.png` | [Excel 合并](docs/manual/tools/office/xlsx-merge.md) · [宫格拼图](docs/manual/tools/images/montage.md) |
| 9 磁盘工具 | `docs/promo/shots/tool-dirsizes.png` · `docs/promo/shots/tool-duplicates.png` | [空间分析](docs/manual/tools/disk/dir-sizes.md) · [查找重复文件](docs/manual/tools/disk/duplicates.md) |
| 10 欢迎引导 | `docs/promo/shots/welcome.png` | [01 安装与启动](docs/manual/basics/01-install.md) |
| 11 定制主题 | `docs/promo/shots/settings.png` · `docs/promo/shots/dark.png` | [13 设置与配置](docs/manual/basics/13-settings.md) |

## 附：截图采集口径

- 采集工具：`tools/readme-shots.ps1`（UIA + CDP 驱动实机，演示树 + 种子配置 +
  圆角蒙版裁切），宣传口径命令：
  `powershell -ExecutionPolicy Bypass -File tools/readme-shots.ps1 -Zoom 1.5 -ShotDir docs/promo/shots -Theme dark -Scenarios "…"`
- 种子配置：`uiZoom 1.5`（150% 界面缩放）+ 预置「演示方案」工作区 + 浅/深主题二选一；
  `welcome` 场景专用一档 `welcomeSeen=false` 让首启弹窗出场。
- 演示树：`E:\xdir-demo` 虚构目录（公司/人名/数据皆为占位内容，即截图地址栏
  可见的演示目录），与手册演示数据同源同口径。
