# PROMO 视频录制（2026-12-04 终版）：按根目录 PROMO.md 分镜脚本驱动走位，
# 后台线程逐帧抓屏（CopyFromScreen + DrawIconEx 叠真实光标）管道给 ffmpeg
# 编码 H.264 MP4；分镜之间留 -Gap 毫秒静态间隔（默认 3000）。
#
# 交互通道（2026-12-04 定案）：全程 CDP DOM 交互（导航=地址框设值+派发回车、
# 菜单=CDP 派发 contextmenu+按文本点菜单项、快捷键=window 派发 keydown），
# UIA 坐标在 150% 缩放 + 布局切换下不可靠，全面退役；debug 构建必须走 vite
# （1420），Ctrl+Shift+W 等 Chromium 加速键被吞属 debug 限制（release 用户
# 不受影响）。
#
# 用法：powershell -ExecutionPolicy Bypass -File tools/promo-video.ps1
#       [-NoRecord 试走位] [-Gap 3000] [-Only "3-空格预览" 单跑] [-KeepDemo]
param(
    [string]$Exe = "E:\Code\AIProject\x-dir\src-tauri\target\debug\x-dir.exe",
    [string]$Ffmpeg = "E:\Code\AIProject\make_videos\tools\ffmpeg\ffmpeg.exe",
    [string]$Demo = "E:\xdir-demo",
    [string]$Out = "E:\Code\AIProject\x-dir\docs\promo\video\promo-demo.mp4",
    [int]$Fps = 20,
    [int]$Gap = 3000,
    [switch]$NoRecord,
    [switch]$KeepDemo,
    [string]$Only = ""
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path $Ffmpeg)) { throw "ffmpeg 不存在: $Ffmpeg" }

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class RDpi { [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx); }
"@
[void][RDpi]::SetProcessDpiAwarenessContext([IntPtr](-4))

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class RN {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int ht, uint f);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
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
}
"@
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class WE3 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lp);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int cb);
  public static List<long[]> Overlapping(int l, int t, int w, int ht, uint myPid) {
    var list = new List<long[]>();
    EnumWindows((h, lw) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == myPid || !IsWindowVisible(h) || IsIconic(h)) return true;
      RECT r; DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT)));
      int rw = r.R - r.L, rh = r.B - r.T;
      if (rw < 50 || rh < 50) return true;
      int ix = Math.Max(0, Math.Min(r.R, l + w) - Math.Max(r.L, l));
      int iy = Math.Max(0, Math.Min(r.B, t + ht) - Math.Max(r.T, t));
      if ((double)(ix * iy) / (double)(w * ht) > 0.15) list.Add(new long[] { h.ToInt64(), r.L, r.T });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
Add-Type -AssemblyName System.Drawing, System.Windows.Forms

