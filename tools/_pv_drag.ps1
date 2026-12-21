# 真机预览窗边缘拖拽探针：真实按下-移动-松开（SendInput 级 mouse_event）。
# 用法：powershell tools/_pv_drag.ps1 <downX> <downY> <upX> <upY> <pvPid>
# 坐标 = 屏幕物理 px。找 hwnd：pvPid 进程下标题「预览界面」的可见窗。
param([int]$downX,[int]$downY,[int]$upX,[int]$upY,[int]$pvPid)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WP {
  public delegate bool EP(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr i);
  public struct RECT { public int L, T, R, Bt; }
  public static uint wantPid;
  public static IntPtr found;
  public static bool Cb(IntPtr h, IntPtr lp) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (pid != wantPid) return true;
    var sb = new StringBuilder(64);
    GetWindowText(h, sb, 64);
    string tt = sb.ToString();
    if ((tt == "预览界面" || tt == "X-Dir 预览") && IsWindowVisible(h)) { found = h; return false; }
    return true;
  }
  public static IntPtr FindPv(uint pid) {
    wantPid = pid; found = IntPtr.Zero;
    EnumWindows(new EP(Cb), IntPtr.Zero);
    return found;
  }
}
'@
[WP]::SetProcessDPIAware() | Out-Null
$h = [WP]::FindPv([uint32]$pvPid)
if ($h -eq [IntPtr]::Zero) { Write-Error "preview window not found (pid=$pvPid)"; exit 1 }
$r0 = New-Object WP+RECT
[WP]::GetWindowRect($h, [ref]$r0) | Out-Null
Write-Host "before=($($r0.L),$($r0.T))-($($r0.R),$($r0.Bt)) size=$($r0.R-$r0.L)x$($r0.Bt-$r0.T)"
[WP]::SetCursorPos($downX, $downY) | Out-Null
Start-Sleep -Milliseconds 120
[WP]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)  # LEFTDOWN
Start-Sleep -Milliseconds 120
$steps = 12
for ($i = 1; $i -le $steps; $i++) {
  $x = [int]($downX + ($upX - $downX) * $i / $steps)
  $y = [int]($downY + ($upY - $downY) * $i / $steps)
  [WP]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 25
}
Start-Sleep -Milliseconds 120
[WP]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)  # LEFTUP
Start-Sleep -Milliseconds 350
$r1 = New-Object WP+RECT
[WP]::GetWindowRect($h, [ref]$r1) | Out-Null
Write-Host "after=($($r1.L),$($r1.T))-($($r1.R),$($r1.Bt)) size=$($r1.R-$r1.L)x$($r1.Bt-$r1.T)"
Write-Host ("dw={0} dh={1} dx={2} dy={3}" -f ($r1.R-$r1.L-($r0.R-$r0.L)), ($r1.Bt-$r0.T-($r0.Bt-$r0.T)), ($r1.L-$r0.L), ($r1.T-$r0.T))
