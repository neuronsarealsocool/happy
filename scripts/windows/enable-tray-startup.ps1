[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'AgenticMessenger')
)

$ErrorActionPreference = 'Stop'
$tray = Join-Path $InstallDirectory 'AgenticMessengerTray.exe'
if (-not (Test-Path -LiteralPath $tray -PathType Leaf)) {
    throw "Agentic Messenger Tray is not installed at $tray"
}

$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$entryName = 'Agentic Messenger Tray'
$command = '"{0}" -StartDaemon' -f (Resolve-Path -LiteralPath $tray).Path
if ($PSCmdlet.ShouldProcess($entryName, 'Enable tray and daemon at Windows sign-in')) {
    New-Item -Path $runKey -Force | Out-Null
    New-ItemProperty -Path $runKey -Name $entryName -Value $command -PropertyType String -Force | Out-Null
    $approvedKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'
    New-Item -Path $approvedKey -Force | Out-Null
    New-ItemProperty -Path $approvedKey -Name $entryName -Value ([byte[]](2,0,0,0,0,0,0,0,0,0,0,0)) -PropertyType Binary -Force | Out-Null
    Write-Output "Enabled Windows sign-in startup: $command"
}
