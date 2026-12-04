# 宣传物料与实机截图规范（PROMO.md · docs/promo/shots）

> 适用范围：改写根目录 [`PROMO.md`](../../PROMO.md)（宣传引导 · 视频分镜脚本母本）、
> 重拍/新增 `docs/promo/shots/` 截图、给 `tools/readme-shots.ps1` 加宣传场景。
> 本规范是踩坑结论的固化：§5 每条都是实机实测出的硬约束，写自动化脚本前必读。
> 最后全面校准：2026-12-04（分镜过程组 + 新手级录屏路径版）。

## 1. 文档分工与路径口径（先读，反直觉）

- **分镜母本 = 仓库根 `PROMO.md`**：既是图文亮点页也是视频分镜脚本；截图资产在
  `docs/promo/shots/`；教程正文在 `docs/manual/`（两者内容口径互不混写）。
- **图片路径按消费端解析规则选位置**（2026-12-04 用户实证）：
  - **zcode 桌面预览按工作区根解析** markdown 图片相对路径（`shots/main.png`
    落空、`docs/promo/shots/main.png` 可显示）；
  - **GitHub/Gitee 按文档所在目录解析**。
  - 两条规则只在**仓库根级文档**上重合（相对根 = 相对文件）→ 分镜母本必须放
    仓库根，图片引用一律写全 `docs/promo/shots/<名字>.png`；任何放进 `docs/`
    深处又想双端可见的图文文档，同样只有「挪到根」一条路。
- `docs/` 下的纯教程文档（manual 等）保持**文件相对路径**（`../images/x.png`），
  GitHub 正确；代价是 zcode 预览看不到其图片——已知取舍，勿「修」。

## 2. 截图硬性口径

1. **实机采集**：一律 `tools/readme-shots.ps1` 驱动真实应用窗口，禁止手工拼图/
   mockup/改图；成图 = PrintWindow 全表面 → DWM 扩展框架边界裁剪（无黑边）→
   Win11 圆角蒙版（整窗）；对话框 = UIA 矩形精确裁剪 + 圆角蒙版（不带背景）。
2. **界面缩放 150%**：种子 `uiZoom: 1.5`（参数 `-Zoom 1.5`）。150% 下约
   1800×1000 物理像素，成片特写可再放大 1.5–2 倍不糊。
3. **演示数据**：`E:\xdir-demo` 虚构目录（公司/人名/数据皆占位，与手册演示树
   同源同口径），**真实文件不得入镜**；全盘搜索查询必须带路径词圈定演示目录。
4. **过程感**：操作类镜头必须有**前/后帧**（或三连拍）——分割 1→2→3、搜索
   空页→命中、预览选中→展开、水印占位→填参、重命名 0 规则→预演、空间分析
   第一层→下钻、暂存区空→满、浅色↔深色。纯结果截图不算完成。
5. **光标卫生**：截图前晃一下光标（960,540 → 2,2 各停 150/700ms）清掉行悬停
   tooltip，再由 Shot-Window 把光标停到屏幕角落。
6. **特例口径**：
   - 右键菜单（`context` 场景）**固定 100% 缩放单独一轮拍**（`Ctrl+0` 复位 +
     锚首行）——PDF 行菜单 20+ 项，150% 下菜单超视口必裁边；拍完该轮即止，
     不得与其他场景同轮（缩放会污染后续所有帧）。
   - 深色两镜（`welcome`/`dark`）走 `-Theme dark` 专用轮。
7. **隐私口径**：导航树自动展开会露出真实盘符目录名——沿 README 已发布口径
   （仅目录名、无文件内容，可接受）；除此之外任何真实路径/文件名/内容不得出现。

## 3. 采集工具 `tools/readme-shots.ps1`

- **参数**：`-Exe`（默认 debug exe）`-Demo`（演示树，默认 `E:\xdir-demo`）
  `-ShotDir`（输出目录）`-FullDir`（整窗诊断帧）`-Scenarios`（逗号分隔子集）
  `-Zoom <double>`（种子 uiZoom）`-Theme <string>`（种子主题）`-KeepDemo`
  （保留演示树，录屏复用）`-NoLaunch`（只造树）。
- **种子配置**（每次运行重写，结束自动还原原 config）：`menuEntries`（含工具箱
  项）、`activeScheme = "演示方案"`（**必种**——出厂首窗格会打开 OneDrive 云
  目录，列表挂起拖死该窗格全部后续请求，2026-12-02 实测整轮场景全灭）、
  `confirmClosePane = $false`（split 连关窗格免确认）、`welcomeSeen`（仅
  welcome 场景置 false 让首启弹窗出场）、`uiZoom`/`theme`（来自 -Zoom/-Theme）。
