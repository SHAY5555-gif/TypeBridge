param([string]$AndroidSdk = $env:ANDROID_HOME,
      [string]$JavaHome = $env:JAVA_HOME,
      [string]$Gradle = 'gradle',
      [switch]$WithDeviceTests)
$ErrorActionPreference = 'Stop'
$previousJava = $env:JAVA_HOME
$previousAndroid = $env:ANDROID_HOME
try {
    $env:JAVA_HOME = $JavaHome
    $env:ANDROID_HOME = $AndroidSdk
    $tasks = @('assembleDebug', 'lintDebug')
    if ($WithDeviceTests) { $tasks += 'assembleDebugAndroidTest' }
    & $Gradle -p (Join-Path $PSScriptRoot '../android') @tasks --console plain
    if ($LASTEXITCODE -ne 0) { throw 'Android build or lint failed.' }
} finally {
    $env:JAVA_HOME = $previousJava
    $env:ANDROID_HOME = $previousAndroid
}
