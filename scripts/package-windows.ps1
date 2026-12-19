param([string]$Output, [string]$Makensis, [switch]$Release, [switch]$Preview)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($Preview -and ($Release -or $Makensis)) { throw 'A Preview is a separate portable ZIP only.' }
if ($Preview -and @(& git -C $root status --porcelain).Count) { throw 'Preview packaging requires a clean commit.' }
if ($Release) {
    & git -C $root fetch origin
    if ($LASTEXITCODE -ne 0) { throw 'Cannot verify current remote primary branch' }
    $symref = (& git -C $root ls-remote --symref origin HEAD | Select-Object -First 1)
    if ($symref -notmatch '^ref: refs/heads/(\S+)\s+HEAD$') { throw 'Cannot resolve remote HEAD' }
    $primary = $Matches[1]
    $branch = (& git -C $root branch --show-current).Trim()
    $head = (& git -C $root rev-parse HEAD).Trim()
    $remoteHead = (& git -C $root rev-parse "origin/$primary").Trim()
    if (-not $primary -or $branch -ne $primary -or $head -ne $remoteHead -or @(& git -C $root status --porcelain).Count -gt 0) {
        throw 'Release packaging requires the clean, current, merged primary branch.'
    }
    & node (Join-Path $root 'scripts/verify-paste-release.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Both live Windows paste checks are required before release.' }
}
if (-not $Output) { $Output = Join-Path $root ('.local/package-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
$Output = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $Output) { throw 'Use a new output directory. Packaging never clears an existing directory.' }
New-Item -ItemType Directory -Path $Output | Out-Null
$product = if ($Preview) { 'TypeBridgePreview' } else { 'TypeBridge' }
$app = Join-Path $Output $product
$sourceRoot = $root
if ($Release -or @(& git -C $root status --porcelain).Count -eq 0) {
    $buildCommit = (& git -C $root rev-parse HEAD).Trim()
    $buildInput = Join-Path $Output '.build-input'
    New-Item -ItemType Directory -Path $buildInput | Out-Null
    $sourceZip = Join-Path $buildInput 'source.zip'
    & git -C $root archive --format=zip --output=$sourceZip $buildCommit -- desktop server web licenses docs/DESKTOP.md package.json LICENSE
    if ($LASTEXITCODE -ne 0) { throw 'Cannot export the verified Windows build input' }
    $sourceRoot = Join-Path $buildInput 'source'
    Expand-Archive -LiteralPath $sourceZip -DestinationPath $sourceRoot
}
$projectFile = Join-Path $sourceRoot 'desktop/App/TypeBridge.Desktop.csproj'
$projectXml = [xml](Get-Content -LiteralPath $projectFile -Raw)
$version = $projectXml.Project.PropertyGroup.Version
if ($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'A numeric Windows release version is required' }
$properties = @()
if ($Preview) { $properties += '-p:TypeBridgePreview=true' }
& dotnet publish $projectFile -c Release -r win-x64 --self-contained true -o $app --nologo @properties
if ($LASTEXITCODE -ne 0) { throw 'Desktop publish failed' }
Copy-Item -LiteralPath (Join-Path $sourceRoot 'server') -Destination $app -Recurse
Copy-Item -LiteralPath (Join-Path $sourceRoot 'package.json'),(Join-Path $sourceRoot 'LICENSE') -Destination $app
Copy-Item -LiteralPath (Join-Path $sourceRoot 'licenses') -Destination $app -Recurse
$runtime = Join-Path $app 'runtime'
New-Item -ItemType Directory -Path $runtime | Out-Null
$nodeVersion = '24.22.2'
$base = "https://nodejs.org/dist/v$nodeVersion"
$checksums = (Invoke-WebRequest "$base/SHASUMS256.txt").Content
$zipName = "node-v$nodeVersion-win-x64.zip"
$expected = (($checksums -split "`n" | Where-Object { $_.TrimEnd().EndsWith("  $zipName") }) -split '\s+')[0]
if ($expected -notmatch '^[a-f0-9]{64}$') { throw 'Official Node checksum unavailable' }
$zipPath = Join-Path $Output $zipName
Invoke-WebRequest "$base/$zipName" -OutFile $zipPath
if ((Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw 'Node checksum mismatch' }
Expand-Archive -LiteralPath $zipPath -DestinationPath (Join-Path $Output 'node-download')
$nodeRoot = Join-Path $Output "node-download/node-v$nodeVersion-win-x64"
Copy-Item -LiteralPath (Join-Path $nodeRoot 'node.exe'),(Join-Path $nodeRoot 'LICENSE') -Destination $runtime
Copy-Item -LiteralPath (Join-Path $sourceRoot 'docs/DESKTOP.md') -Destination (Join-Path $app 'README.md')
$commit = (& git -C $root rev-parse HEAD).Trim()
$dirty = @(& git -C $root status --porcelain).Count -gt 0
if ($Preview -and ($dirty -or $commit -ne $buildCommit -or
    -not (Test-Path -LiteralPath (Join-Path $app 'TypeBridgePreview.exe')) -or
    (Test-Path -LiteralPath (Join-Path $app 'TypeBridge.exe')))) { throw 'Preview identity or source changed during packaging.' }
if ($Release -and ($dirty -or $commit -ne $head)) { throw 'Release source changed during packaging.' }
@{ version = $version; commit = $commit; dirty = $dirty; node = $nodeVersion } | ConvertTo-Json | Set-Content (Join-Path $app 'build-info.json') -Encoding utf8
$suffix = if ($Preview) { '-preview' } else { '' }
Compress-Archive -LiteralPath $app -DestinationPath (Join-Path $Output "TypeBridge-$version$suffix-windows-x64.zip")
if ($Makensis) {
    # The uninstaller names only the files packaged in this release. It never recursively removes an install directory or user data.
    $uninstall = @()
    Get-ChildItem -LiteralPath $app -Recurse -File | ForEach-Object {
        $relative = [IO.Path]::GetRelativePath($app, $_.FullName)
        if ($relative.Contains('..') -or $relative.Contains('$') -or $relative.Contains('"')) { throw 'Unsafe package path' }
        $uninstall += 'Delete "$INSTDIR\' + $relative + '"'
    }
    Get-ChildItem -LiteralPath $app -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object {
        $uninstall += 'RMDir "$INSTDIR\' + [IO.Path]::GetRelativePath($app, $_.FullName) + '"'
    }
    $manifest = Join-Path $Output 'uninstall-files.nsh'
    $uninstall | Set-Content -LiteralPath $manifest -Encoding utf8
    & $Makensis "/DAPP_SOURCE=$app" "/DUNINSTALL_FILES=$manifest" "/DAPP_VERSION=$version" "/DOUTPUT_FILE=$Output\TypeBridge-$version-setup.exe" (Join-Path $sourceRoot 'desktop/installer.nsi')
    if ($LASTEXITCODE -ne 0) { throw 'Installer build failed' }
}
Get-ChildItem -LiteralPath $Output -File | Where-Object { $_.Name -like 'TypeBridge-*' } | ForEach-Object {
    $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($_.Name)"
} | Set-Content (Join-Path $Output 'SHA256SUMS.txt') -Encoding utf8
Write-Output $Output
