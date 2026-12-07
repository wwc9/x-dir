# 宣传物料与实机截图规范（PROMO.md · docs/promo/shots）

> 适用范围：改写根目录 [`PROMO.md`](../../PROMO.md)（宣传引导 · 视频分镜脚本母本）、
> 重拍/新增 `docs/promo/shots/` 截图、给 `tools/readme-shots.ps1` 加宣传场景。
> 本规范是踩坑结论的固化：§5 每条都是实机实测出的硬约束，写自动化脚本前必读。
> 最后全面校准：2026-12-06（剪贴板/截图两分镜 + clip/shot 采集场景；
> 前次 2026-12-04 分镜过程组 + 新手级录屏路径版）。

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
  | `clip`（宣传） | 种演示条目（文本/链接/路径/降采样位图四型真写剪贴板）→ 唤剪贴板浮窗拍 3 帧全流程（列表 / 搜索框 `ys` 过滤 / 收浮窗起记事本收焦后重新唤出、合成 keydown 选中条目 Enter 直接粘贴进记事本）；收场走页内「关闭」钮 |
  | `shot`（宣传） | 参数化 Make-Xlsx 造 1月/2月两张真表（原为随机字节假文件不可预览）→ 预览 1 月表 → CDP 点截图钮 → 主窗临时撑满工作区 → 拖拽框选网格片段 → **主屏 DC 抓帧**（覆盖窗 PrintWindow 有 DPI 虚拟化病，见 §3.5）→ CDP 点贴图钮钉在原地拍一张 → 预览队列 ↓ 切 2 月表、贴图拖到面板右侧空白，拍预览面板整幅 = 左表右贴对照 → 还原主窗矩形 |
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
  # 剪贴板浮窗 + 截图覆盖层/贴图（2026-12-06 增）
  … -Zoom 1.5 -Scenarios "clip,shot"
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

### 3.2 声明式分镜 runner `tools/promo-scene.mjs`（2026-12-04 新增）

- **分工**：AI 写分镜 = 产出声明层 JSON（词汇表见 `tools/promo-scene.mjs` 头注、
  实例见 `tools/promo-scenes.json`——现有 12 分镜的逐字转换），runner 经 CDP
  DOM 通道逐步执行；机器级动作（应用重启 / 窗口矩形锁定 / 录制管道）仍归 PS
  宿主（promo-video.ps1），分段用 `--first/--last`（10 号首启重启在两段之间
  由宿主完成）。
- **用法**：`node tools/promo-scene.mjs tools/promo-scenes.json --port 9223
  [--first 0 --last 9] [--gap 3000] [--vars demo=E:\xdir-demo]
  [--diagDir verify-out] [--list]`。任一场景失败自动落 diag（ui-map 快照 +
  body 文本摘录）到 `--diagDir`，记失败继续下一场景（同 promo-video.ps1
  Scene 行为）；结束汇总、任一失败 exit 1。
- **E2E 冒烟**：`verify-out/promo-scene-harness.ps1`（gitignore，ASCII 纯净）
  = promo-demo bootstrap + vite + debug exe + 矩形锁定 + 两段执行 +
  首启重启 + 清理还原；2026-12-04 实测 12 场景全绿。加录制 = 宿主在场景执行
  期间开 FrameGrab→ffmpeg 管道（promo-video.ps1 现成实现）。
- **演示树/种子配置一律走 `tools/promo-demo.mjs`**（node UTF-8 路径；PS 5.1
  无 BOM 写中文文件名必乱码）。参数 `--demo/--exeDir/--force/--uiZoom`。

### 3.3 录制自动化实测坑二轮（12-12-04 全部实机复现，违反必翻车）

1. **行选中发生在 mousedown**：合成 `.click()` 只派发 click，不产生选中态
   （Space 预览/工具对话框的"当前选中"全为空）——凡"选中行"语义一律
   `realClick` 步骤（Input.dispatchMouseEvent trusted 序列 + 焦点转移）。
2. **trusted 点击必须命中自检**：虚滚列表的行会渲染越出窗格底缘、被下层
   窗格不透明面盖住（实测 pane0 第 3 行被 pane3 地址面包屑盖住，
   elementFromPoint 命中的是盖板）——realClick 对候选逐个
   `scrollIntoView(nearest)` + 中心命中校验，只点真正在交互面上的；
   全被盖 = 报错落 diag。
3. **种子右键菜单没有「全选」**：菜单 = 16 内置种子项 + 原生 PDF 族/
   功能库/更多系统选项，无全选项（旧 PS 脚本此处点击静默失败、场景半途而废
   无人知晓）——选全一律 Ctrl+A（window 级路由按 activePane 状态选全，
   不依赖焦点）；右键保持已选集（行按下注释定案），Ctrl+A 后可安全开菜单。
