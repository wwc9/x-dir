param([int]$targetPid)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class FG {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
[FG]::SetProcessDPIAware() | Out-Null
$fg = [FG]::GetForegroundWindow()
Write-Output ("foreground=0x{0:X}" -f $fg.ToInt64())