- **场景清单**：
  | 场景 | 说明 |
  |---|---|
  | 默认 15（README 口径） | main/preview/context/sidebar/gsearch/customize/settings/layout + 七个工具对话框；`-Scenarios` 空时全拍 |
  | `split`（宣传） | 收单窗格 → Ctrl+Shift+V → 导航新格 → Ctrl+Shift+H 三连拍 |
  | `gsearch-pinyin`（宣传） | 路径词 + 拼音首字母 `bg` 命中高亮 + 右栏预览 |
  | `welcome` / `dark`（宣传） | 首启引导弹窗（Crop-Exact）/ 深色主题整窗；配 `-Theme dark` |
- **过程帧机制**：`preview`/`gsearch` 场景内置操作前帧；工具场景 hashtable 开关
  `preShot`（默认参数态）/`fillText`+`fillTarget`（CDP 找值含目标的输入框替换
  文本）/`drill`（空间分析色块下钻）/`chips`+`waitAfter`（常用任务加规则）。
- **常用命令**：
  ```powershell
  # 浅色全量（150%，含过程帧；不含 context）
  powershell -ExecutionPolicy Bypass -File tools/readme-shots.ps1 -Zoom 1.5 `
    -ShotDir docs/promo/shots -KeepDemo -Scenarios "main,preview,sidebar,gsearch,gsearch-pinyin,customize,settings,layout,split,pdf-watermark,pdf-merge,img-montage,xlsx-merge,batch-rename,duplicates,dirsizes"
  # 右键菜单（100% 特例，单独一轮）
  … -Scenarios "context"
  # 深色轮（welcome 引导 + 深色整窗）
  … -Zoom 1.5 -Theme dark -Scenarios "welcome,dark"
  ```
- **收尾**：脚本 finally 还原原 config、杀 x-dir/vite、（默认）删演示树；要留树
  录屏就带 `-KeepDemo`。

### 3.1 `tools/ui-map.mjs` 控件地图（录制定位 / AI 自动化，2026-12-04 新增）

- **用途**：连 `--remote-debugging-port` 遍历 DOM，一次 dump 输出全量可交互控件
  JSON（button/input/`.np-row`/`.bp6-menu-item`/`[data-tip]`）——语义定位器 +
  视口 CSS 坐标 + 物理屏幕坐标 + 可见/禁用态 + 窗口上下文（地址框数/行数/
  对话框/全盘搜索在场）。AI 写分镜/场景脚本时先 dump 再按定位器词汇出步骤，
  无需预知类名约定；定位器词汇与 promo-video.ps1 通道一一对应：
  `tip:`→Cdp-Click-Tip、`row:`→Cdp-Row-Click、`menu:`→Cdp-Menu-Click、
  `text:`→Cdp-Click-Text、`css:`→querySelector 直查。
- **用法**：`node tools/ui-map.mjs [port] [--out <file>] [--all | --target <标题子串>] [--origin <物理x,物理y>]`；
  port 默认 9223；默认仅主窗（标题恰为 `X-Dir`，同 cdp-eval.mjs 口径），
  `--all` 枚举全部 page target（本机实测 6 个：主窗+剪贴板浮窗+4 截图后台
  target），按 title 过滤消费。
- **物理原点三级定标**（origin.unit 字段标明来源）：
  1. `--origin`（PS `GetWindowRect` 真值）——**录制管线必传**，原点零偏差；
  2. CDP bounds 反推倍率：`osScale = 视口css×dpr / bounds尺寸`（一式统吃
     物理/OS-DIP/client-CSS 三种单位，x/y 两侧 ≤5% 互证；bounds 走
     `/json/version` 浏览器端点，页面 ws 上 `Browser.getWindowForTarget`
     不可用）；
  3. screenX 估算——**实测不可靠仅参考**：WebView2 zoom 下与物理坐标无一致
     比例（同一次采样 x≈phys/1.5 而 y≈phys/2 自相矛盾）。
- **实测坑铁律**：
  - 坐标换算倍率永远用 dump 里的实测 `dpr`，勿写死 1.5——本机 OS 200% ×
    种子 uiZoom 1.5 = dpr 3（150% 口径指 uiZoom，不是 OS 缩放）。
  - 无边框窗仍有不可见命中测试边：窗口物理矩形 ≠ 视口×dpr（实测 1440 窗
    视口 1413@dpr3，差 27px）；bounds 路径原点是 webview client（与
    GetWindowRect 窗口原点差 ≤~30px），元素间相对位置精确。
  - 快照有态：虚拟滚动列表只含当前渲染行；菜单/弹层开着才在 DOM——抓菜单
    项先让菜单开着再 dump。
  - CDP 工具的 ws 必须显式 close：不关则 node 活跃句柄吊死事件循环、进程
    永不退出、调用方 PS 随之挂死（2026-12-04 首跑实证，cdp-eval.mjs 有
    close 范本）。

## 4. `PROMO.md` 分镜结构规范

- **镜头骨架**（顺序固定）：`### 镜头 N · 标题` → 过程图组 → `**↓ 触发操作**`
  箭头行 → 字幕 → 画面 → 录屏路径 → 旁白 → 时长 → 延伸教程链接。