4. **菜单挂载是异步动画**：30 项大菜单 ~0.5s+ 才就位，menuClick 须轮询
   等条目出现再点，不得点击即验。
5. **uiZoom × 录制窗口必须配套**（本机 OS 100% 实测硬约束）：uiZoom 1.5 的
   渲染内容 ≈ 2385×1632 物理（readme-shots 3578 宽截图口径同源），
   **1440×980 录制窗装不下** → 界面溢出裁切（dpr≈3、gBCR 越界、坐标点击
   全部落空、右键菜单同病）。**已发布的 promo-demo.mp4 即带此裁切病**；
   录屏自动化当前口径 = 窗口 1840×1000 + `--uiZoom 1.0`（dpr≈2、界面完整
   落框）。150% 宣传口径素材（README 截图 vs 录屏视频）窗口尺寸矛盾
   要不要统一重录是产品决策，未决前自动化按本条口径跑。
6. **演示 xlsx 的 ContentType 必须逐字** `spreadsheetml.worksheet+xml`
   （手写错一个词解析器即拒收 → 预览空白 → 「费用汇总」凭证永不出现）；
   空格预览的到位凭证 = 预览内出现「费用汇总」文本。
7. **水印对话框位置九宫格是无文字 iconbtn**（`tip:左上/中上/正中/…`），
   不是 data-tip 之外的文字按钮——旧脚本 `button[data-tip*='水印位置']`
   选择器静默返回 0 被忽略，实际从未点中过。

### 3.4 过程帧采集 `tools/promo-video-shots.ps1`（2026-12-04 新增）

- 10 镜头 × 前/中/后全过程帧 → `docs/promo/video/frames/`（42 张，
  `v镜头-序号` 命名即播放顺序，幻灯片式视频素材）；分镜脚本 =
  `docs/promo/video/recording-script.md`（视频制作文档，暂不入库）。
- 窗口口径：3600×2000 物理（超屏窗口 PrintWindow 照常渲染）× uiZoom 1.5 →
  CSS ≈1200×667 界面完整落框；镜头 4 菜单全景按 §2.6 特例单独 uiZoom 1.0
  第二轮。对话框帧 = CDP 实测 `.np-dialog` 矩形 × dpr 精确裁剪 + 圆径蒙版。
- 采集铁律（全部实机复现）：
  - **PS→node 原生参数传 JS 时双引号字符串字面量必被吞**（§5.1 穷举面：
    不止回显串，任何 `"..."` 字面量都坏）——JS 内字符串一律
    `String.raw\`...\`` 反引号字面量，路径含 `\` 顺带免转义。
  - **方案卡点击 = OneDrive 首窗格地雷**：自动化不给「默认方案」任何出场
    机会——种子配置直接预置「开场方案」（2×2 四演示目录）作 activeScheme，
    应用一开即拍摄画面，全程零方案切换。
  - **启动工作区 JSON 必须由 hashtable 直转**：先 ConvertTo-Json 成字符串
    再嵌套外层会把 `tree` 双重编码成字符串，解析失败静默回落 OneDrive
    默认方案（表象 = 导航验证全灭）。
  - **合成 click 开对话框会被吞**（3600×2000 实测）：菜单项回落 UIA
    InvokePattern（readme-shots Menu-Invoke 同款），JS click 只作快路径。
  - **JS 点掉菜单项偶发残留透明背板**：其后所有行点击命中测试全灭——
    trusted 行点击进入前先派发 Esc 清场。
  - 验证词必须取目标目录**实际存在的行**（子目录也算行；「项目资料」的
    验证词是其子目录「投标文件」，不是目录名本身）。

### 3.5 clip/shot 伴生窗采集坑（2026-12-06 新增，全部实机复现）

- **伴生窗收窗不能靠 Esc/SetForegroundWindow**：剪贴板浮窗失焦/常驻态下
  SetForegroundWindow 经常不生效，Esc 全落空——收窗一律走页内按钮
  （`.np-winbtn-close`，`Close-ClipWindow` 两轮 + `Find-OnScreenWin` 验证清零）；
  shot 场景开局也必须先收浮窗，否则整窗入镜截图覆盖层。
- **剪贴板搜索验证用 `textContent` 不用 `innerText`**：innerText 在软换行处
  插 `\n`，「演示表格」渲染成「演示表\n格」后 includes 恒 false（假阴性）。
- **搜索词写入走原生 setter 直写受控 input**（gsearch 同款通道），不走
  SendKeys——实测合成键进成 `y's`（撇号疑似输入法拦截），拼音匹配随之失效。
- **剪贴板位图种子先降采样到 ≤1600px 边长**：位图入库护栏 20MB，3578×1989
  演示图直贴 DIB ≈28.5MB 被静默跳过（表象 = 浮窗列表缺图片条目、计数少 1）。