# ── 1. 演示素材（合法 PDF / 真实 xlsx / 真实 PNG 副本 / 查重对） ────────────
function Make-ValidPdf([string]$path, [string]$line1, [string]$line2) {
    # 结构完整的最小单页 PDF（ASCII，偏移量逐段计算），lopdf 可解析——
    # 镜头里「加水印/合并」会真实执行并旁写输出
    $stream = "BT /F1 22 Tf 72 760 Td ($line1) Tj 0 -34 Td /F1 13 Tf ($line2) Tj ET"
    $o1 = '<</Type/Catalog/Pages 2 0 R>>'
    $o2 = '<</Type/Pages/Kids[3 0 R]/Count 1>>'
    $o3 = '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>'
    $o4 = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'
    $o5 = "<</Length $($stream.Length)>>stream`n$stream`nendstream"
    $header = "%PDF-1.4`n"
    $body = ""; $offsets = @(); $pos = $header.Length
    foreach ($o in @($o1, $o2, $o3, $o4, $o5)) {
        $seg = "$($offsets.Count + 1) 0 obj$o`endobj`n"
        $offsets += $pos; $body += $seg; $pos += $seg.Length
    }
    $xrefPos = $pos
    $xref = "xref`n0 6`n0000000000 65535 f `n"
    foreach ($o in $offsets) { $xref += ($o.ToString("0000000000") + " 00000 n `n") }
    $tail = "trailer<</Size 6/Root 1 0 R>>`nstartxref`n$xrefPos`n%%EOF"
    [IO.File]::WriteAllText($path, $header + $body + $xref + $tail, (New-Object Text.UTF8Encoding $false))
}
function Make-Xlsx([string]$path, [string[][]]$rows) {
    Add-Type -AssemblyName System.IO.Compression | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null
    $utf8 = New-Object Text.UTF8Encoding $false
    $ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
    $rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    $wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="费用汇总" sheetId="1" r:id="rId1"/><sheet name="明细示例" sheetId="2" r:id="rId2"/></sheets></workbook>'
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
    Make-ValidPdf (Join-Path $pdf "2026年度审计报告.pdf") "2026 Annual Audit Report" "Demo sample for X-Dir promo - page 1/1"
    Make-ValidPdf (Join-Path $pdf "合同扫描件.pdf") "Contract Scan" "Demo sample for X-Dir promo - page 1/1"
    Make-ValidPdf (Join-Path $pdf "内控评价报告.pdf") "Internal Control Review" "Demo sample for X-Dir promo - page 1/1"
    Make-ValidPdf (Join-Path $pdf "子公司财务决算.pdf") "Subsidiary Final Accounts" "Demo sample for X-Dir promo - page 1/1"
    $repoShots = Join-Path (Split-Path $PSScriptRoot -Parent) "docs\screenshots"
    $src = @("main.png", "gsearch.png", "preview.png", "sidebar.png", "layout.png", "context-menu.png")
    $names = @("封面设计.png", "产品图-01.png", "产品图-02.png", "海报草稿.png", "宣传横幅.png", "图标设计.png")
    for ($i = 0; $i -lt 6; $i++) { Copy-Item (Join-Path $repoShots $src[$i]) (Join-Path $img $names[$i]) }
    $rows1 = @(@("部门", "一月销售额", "同比"), @("研发部", "128400", "+12%"), @("市场部", "86200", "+8%"), @("财务部", "52300", "+3%"))
    Make-Xlsx (Join-Path $xls "1月销售明细.xlsx") $rows1
    $rows2 = @(@("部门", "二月销售额", "同比"), @("研发部", "132100", "+15%"), @("市场部", "91400", "+9%"), @("财务部", "49800", "+2%"))
    Make-Xlsx (Join-Path $xls "2月销售明细.xlsx") $rows2
    $rows3 = @(@("部门", "一季度", "二季度", "三季度", "四季度", "全年合计"), @("研发部", "128400", "132100", "145200", "150800", "556500"), @("市场部", "86200", "91400", "88700", "95300", "361600"), @("财务部", "52300", "49800", "54100", "55600", "211800"), @("人事部", "41200", "43600", "42900", "44700", "172400"), @("行政部", "38900", "40200", "39500", "41800", "160400"))
    Make-Xlsx (Join-Path $xls "演示表格.xlsx") $rows3
    $dup = New-Object byte[] (1843 * 1024); (New-Object Random).NextBytes($dup)
    [IO.File]::WriteAllBytes((Join-Path $prj "投标文件\商务标.docx"), $dup)
    [IO.File]::WriteAllBytes((Join-Path $prj "验收资料\商务标.docx"), $dup)
    [IO.File]::WriteAllBytes((Join-Path $prj "验收资料\竣工图纸.zip"), (New-Object byte[] (4096 * 1024)))
    [IO.File]::WriteAllText((Join-Path $prj "验收资料\会议纪要.txt"), ("行`n" * 512), (New-Object Text.UTF8Encoding $false))
    Write-Host "demo tree ready: $Demo"
}

# ── 2. 种子配置 + 工作区（演示方案 1+2 / 单窗格） ──────────────────────────
$exeDir = Split-Path $Exe
$cfgDir = Join-Path $exeDir "config"
$cfgBak = "$cfgDir.pre-promo-video"
if (Test-Path $cfgBak) {
    if (Test-Path $cfgDir) { Remove-Item $cfgDir -Recurse -Force }
    Move-Item $cfgBak $cfgDir
}
if (Test-Path $cfgDir) { Move-Item $cfgDir $cfgBak }
$seedEntries = @("open", "preview", "cut", "copy", "paste", "copyPath", "copyName", "delete", "rename",
    "shelfAdd", "pdfWatermark", "imgMontage", "xlsxMerge", "batchRename", "findDuplicates", "dirSizes") |
    ForEach-Object { @{ id = "builtin:$_"; kind = "builtin"; area = "sel"; cond = @{ exts = ""; maxCount = 0; minCount = 1; target = "all" } } }
New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null
# stagingMode=copy：暂存区拖出为复制语义，源目录文件保留
$seedJson = @{ menuEntries = $seedEntries; activeScheme = "演示方案"; welcomeSeen = $true;
    confirmClosePane = $false; uiZoom = 1.5; theme = "light"; stagingMode = "copy" } | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText((Join-Path $cfgDir "settings.json"), $seedJson, (New-Object Text.UTF8Encoding $false))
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
# 「单窗格」工作区：S1 开场一键切单窗格（debug 构建 Ctrl+Shift+W 被 WebView2 吞，
# 关窗格路径不可用，用方案切换替代）
$tree1 = @{ type = "pane"; id = "sp1"; activeTab = 0; tabs = @(@{ id = "st1"; path = "$Demo\报表" }) }
$ws1 = @{ name = "单窗格"; tree = $tree1 } | ConvertTo-Json -Depth 10 -Compress
[IO.File]::WriteAllText((Join-Path $wsDir "单窗格.json"), $ws1, (New-Object Text.UTF8Encoding $false))

# ── 3. 建演示树 + 与录制矩形重叠的其他窗口最小化让位（结束后还原） ──────────
Build-Demo
$minimized = @()
$myPid = [System.Diagnostics.Process]::GetCurrentProcess().Id
foreach ($w in [WE3]::Overlapping(40, 40, 1440, 980, [uint32]$myPid)) {
    $h = [IntPtr]$w[0]
    $null = [RN]::ShowWindow($h, 6)   # SW_MINIMIZE
    $minimized += ,@($w[0], $w[1], $w[2])
    Write-Host ("minimized overlapping window hwnd={0} at ({1},{2})" -f $w[0], $w[1], $w[2])
}

