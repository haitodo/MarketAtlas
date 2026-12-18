# Use the current Windows user's non-elevated interactive token. No password is stored.
[CmdletBinding(SupportsShouldProcess)]
param(
    [ValidateSet('Install','Remove','Status','Run')]
    [string]$Action = 'Status',
    [ValidatePattern('^(?:[01]\d|2[0-3]):[0-5]\d$')]
    [string]$At = '07:30'
)
$ErrorActionPreference = 'Stop'
$launcher = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'Start.cmd')).Path
$hash = [Security.Cryptography.SHA256]::Create()
$tag = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($launcher.ToLowerInvariant()))).Replace('-','').Substring(0,12)
$hash.Dispose()
$name = "MarketAtlas-$tag"
$who = [Security.Principal.WindowsIdentity]::GetCurrent().Name
if ($Action -eq 'Run') {
    if ($PSCmdlet.ShouldProcess($launcher,'Run scheduled refresh')) {
        $result = Start-Process -FilePath $env:ComSpec -ArgumentList ('/d /s /c ""{0}" --maintain"' -f $launcher) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -Wait
        exit $result.ExitCode
    }
} elseif ($Action -eq 'Install') {
    $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -Action Run' -f $PSCommandPath
    $job = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument $arguments -WorkingDirectory $PSScriptRoot
    if ($PSVersionTable.PSEdition -eq 'Core') {
        $job = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'pwsh.exe') -Argument $arguments -WorkingDirectory $PSScriptRoot
    }
    $daily = New-ScheduledTaskTrigger -Daily -At $At
    $principal = New-ScheduledTaskPrincipal -UserId $who -RunLevel Limited -LogonType Interactive
    $options = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 8) -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 65)
    if ($PSCmdlet.ShouldProcess($name,"Register daily at $At as $who")) {
        Register-ScheduledTask -TaskName $name -Action $job -Trigger $daily -Principal $principal -Settings $options -Force
    }
} elseif ($Action -eq 'Remove') {
    if ($PSCmdlet.ShouldProcess($name,'Remove scheduled task')) {
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
} else {
    Get-ScheduledTask -TaskName $name | Get-ScheduledTaskInfo
}
