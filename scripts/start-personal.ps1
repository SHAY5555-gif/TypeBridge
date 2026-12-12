param([switch]$WithoutOptionalProviders)
$ErrorActionPreference = 'Stop'
$launcher = $env:TYPEBRIDGE_PRIVATE_LAUNCHER
if (-not $launcher) { $launcher = Join-Path $PSScriptRoot '../.local/start-private.ps1' }
if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
    throw 'Set TYPEBRIDGE_PRIVATE_LAUNCHER to your private provisioning script, or use npm start with configured providers.'
}
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    & $launcher -WithoutOptionalProviders:$WithoutOptionalProviders
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}
