$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$local = Join-Path $root '.local'
New-Item -ItemType Directory -Path $local -Force | Out-Null
$listener = Get-NetTCPConnection -LocalPort 4318 -State Listen -ErrorAction SilentlyContinue
if (-not $listener) {
    $shell = (Get-Command pwsh -ErrorAction Stop).Source
    $launcher = Start-Process -FilePath $shell -ArgumentList @('-NoLogo','-NoProfile','-NonInteractive','-File',('"' + (Join-Path $PSScriptRoot 'start-personal.ps1') + '"')) -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $local 'server-testing.log') -RedirectStandardError (Join-Path $local 'server-testing-error.log') -PassThru
    $launcher.Id | Set-Content (Join-Path $local 'server-launcher.pid')
}
$deadline = [DateTime]::UtcNow.AddSeconds(20)
do {
    $ready = $false
    if (Test-Path (Join-Path $local 'pairing-token')) {
        try {
            $headers = @{ Authorization = 'Bearer ' + [IO.File]::ReadAllText((Join-Path $local 'pairing-token')).Trim() }
            $status = Invoke-RestMethod -Uri 'http://127.0.0.1:4318/api/status' -Headers $headers -TimeoutSec 2
            $ready = $status.name -eq 'TypeBridge'
        } catch { }
    }
    if (-not $ready) { Start-Sleep -Milliseconds 300 }
} while (-not $ready -and [DateTime]::UtcNow -lt $deadline)
if (-not $ready) { throw 'TypeBridge server did not become ready. Inspect the local server log.' }
$receiverPath = Join-Path $root 'desktop/App/bin/Release/net10.0-windows/TypeBridge.exe'
if (-not (Test-Path $receiverPath)) { & (Join-Path $PSScriptRoot 'build-windows.ps1') }
$receiver = Start-Process -FilePath $receiverPath -ArgumentList @('--tray','--root',('"' + $root + '"'),'--data',('"' + $local + '"')) -WorkingDirectory $root -WindowStyle Hidden -PassThru
$receiver.Id | Set-Content (Join-Path $local 'desktop-launcher.pid')
Write-Output 'TypeBridge is running in the background. Control it from the phone.'
