# 合成测试 shell 扩展注册（HKCU 用户级，免管理员）
# 用法：powershell -File register.ps1        （注册）
#       powershell -File register.ps1 -u     （注销）
param([switch]$u)

$clsid = "{9E3B6A72-5C41-4F8A-9D2E-7A1B0C3D4E5F}"
$dll = Join-Path $PSScriptRoot "target\release\test_menu_handler.dll"

if ($u) {
  Remove-Item -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\*\shellex\ContextMenuHandlers\TestDynMenu" -Recurse -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\Folder\shellex\ContextMenuHandlers\TestDynMenu" -Recurse -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\CLSID\$clsid" -Recurse -ErrorAction SilentlyContinue
  Write-Host "unregistered"
  exit 0
}

if (-not (Test-Path $dll)) { Write-Host "DLL not found: $dll"; exit 1 }

New-Item -Path "Registry::HKEY_CURRENT_USER\Software\Classes\CLSID\$clsid\InprocServer32" -Force | Out-Null
Set-ItemProperty -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\CLSID\$clsid\InprocServer32" -Name "(default)" -Value $dll
Set-ItemProperty -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\CLSID\$clsid\InprocServer32" -Name "ThreadingModel" -Value "Apartment"

# `*` 类键名是字面星号，用 -LiteralPath
New-Item -Path "Registry::HKEY_CURRENT_USER\Software\Classes\*\shellex\ContextMenuHandlers\TestDynMenu" -Force | Out-Null
Set-ItemProperty -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\*\shellex\ContextMenuHandlers\TestDynMenu" -Name "(default)" -Value $clsid

New-Item -Path "Registry::HKEY_CURRENT_USER\Software\Classes\Folder\shellex\ContextMenuHandlers\TestDynMenu" -Force | Out-Null
Set-ItemProperty -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\Folder\shellex\ContextMenuHandlers\TestDynMenu" -Name "(default)" -Value $clsid

Write-Host "registered: $dll"
