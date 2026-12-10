<#
.SYNOPSIS
    Stamps the real GitHub Release URL and SHA-256 hash into the WinGet manifest
    and validates it locally before submitting to microsoft/winget-pkgs.

.EXAMPLE
    .\scripts\publish-winget.ps1 -Version "2.0.0" -SubmitToWingetPkgs
#>

[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9_.-]+$')]
    [string]$Owner = "emviux",

    [ValidatePattern('^[A-Za-z0-9_.-]+$')]
    [string]$Repo = "WinNet",

    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version = "2.0.0",

    [switch]$SubmitToWingetPkgs,

    [switch]$PrepareOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$manifestDir = Join-Path $PSScriptRoot "..\winget\manifests\e\emviux\WinNet\$Version"
if (-not (Test-Path $manifestDir)) {
    throw "Manifest directory not found: $manifestDir"
}

$releaseTag = "v$Version"
$installerUrl = "https://github.com/$Owner/$Repo/releases/download/$releaseTag/WinNetControl-Setup-x64.exe"
$tempExe = Join-Path $env:TEMP "WinNetControl-Setup-x64-$Version.exe"

Write-Host "==> Downloading release installer to compute verified SHA-256..." -ForegroundColor Cyan
Write-Host "    URL: $installerUrl"
$headers = @{ Accept = 'application/vnd.github+json' }
if ($env:GITHUB_TOKEN) { $headers.Authorization = "Bearer $($env:GITHUB_TOKEN)" }
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Owner/$Repo/releases/tags/$releaseTag" -Headers $headers
$asset = @($release.assets | Where-Object name -eq 'WinNetControl-Setup-x64.exe') | Select-Object -First 1
if (-not $asset) { throw "GitHub Release $releaseTag exists but does not contain WinNetControl-Setup-x64.exe. Build and attach the installer before publishing WinGet." }
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $tempExe -Headers $headers -UseBasicParsing
if ((Get-Item $tempExe).Length -lt 1024) { throw "Downloaded installer is unexpectedly small; refusing to hash or publish it." }

$sha256 = (Get-FileHash -Path $tempExe -Algorithm SHA256).Hash.ToUpperInvariant()
Remove-Item -Path $tempExe -Force
Write-Host "    [OK] SHA-256: $sha256" -ForegroundColor Green

$installerManifest = Join-Path $manifestDir "emviux.WinNet.installer.yaml"
$localeManifest = Join-Path $manifestDir "emviux.WinNet.locale.en-US.yaml"

$installerText = Get-Content -Path $installerManifest -Raw
$installerText = $installerText -replace 'https://github\.com/[^/]+/[^/]+/releases/download/v[0-9.]+/WinNetControl-Setup-x64\.exe', $installerUrl
$installerText = $installerText -replace 'InstallerSha256:\s*.*', "InstallerSha256: $sha256"
Set-Content -Path $installerManifest -Value $installerText -NoNewline

$localeText = Get-Content -Path $localeManifest -Raw
$localeText = $localeText -replace 'https://github\.com/[^/\s]+/[^/\s]+', "https://github.com/$Owner/$Repo"
$localeText = $localeText -replace 'releases/tag/v[0-9.]+', "releases/tag/v$Version"
Set-Content -Path $localeManifest -Value $localeText -NoNewline

Write-Host "==> Manifests updated in $manifestDir" -ForegroundColor Green

if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "==> Running winget validate..." -ForegroundColor Cyan
    & winget validate --manifest $manifestDir
    if ($LASTEXITCODE -ne 0) {
        throw "winget validate failed. Review errors above."
    }
    Write-Host "    [OK] Manifest passed winget validation." -ForegroundColor Green
}

if ($PrepareOnly) { return }

if ($SubmitToWingetPkgs) {
    if (-not (Get-Command wingetcreate -ErrorAction SilentlyContinue)) {
        Write-Host "==> Installing Microsoft WingetCreate via winget..." -ForegroundColor Cyan
        & winget install --id Microsoft.WingetCreate --exact --accept-source-agreements --accept-package-agreements
    }
    Write-Host "==> Submitting PR to microsoft/winget-pkgs..." -ForegroundColor Cyan
    & wingetcreate submit $manifestDir
    if ($LASTEXITCODE -ne 0) { throw "wingetcreate submit failed." }
} else {
    Write-Host "`nNext step to make 'winget install emviux.WinNet' live globally:" -ForegroundColor White
    Write-Host "  winget install Microsoft.WingetCreate" -ForegroundColor Yellow
    Write-Host "  wingetcreate submit `"$manifestDir`"" -ForegroundColor Yellow
    Write-Host "`nOr test installing locally right now:" -ForegroundColor White
    Write-Host "  winget settings --enable LocalManifestFiles" -ForegroundColor Yellow
    Write-Host "  winget install --manifest `"$manifestDir`"`n" -ForegroundColor Yellow
}
