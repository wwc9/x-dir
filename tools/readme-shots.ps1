# README 截图采集（2026-11-24 重写）：UIA 无障碍驱动实机，15 张全覆盖。
# 截图口径（2026-11-24 用户定案「不要有黑边，要贴合边框」）：
#   - 整窗场景 = PrintWindow 全表面 → DWM 扩展框架边界裁剪（剔除无边框窗
#     隐形边距黑条）→ Win11 圆角蒙版（透明四角，贴合窗框）；
#   - 对话框/工具面板 = UIA BoundingRectangle 精确裁剪（不外扩，不带深色
#     背景）→ 圆角蒙版（--np-radius-pane 同径）。
# 流程：造演示目录树（含真实可预览 xlsx）→ 备份 config 出厂浅色启动
#       （--force-renderer-accessibility）→ 预置「演示方案」工作区（1+2 布局）
#       → 主界面 8 场景 → 工具对话框 7 场景。
# 用法：powershell -ExecutionPolicy Bypass -File tools/readme-shots.ps1 [-Scenarios "main,preview,..."] [-KeepDemo] [-NoLaunch]
#       宣传文档截图（2026-12-02 增）：-Zoom 1.5（界面缩放种子）+ -ShotDir
#       docs/promo/shots + 场景子集；-Theme dark 配 dark 场景拍深色整窗；
#       gsearch-pinyin / dark / clip / shot 四场景仅在 -Scenarios 显式点名时
#       运行（默认全拍不含；clip=剪贴板浮窗 3 帧全流程、shot=截图覆盖层+
#       贴图钉住/拖动 3 帧，2026-12-06 增，配套 PROMO.md 镜头 5/6）。
param(
    [string]$Exe = "E:\Code\AIProject\x-dir\src-tauri\target\debug\x-dir.exe",
    [string]$Demo = "E:\xdir-demo",
    [string]$ShotDir = "E:\Code\AIProject\x-dir\docs\screenshots",
    [string]$FullDir = "E:\Code\AIProject\x-dir\verify-out\readme-shots-full",
    [string]$Scenarios = "",   # 逗号分隔子集；空 = 全部
    [double]$Zoom = 0,         # 种子 settings.json 的 uiZoom（0 = 不写，出厂 100%）
    [string]$Theme = "",       # 种子 settings.json 的 theme（"dark" 等；空 = 不写，出厂浅色）
    [switch]$KeepDemo,
    [switch]$NoLaunch          # 只造演示树，不启动应用（调试用）
)
$ErrorActionPreference = "Stop"

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class RDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
}
"@
[void][RDpi]::SetProcessDpiAwarenessContext([IntPtr](-4))  # PER_MONITOR_AWARE_V2：全程物理像素

Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class RN {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int ht, uint f);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int cb);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, KINPUT[] inputs, int size);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)]
  public struct KINPUT { public uint type; public KU U; }
  [StructLayout(LayoutKind.Explicit)]
  public struct KU {
    [FieldOffset(0)] public KMOUSE mi;
    [FieldOffset(0)] public KKEY ki;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KMOUSE { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KKEY { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  public static void KeyVk(ushort vk) {
    var d = new KINPUT(); d.type = 1; d.U.ki.wVk = vk;
    var u = new KINPUT(); u.type = 1; u.U.ki.wVk = vk; u.U.ki.dwFlags = 2;  // KEYUP
    SendInput(2, new KINPUT[]{ d, u }, Marshal.SizeOf(typeof(KINPUT)));
  }
  // ContextMenu 键（VK_APPS）必须带扫描码 0x65 + 扩展键标志，否则 WebView2 不识别
  public static void AppMenuKey() {
    var d = new KINPUT(); d.type = 1; d.U.ki.wVk = 0x5D; d.U.ki.wScan = 0x65; d.U.ki.dwFlags = 1;  // EXTENDEDKEY
    var u = new KINPUT(); u.type = 1; u.U.ki.wVk = 0x5D; u.U.ki.wScan = 0x65; u.U.ki.dwFlags = 3;  // EXTENDED|KEYUP
    SendInput(2, new KINPUT[]{ d, u }, Marshal.SizeOf(typeof(KINPUT)));
  }
}
"@
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class RWinEnum {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lp);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  public static List<string[]> ByPid(uint pid) {
    var list = new List<string[]>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) {
        var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
        if (sb.Length > 0) list.Add(new [] { h.ToString(), sb.ToString() });
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static List<string[]> ByTitleContains(string sub) {
    var list = new List<string[]>();
    EnumWindows((h, l) => {
      if (IsWindowVisible(h)) {
        var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
        if (sb.Length > 0 && sb.ToString().Contains(sub)) {
          uint p; GetWindowThreadProcessId(h, out p);
          list.Add(new [] { h.ToString(), sb.ToString(), p.ToString() });
        }
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms

# ── 1. 演示目录树（命名面向截图观感；随机字节撑出体积差异） ─────────────
function Rand-Bytes([int]$kb) {
    $b = New-Object byte[] ($kb * 1024)
    (New-Object Random).NextBytes($b)
    return $b
}
function Make-Pdf([string]$path, [int]$kb) {
    # 头部合法的占位 PDF：对话框只展示路径清单，不解析内容
    $head = [Text.Encoding]::ASCII.GetBytes("%PDF-1.4`n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj`n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj`n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj`ntrailer<</Root 1 0 R>>`n")
    $fill = Rand-Bytes ([Math]::Max(1, $kb - 2))
    $tail = [Text.Encoding]::ASCII.GetBytes("`n%%EOF")
    $all = New-Object byte[] ($head.Length + $fill.Length + $tail.Length)
    [Array]::Copy($head, 0, $all, 0, $head.Length)
    [Array]::Copy($fill, 0, $all, $head.Length, $fill.Length)
    [Array]::Copy($tail, 0, $all, $head.Length + $fill.Length, $tail.Length)
    [IO.File]::WriteAllBytes($path, $all)
}
function Make-Xlsx([string]$path, [string]$sheet1 = "费用汇总", $rows = $null) {
    # 真实可解析的最小 xlsx（inline string + 数值单元格），供快速预览渲染表格。
    # sheet1/rows 可参：shot 场景的贴图对比帧要两张数值不同的真表
    # （1月/2月销售明细原为随机字节假文件不可预览——2026-12-07）
    Add-Type -AssemblyName System.IO.Compression | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null
    if (-not $rows) {
        $rows = @(
            @("部门", "一季度", "二季度", "三季度", "四季度", "全年合计"),
            @("研发部", "128400", "132100", "145200", "150800", "556500"),
            @("市场部", "86200", "91400", "88700", "95300", "361600"),
            @("财务部", "52300", "49800", "54100", "55600", "211800"),
            @("人事部", "41200", "43600", "42900", "44700", "172400"),
            @("行政部", "38900", "40200", "39500", "41800", "160400")
        )
    }
    $utf8 = New-Object Text.UTF8Encoding $false
    $ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
    $rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    $wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + $sheet1 + '" sheetId="1" r:id="rId1"/><sheet name="明细示例" sheetId="2" r:id="rId2"/></sheets></workbook>'
    $wbrels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'
    $sb = New-Object Text.StringBuilder
    [void]$sb.Append('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>')
    for ($r = 0; $r -lt $rows.Count; $r++) {
        [void]$sb.Append('<row r="' + ($r + 1) + '">')
        for ($c = 0; $c -lt $rows[$r].Count; $c++) {
            $ref = [char](65 + $c) + "" + ($r + 1)
            if ($r -eq 0 -or $c -eq 0) {
                [void]$sb.Append('<c r="' + $ref + '" t="inlineStr"><is><t>' + $rows[$r][$c] + '</t></is></c>')
            } else {
                [void]$sb.Append('<c r="' + $ref + '"><v>' + $rows[$r][$c] + '</v></c>')
            }
        }
        [void]$sb.Append('</row>')
    }
    [void]$sb.Append('</sheetData></worksheet>')
    $sh1 = $sb.ToString()
    $sh2 = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>'
    $fs = [IO.File]::Create($path)
    $zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
    foreach ($e in @(@("[Content_Types].xml", $ct), @("_rels/.rels", $rels), @("xl/workbook.xml", $wb), @("xl/_rels/workbook.xml.rels", $wbrels), @("xl/worksheets/sheet1.xml", $sh1), @("xl/worksheets/sheet2.xml", $sh2))) {
        $entry = $zip.CreateEntry($e[0])
        $sw = New-Object IO.StreamWriter($entry.Open(), $utf8)
        $sw.Write($e[1])
        $sw.Dispose()
    }
    $zip.Dispose()
    $fs.Dispose()
}
function Build-Demo {
    # 残留进程先清（上一轮 x-dir 对演示文件占着句柄会让删除炸掉）；
    # 新写入文件偶发被 Defender/索引器瞬锁（2026-12-02 实测），删除带重试
    Get-Process x-dir -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    if (Test-Path $Demo) {
        for ($i = 0; $i -lt 8 -and (Test-Path $Demo); $i++) {
            try { Remove-Item $Demo -Recurse -Force -ErrorAction Stop } catch { Start-Sleep -Seconds 1 }
        }
        if (Test-Path $Demo) { throw "演示目录删除失败（仍被占用）: $Demo" }
    }
    $pdf = Join-Path $Demo "PDF 报告"
    $img = Join-Path $Demo "图片素材"
    $xls = Join-Path $Demo "报表"
    $prj = Join-Path $Demo "项目资料"
    foreach ($d in @($pdf, $img, $xls, (Join-Path $prj "投标文件"), (Join-Path $prj "验收资料"))) {
        New-Item -ItemType Directory -Force -Path $d | Out-Null
    }
    Make-Pdf (Join-Path $pdf "2026年度审计报告.pdf") 384
    Make-Pdf (Join-Path $pdf "子公司财务决算.pdf") 256
    Make-Pdf (Join-Path $pdf "内控评价报告.pdf") 416
    Make-Pdf (Join-Path $pdf "合同扫描件.pdf") 176
    # 图片：复用仓库真实 PNG（列表可出缩略图），改名为业务向命名。
    # 源固定取仓库 docs/screenshots（-ShotDir 只是输出目录，二者解耦）
    $repoShots = Join-Path (Split-Path $PSScriptRoot -Parent) "docs\screenshots"
    $src = @("main.png", "gsearch.png", "preview.png", "sidebar.png", "layout.png", "context-menu.png")
    $names = @("封面设计.png", "产品图-01.png", "产品图-02.png", "海报草稿.png", "宣传横幅.png", "图标设计.png")
    for ($i = 0; $i -lt 6; $i++) { Copy-Item (Join-Path $repoShots $src[$i]) (Join-Path $img $names[$i]) }
    [IO.File]::WriteAllBytes((Join-Path $xls "1月销售明细.xlsx"), (Rand-Bytes 46))
    [IO.File]::WriteAllBytes((Join-Path $xls "2月销售明细.xlsx"), (Rand-Bytes 52))
    Make-Xlsx (Join-Path $xls "演示表格.xlsx")
    [IO.File]::WriteAllBytes((Join-Path $prj "项目概算.xlsx"), (Rand-Bytes 310))
    $dup = Rand-Bytes 1843   # 同内容双份 → 查重成组
    [IO.File]::WriteAllBytes((Join-Path $prj "投标文件\商务标.docx"), $dup)
    [IO.File]::WriteAllBytes((Join-Path $prj "验收资料\商务标.docx"), $dup)
    [IO.File]::WriteAllBytes((Join-Path $prj "验收资料\竣工图纸.zip"), (Rand-Bytes 4096))
    [IO.File]::WriteAllBytes((Join-Path $prj "验收资料\会议纪要.txt"), ([Text.Encoding]::UTF8.GetBytes(("行`n" * 512))))
    Write-Host "demo tree ready: $Demo"
}

if ($NoLaunch) { Build-Demo; exit 0 }
Build-Demo
New-Item -ItemType Directory -Force -Path $ShotDir, $FullDir | Out-Null

# ── 2. 启动（备份 config → 出厂默认浅色/2x2 + 预置工作区） ──────────────
$exeDir = Split-Path $Exe
$cfgDir = Join-Path $exeDir "config"
$cfgBak = "$cfgDir.pre-readme-shots"
# 上次异常中断可能残留备份：先还原原 config，再统一备份
if (Test-Path $cfgBak) {
    if (Test-Path $cfgDir) { Remove-Item $cfgDir -Recurse -Force }
    Move-Item $cfgBak $cfgDir
}
if (Test-Path $cfgDir) { Move-Item $cfgDir $cfgBak }
# 预置 settings.json：默认菜单不含工具箱项（功能库需自行编排），
# seed 里加入本脚本要点的 builtin 条目（cond 全默认 = 选中即见）
$seedEntries = @("open", "preview", "cut", "copy", "paste", "copyPath", "copyName", "delete", "rename",
    "shelfAdd",
    "pdfMerge", "pdfWatermark", "imgMontage", "xlsxMerge", "batchRename", "findDuplicates", "dirSizes") |
    ForEach-Object { @{ id = "builtin:$_"; kind = "builtin"; area = "sel"; cond = @{ exts = ""; maxCount = 0; minCount = 1; target = "all" } } }
New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null
# -Zoom / -Theme：宣传文档截图需要大界面缩放（uiZoom，WebView2 ZoomFactor）
# 与深色主题；空/0 = 不写该键，保持出厂默认（serde 缺字段回落默认值）。
# activeScheme 一并预置：启动即应用「演示方案」，出厂首窗格不再落在用户个人
# 目录（OneDrive 云文件夹枚举可长时间挂起，拖死该窗格后续全部列表请求——
# 2026-12-02 实测整轮场景因窗格列表停滞全灭；演示路径是本地目录，秒回）。
# welcomeSeen：常规运行置 true 跳过首启欢迎弹窗（会挡住后续场景）；只有
# 场景清单显式点名 welcome 时置 false，让首启弹窗作为拍摄对象出场
$promoWelcome = $Scenarios -and ($Scenarios.Split(",") -contains "welcome")
# confirmClosePane=false：split 场景要连按 Ctrl+Shift+W 收窗格，预置关掉确认弹窗
$seed = @{ menuEntries = $seedEntries; activeScheme = "演示方案"; welcomeSeen = (-not $promoWelcome); confirmClosePane = $false }
if ($Zoom -gt 0) { $seed.uiZoom = $Zoom }
if ($Theme) { $seed.theme = $Theme }
$seedJson = $seed | ConvertTo-Json -Depth 5
# 无 BOM 写入：serde_json 不接受 UTF-8 BOM，带 BOM 会整档解析失败回落默认菜单
[IO.File]::WriteAllText((Join-Path $cfgDir "settings.json"), $seedJson, (New-Object Text.UTF8Encoding $false))
# 预置「演示方案」工作区（1+2 布局，窗格路径指演示目录）：免走保存对话框
$wsDir = Join-Path $cfgDir "workspaces"
New-Item -ItemType Directory -Force -Path $wsDir | Out-Null
$tree = @{
    type = "split"; id = "s0"; dir = "vertical"; ratio = 0.34; sizes = @(1, 2); children = @(
        @{ type = "pane"; id = "pp1"; activeTab = 0; tabs = @(@{ id = "tt1"; path = "$Demo\PDF 报告" }) },
        @{ type = "split"; id = "s1"; dir = "horizontal"; ratio = 0.5; children = @(
            @{ type = "pane"; id = "pp2"; activeTab = 0; tabs = @(@{ id = "tt2"; path = "$Demo\图片素材" }) },
            @{ type = "pane"; id = "pp3"; activeTab = 0; tabs = @(@{ id = "tt3"; path = "$Demo\报表" }) }
        ) }
    )
}
$wsJson = @{ name = "演示方案"; tree = $tree } | ConvertTo-Json -Depth 10 -Compress
[IO.File]::WriteAllText((Join-Path $wsDir "演示方案.json"), $wsJson, (New-Object Text.UTF8Encoding $false))

$proc = $null
$viteProc = $null
try {
    Get-Process x-dir -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 600
    # debug exe 为 dev 构建走 devUrl，需要 vite dev server 在 1420 端口：
    # 先清掉历史脚本残留的僵尸 vite（否则新 vite 起不来），再拉起；
    # 探针走 localhost（vite 可能只绑 ::1，测 127.0.0.1 会假阴）
    $zombie = Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($z in $zombie) {
        if ($z -ne $PID) { taskkill /PID $z /T /F 2>&1 | Out-Null }
    }
    Start-Sleep -Milliseconds 600
    # 探针用 node fetch（vite 只绑 ::1，本机 PS .NET 栈连 ::1 失败——curl 可达
    # 而 TcpClient/Invoke-WebRequest 均超时，2026-11-24 实测；node 与应用同栈）
    $portUp = $false
    $viteProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run dev" `
        -WorkingDirectory (Split-Path $PSScriptRoot -Parent) -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 60 -and -not $portUp; $i++) {
        node -e "fetch('http://localhost:1420/').then(r=>process.exit(0)).catch(()=>process.exit(1))" | Out-Null
        $portUp = ($LASTEXITCODE -eq 0)
        if (-not $portUp) { Start-Sleep -Milliseconds 500 }
    }
    if (-not $portUp) { throw "vite dev server 未就绪（1420）" }
    # 调试端口随发：CDP 驱动（tools/cdp-eval.mjs）走此端口直调 DOM
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--force-renderer-accessibility --remote-debugging-port=9223"
    Start-Process -FilePath $Exe -WorkingDirectory $exeDir | Out-Null
    Start-Sleep -Seconds 9
    $proc = Get-Process x-dir -ErrorAction Stop | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $proc) { throw "x-dir 进程未启动" }
    # MainWindowHandle 常指向剪贴板浮窗；按标题锁定主窗「X-Dir」
    $wins = [RWinEnum]::ByPid($proc.Id)
    $main = $wins | Where-Object { $_[1] -eq "X-Dir" } | Select-Object -First 1
    if (-not $main) { throw "主窗 X-Dir 未找到；可见窗：$($wins -join ' | ')" }
    $hwnd = [IntPtr][int64]$main[0]
    # 辅助窗（剪贴板浮窗/截图覆盖窗）挪出屏幕，避免遮挡点击与截图。
    # x 用 -32000（应用自身停靠位同款）：4K 屏物理宽 3840，旧的 3000 在
    # 4K 上根本没出屏（2026-12-06 实测剪贴板浮窗入镜截图覆盖层）
    foreach ($w in $wins) {
        if ($w[1] -ne "X-Dir") { [void][RN]::SetWindowPos([IntPtr][int64]$w[0], [IntPtr]::Zero, -32000, 100, 420, 320, 0x0040) }
    }
    [void][RN]::SetForegroundWindow($hwnd)
    $dpi = [RN]::GetDpiForWindow($hwnd)
    if ($dpi -le 0) { $dpi = 96 }
    $script:scale = $dpi / 96.0
    $script:winRadius = [Math]::Max(8, [int](8 * $script:scale))     # Win11 DWM 圆角
    $script:dlgRadius = [Math]::Max(10, [int](10 * $script:scale))   # np-dialog 圆角 = --np-radius-pane
    # 窗口物理尺寸：逻辑 1800×1000 随 DPI 放大，钳到屏幕内
    $scr = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $ww = [Math]::Min([int](1800 * $script:scale), $scr.Width - 40)
    $wh = [Math]::Min([int](1000 * $script:scale), $scr.Height - 60)
    $wx = [Math]::Max(10, [int](($scr.Width - $ww) / 2))
    $wy = [Math]::Max(8, [int](($scr.Height - $wh) / 3))
    [void][RN]::SetWindowPos($hwnd, [IntPtr]::Zero, $wx, $wy, $ww, $wh, 0x0040)
    Start-Sleep -Seconds 2
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)

    # ── 3. UIA / 鼠标 / 截图助手 ────────────────────────────────────────
    function Find-All {
        return $script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    }
    function Find-Contains([string]$frag) {
        foreach ($e in (Find-All)) {
            if ($e.Current.Name -and $e.Current.Name.Contains($frag)) { return $e }
        }
        return $null
    }
    function Find-Last-Contains([string]$frag) {
        # 导航树节点与窗格行同名（如「项目资料」）：DOM 里窗格在后，取最后匹配
        $last = $null
        foreach ($e in (Find-All)) {
            if ($e.Current.Name -and $e.Current.Name.Contains($frag)) { $last = $e }
        }
        return $last
    }
    function Wait-Find([string]$frag, [int]$sec) {
        for ($i = 0; $i -lt ($sec * 4); $i++) {
            $e = Find-Last-Contains $frag
            if ($e) { return $e }
            Start-Sleep -Milliseconds 250
        }
        return $null
    }
    function Wait-Row([string]$frag, [int]$sec) {
        # 窗格行 vs 导航树节点同名（「项目资料」）：树在左侧栏、行在主区，取 Left 最大者
        for ($i = 0; $i -lt ($sec * 4); $i++) {
            $best = $null; $bestL = -1.0
            foreach ($e in (Find-All)) {
                if ($e.Current.Name -and $e.Current.Name.Contains($frag)) {
                    $l = $e.Current.BoundingRectangle.Left
                    if ($l -gt $bestL) { $best = $e; $bestL = $l }
                }
            }
            if ($best) { return $best }
            Start-Sleep -Milliseconds 250
        }
        return $null
    }
    function Center($el) {
        $b = $el.Current.BoundingRectangle
        return @([int](($b.Left + $b.Right) / 2), [int](($b.Top + $b.Bottom) / 2))
    }
    function Click-Center($el) {
        $c = Center $el
        [RN]::SetCursorPos($c[0], $c[1]) | Out-Null
        Start-Sleep -Milliseconds 140
        [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
        [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 220
    }
    function RClick-Center($el) {
        $c = Center $el
        [RN]::SetCursorPos($c[0], $c[1]) | Out-Null
        Start-Sleep -Milliseconds 140
        [RN]::mouse_event(8, 0, 0, 0, [UIntPtr]::Zero)   # RIGHTDOWN
        [RN]::mouse_event(16, 0, 0, 0, [UIntPtr]::Zero)  # RIGHTUP
        Start-Sleep -Milliseconds 350
    }
    function Send-Key([string]$keys) {
        [System.Windows.Forms.SendKeys]::SendWait($keys)
        Start-Sleep -Milliseconds 160
    }
    function Get-Edits {
        # 窗格地址栏收起态是 32px 宽的 <input>，DOM 序 = 布局树 DFS 序 = 窗格序
        $list = @()
        foreach ($e in (Find-All)) {
            if ($e.Current.ControlType.ProgrammaticName -eq "ControlType.Edit") { $list += $e }
        }
        return $list
    }
    function Wait-Edits([int]$need, [int]$sec) {
        # 等地址栏 Edit 元素挂满（启动后各窗格挂载有先后，2026-12-02 实测
        # 启动即用可能只找到 3/4 个）
        for ($i = 0; $i -lt ($sec * 4); $i++) {
            $edits = Get-Edits
            if ($edits.Count -ge $need) { return $edits }
            Start-Sleep -Milliseconds 250
        }
        return (Get-Edits)
    }
    function Set-Clip-Retry([string]$text) {
        # 应用自身的剪贴板历史监听器会短暂持有剪贴板锁，Set-Clipboard 需重试
        # （150% 界面缩放 + 场景密集时争用更频，2026-12-02 从 6 次提到 15 次）
        for ($i = 0; $i -lt 15; $i++) {
            try { Set-Clipboard -Value $text; return $true } catch { Start-Sleep -Milliseconds 450 }
        }
        return $false
    }
    function Nav-Idx([int]$idx, [string]$path, [string]$expectFrag) {
        # 目标目录已在窗格内（前置场景导航过）直接跳过：省时且免剪贴板争用。
        # Wait-Row 取 Right 最大者 = 主区行（导航树节点在左侧不会误判）
        if ($expectFrag -and (Wait-Row $expectFrag 2)) { return }
        $leaf = Split-Path $path -Leaf
        # 导航生效验证：无 frag 时读地址栏 Edit 值（ValuePattern；收起态输入框
        # 恒持当前路径，UIA 转储可证）——粘贴静默失败曾让后续场景整段错位
        # （2026-12-04 split/duplicates 两轮实测）；有 frag 走既有 frag 等待
        $verify = {
            param([int]$waitMs)
            $end = [DateTime]::Now.AddMilliseconds($waitMs)
            while ([DateTime]::Now -lt $end) {
                try {
                    $e2 = (Get-Edits)
                    if ($e2.Count -gt $idx) {
                        $val = $e2[$idx].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
                        if ($val -and ($val.Contains($path) -or $val.Contains($leaf))) { return $true }
                    }
                } catch {}
                Start-Sleep -Milliseconds 400
            }
            return $false
        }
        $navOnce = {
            $e3 = (Get-Edits)
            if ($e3.Count -le $idx) { return $false }
            $e3[$idx].SetFocus()
            Start-Sleep -Milliseconds 450
            if (-not (Set-Clip-Retry $path)) { throw "剪贴板持续被锁" }
            Start-Sleep -Milliseconds 250
            Send-Key "^a"
            Send-Key "^v"
            Start-Sleep -Milliseconds 250
            Send-Key "{ENTER}"
            return $true
        }
            if (-not (& $navOnce)) { throw "地址栏不可寻址（导航时）" }
            Start-Sleep -Milliseconds 1300
            if ($expectFrag) {
                for ($i = 0; $i -lt 16; $i++) {
                    if (Find-Last-Contains $expectFrag) { return }
                    Start-Sleep -Milliseconds 400
                }
            } else {
                if (& $verify 5000) { return }
            }
        # 未见目标：整体重试一次（粘贴/回车偶发丢失）
        Write-Host "  retry nav: $path"
        if (-not (& $navOnce)) { throw "地址栏不可寻址(重试)" }
        Start-Sleep -Milliseconds 1500
        if ($expectFrag) {
            for ($i = 0; $i -lt 10; $i++) {
                if (Find-Last-Contains $expectFrag) { return }
                Start-Sleep -Milliseconds 400
            }
        } else {
            $null = & $verify 6000
        }
    }
    # ── 截图（DWM 扩展框架边界 + 圆角蒙版，2026-11-24 无黑边口径） ──────
    function Apply-RoundMask([System.Drawing.Bitmap]$bmp, [int]$r) {
        if ($r -le 0) { return $bmp }
        $w = $bmp.Width; $h = $bmp.Height
        $out = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $g = [System.Drawing.Graphics]::FromImage($out)
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $d = $r * 2
        $path.AddArc(0, 0, $d, $d, 180, 90)
        $path.AddArc($w - $d - 1, 0, $d, $d, 270, 90)
        $path.AddArc($w - $d - 1, $h - $d - 1, $d, $d, 0, 90)
        $path.AddArc(0, $h - $d - 1, $d, $d, 90, 90)
        $path.CloseFigure()
        $g.SetClip($path)
        $g.DrawImage($bmp, 0, 0, $w, $h)
        $g.Dispose(); $path.Dispose(); $bmp.Dispose()
        return $out
    }
    function Shot-Hwnd([string]$name, [IntPtr]$h) {
        [void][RN]::SetForegroundWindow($h)
        Start-Sleep -Milliseconds 300
        # 光标停到屏幕角落：防 hover tooltip / 指针混入截图
        [RN]::SetCursorPos(2, 2) | Out-Null
        Start-Sleep -Milliseconds 200
        $wr = New-Object RN+RECT
        [RN]::GetWindowRect($h, [ref]$wr) | Out-Null
        $er = New-Object RN+RECT
        [RN]::DwmGetWindowAttribute($h, 9, [ref]$er, 16) | Out-Null   # DWMWA_EXTENDED_FRAME_BOUNDS
        $fw = $wr.R - $wr.L; $fh = $wr.B - $wr.T
        $full = New-Object System.Drawing.Bitmap($fw, $fh)
        $g = [System.Drawing.Graphics]::FromImage($full)
        $hdc = $g.GetHdc()
        [void][RN]::PrintWindow($h, $hdc, 2)
        $g.ReleaseHdc($hdc); $g.Dispose()
        $x = [Math]::Max(0, $er.L - $wr.L); $y = [Math]::Max(0, $er.T - $wr.T)
        $w = [Math]::Min($fw - $x, $er.R - $er.L); $h2 = [Math]::Min($fh - $y, $er.B - $er.T)
        $crop = New-Object System.Drawing.Bitmap($w, $h2)
        $g2 = [System.Drawing.Graphics]::FromImage($crop)
        $g2.DrawImage($full, (New-Object System.Drawing.Rectangle(0, 0, $w, $h2)), (New-Object System.Drawing.Rectangle($x, $y, $w, $h2)), [System.Drawing.GraphicsUnit]::Pixel)
        $g2.Dispose(); $full.Dispose()
        $crop = Apply-RoundMask $crop $script:winRadius
        $crop.Save((Join-Path $FullDir "full-$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
        return @{ Bmp = $crop; OffL = $er.L; OffT = $er.T; W = $w; H = $h2 }
    }
    function Shot-Window([string]$name) { Shot-Hwnd $name $hwnd }
    function Find-OnScreenWin([string]$title) {
        # 按 PID+标题找「落在主屏可见区内」的顶层窗；屏外停靠/被启动挪位的
        # 预热伴生窗（-32000 等）不算——用于剪贴板浮窗/贴图窗等伴生窗的
        # 「真上屏」判定（IsWindowVisible 对屏外停靠窗恒真）
        foreach ($w in ([RWinEnum]::ByPid($proc.Id))) {
            if ($w[1] -ne $title) { continue }
            $r = New-Object RN+RECT
            [RN]::GetWindowRect([IntPtr][int64]$w[0], [ref]$r) | Out-Null
            $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
            if ($r.R -gt $b.Left -and $r.L -lt $b.Right -and $r.B -gt $b.Top -and $r.T -lt $b.Bottom) { return [IntPtr][int64]$w[0] }
        }
        return [IntPtr]::Zero
    }
    function Find-PinWin {
        # 贴图窗独立标题「X-Dir 贴图」（非「X-Dir 截图」——2026-12-06 三轮
        # 翻车后日志实锤：贴图窗每轮都建成并 show，旧轮询按截图标题找从未
        # 命中），全 PID 枚举即得
        foreach ($w in ([RWinEnum]::ByPid($proc.Id))) {
            if ($w[1] -eq "X-Dir 贴图") { return [IntPtr][int64]$w[0] }
        }
        return [IntPtr]::Zero
    }
    function Close-ClipWindow {        # 收剪贴板浮窗：页内点「关闭」钮（状态无关、不依赖 OS 焦点——实测
        # SetForegroundWindow+Esc 对失焦/常驻态浮窗不可靠）。两轮不成就再查
        # 一次，仍在屏 = 失败（调用方记 FAIL）
        for ($try = 0; $try -lt 2; $try++) {
            if ((Find-OnScreenWin "X-Dir 剪贴板") -eq [IntPtr]::Zero) { return $true }
            $prev = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                $null = (node (Join-Path $PSScriptRoot "cdp-eval.mjs") "9223" "-c" '(()=>{const b=document.querySelector(`.np-winbtn-close`);if(!b)return 0;b.click();return 1;})()' "X-Dir 剪贴板" 2>&1 | Out-String).Trim()
            } finally { $ErrorActionPreference = $prev }
            Start-Sleep -Milliseconds 700
        }
        return ((Find-OnScreenWin "X-Dir 剪贴板") -eq [IntPtr]::Zero)
    }
    function Shot-Region([int]$x, [int]$y, [int]$w, [int]$h, [string]$name) {
        # 主屏 DC 区域抓帧：真实合成像素（透明/阴影/圆角保真，光标不入镜）。
        # 贴图窗专用——PrintWindow 对透明 pad 渲染成不透明黑，唯有屏幕 DC
        # 能保住四周投影
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        if ($x -lt $b.Left) { $w += $x - $b.Left; $x = $b.Left }
        if ($y -lt $b.Top) { $h += $y - $b.Top; $y = $b.Top }
        if ($x + $w -gt $b.Right) { $w = $b.Right - $x }
        if ($y + $h -gt $b.Bottom) { $h = $b.Bottom - $y }
        if ($w -le 0 -or $h -le 0) { throw "Shot-Region 矩形非法: $name" }
        $bmp = New-Object System.Drawing.Bitmap($w, $h)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($x, $y, 0, 0, [System.Drawing.Size]::new($w, $h))
        $g.Dispose()
        $bmp.Save((Join-Path $ShotDir "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        Write-Host "  shot ok: $name.png ($($w)x$($h) 屏幕 DC 区域)"
    }
    function Crop-Exact($shot, $el, [string]$outName) {
        # UIA 矩形 → 截图内坐标，精确裁剪 + 对话框圆角蒙版（贴合边框，不带背景）
        $b = $el.Current.BoundingRectangle
        $x = [int][Math]::Max(0, $b.Left - $shot.OffL)
        $y = [int][Math]::Max(0, $b.Top - $shot.OffT)
        $w = [int][Math]::Min($shot.W - $x, [int]($b.Right - $b.Left))
        $h = [int][Math]::Min($shot.H - $y, [int]($b.Bottom - $b.Top))
        if ($w -le 0 -or $h -le 0) { Write-Host "  FAIL: 裁剪矩形非法"; return $false }
        $crop = New-Object System.Drawing.Bitmap($w, $h)
        $g = [System.Drawing.Graphics]::FromImage($crop)
        $g.DrawImage($shot.Bmp, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), (New-Object System.Drawing.Rectangle($x, $y, $w, $h)), [System.Drawing.GraphicsUnit]::Pixel)
        $g.Dispose()
        $crop = Apply-RoundMask $crop $script:dlgRadius
        $crop.Save((Join-Path $ShotDir $outName), [System.Drawing.Imaging.ImageFormat]::Png)
        $crop.Dispose()
        Write-Host "  shot ok: $outName (${w}x${h})"
        return $true
    }

    # ── 4. 场景执行 ────────────────────────────────────────────────────
    # CDP 直调 DOM（--remote-debugging-port=9223 + tools/cdp-eval.mjs）：
    # 行级操作（点击选中/右键菜单）比坐标法稳，不受 DPI/缩放/行高漂移影响。
    # node 写 stderr 时 PS5.1 会在 EAP=Stop 下直接抛「首行」错误把真实报错
    # 吞掉——包一层 EAP=Continue 合并输出，错误文本随返回值透出
    $script:cdp = { param($js)
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try { return (node (Join-Path $PSScriptRoot "cdp-eval.mjs") "9223" "-c" $js 2>&1 | Out-String).Trim() }
        finally { $ErrorActionPreference = $prev }
    }
    function Invoke-El($el) {
        try {
            $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
            return $true
        } catch {}
        # 兜底用坐标点击，绝不用 Enter——焦点若落在文件行上，Enter 会用默认
        # 程序打开该文件（2026-12-02 实测把演示 PDF 拉进了 WPS PDF 并长期锁文件）
        try {
            $null = Click-Center $el
            return $true
        } catch {}
        return $false
    }
    function RClick-At([int]$x, [int]$y) {
        [RN]::SetCursorPos($x, $y) | Out-Null
        Start-Sleep -Milliseconds 160
        [RN]::mouse_event(8, 0, 0, 0, [UIntPtr]::Zero)
        [RN]::mouse_event(16, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 350
    }
    function Click-Row([string]$frag, [int]$sec) {
        # 单击选中一行（窗格非活动时首击激活、再击选中）
        $row = Wait-Row $frag $sec
        if (-not $row) { throw "行未找到: $frag" }
        $null = Click-Center $row
        Start-Sleep -Milliseconds 300
        $row = Wait-Row $frag 4
        if ($row) { $null = Click-Center $row }
        Start-Sleep -Milliseconds 350
        return $true
    }
    function Menu-Invoke([string]$item, [string]$rowFrag) {
        # 右键行 → 菜单出现目标项 → UIA Invoke。优先 CDP 对行元素派发
        # contextmenu 事件（150% 缩放下坐标右键有命中偏差），失败再走
        # 坐标右键偏移重试兜底
        $mi = $null
        # 动态 JS 一律单引号拼接：双引号会吞反引号（PS 转义符）并搅乱字符串边界
        $jsMenu = '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`' + $rowFrag + '`));if(!r)return false;const b=r.getBoundingClientRect();r.dispatchEvent(new MouseEvent(`contextmenu`,{bubbles:true,cancelable:true,clientX:b.left+b.width/2,clientY:b.top+b.height/2}));return true;})()'
        $null = & $script:cdp $jsMenu
        for ($i = 0; $i -lt 10; $i++) {
            $mi = Wait-Find $item 1
            if ($mi) { break }
            Start-Sleep -Milliseconds 250
        }
        if (-not $mi) {
            foreach ($off in @(0, -28, -56, 28)) {
                $row = Wait-Row $rowFrag 4
                if (-not $row) { throw "行丢失: $rowFrag" }
                $c = Center $row
                RClick-At $c[0] ($c[1] + $off)
                $mi = Wait-Find $item 2
                if ($mi) { break }
                Send-Key "{ESC}"
                Start-Sleep -Milliseconds 350
            }
        }
        if (-not $mi) { throw "菜单项未找到: $item" }
        if (-not (Invoke-El $mi)) { throw "菜单项无法执行: $item" }
        Start-Sleep -Milliseconds 500
    }
    function Select-First-Row {
        Send-Key "{ESC}"
        Start-Sleep -Milliseconds 220
        Send-Key "{HOME}"
        Start-Sleep -Milliseconds 350
    }
    $script:pass = 0; $script:fail = 0

    # ── 4.1 主界面场景 ─────────────────────────────────────────────────
    # main：出厂 2×2，四窗格各指一个演示子目录，#1 选中一行
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "main")) {
        Write-Host "== main"
        try {
            # 预置 activeScheme 后启动即 1+2 演示方案（只有 3 个地址栏 Edit）；
            # 主图要先点「默认方案」卡切回出厂 2×2，与 layout 场景（1+2）各司其职。
            # 卡名包含匹配 + 点后验证（地址栏 Edit ≥4）+ 失败重试：首启时序下
            # 卡元素可能晚挂载/点击偶发落空（2026-12-04 实测一轮全灭于此）
            $okCard = $false
            for ($attempt = 0; $attempt -lt 3 -and -not $okCard; $attempt++) {
                $defCard = $null
                for ($i = 0; $i -lt 12 -and -not $defCard; $i++) {
                    foreach ($e in (Find-All)) {
                        if ($e.Current.Name -and $e.Current.Name.Contains("默认方案")) { $defCard = $e; break }
                    }
                    if (-not $defCard) { Start-Sleep -Milliseconds 250 }
                }
                if (-not $defCard) { break }
                $null = Click-Center $defCard
                Start-Sleep -Milliseconds 1500
                if ((Get-Edits).Count -ge 4) { $okCard = $true }
            }
            if (-not $okCard) {
                try {
                    $shotF = Shot-Window "main-FAIL"
                    $shotF.Bmp.Save((Join-Path $FullDir "full-main-FAIL.png"), [System.Drawing.Imaging.ImageFormat]::Png)
                    $shotF.Bmp.Dispose()
                } catch {}
                throw "默认方案卡未生效（重试 3 轮地址栏仍不足 4 个，诊断帧 full-main-FAIL.png）"
            }
            Nav-Idx 0 "$Demo\PDF 报告" "审计报告"
            Nav-Idx 1 "$Demo\图片素材" "封面设计"
            Nav-Idx 2 "$Demo\报表" "销售明细"
            Nav-Idx 3 "$Demo\项目资料" "项目概算"
            $edits = Get-Edits
            if ($edits.Count -lt 1) { throw "窗格 #1 地址栏丢失" }
            $edits[0].SetFocus()
            Start-Sleep -Milliseconds 400
            Select-First-Row
            $shot = Shot-Window "main"
            $shot.Bmp.Save((Join-Path $ShotDir "main.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: main.png"
            $script:pass++
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # preview：报表目录选中 演示表格.xlsx → Space 唤起快速预览（xlsx 网格）
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "preview")) {
        Write-Host "== preview"
        try {
            # 强制导航（expectFrag 留空跳过"已在目标"探测）：预置演示方案后 3 号
            # 窗格常驻报表目录，同名行会让探测误判；CDP 点行取 DOM 序首个 = 1 号
            # 窗格，不受多窗格同名干扰
            Nav-Idx 0 "$Demo\报表" ""
            # 真实坐标单击行（单击=选中+激活窗格+焦点离开地址栏；不可用 CDP 合成
            # 点击——不转移焦点，Space 会被地址栏输入框吞掉，预览永远打不开；
            # 也不可双击——会经默认程序打开文件拉起 WPS）。Wait-Row 取最右匹配，
            # 1+2 布局下可能点到 3 号窗格的同名行——预览浮层与窗格无关，等效
            $row = Wait-Row "演示表格" 8
            if (-not $row) { throw "行未找到: 演示表格" }
            $c = Center $row
            [RN]::SetCursorPos($c[0], $c[1]) | Out-Null
            Start-Sleep -Milliseconds 140
            [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
            [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 400
            # 过程前帧：行已选中、预览未开（镜头 3「空格前 → 空格后」对比用）
            $row = Wait-Row "演示表格" 6
            if (-not $row) { throw "行未找到: 演示表格" }
            $c = Center $row
            [RN]::SetCursorPos($c[0], $c[1]) | Out-Null
            Start-Sleep -Milliseconds 140
            [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
            [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 400
            $shot = Shot-Window "preview-before"
            $shot.Bmp.Save((Join-Path $ShotDir "preview-before.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: preview-before.png"
            # 3 轮尝试：点行 → Space → 轮询 .np-pv 在场。偶发首击只激活未选中、
            # 或 Space 被焦点处吞掉时，下一轮补点补键（2026-12-04 实测必要）
            $pvOpen = $false
            for ($attempt = 1; $attempt -le 3 -and -not $pvOpen; $attempt++) {
                $row = Wait-Row "演示表格" 6
                if (-not $row) { throw "行未找到: 演示表格" }
                $c = Center $row
                [RN]::SetCursorPos($c[0], $c[1]) | Out-Null
                Start-Sleep -Milliseconds 140
                [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
                [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 400
                Send-Key " "
                for ($i = 0; $i -lt 6; $i++) {
                    $pv = & $script:cdp '(()=>{const p=document.querySelector(`.np-pv`);return p?`open`:`closed`;})()'
                    Write-Host "  try$attempt t+$($i*500)ms pv=$pv"
                    if ($pv -match "open") { $pvOpen = $true; break }
                    Start-Sleep -Milliseconds 500
                }
            }
            if ($pvOpen) {
                # 等表格网格渲染出首格文本再拍
                $null = Wait-Find "费用汇总" 10
                Start-Sleep -Milliseconds 900
            } else {
                Write-Host "  WARN: 预览未能保持打开，改拍目录态"
            }
            $shot = Shot-Window "preview"
            $shot.Bmp.Save((Join-Path $ShotDir "preview.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: preview.png"
            $script:pass++
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 500
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # context：PDF 报告选中行右键菜单展开。UIA 坐标右键在该场景下不触发菜单
    # （2026-11-24 实测 4 偏移全空），改 CDP 对行元素派发 contextmenu 事件，
    # 以 .np-ctx-pop 在场为开菜单凭证；菜单必须在场才拍
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "context")) {
        Write-Host "== context"
        try {
            Nav-Idx 0 "$Demo\PDF 报告" "审计报告"
            Select-First-Row
            # 本场景固定 100% 缩放（Ctrl+0）：PDF 行的右键菜单 20+ 项，1.5 倍
            # 缩放下菜单比视口还高、任何锚点都溢出窗口顶被裁切；100% + 锚首行
            # 才能整单向下展开入镜（与 2026-11-24 README 版口径一致）。建议单独
            # 一轮运行本场景（-Scenarios context），避免缩放切换污染其他场景
            Send-Key "^0"
            Start-Sleep -Milliseconds 1200
            $cdp = $script:cdp
            $sel = & $cdp '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`2026年度审计报告`));if(!r)return false;r.click();return true;})()'
            if (-not ($sel -match "true")) { throw "行元素未找到（CDP）" }
            Start-Sleep -Milliseconds 400
            $ok = & $cdp '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`2026年度审计报告`));if(!r)return false;const b=r.getBoundingClientRect();r.dispatchEvent(new MouseEvent(`contextmenu`,{bubbles:true,cancelable:true,clientX:b.left+b.width/2,clientY:b.top+b.height/2}));return true;})()'
            if (-not ($ok -match "true")) { throw "行元素未找到（CDP）" }
            $present = $false
            for ($i = 0; $i -lt 12; $i++) {
                # .np-ctx = 右键菜单本体容器（.np-ctx-pop 是子菜单飞出层，不开箱即不存在）
                $r = & $cdp '!!document.querySelector(`.np-ctx`)'
                if ($r -match "true") { $present = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $present) { throw "右键菜单未出现（CDP）" }
            Start-Sleep -Milliseconds 400
            $shot = Shot-Window "context"
            $shot.Bmp.Save((Join-Path $ShotDir "context-menu.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: context-menu.png"
            $script:pass++
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 500
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # sidebar：暂存区收 3 个文件后整窗（布局方案两卡 + 暂存区）
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "sidebar")) {
        Write-Host "== sidebar"
        try {
            # 强制导航 + CDP 点行（同 preview 场景：3 号窗格常驻报表会同名干扰）
            Nav-Idx 0 "$Demo\报表" ""
            $cdp = $script:cdp
            foreach ($f in @("1月销售明细", "2月销售明细", "演示表格")) {
                $jsClick = '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`' + $f + '`));if(!r)return false;r.click();return true;})()'
                $null = & $cdp $jsClick
                Start-Sleep -Milliseconds 300
                Menu-Invoke "添加到暂存区" $f
            }
            Start-Sleep -Milliseconds 800
            $shot = Shot-Window "sidebar"
            $shot.Bmp.Save((Join-Path $ShotDir "sidebar.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: sidebar.png"
            $script:pass++
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # gsearch：全盘搜索页，查询限定演示目录（防私盘内容入镜）。
    # 驱动走 CDP（--remote-debugging-port + tools/cdp-eval.mjs）：SendKeys 合成键
    # 触发不了 RegisterHotKey 全局热键、UIA Invoke 对该钮不生效（2026-11-24 实测），
    # JS 直调 DOM click / 原生 setter 输入是最短通路。查询 = 裸路径词（含 \ 即
    # 路径子串匹配，matcher.rs §词法；带引号会变名称短语语法，匹配不到路径）
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "gsearch")) {
        Write-Host "== gsearch"
        try {
            $cdp = { param($js) (node (Join-Path $PSScriptRoot "cdp-eval.mjs") "9223" "-c" $js 2>&1) }
            $open = & $cdp 'document.querySelector(`[data-tb=search]`).click();1'
            if (-not ($open -match "1")) { throw "CDP 不可达: $open" }
            $ok = $false
            for ($i = 0; $i -lt 20; $i++) {
                $r = & $cdp '!!document.querySelector(`.np-gsearchpage`)'
                if ($r -match "true") { $ok = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $ok) { throw "全盘搜索页未打开" }
            Start-Sleep -Milliseconds 600
            # 过程前帧：搜索页刚开、查询为空（镜头 2「输入前 → 输入后」对比用）
            $shot = Shot-Window "gsearch-empty"
            $shot.Bmp.Save((Join-Path $ShotDir "gsearch-empty.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: gsearch-empty.png"
            $null = & $cdp '(()=>{const i=document.querySelector(`.np-gsearch-input input`);if(!i)return false;const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`E:\xdir-demo`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return true;})()'
            $ok = $false
            for ($i = 0; $i -lt 96; $i++) {
                $r = & $cdp '[...document.querySelectorAll(`.np-row`)].some(r=>r.textContent.includes(String.raw`审计报告`))'
                if ($r -match "true") { $ok = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $ok) { throw "搜索结果未出现（24s）" }
            Start-Sleep -Milliseconds 800
            $clicked = & $cdp '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`PDF 报告`));if(!r)return false;r.click();return true;})()'
            if (-not ($clicked -match "true")) { throw "结果行点击失败: PDF 报告" }
            Start-Sleep -Milliseconds 1500
            # 晃一下光标清掉残留 tooltip（gsearch 首拍顶栏下悬着路径提示泡）
            [RN]::SetCursorPos(960, 540) | Out-Null
            Start-Sleep -Milliseconds 150
            [RN]::SetCursorPos(2, 2) | Out-Null
            Start-Sleep -Milliseconds 700
            $shot = Shot-Window "gsearch"
            $shot.Bmp.Save((Join-Path $ShotDir "gsearch.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: gsearch.png"
            $script:pass++
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 600
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # gsearch-pinyin（宣传文档专用，仅显式点名运行）：拼音检索场景。
    # 查询 = 路径词圈定演示目录 + 名称词拼音首字母 `bg`（报告/表格），
    # AND 语义（matcher.rs §词法：全部名称词命中名称 AND 全部路径词命中完整
    # 路径，名称词走 pinyin 读音子串/首字母通道），命中汉字高亮；点「演示表格」
    # 行让右栏内嵌预览渲染真实 xlsx 网格，一屏同框「输入拼音 → 秒出结果 → 即刻预览」。
    if ($Scenarios -and ($Scenarios.Split(",") -contains "gsearch-pinyin")) {
        Write-Host "== gsearch-pinyin"
        try {
            $cdp = $script:cdp
            # 幂等开门：页已在场（上场景残留）就不点开关钮，防 toggle 点成关闭。
            # 返回值只用数字——带引号的字面量经 PS→node 原生参数传递会被吞引号，
            # 页面里变成裸标识符直接 ReferenceError（2026-12-02 两轮实测）
            $st = & $cdp '(()=>{const p=document.querySelector(`.np-gsearchpage`);if(p)return 1;const b=document.querySelector(`[data-tb=search]`);if(!b)return 0;b.click();return 2;})()'
            if ($st -match "0") { throw "搜索钮缺失（data-tb=search 不在场）" }
            if ($st -notmatch "1|2") { throw "CDP 不可达或开门失败: $st" }
            $ok = $false
            for ($i = 0; $i -lt 20; $i++) {
                $r = & $cdp '!!document.querySelector(`.np-gsearchpage`)'
                if ($r -match "true") { $ok = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $ok) { throw "全盘搜索页未打开" }
            Start-Sleep -Milliseconds 600
            $set = & $cdp '(()=>{const i=document.querySelector(`.np-gsearch-input input`);if(!i)return 0;const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`E:\xdir-demo bg`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return 1;})()'
            if (-not ($set -match "1")) { throw "查询输入失败: $set" }
            $ok = $false
            for ($i = 0; $i -lt 96; $i++) {
                $r = & $cdp '[...document.querySelectorAll(`.np-row`)].some(r=>r.textContent.includes(String.raw`演示表格`))'
                if ($r -match "true") { $ok = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $ok) { throw "拼音搜索结果未出现（24s）" }
            Start-Sleep -Milliseconds 800
            $clicked = & $cdp '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`演示表格`));if(!r)return false;r.click();return true;})()'
            if (-not ($clicked -match "true")) { throw "结果行点击失败: 演示表格" }
            Start-Sleep -Milliseconds 1500
            # 晃一下光标清掉残留 tooltip（同 gsearch 场景口径）
            [RN]::SetCursorPos(960, 540) | Out-Null
            Start-Sleep -Milliseconds 150
            [RN]::SetCursorPos(2, 2) | Out-Null
            Start-Sleep -Milliseconds 700
            $shot = Shot-Window "gsearch-pinyin"
            $shot.Bmp.Save((Join-Path $ShotDir "gsearch-pinyin.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: gsearch-pinyin.png"
            $script:pass++
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 600
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # customize：顶栏「定制」钮 → 整页菜单/工具栏编辑器
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "customize")) {
        Write-Host "== customize"
        try {
            # 预清 ESC（上一场景可能残留搜索页/浮层，定制钮只在主界面顶栏）
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 600
            $btn = $null
            for ($i = 0; $i -lt 12 -and -not $btn; $i++) {
                foreach ($e in (Find-All)) {
                    if ($e.Current.ControlType.ProgrammaticName -eq "ControlType.Button" -and $e.Current.Name -eq "定制") { $btn = $e; break }
                }
                if (-not $btn) { Start-Sleep -Milliseconds 250 }
            }
            if (-not $btn) { throw "定制按钮未找到" }
            if (-not (Invoke-El $btn)) { throw "定制按钮无法执行" }
            $null = Wait-Find "功能库" 8
            Start-Sleep -Milliseconds 1200
            $shot = Shot-Window "customize"
            $shot.Bmp.Save((Join-Path $ShotDir "customize.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: customize.png"
            $script:pass++
            $back = Find-Contains "返回主界面"
            if ($back) { $null = Click-Center $back }
            Start-Sleep -Milliseconds 900
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # settings：顶栏「设置」钮 → 设置浮窗（外观 tab，出厂状态）
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "settings")) {
        Write-Host "== settings"
        try {
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 600
            $btn = $null
            for ($i = 0; $i -lt 12 -and -not $btn; $i++) {
                foreach ($e in (Find-All)) {
                    if ($e.Current.ControlType.ProgrammaticName -eq "ControlType.Button" -and $e.Current.Name -eq "设置") { $btn = $e; break }
                }
                if (-not $btn) { Start-Sleep -Milliseconds 250 }
            }
            if (-not $btn) { throw "设置按钮未找到" }
            if (-not (Invoke-El $btn)) { throw "设置按钮无法执行" }
            $null = Wait-Find "界面缩放" 8
            Start-Sleep -Milliseconds 900
            $shot = Shot-Window "settings"
            $shot.Bmp.Save((Join-Path $ShotDir "settings.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: settings.png"
            $script:pass++
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 500
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # layout：应用预置「演示方案」（1+2 布局，窗格路径随方案恢复）
    if (-not $Scenarios -or ($Scenarios.Split(",") -contains "layout")) {
        Write-Host "== layout"
        try {
            $card = Wait-Find "演示方案" 6
            if (-not $card) { throw "演示方案卡片未找到" }
            $null = Click-Center $card
            $null = Wait-Row "封面设计" 8
            Start-Sleep -Milliseconds 1200
            $shot = Shot-Window "layout"
            $shot.Bmp.Save((Join-Path $ShotDir "layout.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: layout.png"
            $script:pass++
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # clip（宣传文档专用，仅显式点名运行）：剪贴板历史浮窗，3 帧全流程
    # （复制 → 入库 → 搜索 → 粘贴到输入窗口）。先种演示口径条目
    # （文本/链接/存在路径/位图四型真写系统剪贴板，watcher 真事件自动入库；
    # 位图取演示树图片素材真图降采样，与手册演示数据同源），CDP 点顶栏
    # 「剪贴板历史」钮唤出浮窗 → 摆位工作区右侧 → 整窗帧；再 CDP 点搜索
    # 图标展开、原生 setter 直写拼音首字母 `ys` 拍「输入即搜索」帧；最后
    # 收浮窗 → 起空白记事本收焦 → 重新唤出（呼出时前台 = 粘贴目标）→
    # 合成 keydown 选中演示文本条目 + Enter 直接粘贴 → PrintWindow 记事本
    # 成帧。Esc 收词清空不可靠，浮窗收场一律页内点关闭钮
    if ($Scenarios -and ($Scenarios.Split(",") -contains "clip")) {
        Write-Host "== clip"
        $clipH = [IntPtr]::Zero
        $npPid = 0
        try {
            $cdpT = { param($js, $title, $idx)
                $prev = $ErrorActionPreference
                $ErrorActionPreference = "Continue"
                try { return (node (Join-Path $PSScriptRoot "cdp-eval.mjs") "9223" "-c" $js $title $idx 2>&1 | Out-String).Trim() }
                finally { $ErrorActionPreference = $prev }
            }
            Set-Clipboard -Value "四季度内控评价意见：整改完成率 100%，缺陷已全部闭环。"
            Start-Sleep -Milliseconds 600
            Set-Clipboard -Value "https://github.com/wwc9/x-dir"
            Start-Sleep -Milliseconds 600
            Set-Clipboard -Value "$Demo\报表\演示表格.xlsx"
            Start-Sleep -Milliseconds 600
            # 位图种子先降采样：入护栏 = 位图 20MB 上限，3578×1989 原图直贴
            # DIB ≈ 28.5MB 必被静默跳过（2026-12-06 首轮实测 3 条 = 图片缺席）
            $seedImg = [System.Drawing.Image]::FromFile("$Demo\图片素材\产品图-01.png")
            $edge = [Math]::Max($seedImg.Width, $seedImg.Height)
            $sk = [Math]::Min(1.0, 1600.0 / $edge)
            $sw = [Math]::Max(1, [int]($seedImg.Width * $sk)); $sh = [Math]::Max(1, [int]($seedImg.Height * $sk))
            $seedBmp = New-Object System.Drawing.Bitmap($sw, $sh)
            $sg = [System.Drawing.Graphics]::FromImage($seedBmp)
            $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $sg.DrawImage($seedImg, 0, 0, $sw, $sh)
            $sg.Dispose(); $seedImg.Dispose()
            [System.Windows.Forms.Clipboard]::SetImage($seedBmp)
            Start-Sleep -Milliseconds 1500   # 位图入库含缩略编码，留足余量
            # 幂等开门：屏上已见浮窗（上场景残留）就不再点 toggle（防点成关闭）
            $clipH = Find-OnScreenWin "X-Dir 剪贴板"
            if ($clipH -eq [IntPtr]::Zero) {
                $click = & $script:cdp '(()=>{const b=[...document.querySelectorAll(`button`)].find(x=>x.dataset.tip===String.raw`剪贴板历史`);if(!b)return 0;b.click();return 1;})()'
                if (-not ($click -match "1")) { throw "剪贴板历史钮点击失败: $click" }
                for ($i = 0; $i -lt 20 -and $clipH -eq [IntPtr]::Zero; $i++) {
                    Start-Sleep -Milliseconds 250
                    $clipH = Find-OnScreenWin "X-Dir 剪贴板"
                }
                if ($clipH -eq [IntPtr]::Zero) { throw "剪贴板浮窗未上屏" }
            }
            Start-Sleep -Milliseconds 1200   # 首焦点放行数据通道 + 行渲染余量
            # 摆位：工作区右侧（呼出默认屏居中，统一摆右侧构图稳定）。物理
            # 尺寸按主窗 DPI 换算逻辑值——4K@200% 下 560 物理仅 280 逻辑，
            # 低于浮窗 min 360×300，行全都截断（首轮实测）
            $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
            $cw = [Math]::Min(520 * $script:scale, $wa.Width - 120)
            $chh = [Math]::Min(700 * $script:scale, $wa.Height - 120)
            [void][RN]::SetWindowPos($clipH, [IntPtr]::Zero, $wa.Right - $cw - 60, $wa.Top + 56, $cw, $chh, 0x0040)
            Start-Sleep -Milliseconds 800   # resize 防抖 600ms + 虚拟列表重排落定
            $cShot = Shot-Hwnd "clip-history" $clipH
            $cShot.Bmp.Save((Join-Path $ShotDir "clip-history.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $cShot.Bmp.Dispose()
            Write-Host "  shot ok: clip-history.png"
            # 搜索帧：CDP 点搜索图标（np-clip-searchtoggle）展开并聚焦，再经
            # 原生 setter 直写受控输入框（gsearch 场景同款通道）。不走
            # SendKeys：实测合成键进了 "y's"（撇号疑似输入法拦截，拼音匹配
            # 随之失效——2026-12-06 二轮实测）；验证用 textContent（innerText
            # 会在软换行处插 \n，「演示表格」拆成「演示表\n格」恒不命中，首轮
            # 假阴性教训）
            $sOpen = & $cdpT '(()=>{const i=document.querySelector(`.np-clip-searchtoggle`);if(!i)return 0;i.click();return 1;})()' "X-Dir 剪贴板"
            if (-not ($sOpen -match "1")) { throw "搜索图标点击失败: $sOpen" }
            Start-Sleep -Milliseconds 400
            $set = & $cdpT '(()=>{const i=[...document.querySelectorAll(`input`)].find(x=>x.type===String.raw`text`||!x.type);if(!i)return 0;const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`ys`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return 1;})()' "X-Dir 剪贴板"
            if (-not ($set -match "1")) { throw "搜索词写入失败: $set" }
            $sok = $false
            for ($i = 0; $i -lt 16; $i++) {
                $r = & $cdpT '(()=>{const tc=document.body.textContent;return (tc.includes(String.raw`演示表格`)&&!tc.includes(String.raw`github`))?1:0;})()' "X-Dir 剪贴板"
                if ($r -match "1") { $sok = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $sok) {
                # 诊断随报：输入框值（区分「词没写进」与「写了没过滤」）+ 正文摘录
                $diag = & $cdpT '(()=>{const iv=[...document.querySelectorAll(`input`)].map(x=>x.value).join(String.raw`|`);return JSON.stringify({iv:iv,tc:document.body.textContent.slice(0,120)});})()' "X-Dir 剪贴板"
                throw "拼音过滤未生效（ys → 演示表格）：$diag"
            }
            Start-Sleep -Milliseconds 500
            $cShot2 = Shot-Hwnd "clip-search" $clipH
            $cShot2.Bmp.Save((Join-Path $ShotDir "clip-search.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $cShot2.Bmp.Dispose()
            Write-Host "  shot ok: clip-search.png"
            # 粘贴帧：补全「复制 → 入库 → 搜索 → 粘贴到输入窗口」全流程。
            # 直接粘贴目标 = 呼出时刻的前台窗口——先收掉搜索拍残留的浮窗，
            # 起空白记事本收焦作输入窗口，再点顶栏剪贴板钮重新唤出（CDP 点击
            # 不依赖 OS 焦点），合成 keydown 选中演示文本条目（列表序 =
            # 图片/路径/链接/文本，向下三格）、Enter 触发直接粘贴（回写 →
            # 还焦点 → Ctrl+V），最后 PrintWindow 记事本成帧
            if (-not (Close-ClipWindow)) { throw "浮窗收不掉（粘贴帧前置）" }
            # 记事本起真路径（裸 `notepad` 会命中 Win11 应用执行别名，
            # Start-Process 抛「系统找不到所需的全部信息」且 PID 不可信——
            # 2026-12-06 实测）；标题双语匹配（本机 Win11 记事本标题 =
            # 「无标题 - Notepad」，应用语言不随系统 zh-CN）；冷启动 >10s
            # 要给足等待；排除既有记事本窗（粘贴进新开的空白窗，防误捕获
            # 残留窗内容）
            $preNp = @{}
            foreach ($t in @("Notepad", "记事本")) {
                foreach ($w in ([RWinEnum]::ByTitleContains($t))) { $preNp[[int64]$w[0]] = $true }
            }
            $null = Start-Process "$env:SystemRoot\System32\notepad.exe"
            $npH = [IntPtr]::Zero; $npPid = 0
            for ($i = 0; $i -lt 40 -and $npH -eq [IntPtr]::Zero; $i++) {
                Start-Sleep -Milliseconds 500
                foreach ($t in @("Notepad", "记事本")) {
                    foreach ($w in ([RWinEnum]::ByTitleContains($t))) {
                        if ($preNp.ContainsKey([int64]$w[0])) { continue }
                        $npH = [IntPtr][int64]$w[0]; $npPid = [int]$w[2]; break
                    }
                    if ($npH -ne [IntPtr]::Zero) { break }
                }
            }
            if ($npH -eq [IntPtr]::Zero) { throw "记事本窗口未找到（粘贴帧输入窗口缺失；等待 20s）" }
            Write-Host "    粘贴帧：记事本 hwnd=$npH pid=$npPid"
            [void][RN]::SetForegroundWindow($npH)
            Start-Sleep -Milliseconds 400
            $click3 = & $script:cdp '(()=>{const b=[...document.querySelectorAll(`button`)].find(x=>x.dataset.tip===String.raw`剪贴板历史`);if(!b)return 0;b.click();return 1;})()'
            if (-not ($click3 -match "1")) { throw "剪贴板历史钮再次点击失败: $click3" }
            $clipH = [IntPtr]::Zero
            for ($i = 0; $i -lt 20 -and $clipH -eq [IntPtr]::Zero; $i++) {
                Start-Sleep -Milliseconds 250
                $clipH = Find-OnScreenWin "X-Dir 剪贴板"
            }
            if ($clipH -eq [IntPtr]::Zero) { throw "浮窗未重新上屏（粘贴帧）" }
            Write-Host "    粘贴帧：浮窗已重新上屏（粘贴目标=记事本）"
            Start-Sleep -Milliseconds 1200   # 首焦点放行数据通道 + 行渲染
            # 合成 keydown 选中第 4 行（演示文本「内控评价…」）再 Enter 粘贴
            # ——window 级捕获监听不查 isTrusted，无需 OS 焦点
            $null = & $cdpT '(()=>{const kd=(k,t)=>setTimeout(()=>window.dispatchEvent(new KeyboardEvent(`keydown`,{key:k,bubbles:true,cancelable:true})),t);kd(String.raw`ArrowDown`,50);kd(String.raw`ArrowDown`,250);kd(String.raw`ArrowDown`,450);kd(String.raw`Enter`,700);return 1;})()' "X-Dir 剪贴板" 0
            Start-Sleep -Milliseconds 1800   # 回写 → 还焦点 → Ctrl+V 全链路
            if ((Find-OnScreenWin "X-Dir 剪贴板") -ne [IntPtr]::Zero) {
                Write-Host "  WARN: 粘贴后浮窗仍在屏（直接粘贴可能未生效）"
            }
            $npShot = Shot-Hwnd "clip-paste" $npH
            $npShot.Bmp.Save((Join-Path $ShotDir "clip-paste.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $npShot.Bmp.Dispose()
            Write-Host "  shot ok: clip-paste.png"
            $script:pass++
        } catch {
            Write-Host "  FAIL: $($_.Exception.Message)"
            $script:fail++
        } finally {
            # 收场：页内点浮窗关闭钮（Esc 对失焦浮窗不可靠），关不干净记警告
            if (-not (Close-ClipWindow)) { Write-Host "  WARN: 剪贴板浮窗未能收起（污染后续场景/截图）" }
            if ($npPid -gt 0) { taskkill /PID $npPid /T /F 2>&1 | Out-Null }
        }
    }
    # shot（宣传文档专用，仅显式点名运行）：截图会话覆盖层 + 贴图对比构图。
    # 先收走剪贴板浮窗（防入镜），主窗临时撑满工作区（免桌面图标入镜，
    # 拍完还原）→ 造两张数值不同的真表（1月/2月销售明细，原为随机字节
    # 假文件不可预览）→ 预览 1 月表 → CDP 点顶栏「截图」钮 → 拖拽框选
    # 网格片段（trusted 序列按下→分步移动→抬起）→ 选区确认出标注工具栏
    # → 主屏 DC 抓帧（覆盖窗 PrintWindow 有 DPI 虚拟化病）→ CDP 点贴图钮
    # （debug 构建 Ctrl+P 会被浏览器加速键劫成打印预览，按钮最稳）→ 贴图
    # 钉在原地 → 预览队列 ↓ 切到 2 月表 → 贴图整窗拖到面板右侧空白 →
    # 对比构图帧（左 2 月网格、右 1 月贴图）均为主屏 DC 区域抓帧（含四周
    # pad 投影）→ Esc 关预览/逐页合成 Esc 关贴图收场。
    # 覆盖窗与伴生预热窗同标题「X-Dir 截图」（覆盖窗 = 宽 ≥ 0.8 屏宽），
    # 贴图窗独立标题「X-Dir 贴图」——旧版按「X-Dir 截图」找贴图窗三轮全空，
    # 日志实锤贴图窗每轮都建成并 show（2026-12-06）；CDP 点击按同标题序号
    # 轮询（首个同标题页可能是无工具栏的预热伴生页，命中带 .np-shot-tool
    # 的覆盖窗页为止）
    if ($Scenarios -and ($Scenarios.Split(",") -contains "shot")) {
        Write-Host "== shot"
        $ov = [IntPtr]::Zero
        $wr0 = $null
        try {
            $cdpT = { param($js, $title, $idx)
                $prev = $ErrorActionPreference
                $ErrorActionPreference = "Continue"
                try { return (node (Join-Path $PSScriptRoot "cdp-eval.mjs") "9223" "-c" $js $title $idx 2>&1 | Out-String).Trim() }
                finally { $ErrorActionPreference = $prev }
            }
            if (-not (Close-ClipWindow)) { Write-Host "  WARN: 剪贴板浮窗未能收起（将入镜截图覆盖层）" }
            [void][RN]::SetForegroundWindow($hwnd)
            Send-Key "{ESC}"   # 清残留浮层（上场景遗留搜索页/菜单等）
            Start-Sleep -Milliseconds 250
            # 主窗临时撑满工作区（免桌面图标/真实墙纸入镜），记原矩形拍完还原
            $wr0 = New-Object RN+RECT
            [RN]::GetWindowRect($hwnd, [ref]$wr0) | Out-Null
            $wa0 = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
            [void][RN]::SetWindowPos($hwnd, [IntPtr]::Zero, $wa0.Left, $wa0.Top, $wa0.Width, $wa0.Height, 0x0040)
            Start-Sleep -Milliseconds 900   # 重排 + 虚拟滚动重渲染落定
            # 贴图对比叙事（2026-12-07 用户定案「左边一个表格、右边一个贴图」）：
            # 1月/2月销售明细原为随机字节假文件不可预览——参数化 Make-Xlsx 现造
            # 两张数值不同的真表；预览 1 月表 → 框选网格片段钉成贴图 → 预览队列
            # ↓ 切到 2 月表 → 贴图拖到右侧空白 = 左表右贴对照
            Make-Xlsx (Join-Path $Demo "报表\1月销售明细.xlsx") "1月汇总" @(
                @("产品", "销量", "单价", "金额"),
                @("办公椅", "320", "299", "95680"),
                @("升降桌", "180", "899", "161820"),
                @("显示器", "260", "1299", "337740"),
                @("键鼠套装", "410", "199", "81590")
            )
            Make-Xlsx (Join-Path $Demo "报表\2月销售明细.xlsx") "2月汇总" @(
                @("产品", "销量", "单价", "金额"),
                @("办公椅", "280", "299", "83720"),
                @("升降桌", "225", "899", "202275"),
                @("显示器", "300", "1299", "389700"),
                @("键鼠套装", "355", "199", "70645")
            )
            Nav-Idx 0 "$Demo\报表" "1月销售明细"
            $null = Click-Row "1月销售明细" 8
            Send-Key " "
            $pvOk = $false
            for ($i = 0; $i -lt 16; $i++) {
                $r = & $script:cdp '!!document.querySelector(`.np-pv-body`)'
                if ($r -match "true") { $pvOk = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $pvOk) { throw "1 月表预览未打开（.np-pv-body 缺席）" }
            Start-Sleep -Milliseconds 1200   # 网格渲染落定
            $click = & $script:cdp '(()=>{const b=[...document.querySelectorAll(`button`)].find(x=>x.dataset.tip===String.raw`截图`);if(!b)return 0;b.click();return 1;})()'
            if (-not ($click -match "1")) { throw "截图钮点击失败: $click" }
            $scrB = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
            for ($i = 0; $i -lt 24 -and $ov -eq [IntPtr]::Zero; $i++) {
                Start-Sleep -Milliseconds 250
                foreach ($w in ([RWinEnum]::ByPid($proc.Id))) {
                    if ($w[1] -ne "X-Dir 截图") { continue }
                    $r = New-Object RN+RECT
                    [RN]::GetWindowRect([IntPtr][int64]$w[0], [ref]$r) | Out-Null
                    if (($r.R - $r.L) -ge ($scrB.Width * 0.8)) { $ov = [IntPtr][int64]$w[0]; break }
                }
            }
            if ($ov -eq [IntPtr]::Zero) { throw "截图覆盖窗未上屏（会话未开启）" }
            Start-Sleep -Milliseconds 600   # 去罩后首绘余量（十字线/放大镜同帧原子呈现）
            $wr = New-Object RN+RECT
            [RN]::GetWindowRect($hwnd, [ref]$wr) | Out-Null
            # 框选区 = 预览网格表格实际边界（4 列表约占窗口 x 0.048–0.391、
            # y 0.131–0.304，实测自 3840×2160 撑满口径）外扩 ~1% 余量——
            # 选区歪出表格会带一片空白玻璃（2026-12-07 用户反馈「截歪了」）
            $fx1 = $wr.L + [int](($wr.R - $wr.L) * 0.044); $fy1 = $wr.T + [int](($wr.B - $wr.T) * 0.126)
            $fx2 = $wr.L + [int](($wr.R - $wr.L) * 0.395); $fy2 = $wr.T + [int](($wr.B - $wr.T) * 0.310)
            [void][RN]::SetCursorPos($fx1, $fy1)
            Start-Sleep -Milliseconds 250
            [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)   # LEFTDOWN
            Start-Sleep -Milliseconds 180
            for ($i = 1; $i -le 14; $i++) {
                $mx = $fx1 + [int](($fx2 - $fx1) * $i / 14); $my = $fy1 + [int](($fy2 - $fy1) * $i / 14)
                [void][RN]::SetCursorPos($mx, $my)
                Start-Sleep -Milliseconds 35
            }
            [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)   # LEFTUP
            Start-Sleep -Milliseconds 900   # 选区确认 → 标注工具栏 + 快捷键清单浮出
            # 覆盖层帧 = 主屏 DC 抓取（物理分辨率；光标先停角落，入镜一枚
            # 箭头属真实截图会话常态）
            [RN]::SetCursorPos(2, 2) | Out-Null
            Start-Sleep -Milliseconds 250
            $fullShot = New-Object System.Drawing.Bitmap($scrB.Width, $scrB.Height)
            $fg = [System.Drawing.Graphics]::FromImage($fullShot)
            $fg.CopyFromScreen($scrB.Left, $scrB.Top, 0, 0, [System.Drawing.Size]::new($scrB.Width, $scrB.Height))
            $fg.Dispose()
            $fullShot.Save((Join-Path $ShotDir "shot-session.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $fullShot.Dispose()
            Write-Host "  shot ok: shot-session.png ($($scrB.Width)x$($scrB.Height) 屏幕 DC)"
            # 贴图触发三级阶梯（finish("pin") 有静默早退/IPC 回落路径，失败
            # 无声）：① CDP 合成点击（「X-Dir 截图」同标题 page target 多个且
            # 数量随会话漂移——"*" 全池轮询，无钮页返回 0 无害）；② 钮物理
            # 坐标可信点击（gBCR × 覆盖窗实际矩形比尺换算，合成点击不进
            # React 处理器时用）；③ 覆盖层收焦后 Ctrl+P。每级触发后独立轮询
            # 贴图窗（标题同「X-Dir 截图」，会话前快照排除预热伴生窗）
            $pinBtn = '(()=>{const b=[...document.querySelectorAll(`button`)].find(x=>(x.dataset.tip||``).startsWith(String.raw`贴图`));if(!b)return 0;b.click();return 1;})()'
            $pinGeo = '(()=>{const b=[...document.querySelectorAll(`button`)].find(x=>(x.dataset.tip||``).startsWith(String.raw`贴图`));if(!b)return 0;const r=b.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2,cw:document.documentElement.clientWidth,ch:document.documentElement.clientHeight});})()'
            $pinH = [IntPtr]::Zero
            $pinClick = "0"
            for ($pi = 0; $pi -lt 16 -and -not ($pinClick -match "1"); $pi++) {
                $pinClick = & $cdpT $pinBtn "*" $pi
            }
            Write-Host "    阶梯一（合成点击）: $pinClick"
            if ($pinClick -match "1") {
                for ($i = 0; $i -lt 16 -and $pinH -eq [IntPtr]::Zero; $i++) {
                    Start-Sleep -Milliseconds 250
                    $pinH = Find-PinWin
                }
            }
            if ($pinH -eq [IntPtr]::Zero) {
                # 阶梯二：钮物理坐标可信点击
                $geoText = $null
                for ($pi = 0; $pi -lt 16 -and -not $geoText; $pi++) {
                    $g = & $cdpT $pinGeo "*" $pi
                    if ($g -match "\{") { $geoText = $g }
                }
                if ($geoText) {
                    # cdp-eval 对字符串结果双重 JSON 编码，且 2>&1 合并输出可能
                    # 混入 node/PS 报错前缀——截取首个 "{" 起的子串再解析，容错
                    $j = $null
                    $gi = $geoText.IndexOf("{")
                    if ($gi -ge 0) {
                        $jj = $geoText.Substring($gi) -replace '\\"', '"'
                        if ($jj.EndsWith('"')) { $jj = $jj.Substring(0, $jj.Length - 1) }
                        try { $j = $jj | ConvertFrom-Json } catch {
                            Write-Host "    geo 解析失败: $($_.Exception.Message) raw=[$geoText]"
                        }
                    }
                    if ($j -and $j.cw -gt 0) {
                        $wrO = New-Object RN+RECT
                        [RN]::GetWindowRect($ov, [ref]$wrO) | Out-Null
                        $ovw = $wrO.R - $wrO.L; $ovh = $wrO.B - $wrO.T
                        if ($ovw -gt 0) {
                            $px = $wrO.L + [int]($j.x * $ovw / $j.cw)
                            $py = $wrO.T + [int]($j.y * $ovh / $j.ch)
                            Write-Host "    阶梯二：可信点击贴图钮 @($px,$py)（css $($j.x),$($j.y) / client $($j.cw)x$($j.ch) / win ${ovw}x${ovh}）"
                            [void][RN]::SetCursorPos($px, $py)
                            Start-Sleep -Milliseconds 200
                            [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
                            Start-Sleep -Milliseconds 90
                            [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
                            for ($i = 0; $i -lt 16 -and $pinH -eq [IntPtr]::Zero; $i++) {
                                Start-Sleep -Milliseconds 250
                                $pinH = Find-PinWin
                            }
                        }
                    }
                }
            }
            if ($pinH -eq [IntPtr]::Zero) {
                # 阶梯三：覆盖层收焦后真实键 Ctrl+P（页面 keydown 处理器接管）
                [void][RN]::SetForegroundWindow($ov)
                Start-Sleep -Milliseconds 250
                Send-Key "^p"
                for ($i = 0; $i -lt 16 -and $pinH -eq [IntPtr]::Zero; $i++) {
                    Start-Sleep -Milliseconds 250
                    $pinH = Find-PinWin
                }
            }
            if ($pinH -eq [IntPtr]::Zero) { throw "贴图窗未出现（合成点击/可信点击/Ctrl+P 三级都未生效）" }
            Start-Sleep -Milliseconds 700   # pin-shown 收蒙层 + 圆角阴影渲染余量
            # 贴图两帧（2026-12-07 用户反馈）：① 钉在原地 = 窗口矩形整幅屏
            # DC 抓帧，四周 pad 投影照收（真实合成像素，PrintWindow 对透明
            # pad 渲染成不透明黑已弃用）；② 整窗拖到别处再拍一张——贴图 =
            # 可挪动的置顶小窗，挪一张才看得出来
            $wrP = New-Object RN+RECT
            [RN]::GetWindowRect($pinH, [ref]$wrP) | Out-Null
            Shot-Region $wrP.L $wrP.T ($wrP.R - $wrP.L) ($wrP.B - $wrP.T) "shot-pin"
            # 预览队列 ↓ 切到 2 月表（预览开着 ↑↓ 同目录文件队列切换，贴图
            # 原封浮着）→ 贴图拖到面板右侧空白 = 左表右贴对照
            [void][RN]::SetForegroundWindow($hwnd)
            Send-Key "{DOWN}"
            $pv2 = $false
            for ($i = 0; $i -lt 16; $i++) {
                $r = & $script:cdp 'document.body.textContent.includes(String.raw`2月销售明细`)?1:0'
                if ($r -match "1") { $pv2 = $true; break }
                Start-Sleep -Milliseconds 250
            }
            if (-not $pv2) { throw "预览未切换到 2 月表（对比构图失败）" }
            Start-Sleep -Milliseconds 900   # 2 月网格渲染落定
            # trusted 序列整窗拖到表格右侧紧邻处（内容左缘贴表格右缘 + 一条
            # 缝、顶对齐表头——贴图由 Rust 线程 125Hz 驱动零抖动跟随；拖拽
            # 中心远离右上角悬停关闭钮）。拖远到半屏外不直观（2026-12-07
            # 用户反馈）
            $pinPad = [int](36 * $script:scale)
            $tgtL = [int]($scrB.Width * 0.405) - $pinPad
            $ndx = $tgtL - $wrP.L; $ndy = 0   # 顶行对齐，纯水平拖
            $pcx = [int](($wrP.L + $wrP.R) / 2); $pcy = [int](($wrP.T + $wrP.B) / 2)
            [void][RN]::SetCursorPos($pcx, $pcy)
            Start-Sleep -Milliseconds 250
            [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)   # LEFTDOWN
            Start-Sleep -Milliseconds 150
            for ($i = 1; $i -le 16; $i++) {
                [void][RN]::SetCursorPos($pcx + [int]($ndx * $i / 16), $pcy + [int]($ndy * $i / 16))
                Start-Sleep -Milliseconds 30
            }
            [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)   # LEFTUP
            Start-Sleep -Milliseconds 700   # 落位 + 阴影渲染
            $wrP2 = New-Object RN+RECT
            [RN]::GetWindowRect($pinH, [ref]$wrP2) | Out-Null
            if ([Math]::Abs(($wrP2.L - $wrP.L)) -lt 200 -and [Math]::Abs(($wrP2.T - $wrP.T)) -lt 200) {
                throw "贴图未随拖拽移动（drift=$($wrP2.L - $wrP.L),$($wrP2.T - $wrP.T)）"
            }
            # 对比构图帧 = 表格 + 紧邻贴图的紧邻构图（不带远处空白）
            $mvX = $wr.L + [int](($wr.R - $wr.L) * 0.025)
            $mvY = $wr.T + [int](($wr.B - $wr.T) * 0.085)
            $mvW = [int](($wr.R - $wr.L) * 0.80)
            $mvH = [int](($wr.B - $wr.T) * 0.36)
            Shot-Region $mvX $mvY $mvW $mvH "shot-pin-move"
            # 收场：Esc 关预览浮层（焦点在主窗列表）→ 贴图窗没关就逐页合成
            # Escape（页面 target 标题全是「X-Dir 截图」，" *" 全池轮询；主窗
            # 页多收一枚 Esc = 清选区，无害）
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 500
            if ((Find-PinWin) -ne [IntPtr]::Zero) {
                for ($pi = 0; $pi -lt 12; $pi++) {
                    if ((Find-PinWin) -eq [IntPtr]::Zero) { break }
                    $null = & $cdpT '(()=>{window.dispatchEvent(new KeyboardEvent(`keydown`,{key:String.raw`Escape`,bubbles:true,cancelable:true}));return 1;})()' "*" $pi
                    Start-Sleep -Milliseconds 250
                }
            }
            if ((Find-PinWin) -ne [IntPtr]::Zero) { Write-Host "  WARN: 贴图窗未能收起（残留置顶小窗）" }
            $script:pass++
        } catch {
            Write-Host "  FAIL: $($_.Exception.Message)"
            # 残会话清场：覆盖窗还全屏在场就 Esc 取消，防污染后续场景
            try { if ($ov -ne [IntPtr]::Zero) { [void][RN]::SetForegroundWindow($ov); Send-Key "{ESC}" } } catch {}
            $script:fail++
        } finally {
            # 主窗矩形还原（临时撑满工作区只为本场景取景）
            if ($wr0) {
                [void][RN]::SetWindowPos($hwnd, [IntPtr]::Zero, $wr0.L, $wr0.T, ($wr0.R - $wr0.L), ($wr0.B - $wr0.T), 0x0040)
                Start-Sleep -Milliseconds 500
            }
        }
    }

    # welcome（宣传文档专用，仅显式点名运行；需种子 welcomeSeen=false）：
    # 首启「欢迎使用 X-Dir」引导弹窗（四特性卡 + 快捷键提示），UIA 矩形
    # 精确裁剪成 welcome.png，点「开始使用」收场后继续后续场景
    if ($Scenarios -and ($Scenarios.Split(",") -contains "welcome")) {
        Write-Host "== welcome"
        try {
            $dlgEl = $null
            for ($i = 0; $i -lt 24 -and -not $dlgEl; $i++) {
                # 与 Run-Scenario 同口径：优先 ControlType.Window（整弹窗矩形），
                # 回落到名称包含（np-dialog 容器 title 属性 = 全弹窗 rect）
                foreach ($e in (Find-All)) {
                    if ($e.Current.ControlType.ProgrammaticName -eq "ControlType.Window" -and $e.Current.Name -and $e.Current.Name.Contains("欢迎使用")) { $dlgEl = $e; break }
                }
                if (-not $dlgEl) {
                    foreach ($e in (Find-All)) {
                        if ($e.Current.Name -and $e.Current.Name.Contains("欢迎使用 X-Dir")) { $dlgEl = $e; break }
                    }
                }
                if (-not $dlgEl) { Start-Sleep -Milliseconds 250 }
            }
            if (-not $dlgEl) { throw "欢迎弹窗未找到" }
            Start-Sleep -Milliseconds 900
            $shot = Shot-Window "welcome"
            $ok = Crop-Exact $shot $dlgEl "welcome.png"
            $shot.Bmp.Dispose()
            if ($ok) { $script:pass++ } else { $script:fail++ }
            $go = Find-Contains "开始使用"
            if ($go) { $null = Click-Center $go }
            Start-Sleep -Milliseconds 800
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }
    # dark（宣传文档专用，仅显式点名运行）：深色主题主界面。配合 -Theme dark
    # 种子启动（出厂 2×2 布局同 main 场景取景），拍「深色主题整窗」成片
    if ($Scenarios -and ($Scenarios.Split(",") -contains "dark")) {
        Write-Host "== dark"
        try {
            # 同 main 场景：先切出厂 2×2（深色主图与 1+2 的 layout 布局互补），
            # 卡名包含匹配 + 切换后再等满 4 个地址栏
            $defCard = $null
            foreach ($e in (Find-All)) {
                if ($e.Current.Name -and $e.Current.Name.Contains("默认方案")) { $defCard = $e; break }
            }
            if ($defCard) { $null = Click-Center $defCard; Start-Sleep -Milliseconds 1500 }
            $edits = Wait-Edits 4 12
            if ($edits.Count -lt 4) { throw "地址栏不可寻址（找到 $($edits.Count)，需 4）" }
            Nav-Idx 0 "$Demo\PDF 报告" "审计报告"
            Nav-Idx 1 "$Demo\图片素材" "封面设计"
            Nav-Idx 2 "$Demo\报表" "销售明细"
            Nav-Idx 3 "$Demo\项目资料" "项目概算"
            $edits = Get-Edits
            if ($edits.Count -lt 1) { throw "窗格 #1 地址栏丢失" }
            $edits[0].SetFocus()
            Start-Sleep -Milliseconds 400
            Select-First-Row
            $shot = Shot-Window "dark"
            $shot.Bmp.Save((Join-Path $ShotDir "dark.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: dark.png"
            $script:pass++
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }

    # split（宣传文档专用，仅显式点名运行）：窗格分裂三连拍。
    # 点「默认方案」切 2×2 → 逐个激活右侧窗格按 Ctrl+Shift+W 关掉收成单窗格
    # → 拍 split-1 → Ctrl+Shift+V 纵向分裂成左右两栏（新窗格同路径，再导航去
    # 图片素材展示「各看各的」）拍 split-2 → 激活新窗格 Ctrl+Shift+H 横向再分
    # 拍 split-3。三帧构成「1 → 2 → 3 窗格」的分裂过程组（镜头 1）。
    # 注意：分裂/关窗热键在地址栏输入框聚焦时不生效，热键前必须真实点击行把
    # 焦点交回列表（2026-12-02 实测）。
    if ($Scenarios -and ($Scenarios.Split(",") -contains "split")) {
        Write-Host "== split"
        try {
            $defCard = $null
            foreach ($e in (Find-All)) {
                if ($e.Current.Name -and $e.Current.Name.Contains("默认方案")) { $defCard = $e; break }
            }
            if ($defCard) { $null = Click-Center $defCard; Start-Sleep -Milliseconds 1200 }
            $null = Wait-Edits 4 12
            # 收成单窗格：CDP 逐个点各窗格工具栏最右侧的「关闭窗格」钮。
            # 不用 Ctrl+Shift+W——debug 构建 WebView2 浏览器加速键未禁用
            # （lib.rs 仅 release 关），Ctrl+Shift+W 被当成 Chromium「关窗口」
            # 加速键吞掉，页面永远收不到（2026-12-04 实测三连按无一关窗）
            for ($i = 0; $i -lt 3; $i++) {
                $jsClose = '(()=>{const bs=[...document.querySelectorAll(`button[data-tip]`)].filter(x=>(x.dataset.tip||``).includes(String.raw`关闭窗格`));if(bs.length<=1)return 0;bs[bs.length-1].click();return bs.length;})()'
                $rClose = & $script:cdp $jsClose
                Write-Host "  close#$i -> $rClose"
                Start-Sleep -Milliseconds 900
            }
            $edits = Wait-Edits 1 8
            if ($edits.Count -gt 1) { throw "收窗格未生效（仍剩 $($edits.Count) 个地址栏）" }
            Nav-Idx 0 "$Demo\报表" ""
            Select-First-Row
            Start-Sleep -Milliseconds 400
            # 晃一下光标清掉行悬停 tooltip（split-2 曾在状态栏悬着路径泡）
            [RN]::SetCursorPos(960, 540) | Out-Null
            Start-Sleep -Milliseconds 150
            [RN]::SetCursorPos(2, 2) | Out-Null
            Start-Sleep -Milliseconds 700
            $shot = Shot-Window "split-1"
            $shot.Bmp.Save((Join-Path $ShotDir "split-1.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: split-1.png"
            # Ctrl+Shift+V：纵向分裂（左右两栏，新窗格继承同路径）
            Send-Key "^+v"
            Start-Sleep -Milliseconds 1400
            $null = Wait-Edits 2 8
            Nav-Idx 1 "$Demo\图片素材" "封面设计"
            # 晃一下光标清掉行悬停 tooltip（split-2 曾在状态栏悬着路径泡）
            [RN]::SetCursorPos(960, 540) | Out-Null
            Start-Sleep -Milliseconds 150
            [RN]::SetCursorPos(2, 2) | Out-Null
            Start-Sleep -Milliseconds 700
            $shot = Shot-Window "split-2"
            $shot.Bmp.Save((Join-Path $ShotDir "split-2.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: split-2.png"
            # 激活右栏（真实点击其行）→ Ctrl+Shift+H：横向再分（上下两层）
            $row = Wait-Row "封面设计" 8
            if (-not $row) { throw "行未找到: 封面设计" }
            $c = Center $row
            [RN]::SetCursorPos($c[0], $c[1]) | Out-Null
            Start-Sleep -Milliseconds 140
            [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
            [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 300
            Send-Key "^+h"
            Start-Sleep -Milliseconds 1400
            # 晃一下光标清掉行悬停 tooltip（split-2 曾在状态栏悬着路径泡）
            [RN]::SetCursorPos(960, 540) | Out-Null
            Start-Sleep -Milliseconds 150
            [RN]::SetCursorPos(2, 2) | Out-Null
            Start-Sleep -Milliseconds 700
            $shot = Shot-Window "split-3"
            $shot.Bmp.Save((Join-Path $ShotDir "split-3.png"), [System.Drawing.Imaging.ImageFormat]::Png)
            $shot.Bmp.Dispose()
            Write-Host "  shot ok: split-3.png"
            $script:pass++
            Send-Key "{ESC}"
            Start-Sleep -Milliseconds 500
        } catch { Write-Host "  FAIL: $($_.Exception.Message)"; $script:fail++ }
    }

    # ── 4.2 工具对话框场景（UIA 矩形精确裁剪） ─────────────────────────
    function Run-Scenario([hashtable]$s) {
        Write-Host "== $($s.name)"
        try {
            # forceNav：expectFrag 留空跳过"已在目标"探测（演示方案预置后其他
            # 窗格有同名内容时探测会误判，见 $all 里 duplicates/dirsizes）
            Nav-Idx 0 $s.dir ($(if ($s.forceNav) { "" } else { $s.row }))
            if ($s.all) {
                # 先 CDP 点一下目标行让列表拿到焦点（粘贴导航后焦点可能仍在
                # 地址栏，直接 ^a 会全选地址文本——2026-12-02 batch-rename
                # 实测对话框只收到 1 行），再 ^a 全选
                $jsClick = '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`' + $s.row + '`));if(!r)return false;r.click();return true;})()'
                $null = & $script:cdp $jsClick
                Start-Sleep -Milliseconds 400
                Send-Key "^a"
                Start-Sleep -Milliseconds 500
                if (-not (Find-Last-Contains "选中")) { throw "全选未生效" }
            } elseif ($s.rowClick) {
                # 单行目标：CDP 点击选中该行（替代 ESC/HOME/DOWN 数行法，
                # 缩放下数行易漂移——2026-12-02 dirsizes 实测点错目标目录）。
                # 点击结果必须验证：目标行不在场 = 上一步强制导航没生效，
                # 重新导航一轮再点（2026-12-04 duplicates 实测导航静默失败后
                # 兜底右键点到了导航树节点）
                $rClick = "0"
                for ($rc = 0; $rc -lt 2 -and -not ($rClick -match "1"); $rc++) {
                    $jsClick = '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`' + $s.row + '`));if(!r)return 0;r.click();return 1;})()'
                    $rClick = & $script:cdp $jsClick
                    if (-not ($rClick -match "1")) {
                        Write-Host "  rowClick miss（$rClick），重导航后再点"
                        Nav-Idx 0 $s.dir ""
                        Start-Sleep -Milliseconds 500
                    }
                }
                if (-not ($rClick -match "1")) { throw "目标行点击失败: $($s.row)" }
                Start-Sleep -Milliseconds 500
            } else {
                Send-Key "{ESC}"
                Start-Sleep -Milliseconds 220
                Send-Key "{HOME}"
                Start-Sleep -Milliseconds 260
                for ($i = 0; $i -lt $s.down; $i++) { Send-Key "{DOWN}"; Start-Sleep -Milliseconds 150 }
                Start-Sleep -Milliseconds 300
            }
            Menu-Invoke $s.menu $s.row
            $dlg = Wait-Find $s.title 8
            if (-not $dlg) { throw "对话框未出现: $($s.title)" }
            foreach ($f in @($s.wait)) {
                if ($f -and -not (Wait-Find $f 15)) { Write-Host "  WARN: 等待文本超时: $f" }
            }
            # 对话框元素先寻位：preShot / 主拍 / drill 三帧共用同一裁剪矩形
            $dlgEl = $null
            foreach ($e in (Find-All)) {
                if ($e.Current.ControlType.ProgrammaticName -eq "ControlType.Window" -and $e.Current.Name -and $e.Current.Name.Contains($s.title)) { $dlgEl = $e; break }
            }
            if (-not $dlgEl) { $dlgEl = Find-Contains $s.title }
            if (-not $dlgEl) { throw "对话框元素未找到: $($s.title)" }
            # 过程前帧（preShot）：对话框刚开、参数默认态——与填参后/加规则后
            # 的主拍构成前后对比（镜头 6/7 的过程感）
            if ($s.preShot) {
                $shotB = Shot-Window "$($s.name)-before"
                $okB = Crop-Exact $shotB $dlgEl "tool-$($s.name)-before.png"
                $shotB.Bmp.Dispose()
            }
            # 对话框内的追加操作（如批量重命名点「常用任务」chip 加规则，
            # 让实时预演列有内容——宣传图的卖点所在）
            foreach ($chip in @($s.chips)) {
                if (-not $chip) { continue }
                $btn = $null
                foreach ($e in (Find-All)) {
                    if ($e.Current.ControlType.ProgrammaticName -eq "ControlType.Button" -and $e.Current.Name -eq $chip) { $btn = $e; break }
                }
                if ($btn) { $null = Invoke-El $btn; Start-Sleep -Milliseconds 700 }
                else { Write-Host "  WARN: chip 未找到: $chip" }
            }
            if ($s.waitAfter) {
                if (-not (Wait-Find $s.waitAfter 12)) { Write-Host "  WARN: 等待文本超时: $($s.waitAfter)" }
            }
            # 参数填写（fillText）：CDP 找值含 $s.fillTarget 的输入框，替换为
            # $s.fillText（如 PDF 加水印的水印文字占位符 → 自定义文字）
            if ($s.fillText) {
                $jsFill = '(()=>{const i=[...document.querySelectorAll(`input`)].find(x=>x.value.includes(String.raw`' + $s.fillTarget + '`));if(!i)return 0;const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`' + $s.fillText + '`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return 1;})()'
                $rFill = & $script:cdp $jsFill
                if (-not ($rFill -match "1")) { Write-Host "  WARN: 参数填写失败: $rFill" }
                Start-Sleep -Milliseconds 900
            }
            $settle = 1200
            if ($s.settle) { $settle = $s.settle }
            Start-Sleep -Milliseconds $settle
            $shot = Shot-Window $s.name
            $ok = Crop-Exact $shot $dlgEl "tool-$($s.name).png"
            $shot.Bmp.Dispose()
            if ($ok) { $script:pass++ } else { $script:fail++ }
            # 下钻帧（drill）：空间分析点色块钻进子目录后的第二拍
            if ($s.drill) {
                $jsDrill = '(()=>{const b=[...document.querySelectorAll(`.np-dsiz-tm .np-dsiz-cell`)].find(x=>x.textContent.includes(String.raw`' + $s.drill + '`));if(!b)return 0;b.click();return 1;})()'
                $rDrill = & $script:cdp $jsDrill
                if (-not ($rDrill -match "1")) { Write-Host "  WARN: 色块点击失败: $rDrill" }
                # 等下钻后的子项内容出现（返回上一级钮是 data-tip，UIA 无名不可等）
                if (Wait-Find "竣工图纸" 8) {
                    Start-Sleep -Milliseconds 900
                    $shotD = Shot-Window "$($s.name)-drill"
                    $okD = Crop-Exact $shotD $dlgEl "tool-$($s.name)-drill.png"
                    $shotD.Bmp.Dispose()
                    if ($okD) { Write-Host "  shot ok: tool-$($s.name)-drill.png" }
                } else { Write-Host "  WARN: 下钻未生效（竣工图纸未出现）" }
            }
        } catch {
            Write-Host "  FAIL: $($_.Exception.Message)"
            try {
                $shot = Shot-Window "$($s.name)-FAIL"
                $shot.Bmp.Dispose()
                $names = @()
                foreach ($e in (Find-All)) { if ($e.Current.Name) { $names += $e.Current.Name } }
                $names | Select-Object -First 200 | Set-Content -Encoding UTF8 (Join-Path $FullDir "tree-$($s.name)-FAIL.txt")
            } catch { Write-Host "  (诊断亦失败: $($_.Exception.Message))" }
            $script:fail++
        }
        Send-Key "{ESC}"
        Start-Sleep -Milliseconds 500
    }

    $all = @(
        # all=true 五场景一律 forceNav：真实粘贴导航回车后列表才持焦点，^a 全选
        # 才生效——跳过导航时焦点悬空，对话框只收到 1 行（2026-12-02 实测）
        @{ name = "pdf-watermark"; dir = "$Demo\PDF 报告"; row = "2026年度审计报告"; all = $true; forceNav = $true; menu = "PDF 加水印";    title = "PDF 加水印"; wait = @("水印文字"); settle = 1500;
            preShot = $true; fillTarget = "原文件名"; fillText = "内部资料·禁止外传" },
        @{ name = "pdf-merge";     dir = "$Demo\PDF 报告"; row = "2026年度审计报告"; all = $true; forceNav = $true; menu = "合并为 PDF";    title = "PDF 合并";   wait = @("空白页");     settle = 1200 },
        @{ name = "img-montage";   dir = "$Demo\图片素材"; row = "封面设计";         all = $true; forceNav = $true; menu = "宫格拼图";      title = "宫格拼图";   wait = @("列数");       settle = 1200 },
        @{ name = "xlsx-merge";    dir = "$Demo\报表";     row = "1月销售明细";     all = $true; forceNav = $true; menu = "Excel 合并";    title = "Excel 合并"; wait = @("分表保留");  settle = 1200 },
        @{ name = "batch-rename";  dir = "$Demo\报表";     row = "1月销售明细";     all = $true; forceNav = $true; menu = "批量重命名";    title = "批量重命名"; wait = @("常用任务");  settle = 800;
            preShot = $true; chips = @("批量编号"); waitAfter = "将改名" },
        @{ name = "duplicates";    dir = $Demo;            row = "项目资料";        rowClick = $true; forceNav = $true; menu = "查找重复文件";  title = "重复文件";   wait = @("商务标");    settle = 1500 },
        @{ name = "dirsizes";      dir = $Demo;            row = "项目资料";        rowClick = $true; forceNav = $true; menu = "空间分析";      title = "空间分析";   wait = @("投标文件");  settle = 1500;
            drill = "验收资料" }
    )
    $subset = $all
    if ($Scenarios) {
        $names = $Scenarios.Split(",")
        $subset = $all | Where-Object { $names -contains $_.name }
    }
    foreach ($s in $subset) { Run-Scenario $s }
    Write-Host "`n==== done: pass=$script:pass fail=$script:fail ===="
} finally {
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process x-dir -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    # 本脚本拉起的 vite（cmd /c npm run dev）连带子进程整树杀掉
    if ($viteProc) {
        try { taskkill /PID $viteProc.Id /T /F 2>&1 | Out-Null } catch {}
    }
    # 还原原 config（本次运行的新 config 丢弃；clipboard.db 释放句柄需重试）
    if (Test-Path $cfgBak) {
        for ($i = 0; $i -lt 6 -and (Test-Path $cfgDir); $i++) {
            Remove-Item $cfgDir -Recurse -Force -ErrorAction SilentlyContinue
            if (Test-Path $cfgDir) { Start-Sleep -Milliseconds 800 }
        }
        if (-not (Test-Path $cfgDir)) { Move-Item $cfgBak $cfgDir }
        else { Write-Host "WARN: 新 config 无法删除，原 config 留在 $cfgBak" }
    }
    if (-not $KeepDemo -and (Test-Path $Demo)) { Remove-Item $Demo -Recurse -Force }
}
