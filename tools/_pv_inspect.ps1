# 只读诊断：用户在跑的预览窗（pid=$args[0]）状态——位置/尺寸/Z序/前景/样式
param([int]$targetPid)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WI {
  public delegate bool EP(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public struct RECT { public int L, T, R, Bt; }
  public static uint wantPid;
  public static IntPtr pvHwnd;
  public static IntPtr mainHwnd;
  public static bool Cb(IntPtr h, IntPtr lp) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (pid != wantPid || !IsWindowVisible(h)) return true;
    var sb = new StringBuilder(64);
    GetWindowText(h, sb, 64);
    string t = sb.ToString();
    if (t == "预览界面" || t == "X-Dir 预览") pvHwnd = h;
    else if (t == "X-Dir" && mainHwnd == IntPtr.Zero) mainHwnd = h;
    return true;
  }
  public static void FindBoth(uint pid) {
    wantPid = pid; pvHwnd = IntPtr.Zero; mainHwnd = IntPtr.Zero;
    EnumWindows(new EP(Cb), IntPtr.Zero);
  }
}
'@
[WI]::SetProcessDPIAware() | Out-Null
[WI]::FindBoth([uint32]$targetPid)
if ([WI]::pvHwnd -eq [IntPtr]::Zero) { Write-Output "pv=NOTFOUND"; exit 0 }
function Rect($h) {
  $r = New-Object WI+RECT
  [WI]::GetWindowRect($h, [ref]$r) | Out-Null
  return "($($r.L),$($r.T))-($($r.R),$($r.Bt)) $([int]($r.R-$r.L))x$([int]($r.Bt-$r.T))"
}
$fg = [WI]::GetForegroundWindow()
$gwlStyle = [WI]::GetWindowLong([WI]::pvHwnd, -16)
$gwlEx = [WI]::GetWindowLong([WI]::pvHwnd, -20)
Write-Output ("pv_rect=" + (Rect ([WI]::pvHwnd)))
Write-Output ("main_rect=" + (Rect ([WI]::mainHwnd)))
Write-Output ("foreground=0x{0:X}  pv=0x{1:X}  main=0x{2:X}" -f $fg.ToInt64(), [WI]::pvHwnd.ToInt64(), [WI]::mainHwnd.ToInt64())
Write-Output ("pv_is_foreground=" + ($fg -eq [WI]::pvHwnd))
$style = "0x{0:X}" -f $gwlStyle
$ex = "0x{0:X}" -f $gwlEx
Write-Output ("pv_style=$style ex=$ex WS_THICKFRAME=" + (($gwlStyle -band 0x40000) -ne 0) + " WS_EX_TOPMOST=" + (($gwlEx -band 0x8) -ne 0))
# Z 序：pv 与 main 谁在前（沿 GW_HWNDNEXT 从 pv 往后找 main）
$cur = [WI]::GetWindow([WI]::pvHwnd, 3)  # GW_HWNDNEXT = 3
$found = "main-not-behind-pv"
for ($i = 0; $i -lt 30 -and $cur -ne [IntPtr]::Zero; $i++) {
  if ($cur -eq [WI]::mainHwnd) { $found = "MAIN-IS-BEHIND-PV(pv在前)"; break }
  $cur = [WI]::GetWindow($cur, 3)
}
Write-Output ("zorder=" + $found)