- **过程图组格式**：每帧一张图 + 一行加粗箭头标注中间动作
  （`![前：…](docs/promo/shots/x-before.png)` ＋
  `**↓ 按 Ctrl+Shift+V：…**` ＋ `![后：…](…)`）。
- **录屏路径写法**（新手级，写给没用过 X-Dir 的人）：①②③ 编号步骤；每步写
  清「点哪里（界面坐标提示：工具栏最右 ×、左下暂存区卡、chip 一排等）/按什么
  键/会看到什么反馈（行变蓝、灵动岛回显、底部实时回显）」；防呆提示必须给
  （单击选中不要双击、Esc 收起、撤回按钮位置）。
- **时长预算**：每镜头标注秒数，文末「视频制作参数建议」汇总总长 + 短视频取镜
  子集；镜头顺序 = 开场 → 效率 → 工具箱 → 个性化 → 下载卡。
- **更新流程**：功能变了 → 只重拍受影响场景（`-Scenarios` 子集）→
  **引用一致性自检**（§6）→ 更新镜头 ↔ 素材 ↔ 教程对照表与采集口径附录。

## 5. 自动化坑与铁律（实测硬约束，违反必翻车）

1. **PowerShell → node 传参**：动态 JS 一律**单引号拼接**；双引号字符串会吞
   PS 反引号（转义符）并搅乱引号边界——页面里变成裸标识符直接 ReferenceError。
   页面内函数**返回值只用数字**（`return 1/2/0`），字面量字符串经原生参数传递
   会被吞引号。
2. **PS 5.1 + node stderr + `2>&1` + `$ErrorActionPreference="Stop"`** 会把真实
   报错吞成首行文件路径——`$script:cdp` 已包一层 EAP=Continue 合并输出，
   错误文本随返回值透出，勿改回。
3. **CDP 合成 `.click()` 不转移焦点**：后续要靠键盘生效的操作（如 Space 预览）
   必须先**真实坐标单击**目标行把焦点交回列表；同理**真实双击会用默认程序打开
   文件**（曾拉起 WPS 长期锁死演示树）——选中一律单击。
4. **debug 构建 WebView2 浏览器加速键未禁用**（lib.rs 仅 release 关）：Ctrl+Shift+W
   （Chromium 关窗口）等被吞、页面收不到——自动关窗格用 CDP 点各窗格
   「关闭窗格」钮（`button[data-tip]` 过滤）。release 真实用户不受影响，
   写文档/录屏路径仍按真实快捷键写。
5. **`Invoke-El` 兜底禁用 Enter**（焦点落在文件行会打开文件），一律坐标点击。
6. **多窗格同名行歧义**：`Wait-Row` 取最右匹配（主区行优先于导航树节点，但
   只有树节点匹配时会误中树）；CDP 取 DOM 序首个 = 布局 DFS 序首窗格。预置
   演示方案后 3 号窗格常驻「报表」，同名目标必须 `forceNav`（expectFrag 留空
   强制真实导航）+ **点击结果验证，失败重导航一轮**。
7. **粘贴导航会静默失败**：`Nav-Idx` 必须验证生效——有 frag 等待 frag；无 frag
   读地址栏 Edit 值（ValuePattern，收起态输入框恒持当前路径）+ 整体重试一次。
8. **对话框场景全选必须 `forceNav`**：真实粘贴导航回车后列表才持键盘焦点，
   `^a` 才选得中文件（否则对话框只收到 1 行）。
9. **右键菜单优先 CDP 派发** `contextmenu` 事件（坐标右键在缩放/DPI 下有命中
   偏差），菜单项仍走 UIA Invoke；坐标右键只作兜底。
10. **演示树重建删除带重试**：新写文件偶发被 Defender/索引器瞬锁；WPS 等外部
    进程残留会长期锁文件——占用者用 Restart Manager（rstrtmgr.dll）可查，
    自动化拉起的才可杀。
11. **上轮异常中断残留**：脚本启动先杀 x-dir 残留、还原残留 config 备份；
    `welcome`/`gsearch` 等页面态场景失败会残留页面，后续场景开门前先探在场
    （幂等开门）再 toggle。

## 6. 引用一致性自检（提交前必跑）

- PROMO.md 引用的每张图必须存在、`shots/` 里每张图必须被引用（孤儿图 = 过期
  素材残留）。比对（PowerShell）：
  ```powershell
  $refs = Select-String -Path PROMO.md -Pattern 'docs/promo/shots/[a-z0-9-]+\.png' -AllMatches |
    ForEach-Object { $_.Matches.Value } | Sort-Object -Unique
  $files = Get-ChildItem docs/promo/shots -Filter *.png |
    ForEach-Object { 'docs/promo/shots/' + $_.Name } | Sort-Object -Unique
  Compare-Object $refs $files   # 应为空
  ```
- 登记义务：PROMO.md / 采集口径变化须同步更新本文档与 `docs/README.md`、
  根 `README.md` 文档区的入口描述。
