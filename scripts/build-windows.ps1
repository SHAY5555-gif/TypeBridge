$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$output = Join-Path $root '.local/windows-tests'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$framework = Split-Path -Parent $compiler
$references = @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Net.Http.dll','System.Web.Extensions.dll') | ForEach-Object { '/reference:' + (Join-Path $framework $_) }
$references += @('UIAutomationClient.dll','UIAutomationTypes.dll','WindowsBase.dll') | ForEach-Object { '/reference:' + (Join-Path $framework "WPF/$_") }
$sources = @('Delivery.cs','NativeInsertion.cs','RecordingQueue.cs','LiveRecording.cs','PreviewReceiver.cs') | ForEach-Object { Join-Path $root "desktop/$_" }
& $compiler /nologo /codepage:65001 /optimize+ /target:exe /main:TypeBridge.Desktop.Tests "/out:$output/TypeBridge.Desktop.Tests.exe" @references @sources (Join-Path $root 'desktop/Tests.cs')
if ($LASTEXITCODE -ne 0) { throw 'Windows test build failed' }
& (Join-Path $output 'TypeBridge.Desktop.Tests.exe')
if ($LASTEXITCODE -ne 0) { throw 'Windows delivery checks failed' }
& dotnet build (Join-Path $root 'desktop/App/TypeBridge.Desktop.csproj') -c Release --nologo
if ($LASTEXITCODE -ne 0) { throw 'Native Windows application build failed' }
