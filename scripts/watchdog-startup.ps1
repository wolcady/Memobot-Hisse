param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$name = 'MemoBot Hisse Bekci'
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host 'Bekci otomatik baslatma kaydi kaldirildi.'
    exit 0
}
$node = Get-Command node.exe -ErrorAction SilentlyContinue
$exe = if ($node) { $node.Source } else { Join-Path $root 'runtime\node.exe' }
if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Node.js bulunamadi.' }
$script = Join-Path $root 'scripts\watchdog.mjs'
if (!(Test-Path -LiteralPath $script -PathType Leaf)) { throw 'Bekci motoru bulunamadi.' }
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $exe -Argument ('"' + $script + '"') -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Write-Host 'Bekci Windows kullanici oturumu acildiginda otomatik baslayacak.'
