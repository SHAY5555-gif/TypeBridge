param([Parameter(Mandatory = $true)][string]$Serial, [switch]$Install, [switch]$MobileStore)
$ErrorActionPreference = 'Stop'
if ($Serial -notmatch '^[a-zA-Z0-9._:-]+$') { throw 'Invalid device serial' }
$appId = if ($MobileStore) { 'com.typebridge.mobile' } else { 'app.typebridge' }
$root = Split-Path -Parent $PSScriptRoot
$local = Join-Path $root '.local'
$adb = (Get-Command adb -CommandType Application -ErrorAction Stop).Source
$state = & $adb -s $Serial get-state
if ($LASTEXITCODE -ne 0 -or $state.Trim() -ne 'device') { throw 'The selected Android device is not connected and authorized' }
if ($Install) {
    $outputDir = if ($MobileStore) { 'android/app/build/mobileStore' } else { 'android/app/build' }
    & $adb -s $Serial install -r (Join-Path $root "$outputDir/outputs/apk/debug/app-debug.apk")
    if ($LASTEXITCODE -ne 0) { throw 'Android installation failed' }
}
& $adb -s $Serial reverse tcp:4318 tcp:4318
if ($LASTEXITCODE -ne 0) { throw 'USB bridge setup failed' }
& $adb -s $Serial shell pm grant $appId android.permission.RECORD_AUDIO
if ($LASTEXITCODE -ne 0) { throw 'Microphone permission could not be configured' }
& $adb -s $Serial shell am force-stop $appId
& $adb -s $Serial shell run-as $appId mkdir -p shared_prefs
$token = [IO.File]::ReadAllText((Join-Path $local 'pairing-token')).Trim()
$preferences = '<?xml version="1.0" encoding="utf-8"?><map><string name="url">http://127.0.0.1:4318</string><string name="token">' + [Security.SecurityElement]::Escape($token) + '</string></map>'
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = $adb
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
foreach ($argument in @('-s', $Serial, 'exec-in', 'run-as', $appId, 'tee', 'shared_prefs/connection.xml')) { $start.ArgumentList.Add($argument) }
$child = [Diagnostics.Process]::Start($start)
$child.StandardInput.Write($preferences)
$child.StandardInput.Close()
$readOutput = $child.StandardOutput.ReadToEndAsync()
$readError = $child.StandardError.ReadToEndAsync()
$child.WaitForExit()
$null = $readOutput.GetAwaiter().GetResult()
if ($child.ExitCode -ne 0) { throw 'Secure pairing setup failed' }
$token = $null
$preferences = $null
& $adb -s $Serial shell run-as $appId chmod 600 shared_prefs/connection.xml
[IO.File]::WriteAllText((Join-Path $local 'android-serial'), $Serial)
[IO.File]::WriteAllText((Join-Path $local 'adb-path'), $adb)
& $adb -s $Serial shell am start -n "${appId}/app.typebridge.MainActivity"
if ($LASTEXITCODE -ne 0) { throw 'The Android app could not be opened' }
Write-Output 'TypeBridge is installed, paired and ready on the selected phone.'
