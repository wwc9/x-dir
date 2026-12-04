# 宣传视频过程帧采集（2026-12-04）：10 镜头 × 前/中/后全过程帧，输出
# docs/promo/video/frames/vXX-XX.png（幻灯片式视频素材，按文件名顺序成片）。
# 截图口径完全遵循 docs/agents/promo.md §2：整窗 = PrintWindow 全表面 →
# DWM 扩展框架边界裁剪 → Win11 圆角蒙版；对话框 = CDP 实测矩形精确裁剪
# （同 UIA 裁剪口径，np-dialog 圆径蒙版，不带背景）。
# 窗口口径：3600×2000 物理（可超屏，PrintWindow 照常渲染）× uiZoom 1.5 →
# CSS ≈1200×667，界面完整落框（本机 1920 屏直接钳屏会溢出，见 promo.md §3.3.5）。
# 右键菜单全景帧按 §2.6 特例单独 100%（uiZoom 1.0）第二轮采集。
# 驱动：CDP（cdp-eval.mjs 求值 + cdp-click.mjs trusted 点击）；SendKeys 仅用于
#   Ctrl+A/空格/方向键/Esc（真焦点序列，readme-shots 同款铁律）。
# 环境礼仪：只杀仓库 target 目录自己的实例，用户的安装版不动；结束时演示树
#   用 promo-demo --demoOnly 重建为出厂态（水印/拼图/合并的旁写产物一并清掉）。
param(
    [string]$Exe = "E:\Code\AIProject\x-dir\src-tauri\target\debug\x-dir.exe",
    [string]$Demo = "E:\xdir-demo",
    [string]$FramesDir = "E:\Code\AIProject\x-dir\docs\promo\video\frames"
)
$ErrorActionPreference = "Stop"

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class RDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
}
"@
[void][RDpi]::SetProcessDpiAwarenessContext([IntPtr](-4))

Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class RVN {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int ht, uint f);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int cb);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class RWinEnum2 {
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
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

New-Item -ItemType Directory -Force -Path $FramesDir | Out-Null
Remove-Item (Join-Path $FramesDir "*.png") -Force -ErrorAction SilentlyContinue
$repo = Split-Path $PSScriptRoot -Parent

# ── 通用助手 ────────────────────────────────────────────────────────────
$script:cdp = { param($js)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { return (node (Join-Path $PSScriptRoot "cdp-eval.mjs") "9223" "-c" $js 2>&1 | Out-String).Trim() }
    finally { $ErrorActionPreference = $prev }
}
function Wait-Js([string]$js, [int]$sec) {
    for ($i = 0; $i -lt ($sec * 2); $i++) {
        $r = & $script:cdp $js
        if ($r -match "true|^[1-9]") { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}
function Send-Key([string]$keys) {
    [void][RVN]::SetForegroundWindow($script:hwnd)
    Start-Sleep -Milliseconds 250
    [System.Windows.Forms.SendKeys]::SendWait($keys)
    Start-Sleep -Milliseconds 160
}
function Apply-RoundMask([System.Drawing.Bitmap]$bmp, [int]$r) {
    if ($r -le 0) { return $bmp }
    $w = $bmp.Width; $h = $bmp.Height
    $out = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($out)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc(0, 0, $d, $d, 180, 90)
    $p.AddArc($w - $d - 1, 0, $d, $d, 270, 90)
    $p.AddArc($w - $d - 1, $h - $d - 1, $d, $d, 0, 90)
    $p.AddArc(0, $h - $d - 1, $d, $d, 90, 90)
    $p.CloseFigure()
    $g.SetClip($p)
    $g.DrawImage($bmp, 0, 0, $w, $h)
    $g.Dispose(); $p.Dispose(); $bmp.Dispose()
    return $out
}
function Shot-Window([string]$name, [switch]$Quick) {
    if (-not $Quick) {
        [void][RVN]::SetForegroundWindow($script:hwnd)
        Start-Sleep -Milliseconds 300
        [RVN]::SetCursorPos(2, 2) | Out-Null
        Start-Sleep -Milliseconds 200
    } else {
        Start-Sleep -Milliseconds 80
    }
    $wr = New-Object RVN+RECT
    [RVN]::GetWindowRect($script:hwnd, [ref]$wr) | Out-Null
    $er = New-Object RVN+RECT
    [RVN]::DwmGetWindowAttribute($script:hwnd, 9, [ref]$er, 16) | Out-Null
    $fw = $wr.R - $wr.L; $fh = $wr.B - $wr.T
    $full = New-Object System.Drawing.Bitmap($fw, $fh)
    $g = [System.Drawing.Graphics]::FromImage($full)
    $hdc = $g.GetHdc()
    [void][RVN]::PrintWindow($script:hwnd, $hdc, 2)
    $g.ReleaseHdc($hdc); $g.Dispose()
    $x = [Math]::Max(0, $er.L - $wr.L); $y = [Math]::Max(0, $er.T - $wr.T)
    $w = [Math]::Min($fw - $x, $er.R - $er.L); $h = [Math]::Min($fh - $y, $er.B - $er.T)
    $crop = New-Object System.Drawing.Bitmap($w, $h)
    $g2 = [System.Drawing.Graphics]::FromImage($crop)
    $g2.DrawImage($full, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), (New-Object System.Drawing.Rectangle($x, $y, $w, $h)), [System.Drawing.GraphicsUnit]::Pixel)
    $g2.Dispose(); $full.Dispose()
    $crop = Apply-RoundMask $crop $script:winRadius
    $crop.Save((Join-Path $FramesDir "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $crop.Dispose()
    Write-Host "  shot ok: $name.png"
}
function Shot-Dialog([string]$name) {
    # 对话框 = CDP 实测 .np-dialog 矩形（CSS px × dpr → 物理）精确裁剪 + 圆径蒙版
    $r = & $script:cdp '(()=>{var d=document.querySelector(`.np-dialog`);if(!d)return null;var b=d.getBoundingClientRect();return [Math.round(b.left),Math.round(b.top),Math.round(b.width),Math.round(b.height)];})()'
    if (-not ($r -match "\["))
        { throw "对话框矩形未取得: $name" }
    $m = [System.Text.RegularExpressions.Regex]::Matches($r, "-?\d+")
    $cx = [int]$m[0].Value; $cy = [int]$m[1].Value; $cw = [int]$m[2].Value; $ch = [int]$m[3].Value
    $wr = New-Object RVN+RECT
    [RVN]::GetWindowRect($script:hwnd, [ref]$wr) | Out-Null
    $er = New-Object RVN+RECT
    [RVN]::DwmGetWindowAttribute($script:hwnd, 9, [ref]$er, 16) | Out-Null
    $fw = $wr.R - $wr.L; $fh = $wr.B - $wr.T
    $full = New-Object System.Drawing.Bitmap($fw, $fh)
    $g = [System.Drawing.Graphics]::FromImage($full)
    $hdc = $g.GetHdc()
    [void][RVN]::PrintWindow($script:hwnd, $hdc, 2)
    $g.ReleaseHdc($hdc); $g.Dispose()
    $pad = [int](6 * $script:dpr)
    $x = [Math]::Max(0, [int]($cx * $script:dpr) - $pad)
    $y = [Math]::Max(0, [int]($cy * $script:dpr) - $pad)
    $w = [Math]::Min($fw - $x, [int]($cw * $script:dpr) + $pad * 2)
    $h = [Math]::Min($fh - $y, [int]($ch * $script:dpr) + $pad * 2)
    $crop = New-Object System.Drawing.Bitmap($w, $h)
    $g2 = [System.Drawing.Graphics]::FromImage($crop)
    $g2.DrawImage($full, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), (New-Object System.Drawing.Rectangle($x, $y, $w, $h)), [System.Drawing.GraphicsUnit]::Pixel)
    $g2.Dispose(); $full.Dispose()
    $crop = Apply-RoundMask $crop $script:dlgRadius
    $crop.Save((Join-Path $FramesDir "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $crop.Dispose()
    Write-Host "  shot ok: $name.png (dialog)"
}
function Real-Click([string]$frag) {
    # trusted 坐标点击：行中心 elementFromPoint 自检 + scrollIntoView（虚滚行
    # 可能越出窗格底缘被下层窗格盖住，见 promo.md §3.3.2）；瞬时覆盖层
    # （菜单关闭动画的透明遮罩等）用 3 次重试穿过（2026-12-04 实测必要）。
    # JS 点掉菜单项偶发残留透明背板，其后所有行点击的命中测试全灭——
    # 进入前先派发 Esc 清场（2026-12-04 实测）
    $null = & $script:cdp '(function(){window.dispatchEvent(new KeyboardEvent(`keydown`,{key:`Escape`,bubbles:true}));return 1;})()'
    Start-Sleep -Milliseconds 350
    for ($tryN = 1; $tryN -le 3; $tryN++) {
        $js = '(function(){var es=[...document.querySelectorAll(`.np-row`)].filter(function(x){return x.textContent.includes(String.raw`' + $frag + '`);});for(var i=0;i<es.length;i++){es[i].scrollIntoView({block:`nearest`});var b=es[i].getBoundingClientRect();var cx=Math.round(b.left+b.width/2),cy=Math.round(b.top+b.height/2);if(cx<0||cy<0||cx>=window.innerWidth||cy>=window.innerHeight)continue;var hit=document.elementFromPoint(cx,cy);if(hit&&(hit===es[i]||es[i].contains(hit)))return [cx,cy];}return null;})()'
        $r = & $script:cdp $js
        if ($r -match "\[") {
            $m = [System.Text.RegularExpressions.Regex]::Matches($r, "-?\d+")
            $x = [int]$m[0].Value; $y = [int]$m[1].Value
            node (Join-Path $PSScriptRoot "cdp-click.mjs") "9223" "$x" "$y" | Out-Null
            Start-Sleep -Milliseconds 450
            return
        }
        Start-Sleep -Milliseconds 400
    }
    $diag = & $script:cdp '(function(){return JSON.stringify({backdrop:!!document.querySelector(`.bp6-overlay-backdrop`),ctx:!!document.querySelector(`.np-ctx`),pv:!!document.querySelector(`.np-pv`),dlg:!!document.querySelector(`.np-dialog`),rows:document.querySelectorAll(`.np-row`).length});})()'
    throw "行不可点: $frag DIAG: $diag"
}
function Js-Nav([int]$idx, [string]$path, [string]$expect) {
    $leaf = Split-Path $path -Leaf
    $js = '(function(){var w=[...document.querySelectorAll(`.np-addrwrap`)][' + $idx + '];if(!w)return 0;var i=w.querySelector(`input`);if(!i)return 0;i.focus();var s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`' + $path + '`);i.dispatchEvent(new Event(`input`,{bubbles:true}));i.dispatchEvent(new KeyboardEvent(`keydown`,{key:`Enter`,bubbles:true,cancelable:true}));return 1;})()'
    $verify = { param([int]$sec)
        if ($expect) {
            return (Wait-Js ('[...document.querySelectorAll(`.np-row`)].some(function(x){return x.textContent.includes(String.raw`' + $expect + '`);})') $sec)
        }
        return (Wait-Js ('(function(){var w=[...document.querySelectorAll(`.np-addrwrap`)][' + $idx + '];var i=w&&w.querySelector(`input`);return i ? i.value.indexOf(String.raw`' + $leaf + '`' + ') >= 0 : false;})()') $sec)
    }
    for ($attempt = 1; $attempt -le 2; $attempt++) {
        $r = & $script:cdp $js
        if (-not ($r -match "1")) { throw "导航派发失败（返回 $r）: $path" }
        Start-Sleep -Milliseconds 1200
        if (& $verify 10) { Start-Sleep -Milliseconds 400; return }
        Write-Host "  retry nav: $path"
    }
    $diag = & $script:cdp '(function(){var w=[...document.querySelectorAll(`.np-addrwrap`)];var vals=w.map(function(x){var i=x.querySelector(`input`);return i?i.value:String.raw`NI`;});var rows=[...document.querySelectorAll(`.np-row`)].slice(0,6).map(function(x){return x.textContent.slice(0,12);});return JSON.stringify({bars:w.length,vals:vals,rows:rows});})()'
    Write-Host "  NAV DIAG: $diag"
    throw "导航验证失败: $path"
}
function Js-Menu([string]$rowFrag, [string]$item) {
    # 右键菜单派发 → 点菜单项（轮询挂载）；先派发再点，两段分离便于拍菜单帧
    $js = '(function(){var r=[...document.querySelectorAll(`.np-row`)].find(function(x){return x.textContent.includes(String.raw`' + $rowFrag + '`);});if(!r)return 0;var b=r.getBoundingClientRect();r.dispatchEvent(new MouseEvent(`contextmenu`,{bubbles:true,cancelable:true,clientX:b.left+b.width/2,clientY:b.top+b.height/2}));return 1;})()'
    $r = & $script:cdp $js
    if (-not ($r -match "1")) { throw "右键派发失败: $rowFrag" }
    if (-not (Wait-Js '!!document.querySelector(`.np-ctx`)' 6)) { throw "菜单未出现: $rowFrag" }
    if ($item) {
        # 菜单挂载动画期间点击会被吞（30 项大菜单 ~0.5s+）：就位后停一拍再点
        Start-Sleep -Milliseconds 450
        $ok = $false
        for ($i = 0; $i -lt 10; $i++) {
            $r2 = & $script:cdp '(function(){var el=[...document.querySelectorAll(`.bp6-menu-item`)].find(function(x){return x.textContent.includes(String.raw`' + $item + '`);});if(!el)return 0;el.click();return 1;})()'
            if ($r2 -match "1") { $ok = $true; break }
            Start-Sleep -Milliseconds 300
        }
        if (-not $ok) { throw "菜单项未命中: $item" }
        Start-Sleep -Milliseconds 700
    }
}
function Invoke-UiaItem([string]$name, [int]$sec) {
    # UIA InvokePattern 点菜单项（合成 click 被吞时的可靠通道，readme-shots 同款）
    for ($i = 0; $i -lt ($sec * 4); $i++) {
        foreach ($e in $script:uia.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
            if ($e.Current.Name -and $e.Current.Name.Contains($name)) {
                try {
                    $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                    return $true
                } catch {}
            }
        }
        Start-Sleep -Milliseconds 250
    }
    return $false
}
function Js-Menu-Dialog([string]$rowFrag, [string]$item, [string]$waitText, [int]$sec) {
    # 右键菜单 → 点项 → 等对话框文本；两轮重试，JS click 失败回落 UIA Invoke
    # （3600×2000 窗口下合成 click 开对话框被吞 2026-12-04 实测；
    #   readme-shots Menu-Invoke 即 UIA Invoke 通道，150% 下实证可靠）
    $w = '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`' + $waitText + '`);})'
    for ($attempt = 1; $attempt -le 2; $attempt++) {
        Js-Menu $rowFrag ""
        Start-Sleep -Milliseconds 450
        $null = & $script:cdp '(function(){var el=[...document.querySelectorAll(`.bp6-menu-item`)].find(function(x){return x.textContent.includes(String.raw`' + $item + '`);});if(!el)return 0;el.click();return 1;})()'
        Start-Sleep -Milliseconds 600
        if ((& $script:cdp $w) -match "true") { return }
        if (Invoke-UiaItem $item 8) {
            if ((& $script:cdp $w) -match "true") { return }
        }
        Write-Host "  retry dialog: $item"
        $null = & $script:cdp '(function(){window.dispatchEvent(new KeyboardEvent(`keydown`,{key:`Escape`,bubbles:true}));return 1;})()'
        Start-Sleep -Milliseconds 500
    }
    $diag = & $script:cdp '(function(){return JSON.stringify({ctx:!!document.querySelector(`.np-ctx`),items:document.querySelectorAll(`.bp6-menu-item`).length,dlg:!!document.querySelector(`.np-dialog`)});})()'
    throw "对话框未出现: $item DIAG: $diag"
}
function Wait-DirMin([string]$dir, [int]$min, [int]$sec) {
    for ($i = 0; $i -lt ($sec * 2); $i++) {
        $n = ([IO.Directory]::GetFiles($dir)).Count
        if ($n -ge $min) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}
function Run-Shot([string]$name, [scriptblock]$body) {
    Write-Host "== $name"
    try { & $body } catch { Write-Host ("  SHOT-FAIL " + $name + " : " + $_.Exception.Message) }
}
function Launch-App([double]$zoom) {
    node (Join-Path $repo "tools\promo-demo.mjs") --demo $Demo --exeDir (Split-Path $Exe) --force --uiZoom $zoom | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "promo-demo exit $LASTEXITCODE" }
    # 启动方案改写为「开场方案」（2×2 四演示目录）：出厂默认方案首窗格是
    # OneDrive 云目录，枚举挂起拖死窗格全部列表请求（promo.md §3 记录的
    # 2026-12-02 地雷）——应用一开即镜头 0 画面，全程零方案切换
    $cfg2 = Join-Path (Split-Path $Exe) "config"
    $wsDir = Join-Path $cfg2 "workspaces"
    $tree4 = @{
        type = "split"; id = "s0"; dir = "horizontal"; ratio = 0.5; children = @(
            @{ type = "split"; id = "sa"; dir = "vertical"; ratio = 0.5; children = @(
                @{ type = "pane"; id = "pa"; activeTab = 0; tabs = @(@{ id = "ta"; path = "$Demo\PDF 报告" }) },
                @{ type = "pane"; id = "pb"; activeTab = 0; tabs = @(@{ id = "tb"; path = "$Demo\图片素材" }) }
            ) },
            @{ type = "split"; id = "sb"; dir = "vertical"; ratio = 0.5; children = @(
                @{ type = "pane"; id = "pc"; activeTab = 0; tabs = @(@{ id = "tc"; path = "$Demo\报表" }) },
                @{ type = "pane"; id = "pd"; activeTab = 0; tabs = @(@{ id = "td"; path = "$Demo\项目资料" }) }
            ) }
        )
    }
    [IO.File]::WriteAllText((Join-Path $wsDir "开场方案.json"), (@{ name = "开场方案"; tree = $tree4 } | ConvertTo-Json -Depth 10 -Compress), (New-Object Text.UTF8Encoding $false))
    $settingsPath = Join-Path $cfg2 "settings.json"
    $s = Get-Content $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $s.activeScheme = "开场方案"
    [IO.File]::WriteAllText($settingsPath, ($s | ConvertTo-Json -Depth 8), (New-Object Text.UTF8Encoding $false))
    # debug exe 走 devUrl（1420）：清僵尸 vite 再拉起（readme-shots 同款）
    $zombie = Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($z in $zombie) { if ($z -ne $PID) { taskkill /PID $z /T /F 2>&1 | Out-Null } }
    Start-Sleep -Milliseconds 500
    $script:vite = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run dev" -WorkingDirectory $repo -WindowStyle Hidden -PassThru
    $portUp = $false
    for ($i = 0; $i -lt 60 -and -not $portUp; $i++) {
        node -e "fetch('http://localhost:1420/').then(r=>process.exit(0)).catch(()=>process.exit(1))" | Out-Null
        $portUp = ($LASTEXITCODE -eq 0)
        if (-not $portUp) { Start-Sleep -Milliseconds 500 }
    }
    if (-not $portUp) { throw "vite dev server 未就绪（1420）" }
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--force-renderer-accessibility --remote-debugging-port=9223"
    Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) | Out-Null
    Start-Sleep -Seconds 9
    $proc = Get-Process x-dir -ErrorAction Stop | Where-Object { $_.Path -eq $Exe -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $proc) { throw "x-dir 进程未启动" }
    $script:proc = $proc
    $wins = [RWinEnum2]::ByPid($proc.Id)
    $main = $wins | Where-Object { $_[1] -eq "X-Dir" } | Select-Object -First 1
    if (-not $main) { throw "主窗 X-Dir 未找到；可见窗：$($wins -join ' | ')" }
    $script:hwnd = [IntPtr][int64]$main[0]
    foreach ($w in $wins) {
        if ($w[1] -ne "X-Dir") { [void][RVN]::SetWindowPos([IntPtr][int64]$w[0], [IntPtr]::Zero, 3000, 100, 420, 320, 0x0040) }
    }
    [void][RVN]::SetForegroundWindow($script:hwnd)
    $dpi = [RVN]::GetDpiForWindow($script:hwnd)
    if ($dpi -le 0) { $dpi = 96 }
    $scale = $dpi / 96.0
    $script:winRadius = [Math]::Max(8, [int](8 * $scale))
    $script:dlgRadius = [Math]::Max(10, [int](10 * $scale))
    [void][RVN]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 3600, 2000, 0x0040)
    Start-Sleep -Seconds 3
    $er = New-Object RVN+RECT
    [RVN]::DwmGetWindowAttribute($script:hwnd, 9, [ref]$er, 16) | Out-Null
    $iw = [int](& $script:cdp 'window.innerWidth')
    if ($iw -le 0) { throw "CDP 不可达" }
    $script:dpr = [Math]::Round(($er.R - $er.L) / $iw, 2)
    $script:uia = [System.Windows.Automation.AutomationElement]::FromHandle($script:hwnd)
    if (-not (Wait-Js 'document.querySelectorAll(`.np-row`).length > 5' 20)) { throw "演示行未就位" }
    Write-Host ("app up: zoom=$zoom dpr=$($script:dpr) pid=$($proc.Id)")
}

# ── 全局备份 + 两轮采集 ────────────────────────────────────────────────
$exeDir = Split-Path $Exe
$cfgDir = Join-Path $exeDir "config"
$cfgBak = "$cfgDir.pre-video-shots"
if (Test-Path $cfgBak) {
    if (Test-Path $cfgDir) { Remove-Item $cfgDir -Recurse -Force }
    Move-Item $cfgBak $cfgDir
}
if (Test-Path $cfgDir) { Move-Item $cfgDir $cfgBak }
Get-Process x-dir -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$exeDir*" } | Stop-Process -Force -ErrorAction SilentlyContinue
$zombie = Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
foreach ($z in $zombie) { if ($z -ne $PID) { taskkill /PID $z /T /F 2>&1 | Out-Null } }

$script:proc = $null
try {
    # ═══ PASS A：uiZoom 1.5 主体轮（150% 界面口径） ═══
    Launch-App 1.5

    # ── 镜头 0：主界面 2×2 全景 → 单击行选中（灵动岛回显） ──
    # 启动即「开场方案」2×2 四演示目录，无需任何方案切换
    Run-Shot "镜头0" {
    if (-not (Wait-Js 'document.querySelectorAll(`.np-addrwrap`).length >= 4' 12)) { throw "2×2 开场方案未生效" }
    Js-Nav 0 "$Demo\PDF 报告" "审计报告"
    Js-Nav 1 "$Demo\图片素材" "封面设计"
    Js-Nav 2 "$Demo\报表" "销售明细"
    Js-Nav 3 "$Demo\项目资料" "投标文件"
    Shot-Window "v00-01"
    Real-Click "2026年度审计报告"
    Start-Sleep -Milliseconds 600
    Shot-Window "v00-02"
    } catch { Write-Host ("  SHOT-FAIL 镜头0 : " + $_.Exception.Message) }

    # ── 镜头 1：单窗格 → 分裂两窗格 → 再分三窗格 → 另存方案 → 一键复原 ──
    Run-Shot "镜头1" {
    $null = & $script:cdp '(function(){var els=[...document.querySelectorAll(`div,button,span`)].filter(function(x){return x.textContent.trim()===String.raw`单窗格`;});var el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
    if (-not (Wait-Js 'document.querySelectorAll(`.np-addrwrap`).length === 1' 10)) { throw "单窗格未生效" }
    Js-Nav 0 "$Demo\报表" "演示表格"
    Real-Click "演示表格"
    Send-Key "^+v"
    if (-not (Wait-Js 'document.querySelectorAll(`.np-addrwrap`).length >= 2' 10)) { throw "纵向分裂未生效" }
    Start-Sleep -Milliseconds 600
    Shot-Window "v01-01"
    Js-Nav 1 "$Demo\图片素材" "封面设计"
    Real-Click "封面设计"
    Send-Key "^+h"
    if (-not (Wait-Js 'document.querySelectorAll(`.np-addrwrap`).length >= 3' 10)) { throw "横向分裂未生效" }
    Start-Sleep -Milliseconds 600
    Shot-Window "v01-02"
    $null = & $script:cdp '(function(){var bs=[...document.querySelectorAll(`button[data-tip]`)].filter(function(x){return (x.dataset.tip||``).indexOf(String.raw`另存`)>=0;});if(!bs.length){bs=[...document.querySelectorAll(`button[data-tip]`)].filter(function(x){return (x.dataset.tip||``).indexOf(String.raw`方案`)>=0;});}if(!bs.length)return 0;bs[0].click();return 1;})()'
    if (-not (Wait-Js '!!document.querySelector(`.np-dialog`)' 8)) { throw "另存方案对话框未出现" }
    Start-Sleep -Milliseconds 500
    Shot-Dialog "v01-03"
    $null = & $script:cdp '(function(){var i=document.querySelector(`.np-dialog input`);if(!i)return 0;var s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`销售工作台`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return 1;})()'
    Start-Sleep -Milliseconds 500
    Shot-Dialog "v01-04"
    $r = & $script:cdp '(function(){var b=[...document.querySelectorAll(`.np-dialog button`)].find(function(x){return x.textContent.indexOf(String.raw`保存`)>=0 || x.textContent.indexOf(String.raw`确定`)>=0;});if(!b)return 0;b.click();return 1;})()'
    if (-not ($r -match "1")) { throw "方案保存按钮未命中" }
    Start-Sleep -Milliseconds 1200
    $null = & $script:cdp '(function(){var els=[...document.querySelectorAll(`div,button,span`)].filter(function(x){return x.textContent.trim()===String.raw`默认方案`;});var el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
    Start-Sleep -Milliseconds 1500
    $null = & $script:cdp '(function(){var els=[...document.querySelectorAll(`div,button,span`)].filter(function(x){return x.textContent.trim()===String.raw`演示方案`;});var el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
    if (-not (Wait-Js '[...document.querySelectorAll(`.np-row`)].some(function(x){return x.textContent.includes(String.raw`封面设计`);})' 12)) { throw "演示方案未复原" }
    Start-Sleep -Milliseconds 800
    Shot-Window "v01-05"
    } catch { Write-Host ("  SHOT-FAIL 镜头1 : " + $_.Exception.Message) }

    # ── 镜头 2：全盘秒搜 wwc ──
    Run-Shot "镜头2" {
    $null = & $script:cdp 'document.querySelector(`[data-tb=search]`).click();1'
    if (-not (Wait-Js '!!document.querySelector(`.np-gsearchpage`)' 10)) { throw "全盘搜索页未打开" }
    Start-Sleep -Milliseconds 800
    Shot-Window "v02-01"
    $null = & $script:cdp '(function(){var i=document.querySelector(`.np-gsearch-input input`);if(!i)return 0;var s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`wwc`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return 1;})()'
    Start-Sleep -Milliseconds 1200
    Shot-Window "v02-02"
    if (-not (Wait-Js '[...document.querySelectorAll(`.np-row`)].length > 0' 30)) { throw "wwc 搜索无结果" }
    Start-Sleep -Milliseconds 800
    Shot-Window "v02-03"
    $null = & $script:cdp '(function(){var r=document.querySelectorAll(`.np-row`)[0];if(!r)return 0;r.click();return 1;})()'
    Start-Sleep -Milliseconds 1500
    Shot-Window "v02-04"
    $null = & $script:cdp '(function(){var els=[...document.querySelectorAll(`div,button,span`)].filter(function(x){return x.textContent.trim()===String.raw`返回主界面`;});var el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
    Start-Sleep -Milliseconds 900
    } catch { Write-Host ("  SHOT-FAIL 镜头2 : " + $_.Exception.Message) }

    # ── 镜头 3：空格预览 ──
    Run-Shot "镜头3" {
    Js-Nav 0 "$Demo\报表" "演示表格"
    Real-Click "演示表格"
    Start-Sleep -Milliseconds 400
    Shot-Window "v03-01"
    Send-Key " "
    if (-not (Wait-Js '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`费用汇总`);})' 12)) { throw "预览未展开" }
    Start-Sleep -Milliseconds 900
    Shot-Window "v03-02"
    Send-Key "{DOWN}"
    Start-Sleep -Milliseconds 1200
    Shot-Window "v03-03"
    Send-Key "{ESC}"
    Start-Sleep -Milliseconds 500
    } catch { Write-Host ("  SHOT-FAIL 镜头3 : " + $_.Exception.Message) }

    # ── 镜头 5：暂存区（镜头 4 菜单全景在 100% 第二轮） ──
    Run-Shot "镜头5" {
    Shot-Window "v05-01"
    Real-Click "1月销售明细"
    Js-Menu "1月销售明细" ""
    Start-Sleep -Milliseconds 500
    Shot-Window "v05-02"
    $null = & $script:cdp '(function(){var el=[...document.querySelectorAll(`.bp6-menu-item`)].find(function(x){return x.textContent.includes(String.raw`添加到暂存区`);});if(!el)return 0;el.click();return 1;})()'
    Start-Sleep -Milliseconds 700
    foreach ($f in @("2月销售明细", "演示表格")) {
        Real-Click $f
        Js-Menu $f "添加到暂存区"
    }
    Start-Sleep -Milliseconds 800
    Shot-Window "v05-03"
    } catch { Write-Host ("  SHOT-FAIL 镜头5 : " + $_.Exception.Message) }

    # ── 镜头 6：PDF 加水印 ──
    Run-Shot "镜头6" {
    Js-Nav 0 "$Demo\PDF 报告" "审计报告"
    Real-Click "2026年度审计报告"
    Send-Key "^a"
    Start-Sleep -Milliseconds 500
    Shot-Window "v06-01"
    Js-Menu-Dialog "2026年度审计报告" "PDF 加水印" "水印文字" 10
    if (-not (Wait-Js '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`水印文字`);})' 10)) { throw "水印对话框未出现" }
    Start-Sleep -Milliseconds 600
    Shot-Dialog "v06-02"
    $null = & $script:cdp '(function(){var i=[...document.querySelectorAll(`.np-dialog input`)].find(function(x){return x.value.includes(String.raw`原文件名`);});if(!i)return 0;var s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,`value`).set;s.call(i,String.raw`内部资料·禁止外传`);i.dispatchEvent(new Event(`input`,{bubbles:true}));return 1;})()'
    Start-Sleep -Milliseconds 600
    $null = & $script:cdp '(function(){var b=[...document.querySelectorAll(`.np-dialog button[data-tip]`)].find(function(x){return (x.dataset.tip||``).includes(String.raw`正中`);});if(!b)return 0;b.click();return 1;})()'
    Start-Sleep -Milliseconds 700
    Shot-Dialog "v06-03"
    $null = & $script:cdp '(function(){var b=[...document.querySelectorAll(`.np-dialog button`)].find(function(x){return x.textContent.trim()===String.raw`加水印`;});if(!b)return 0;b.click();return 1;})()'
    Start-Sleep -Milliseconds 600
    Shot-Window "v06-04"
    if (-not (Wait-DirMin "$Demo\PDF 报告" 8 60)) { throw "水印产物未出现（60s）" }
    Start-Sleep -Milliseconds 800
    Shot-Window "v06-05"
    } catch { Write-Host ("  SHOT-FAIL 镜头6 : " + $_.Exception.Message) }

    # ── 镜头 7：批量重命名 ──
    Run-Shot "镜头7" {
    Js-Nav 0 "$Demo\报表" "演示表格"
    Real-Click "1月销售明细"
    Send-Key "^a"
    Start-Sleep -Milliseconds 500
    Js-Menu-Dialog "1月销售明细" "批量重命名" "常用任务" 12
    if (-not (Wait-Js '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`常用任务`);})' 12)) { throw "重命名对话框未出现" }
    Start-Sleep -Milliseconds 500
    Shot-Dialog "v07-01"
    $null = & $script:cdp '(function(){var els=[...document.querySelectorAll(`div,button,span`)].filter(function(x){return x.textContent.trim()===String.raw`批量编号`;});var el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
    if (-not (Wait-Js '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`将改名`);})' 12)) { throw "预演未出现" }
    Start-Sleep -Milliseconds 700
    Shot-Dialog "v07-02"
    $null = & $script:cdp '(function(){var b=[...document.querySelectorAll(`.np-dialog button`)].find(function(x){return x.textContent.trim().indexOf(String.raw`应用`)===0;});if(!b)return 0;b.click();return 1;})()'
    Start-Sleep -Milliseconds 3000
    Shot-Window "v07-03"
    } catch { Write-Host ("  SHOT-FAIL 镜头7 : " + $_.Exception.Message) }

    # ── 镜头 8：宫格拼图 + Excel 合并 ──
    Run-Shot "镜头8" {
    Js-Nav 0 "$Demo\图片素材" "封面设计"
    Real-Click "封面设计"
    Send-Key "^a"
    Start-Sleep -Milliseconds 500
    Js-Menu-Dialog "封面设计" "宫格拼图" "列数" 12
    if (-not (Wait-Js '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`列数`);})' 12)) { throw "拼图对话框未出现" }
    Start-Sleep -Milliseconds 600
    Shot-Dialog "v08-01"
    $null = & $script:cdp '(function(){var b=[...document.querySelectorAll(`.np-dialog button`)].find(function(x){return x.textContent.trim()===String.raw`拼图`;});if(!b)return 0;b.click();return 1;})()'
    Start-Sleep -Milliseconds 700
    Shot-Window "v08-02"
    if (-not (Wait-DirMin "$Demo\图片素材" 7 60)) { throw "拼图产物未出现（60s）" }
    Start-Sleep -Milliseconds 600
    Shot-Window "v08-03"
    $newImg = ([IO.Directory]::GetFiles("$Demo\图片素材") | Where-Object { (Split-Path $_ -Leaf) -notmatch "^(封面设计|产品图-01|产品图-02|海报草稿|宣传横幅|图标设计)" } | Select-Object -First 1)
    if ($newImg) {
        $newLeaf = Split-Path $newImg -Leaf
        Real-Click $newLeaf.Substring(0, [Math]::Min(8, $newLeaf.Length))
        Send-Key " "
        if (-not (Wait-Js '!!document.querySelector(`.np-pv`)' 10)) { Write-Host "  WARN: 拼图预览未开" }
        Start-Sleep -Milliseconds 1000
        Shot-Window "v08-04"
        Send-Key "{ESC}"
        Start-Sleep -Milliseconds 500
    }
    Js-Nav 0 "$Demo\报表" "演示表格"
    Real-Click "1月销售明细"
    Send-Key "^a"
    Start-Sleep -Milliseconds 500
    Js-Menu-Dialog "1月销售明细" "Excel 合并" "分表保留" 12
    if (-not (Wait-Js '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`分表保留`);})' 12)) { throw "合并对话框未出现" }
    Start-Sleep -Milliseconds 600
    Shot-Dialog "v08-05"
    $null = & $script:cdp '(function(){var b=[...document.querySelectorAll(`.np-dialog button`)].find(function(x){return x.textContent.trim()===String.raw`合并`;});if(!b)return 0;b.click();return 1;})()'
    Start-Sleep -Milliseconds 700
    Shot-Window "v08-06"
    if (-not (Wait-DirMin "$Demo\报表" 4 60)) { throw "合并产物未出现（60s）" }
    Start-Sleep -Milliseconds 800
    Shot-Window "v08-07"
    } catch { Write-Host ("  SHOT-FAIL 镜头8 : " + $_.Exception.Message) }

    # ── 镜头 9：设置与深色主题 ──
    Run-Shot "镜头9" {
    Send-Key "{ESC}"
    Start-Sleep -Milliseconds 400
    $null = & $script:cdp '(function(){var b=[...document.querySelectorAll(`button[data-tip]`)].find(function(x){return (x.dataset.tip||``).indexOf(String.raw`设置`)>=0;});if(!b)return 0;b.click();return 1;})()'
    if (-not (Wait-Js '[...document.querySelectorAll(`body *`)].some(function(x){return x.children.length===0&&x.textContent.includes(String.raw`界面缩放`);})' 10)) { throw "设置浮窗未打开" }
    Start-Sleep -Milliseconds 800
    Shot-Window "v09-01"
    $null = & $script:cdp '(function(){var el=[...document.querySelectorAll(`.np-dialog *`)].find(function(x){return x.children.length===0&&/^\d+%$/.test(x.textContent.trim());});if(!el)return 0;var b=el.closest(`button`)||el;b.click();return 1;})()'
    if (-not (Wait-Js '!!document.querySelector(`.bp6-popover`)' 8)) { Write-Host "  WARN: 缩放下拉未展开" }
    Start-Sleep -Milliseconds 600
    Shot-Window "v09-02"
    Send-Key "{ESC}"
    Start-Sleep -Milliseconds 400
    $null = & $script:cdp '(function(){var els=[...document.querySelectorAll(`div,button,span`)].filter(function(x){return x.textContent.trim()===String.raw`深色`;});var el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
    Start-Sleep -Milliseconds 200
    Shot-Window "v09-03" -Quick
    Start-Sleep -Milliseconds 1500
    Shot-Window "v09-04"
    $null = & $script:cdp '(function(){var els=[...document.querySelectorAll(`div,button,span`)].filter(function(x){return x.textContent.trim()===String.raw`浅色`;});var el=els[els.length-1];if(!el)return 0;el.click();return 1;})()'
    Start-Sleep -Milliseconds 800
    } catch { Write-Host ("  SHOT-FAIL 镜头9 : " + $_.Exception.Message) }

    Write-Host "PASS A done"

    # 收拾任务产物并收起应用，准备第二轮
    Send-Key "{ESC}"

    if ($script:proc) { Stop-Process -Id $script:proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process x-dir -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 1200

    # ═══ PASS B：uiZoom 1.0 菜单全景轮（100% 特例口径，promo.md §2.6） ═══
    Run-Shot "镜头4（100% 菜单轮）" {
    Launch-App 1.0
    Js-Nav 0 "$Demo\PDF 报告" "审计报告"
    Real-Click "2026年度审计报告"
    Js-Menu "2026年度审计报告" ""
    Start-Sleep -Milliseconds 600
    Shot-Window "v04-01"
    Send-Key "{ESC}"
    Start-Sleep -Milliseconds 500
    Js-Nav 0 "$Demo\报表" "演示表格"
    Real-Click "演示表格"
    Js-Menu "演示表格" ""
    Start-Sleep -Milliseconds 600
    Shot-Window "v04-02"
    Send-Key "{ESC}"
    } catch { Write-Host ("  SHOT-FAIL 镜头4（100% 菜单轮） : " + $_.Exception.Message) }

    Write-Host "PASS B done"
} catch {
    Write-Host "FATAL: $($_.Exception.Message)"
    try {
        $null = & $script:cdp 'document.body.textContent.slice(0,600)'
    } catch {}
} finally {
    if ($script:proc) { Stop-Process -Id $script:proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process x-dir -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force -ErrorAction SilentlyContinue
    if ($script:vite) {
        try { taskkill /PID $script:vite.Id /T /F 2>&1 | Out-Null } catch {}
    }
    if (Test-Path $cfgBak) {
        for ($i = 0; $i -lt 6 -and (Test-Path $cfgDir); $i++) {
            Remove-Item $cfgDir -Recurse -Force -ErrorAction SilentlyContinue
            if (Test-Path $cfgDir) { Start-Sleep -Milliseconds 800 }
        }
        if (-not (Test-Path $cfgDir)) { Move-Item $cfgBak $cfgDir }
        else { Write-Host "WARN: 新 config 无法删除，原 config 留在 $cfgBak" }
    }
    # 演示树重建为出厂态（水印/拼图/合并/改名产物一并清掉；不杀用户安装版）
    node (Join-Path $repo "tools\promo-demo.mjs") --demo $Demo --demoOnly 2>&1 | Out-Null
    Write-Host "finally: config restored, demo tree rebuilt, frames at $FramesDir"
}