- **浮窗/贴图窗等伴生窗 SetWindowPos 用物理尺寸 × `$script:scale`**：4K@200%
  下 560 物理仅 280 逻辑，低于浮窗 min 360×300，行内容全部截断。
- **4K 屏（3840×2160 物理）伴生窗挪位 3000,100 根本没出屏**——启动挪位一律
  `-32000`（应用自身停靠位同款），否则浮窗/预热窗入镜后续所有整屏帧。
- **截图覆盖窗 PrintWindow 有 DPI 虚拟化病**：4K 屏只回 2000×1125 面（内容
  完整但非物理分辨率）——覆盖层帧改主屏 DC `CopyFromScreen` 抓取（光标先停
  角落，入镜一枚箭头属真实截图会话常态）；贴图窗/主窗等普通 Tauri 窗口无此
  病，照旧 PrintWindow + 圆角蒙版。
- **「X-Dir 截图」同标题 page target 有多个且数量随会话漂移**——CDP 点贴图钮
  用 `cdp-eval.mjs` 第 5/6 参（标题 `"*"` = 遍历全部 page target + 序号）全池
  轮询，无钮页返回 0 无害；**PS 脚本块声明几个参数就收到几个**，`$cdpT` 的
  序号参忘写进 `param()` 时静默丢参、恒命中 pool[0]（2026-12-06 翻车主因之一）。
- **贴图窗标题是「X-Dir 贴图」不是「X-Dir 截图」**——build_pin_window 用
  独立 title，旧版按「X-Dir 截图」找贴图窗三轮全空，而日志实锤贴图窗每轮
  都建成并 show（2026-12-06 翻车主因之二）；找贴图窗按「X-Dir 贴图」全 PID
  枚举即得，收窗 Esc 不奏效再走页内合成 Escape keydown。
- **贴图窗帧必须含四周投影，且只能屏幕 DC 抓**——窗口 = 内容区外扩 pad
  阴影（36×scale 物理像素）；PrintWindow 对透明面丢 alpha，pad 区渲染成
  **不透明黑**，几何裁切/alpha 阈值裁切都救不了（2026-12-06/07 两轮实测，
  先「黑边太大」后「裁太狠看不出是贴图」——用户定案：贴图帧要**截到四周
  阴影**并**再拍一张拖到别处**才表达贴图语义；2026-12-07 三轮再定案：示例
  换成**左表格右贴图对比构图**——预览 1 月表框选网格片段钉贴图，预览队列
  ↓ 切 2 月表、贴图拖到面板右侧空白，拍预览面板整幅）。正解 = `Shot-Region`
  对目标矩形 CopyFromScreen（真实合成像素，阴影/圆角/衬底全保真），拖拽帧
  先 trusted 序列拖窗再验证位移 ≥200px 后抓对比帧（shot-pin-move.png）。
- **贴图对比叙事的两个前置坑**：① 演示树 1月/2月销售明细.xlsx 是随机字节
  假文件（只有演示表格.xlsx 真实可预览）——`Make-Xlsx` 参数化（sheet 名 +
  行数据），shot 场景现造两张数值不同的真表；② 预览开着按 ↑↓ = 同目录
  文件队列直接切换预览对象（手册「快速预览」口径），切表不需要关预览再
  点行——既避开贴图遮挡列表行的点击落空问题，叙事也更顺。
- **剪贴板「直接粘贴」帧的输入窗口用记事本**——直接粘贴目标 = 呼出时刻的
  前台窗口：先收浮窗 → 起空白记事本收焦 → 点顶栏剪贴板钮重新唤出（CDP
  点击不依赖 OS 焦点）→ 合成 keydown 选中条目（window 级捕获监听不查
  isTrusted）→ Enter 触发回写+还焦点+Ctrl+V，PrintWindow 记事本成帧；
  收场 taskkill /T /F 记事本（内容未保存也强杀，无弹窗）。
- **起记事本三坑**：① 裸 `notepad` 命中 Win11 应用执行别名，Start-Process
  抛「系统找不到所需的全部信息」且 PID 是 stub 的（真窗口属另一进程）——
  一律 `$env:SystemRoot\System32\notepad.exe` 全路径 + 按标题枚举拿 HWND/PID；
  ② 标题双语：本机 Win11 记事本标题 = 「无标题 - Notepad」（应用语言不随
  系统 zh-CN），只找「记事本」恒落空；③ 冷启动 >10s，等待要给足 20s 级，
  且启动前先快照既有 Notepad 窗排除（防把粘贴打进残留窗、捕获到旧内容）。
  共三坑全实机复现（2026-12-06）。
- **shot 场景主窗临时撑满工作区拍完必须还原**（finally `SetWindowPos` 回原
  矩形），桌面图标/真实墙纸免入镜，且不污染后续场景取景。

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
