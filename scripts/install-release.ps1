<#[.SYNOPSIS
    Download and install the latest published WinNet Control release.
#>
[CmdletBinding()]
param(
    [string]$Owner = 'emviux',
    [string]$Repo = 'WinNet',
    [string]$Version,
    [switch]$KeepInstaller
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($Owner -notmatch '^[A-Za-z0-9_.-]+$' -or $Repo -notmatch '^[A-Za-z0-9_.-]+$') { throw 'Invalid GitHub repository name.' }

$headers = @{ Accept = 'application/vnd.github+json'; 'User-Agent' = 'WinNet-release-installer' }
$releaseUri = if ($Version) {
    if ($Version -notmatch '^v?\d+\.\d+\.\d+$') { throw 'Version must look like 2.0.0 or v2.0.0.' }
    "https://api.github.com/repos/$Owner/$Repo/releases/tags/$($Version.TrimStart('v'))"
} else { "https://api.github.com/repos/$Owner/$Repo/releases/latest" }

$release = Invoke-RestMethod -Uri $releaseUri -Headers $headers
$installer = @($release.assets | Where-Object name -eq 'WinNetControl-Setup-x64.exe') | Select-Object -First 1
$checksums = @($release.assets | Where-Object name -eq 'SHA256SUMS.txt') | Select-Object -First 1
if (-not $installer -or -not $checksums) { throw "Release $($release.tag_name) is missing the installer or SHA256SUMS.txt asset." }

$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('WinNet-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
$installerPath = Join-Path $tempRoot $installer.name
$checksumPath = Join-Path $tempRoot $checksums.name
try {
    Write-Host "Downloading WinNet Control $($release.tag_name)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $installer.browser_download_url -OutFile $installerPath -Headers $headers -UseBasicParsing
    Invoke-WebRequest -Uri $checksums.browser_download_url -OutFile $checksumPath -Headers $headers -UseBasicParsing
    $line = Select-String -Path $checksumPath -Pattern ('\s' + [regex]::Escape($installer.name) + '$') | Select-Object -First 1
    $expected = if ($line) { ($line.Line -split '\s+')[0] } else { $null }
    if ($expected -notmatch '^[A-Fa-f0-9]{64}$') { throw 'The release checksum file does not contain a valid installer hash.' }
    $actual = (Get-FileHash -Path $installerPath -Algorithm SHA256).Hash
    if ($actual -ine $expected) { throw "Installer SHA-256 mismatch. Expected $expected, got $actual." }
    Write-Host 'Checksum verified. Starting the Windows installer...' -ForegroundColor Green
    Start-Process -FilePath $installerPath -Verb RunAs -Wait
} finally {
    if (-not $KeepInstaller -and (Test-Path $tempRoot)) { Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue }
    elseif ($KeepInstaller) { Write-Host "Installer retained at $installerPath" -ForegroundColor Yellow }
}