# ── 4. 窗口矩形：40,40 起 1440x980（避开屏幕右上角置顶悬浮面板） ───────────
$wx = 40; $wy = 40; $ww = 1440; $wh = 980

$proc = $null
$recPs = $null; $recRs = $null; $recHandle = $null
$sync = [hashtable]::Synchronized(@{ Stop = $false })
try {
    Get-Process x-dir -ErrorAction SilentlyContinue | Stop-Process -Force
    # debug exe 走 devUrl（1420）：清僵尸 vite 再拉起，探针用 node fetch
    $zombie = Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($z in $zombie) {
        if ($z -ne $PID) { taskkill /PID $z /T /F 2>&1 | Out-Null }
    }
    Start-Sleep -Milliseconds 600
    $script:viteProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run dev" `
        -WorkingDirectory (Split-Path $PSScriptRoot -Parent) -WindowStyle Hidden -PassThru
    $portUp = $false
    for ($i = 0; $i -lt 60 -and -not $portUp; $i++) {
        node -e "fetch('http://localhost:1420/').then(r=>process.exit(0)).catch(()=>process.exit(1))" | Out-Null
        $portUp = ($LASTEXITCODE -eq 0)
        if (-not $portUp) { Start-Sleep -Milliseconds 500 }
    }
    if (-not $portUp) { throw "vite dev server 未就绪（1420）" }
    Start-Sleep -Milliseconds 800

    # 应用启动
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223 --force-renderer-accessibility"
    Start-Process -FilePath $Exe -WorkingDirectory $exeDir | Out-Null
    Start-Sleep -Seconds 9
    $proc = Get-Process x-dir -ErrorAction Stop | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $proc) { throw "x-dir 进程未启动" }
    $wins = [RWinEnum]::ByPid($proc.Id)
    $main = $wins | Where-Object { $_[1] -eq "X-Dir" } | Select-Object -First 1
    if (-not $main) { throw "主窗 X-Dir 未找到；可见窗：$($wins -join ' | ')" }
    $hwnd = [IntPtr][int64]$main[0]
    $null = [RN]::SetForegroundWindow($hwnd)

    function Assert-WindowRect($h, [int]$x, [int]$y, [int]$w, [int]$ht) {
        # 应用启动后异步恢复旧几何（winstate），单次 SetWindowPos 会被覆盖——
        # 反复断言直到连续两次实测吻合（2026-12-04 实测恢复尺寸 2612x1686）
        for ($i = 0; $i -lt 40; $i++) {
            $null = [RN]::SetForegroundWindow($h)
            $null = [RN]::SetWindowPos($h, [IntPtr]::Zero, $x, $y, $w, $ht, 0x0040)
            Start-Sleep -Milliseconds 800
            $r = New-Object RN+RECT
            [RN]::GetWindowRect($h, [ref]$r) | Out-Null
            $ok1 = ([Math]::Abs($r.L - $x) -le 2) -and ([Math]::Abs($r.T - $y) -le 2) -and ([Math]::Abs(($r.R - $r.L) - $w) -le 2) -and ([Math]::Abs(($r.B - $r.T) - $ht) -le 2)
            Start-Sleep -Milliseconds 400
            $r2 = New-Object RN+RECT
            [RN]::GetWindowRect($h, [ref]$r2) | Out-Null
            $ok2 = ([Math]::Abs($r2.L - $x) -le 2) -and ([Math]::Abs($r2.T - $y) -le 2) -and ([Math]::Abs(($r2.R - $r2.L) - $w) -le 2) -and ([Math]::Abs(($r2.B - $r2.T) - $ht) -le 2)
            if ($ok1 -and $ok2) { Write-Host "window rect locked at try #$i"; return }
        }
        Write-Host "WARN: 窗口矩形 40 次断言未锁死，按当前实测矩形继续"
    }
    # winstate 的旧几何恢复晚于启动，三次延时复核钉死
    Assert-WindowRect $hwnd $wx $wy $ww $wh
    Start-Sleep -Seconds 4
    Assert-WindowRect $hwnd $wx $wy $ww $wh
    Start-Sleep -Seconds 4
    Assert-WindowRect $hwnd $wx $wy $ww $wh

    # node 写 stderr 时 PS5.1 会在 EAP=Stop 下抛「首行」错误吞掉真实报错——
    # 包一层 EAP=Continue 合并输出，错误文本随返回值透出
    $cdp = { param($js)
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try { return (node (Join-Path $PSScriptRoot "cdp-eval.mjs") "9223" "-c" $js 2>&1 | Out-String).Trim() }
        finally { $ErrorActionPreference = $prev }
    }

    # ── 键鼠助手（部分场景仍需真实焦点/可见光标） ──────────────────────────
    function Send-Key([string]$keys) {
        [System.Windows.Forms.SendKeys]::SendWait($keys)
        Start-Sleep -Milliseconds 160
    }
    function Center($el) {
        $b = $el.Current.BoundingRectangle
        return @([int](($b.Left + $b.Right) / 2), [int](($b.Top + $b.Bottom) / 2))
    }
    function Glide([int]$x, [int]$y) {
        $cx = [System.Windows.Forms.Cursor]::Position.X; $cy = [System.Windows.Forms.Cursor]::Position.Y
        for ($i = 1; $i -le 14; $i++) {
            $null = [RN]::SetCursorPos(($cx + [int](($x - $cx) * $i / 14)), ($cy + [int](($y - $cy) * $i / 14)))
            Start-Sleep -Milliseconds 13
        }
    }
    function Invoke-El($el) {
        # InvokePattern 优先（可靠）；坐标点击兜底；禁用 Enter 兜底（焦点落在
        # 文件行会经默认程序打开文件）
        try {
            $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
            return $true
        } catch {}
        try {
            $c = Center $el
            Glide $c[0] $c[1]
            [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
            [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 300
            return $true
        } catch {}
        return $false
    }
    function Real-Click-El($el) {
        $c = Center $el
        Glide $c[0] $c[1]
        [RN]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
        [RN]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 300
    }

    # ── CDP 通道助手（全程 DOM 交互） ──────────────────────────────────────
    function Cdp-Nav([int]$idx, [string]$path, [string]$expectFrag) {
        # 对第 idx 个窗格的地址输入框直接设值 + 派发回车（React 合成事件可被
        # 派发事件触发；DOM 通道全程稳定，不依赖 UIA）
        $leaf = Split-Path $path -Leaf
        $js = '(()=>{const ws=[...document.querySelectorAll(`.np-addrwrap`)];const w=ws[' + $idx + '];if(!w)return 1;const i=w.querySelector(`input`);if(!i)return 2;i.focus();const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`' + $path + '`);i.dispatchEvent(new Event(`input`,{bubbles:true}));i.dispatchEvent(new KeyboardEvent(`keydown`,{key:`Enter`,bubbles:true,cancelable:true}));return String(ws.length);})()'
        $r = (& $cdp $js).Trim('"')
        if (-not ($r -match "^\d")) { throw "CDP 导航失败: $r" }
        $ok = $false
        for ($i = 0; $i -lt 25; $i++) {
            if ($expectFrag) {
                $q = & $cdp ('[...document.querySelectorAll(`.np-row`)].some(x=>x.textContent.includes(String.raw`' + $expectFrag + '`))')
                if ($q -match "true") { $ok = $true; break }
            } else {
                $q = & $cdp ('(()=>{const ws=[...document.querySelectorAll(`.np-addrwrap`)];const i=ws[' + $idx + ']?.querySelector(`input`);return i?i.value:0;})()')
                if ($q.Contains($leaf)) { $ok = $true; break }
            }
            Start-Sleep -Milliseconds 400
        }
        if (-not $ok) { throw "导航验证失败: $path" }
        Start-Sleep -Milliseconds 600
    }
    function Cdp-Row-Click([string]$frag) {
        $js = '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`' + $frag + '`));if(!r)return 0;r.click();return 1;})()'
        $r = & $cdp $js
        if (-not ($r -match "1")) { throw "ROW点击失败: $frag / raw=$r" }
        Start-Sleep -Milliseconds 400
    }
    function Open-Menu-Cdp([string]$rowFrag) {
        # 菜单打开走 CDP 派发（派发不可见但菜单弹出在屏幕上可见）
        $js = '(()=>{const r=[...document.querySelectorAll(`.np-row`)].find(x=>x.textContent.includes(String.raw`' + $rowFrag + '`));if(!r)return 0;const b=r.getBoundingClientRect();r.dispatchEvent(new MouseEvent(`contextmenu`,{bubbles:true,cancelable:true,clientX:b.left+b.width/2,clientY:b.top+b.height/2}));return 1;})()'
        $r = & $cdp $js
        if (-not ($r -match "1")) { throw "菜单派发失败: $rowFrag" }
        Start-Sleep -Milliseconds 400
    }
    function Cdp-Menu-Click([string]$item) {
        # 菜单已由 Open-Menu-Cdp 打开：按文本点击菜单项（bp6-menu-item）
        $js = '(()=>{const el=[...document.querySelectorAll(`.bp6-menu-item`)].find(x=>x.textContent.includes(String.raw`' + $item + '`));if(!el)return 0;el.click();return 1;})()'
        $r = & $cdp $js
        if (-not ($r -match "1")) { throw "菜单项 CDP 点击失败: $item" }
        Start-Sleep -Milliseconds 700
    }
    function Cdp-Click-Tip([string]$tip) {
        # 顶栏图标钮按 data-tip 定位（图标钮无文本）
        $js = '(()=>{const b=[...document.querySelectorAll(`button`)].find(x=>(x.dataset.tip||``).includes(String.raw`' + $tip + '`));if(!b)return 0;b.click();return 1;})()'
        $r = & $cdp $js
        if (-not ($r -match "1")) { throw "TIP点击失败: $tip / raw=$r" }
        Start-Sleep -Milliseconds 600
    }
    function Cdp-Click-Text([string]$text) {
        # 精确文本匹配，取 DOM 序最深元素点击（冒泡到卡片/按钮处理器）
        $js = '(()=>{const els=[...document.querySelectorAll(`div,button,span`)].filter(x=>x.textContent.trim()===String.raw`' + $text + '`);const el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
        $r = & $cdp $js
        if (-not ($r -match "1")) { throw "TEXT点击失败: $text / raw=$r" }
        Start-Sleep -Milliseconds 600
    }
    function Cdp-Key([string]$key, [string]$mods = "") {
        # 全局键盘事件派发（window 级监听器接收；仅用于无焦点需求的快捷键）
        $js = 'window.dispatchEvent(new KeyboardEvent(`keydown`,{key:`' + $key + '`' + $mods + ',bubbles:true}));return 1;'
        $null = & $cdp $js
        Start-Sleep -Milliseconds 350
    }
    function Cdp-Wait-Text([string]$text, [int]$sec) {
        for ($i = 0; $i -lt ($sec * 2); $i++) {
            $r = & $cdp ('[...document.querySelectorAll(`body *`)].some(x=>x.children.length===0&&x.textContent.includes(String.raw`' + $text + '`))')
            if ($r -match "true") { return $true }
            Start-Sleep -Milliseconds 500
        }
        return $false
    }

    # 录制线程：应用就绪后启动（视频开头即主界面；后台线程纯 P/Invoke 抓屏，
    # 无消息泵，不干扰页面）
    if (-not $NoRecord) {
        $grabCS = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class FrameGrab {
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO { public int cbSize; public int flags; public IntPtr hCursor; public POINT pt; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x; public int y; }
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(out CURSORINFO pci);
  [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr h, int w, int h2, int step, IntPtr br, int flags);
  public static byte[] Buffer;
  static Bitmap bmp; static Graphics g;
  public static void Init(int w, int h) {
    Buffer = new byte[w * h * 4];
    bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
    g = Graphics.FromImage(bmp);
  }
  public static void Grab(int l, int t) {
    g.CopyFromScreen(l, t, 0, 0, bmp.Size, CopyPixelOperation.SourceCopy);
    CURSORINFO ci; ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO)); ci.flags = 0; ci.hCursor = IntPtr.Zero; ci.pt = new POINT();
    if (GetCursorInfo(out ci) && (ci.flags & 1) != 0 && ci.hCursor != IntPtr.Zero) {
      IntPtr hdc = g.GetHdc();
      DrawIconEx(hdc, ci.pt.x - l, ci.pt.y - t, ci.hCursor, 0, 0, 0, IntPtr.Zero, 0x1 | 0x2);
      g.ReleaseHdc(hdc);
    }
    BitmapData d = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    Marshal.Copy(d.Scan0, Buffer, 0, Math.Min(Buffer.Length, d.Stride * bmp.Height));
    bmp.UnlockBits(d);
  }
}
'@
        $recRs = [runspacefactory]::CreateRunspace(); $recRs.Open()
        $recPs = [powershell]::Create(); $recPs.Runspace = $recRs
        $null = $recPs.AddScript({
            param($ff, $w, $h, $fps, $out, $left, $top, $sync, $grabCS)
            $ErrorActionPreference = "Stop"
            Add-Type -TypeDefinition $grabCS -ReferencedAssemblies System.Drawing, System.Windows.Forms
            [FrameGrab]::Init($w, $h)
            $psi = New-Object System.Diagnostics.ProcessStartInfo
            $psi.FileName = $ff
            $psi.Arguments = "-y -f rawvideo -pix_fmt bgra -s ${w}x${h} -r $fps -i - -vf `"format=yuv420p`" -c:v libx264 -preset veryfast -crf 20 -movflags +faststart `"$out`""
            $psi.RedirectStandardInput = $true; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
            $enc = [System.Diagnostics.Process]::Start($psi)
            $sync.Encoder = $enc
            $stream = $enc.StandardInput.BaseStream
            $frameMs = 1000.0 / $fps
            while (-not $sync.Stop) {
                $sw = [System.Diagnostics.Stopwatch]::StartNew()
                [FrameGrab]::Grab($left, $top)
                $stream.Write([FrameGrab]::Buffer, 0, [FrameGrab]::Buffer.Length)
                $stream.Flush()
                $rest = [int]($frameMs - $sw.ElapsedMilliseconds)
                if ($rest -gt 0) { [System.Threading.Thread]::Sleep($rest) }
            }
            $stream.Close()
            if (-not $enc.WaitForExit(20000)) { $enc.Kill() }
        }).AddArgument($Ffmpeg).AddArgument($ww).AddArgument($wh).AddArgument($Fps).AddArgument($Out).AddArgument($wx).AddArgument($wy).AddArgument($sync).AddArgument($grabCS)
        $recHandle = $recPs.BeginInvoke()
        Write-Host "recorder started -> $Out ($ww x $wh @$Fps fps)"
        Start-Sleep -Milliseconds 800
    }

    # 等 demo 行就位（启动即演示方案）
    $demoReady = $false
    for ($i = 0; $i -lt 40; $i++) {
        $r = & $cdp '[...document.querySelectorAll(`.np-row`)].some(x=>x.textContent.includes(String.raw`2026年度审计报告`))'
        if ($r -match "true") { $demoReady = $true; break }
        Start-Sleep -Milliseconds 400
    }
    if (-not $demoReady) {
        Write-Host ("  DIAG rows: " + (& $cdp '[...document.querySelectorAll(`.np-row`)].length'))
        Write-Host ("  DIAG wraps: " + (& $cdp 'document.querySelectorAll(`.np-addrwrap`).length'))
        Write-Host ("  DIAG body: " + (& $cdp 'document.body.textContent.slice(0,600)'))
        Write-Host ("  DIAG listhtml: " + (& $cdp '(()=>{const l=document.querySelector(`.np-list`);return l?l.className+"|"+l.textContent.slice(0,150):"no .np-list";})()'))
        try {
            $bmp = New-Object System.Drawing.Bitmap($ww, $wh)
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.CopyFromScreen($wx, $wy, 0, 0, $bmp.Size)
            $bmp.Save("E:\Code\AIProject\x-dir\verify-out\demo-not-ready.png")
            $g.Dispose(); $bmp.Dispose()
            Write-Host "  diag frame -> verify-out/demo-not-ready.png"
        } catch { Write-Host "  shot err: $($_.Exception.Message)" }
        throw "演示行未就位"
    }

    $script:sceneFail = @()
    function Gap { Start-Sleep -Milliseconds ($(if ($NoRecord) { 600 } else { $Gap })) }
    function Scene([string]$name, [scriptblock]$body) {
        if ($Only -and ($Only -ne $name)) { return }
        Write-Host "== scene $name"
        try { & $body } catch {
            Write-Host "  SCENE FAIL: $($_.Exception.Message)"
            $script:sceneFail += $name
        }
        Gap
    }

    Scene "0-主界面" {
        Cdp-Row-Click "2026年度审计报告"
        Start-Sleep -Milliseconds 1200
    }

    Scene "1-分割与方案" {
        Cdp-Click-Text "单窗格"
        $ok1 = $false
        for ($i = 0; $i -lt 15; $i++) {
            $r = & $cdp 'document.querySelectorAll(`.np-addrwrap`).length'
            if ($r.Trim() -eq "1") { $ok1 = $true; break }
            Start-Sleep -Milliseconds 300
        }
        if (-not $ok1) { throw "单窗格未生效" }
        Start-Sleep -Milliseconds 600
        Cdp-Row-Click "1月销售明细.xlsx"
        Start-Sleep -Milliseconds 500
        Cdp-Key "v" "ctrlKey:true,shiftKey:true"
        $ok2 = $false
        for ($i = 0; $i -lt 15; $i++) {
            $r = & $cdp 'document.querySelectorAll(`.np-addrwrap`).length'
            if ([int]::Parse($r) -ge 2) { $ok2 = $true; break }
            Start-Sleep -Milliseconds 300
        }
        if (-not $ok2) { throw "纵向分裂未生效" }
        Cdp-Nav 1 "$Demo\图片素材" "封面设计"
        Start-Sleep -Milliseconds 600
        Cdp-Key "h" "ctrlKey:true,shiftKey:true"
        $ok3 = $false
        for ($i = 0; $i -lt 15; $i++) {
            $r = & $cdp 'document.querySelectorAll(`.np-addrwrap`).length'
            if ([int]::Parse($r) -ge 3) { $ok3 = $true; break }
            Start-Sleep -Milliseconds 300
        }
        if (-not $ok3) { throw "横向分裂未生效" }
        Start-Sleep -Milliseconds 600
        Cdp-Click-Text "演示方案"
        $ok4 = $false
        for ($i = 0; $i -lt 20; $i++) {
            $r = & $cdp '[...document.querySelectorAll(`.np-row`)].some(x=>x.textContent.includes(String.raw`封面设计`))'
            if ($r -match "true") { $ok4 = $true; break }
            Start-Sleep -Milliseconds 300
        }
        if (-not $ok4) { throw "演示方案未恢复" }
        Start-Sleep -Milliseconds 800
    }

    Scene "2-全盘搜索" {
        Send-Key "^%f"
        $ok = $false
        for ($i = 0; $i -lt 20; $i++) {
            $r = & $cdp '!!document.querySelector(`.np-gsearchpage`)'
            if ($r -match "true") { $ok = $true; break }
            Start-Sleep -Milliseconds 250
        }
        if (-not $ok) { throw "全盘搜索页未打开" }
        Start-Sleep -Milliseconds 800
        $null = & $cdp '(()=>{const i=document.querySelector(`.np-gsearch-input input`);if(!i)return false;const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`E:\xdir-demo`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return true;})()'
        $ok = $false
        for ($i = 0; $i -lt 96; $i++) {
            $r = & $cdp '[...document.querySelectorAll(`.np-row`)].some(r=>r.textContent.includes(String.raw`审计报告`))'
            if ($r -match "true") { $ok = $true; break }
            Start-Sleep -Milliseconds 250
        }
        if (-not $ok) { throw "搜索结果未出现" }
        Start-Sleep -Milliseconds 900
        $null = & $cdp '(()=>{const i=document.querySelector(`.np-gsearch-input input`);if(!i)return false;const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`E:\xdir-demo bg`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return true;})()'
        Start-Sleep -Milliseconds 1600
        Cdp-Row-Click "演示表格"
        Start-Sleep -Milliseconds 1500
        $gone = $false
        for ($attempt = 0; $attempt -lt 3 -and -not $gone; $attempt++) {
            Cdp-Click-Text "返回主界面"
            Start-Sleep -Milliseconds 900
            $gone = ((& $cdp '!!document.querySelector(`.np-gsearchpage`)') -notmatch "true")
        }
        if (-not $gone) { throw "返回主界面未生效" }
    }

    Scene "3-空格预览" {
        Write-Host "  s3: nav"
        Cdp-Nav 0 "$Demo\报表" ""
        Write-Host "  s3: nav ok"
        $pvOpen = $false
        for ($attempt = 0; $attempt -lt 3 -and -not $pvOpen; $attempt++) {
            Write-Host "  s3: row click (attempt $attempt)"
            Cdp-Row-Click "演示表格"
            Write-Host "  s3: row clicked"
            Start-Sleep -Milliseconds 400
            Cdp-Key " "
            Write-Host "  s3: space sent"
            Start-Sleep -Milliseconds 2000
            if (Cdp-Wait-Text "费用汇总" 5) { $pvOpen = $true }
        }
        if (-not $pvOpen) { throw "预览未打开" }
        Start-Sleep -Milliseconds 600
        Cdp-Key "ArrowDown"
        Start-Sleep -Milliseconds 1500
        Cdp-Key "ArrowDown"
        Start-Sleep -Milliseconds 1500
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 500
    }

    Scene "4-右键菜单与定制" {
        Cdp-Nav 0 "$Demo\PDF 报告" "审计报告"
        Cdp-Row-Click "2026年度审计报告"
        Open-Menu-Cdp "2026年度审计报告"
        Start-Sleep -Milliseconds 1800
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 500
        Cdp-Nav 0 "$Demo\报表" ""
        Open-Menu-Cdp "演示表格"
        Start-Sleep -Milliseconds 1800
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 500
        Cdp-Click-Tip "定制"
        if (-not (Cdp-Wait-Text "功能库" 8)) { throw "定制页未打开" }
        Start-Sleep -Milliseconds 1600
        Cdp-Click-Text "返回主界面"
        Start-Sleep -Milliseconds 900
    }

    Scene "5-暂存区" {
        Cdp-Nav 0 "$Demo\报表" ""
        foreach ($f in @("1月销售明细", "2月销售明细", "演示表格")) {
            Cdp-Row-Click $f
            Open-Menu-Cdp $f
            Cdp-Menu-Click "添加到暂存区"
            Start-Sleep -Milliseconds 600
        }
        Start-Sleep -Milliseconds 1200
    }

    Scene "6-PDF加水印" {
        Cdp-Nav 0 "$Demo\PDF 报告" "审计报告"
        Cdp-Row-Click "2026年度审计报告"
        Open-Menu-Cdp "2026年度审计报告"
        Cdp-Menu-Click "全选"
        Start-Sleep -Milliseconds 500
        Open-Menu-Cdp "2026年度审计报告"
        Cdp-Menu-Click "PDF 加水印"
        if (-not (Cdp-Wait-Text "水印文字" 8)) { throw "水印对话框未出现" }
        Start-Sleep -Milliseconds 800
        $null = & $cdp '(()=>{const i=[...document.querySelectorAll(`.np-dialog input`)].find(x=>x.value.includes(String.raw`原文件名`));if(!i)return 0;const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`内部资料·禁止外传`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return 1;})()'
        Start-Sleep -Milliseconds 900
        $null = & $cdp '(()=>{const c=[...document.querySelectorAll(`button`)].filter(b=>(b.dataset.tip||``).includes(String.raw`水印位置`));const b=c[4]||c[0];if(!b)return 0;b.click();return 1;})()'
        Start-Sleep -Milliseconds 700
        Cdp-Click-Text "加水印"
        Start-Sleep -Milliseconds 4000
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 500
    }

    Scene "7-批量重命名" {
        Cdp-Nav 0 "$Demo\报表" "销售明细"
        Cdp-Row-Click "1月销售明细"
        Open-Menu-Cdp "1月销售明细"
        Cdp-Menu-Click "全选"
        Start-Sleep -Milliseconds 500
        Open-Menu-Cdp "1月销售明细"
        Cdp-Menu-Click "批量重命名"
        if (-not (Cdp-Wait-Text "常用任务" 10)) { throw "重命名对话框未出现" }
        Start-Sleep -Milliseconds 800
        Cdp-Click-Text "批量编号"
        if (-not (Cdp-Wait-Text "将改名" 12)) { throw "预演未出现" }
        Start-Sleep -Milliseconds 900
        $null = & $cdp '(()=>{const b=[...document.querySelectorAll(`.np-dialog button`)].find(x=>x.textContent.trim().startsWith(String.raw`应用`));if(!b)return 0;b.click();return 1;})()'
        Start-Sleep -Milliseconds 3000
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 500
    }

    Scene "8-拼图与表格合并" {
        Cdp-Nav 0 "$Demo\图片素材" "封面设计"
        Cdp-Row-Click "封面设计"
        Open-Menu-Cdp "封面设计"
        Cdp-Menu-Click "全选"
        Start-Sleep -Milliseconds 500
        Open-Menu-Cdp "封面设计"
        Cdp-Menu-Click "宫格拼图"
        if (-not (Cdp-Wait-Text "列数" 10)) { throw "拼图对话框未出现" }
        Start-Sleep -Milliseconds 700
        Cdp-Click-Text "拼图"
        Start-Sleep -Milliseconds 4500
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 600
        Cdp-Nav 0 "$Demo\报表" "销售明细"
        Cdp-Row-Click "1月销售明细"
        Open-Menu-Cdp "1月销售明细"
        Cdp-Menu-Click "全选"
        Start-Sleep -Milliseconds 500
        Open-Menu-Cdp "1月销售明细"
        Cdp-Menu-Click "Excel 合并"
        if (-not (Cdp-Wait-Text "分表保留" 10)) { throw "合并对话框未出现" }
        Start-Sleep -Milliseconds 700
        Cdp-Click-Text "合并"
        Start-Sleep -Milliseconds 4500
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 500
    }

    Scene "9-空间分析与重复文件" {
        Cdp-Nav 0 "$Demo" "项目资料"
        Cdp-Row-Click "项目资料"
        Open-Menu-Cdp "项目资料"
        Cdp-Menu-Click "空间分析"
        if (-not (Cdp-Wait-Text "投标文件" 25)) { throw "空间分析扫描超时" }
        Start-Sleep -Milliseconds 1200
        $null = & $cdp '(()=>{const c=[...document.querySelectorAll(`.np-dsiz-tm .np-dsiz-cell`)].find(x=>x.textContent.includes(String.raw`验收资料`));if(!c)return 0;c.click();return 1;})()'
        if (-not (Cdp-Wait-Text "竣工图纸" 10)) { throw "下钻未生效" }
        Start-Sleep -Milliseconds 1200
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 600
        Open-Menu-Cdp "项目资料"
        Cdp-Menu-Click "查找重复文件"
        if (-not (Cdp-Wait-Text "商务标" 30)) { throw "查重扫描超时" }
        Start-Sleep -Milliseconds 1800
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 500
    }

    Scene "10-首启引导" {
        Get-Process x-dir -ErrorAction SilentlyContinue | Stop-Process -Force
        Start-Sleep -Milliseconds 1200
        $settingsPath = Join-Path $cfgDir "settings.json"
        $txt = [IO.File]::ReadAllText($settingsPath)
        $txt = $txt -replace '"welcomeSeen":\s*true', '"welcomeSeen": false'
        [IO.File]::WriteAllText($settingsPath, $txt, (New-Object Text.UTF8Encoding $false))
        Start-Process -FilePath $Exe -WorkingDirectory $exeDir | Out-Null
        Start-Sleep -Seconds 9
        $proc = Get-Process x-dir -ErrorAction Stop | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
        $wins = [RWinEnum]::ByPid($proc.Id)
        $main = $wins | Where-Object { $_[1] -eq "X-Dir" } | Select-Object -First 1
        if (-not $main) { throw "重启后主窗未找到" }
        $script:hwnd = [IntPtr][int64]$main[0]
        $null = [RN]::SetForegroundWindow($script:hwnd)
        Assert-WindowRect $script:hwnd $wx $wy $ww $wh
        Start-Sleep -Seconds 4
        Assert-WindowRect $script:hwnd $wx $wy $ww $wh
        if (-not (Cdp-Wait-Text "欢迎使用 X-Dir" 25)) { throw "欢迎弹窗未出现" }
        Start-Sleep -Milliseconds 1200
        Cdp-Click-Text "开始使用"
        Start-Sleep -Milliseconds 1200
    }

    Scene "11-设置与深色主题" {
        Cdp-Click-Tip "设置"
        if (-not (Cdp-Wait-Text "界面缩放" 8)) { throw "设置浮窗未打开" }
        Start-Sleep -Milliseconds 1500
        Cdp-Click-Text "深色"
        Start-Sleep -Milliseconds 2200
        Cdp-Key "Escape"
        Start-Sleep -Milliseconds 800
    }

    # 收尾：深色主界面定格 6 秒（旁白收尾词）
    Start-Sleep -Milliseconds ($(if ($NoRecord) { 1500 } else { 6500 }))

    Write-Host "`n==== scenes done, fail: $($script:sceneFail.Count) $($script:sceneFail -join ',') ===="
} finally {
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process x-dir -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    $sync.Stop = $true
    if ($recHandle) {
        try { $recPs.EndInvoke($recHandle) } catch {}
        $recPs.Dispose(); $recRs.Close()
        Write-Host "recorder stopped -> $Out"
    }
    if ($script:viteProc) {
        try { taskkill /PID $script:viteProc.Id /T /F 2>&1 | Out-Null } catch {}
    }
    foreach ($w in $minimized) {
        $null = [RN]::ShowWindow([IntPtr]$w[0], 9)   # SW_RESTORE
        $null = [RN]::SetCursorPos([int]$w[1], [int]$w[2])
    }
    if (Test-Path $cfgBak) {
        for ($i = 0; $i -lt 6 -and (Test-Path $cfgDir); $i++) {
            Remove-Item $cfgDir -Recurse -Force -ErrorAction SilentlyContinue
            if (Test-Path $cfgDir) { Start-Sleep -Milliseconds 800 }
        }
        if (-not (Test-Path $cfgDir)) { Move-Item $cfgBak $cfgDir }
        else { Write-Host "WARN: 新 config 无法删除，原 config 留在 $cfgBak" }
    }
    if (-not $KeepDemo -and (Test-Path $Demo)) { Remove-Item $Demo -Recurse -Force -ErrorAction SilentlyContinue }
}
