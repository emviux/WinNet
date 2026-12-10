<#
.SYNOPSIS
    WinNet Control — One-Command GitHub Installer & Uninstaller for Windows 10/11.

.DESCRIPTION
    Clones or updates WinNet Control from GitHub, builds the React/TypeScript UI and
    native .NET 8 LTS WebView2 Desktop Shell + Service, creates Start Menu and Desktop
    shortcuts, and optionally registers the Windows Management Service ONLY when
    explicitly requested with -InstallService from an elevated prompt.

    Security Guarantees:
    - Never installs kernel drivers or enables Windows Test Signing automatically.
    - Never registers privileged Windows services silently (requires -InstallService + Admin).
    - Validates GitHub repository URL and install paths before execution.

.EXAMPLE
    # Standard Desktop App Install (User-space, no Administrator rights required)
    .\install-winnet.ps1

.EXAMPLE
    # Auto-install missing prerequisites (Git, Node.js LTS, .NET 8 SDK) via winget
    .\install-winnet.ps1 -AutoInstallPrereqs

.EXAMPLE
    # Web Console Only (No .NET 8 SDK required)
    .\install-winnet.ps1 -WebOnly

.EXAMPLE
    # Also register the native Windows Management Service (Run PowerShell as Administrator)
    .\install-winnet.ps1 -InstallService

.EXAMPLE
    # Clean Uninstall (preserves your exported JSON backups)
    .\install-winnet.ps1 -Uninstall
#>

[CmdletBinding()]
param(
    [string]$RepoUrl = "https://github.com/emviux/WinNet.git",
    [string]$Branch = "main",
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "WinNetControl"),
    [switch]$LocalSource,
    [switch]$AutoInstallPrereqs,
    [switch]$WebOnly,
    [switch]$InstallService,
    [switch]$CreateDesktopShortcut = $true,
    [switch]$Uninstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-Step {
    param([string]$Message)
    Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Write-Ok {
    param([string]$Message)
    Write-Host "    [OK] $Message" -ForegroundColor Green
}

function Write-Warn {
    param([string]$Message)
    Write-Host "    [WARN] $Message" -ForegroundColor Yellow
}

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Assert-ValidRepoUrl {
    param([string]$Url)
    if ($Url -notmatch '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(\.git)?$') {
        throw "Invalid -RepoUrl '$Url'. Only standard HTTPS GitHub repository URLs (e.g. https://github.com/emviux/WinNet.git) are permitted."
    }
}

function Assert-ValidBranch {
    param([string]$BranchName)
    if ($BranchName -notmatch '^[A-Za-z0-9._/-]+$' -or $BranchName.Contains('..')) {
        throw "Invalid branch name '$BranchName'."
    }
}

function Ensure-Tool {
    param(
        [string]$CommandName,
        [string]$DisplayName,
        [string]$WingetId,
        [string]$DownloadUrl
    )

    if (Get-Command $CommandName -ErrorAction SilentlyContinue) {
        Write-Ok "$DisplayName found."
        return
    }

    if ($AutoInstallPrereqs -and (Get-Command winget -ErrorAction SilentlyContinue)) {
        Write-Step "Installing missing prerequisite: $DisplayName via winget..."
        & winget install --id $WingetId --exact --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) {
            throw "winget failed to install $DisplayName. Install manually from $DownloadUrl"
        }
        # Refresh PATH for current PowerShell session
        $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
        if (-not (Get-Command $CommandName -ErrorAction SilentlyContinue)) {
            throw "$DisplayName was installed, but PATH requires a fresh terminal. Close and re-open PowerShell, then re-run this command."
        }
        Write-Ok "$DisplayName installed."
        return
    }

    throw "Missing prerequisite: $DisplayName. Re-run with -AutoInstallPrereqs (uses winget) or install manually from: $DownloadUrl"
}

function New-Shortcut {
    param(
        [string]$ShortcutPath,
        [string]$TargetPath,
        [string]$WorkingDirectory,
        [string]$Description
    )
    $wsh = New-Object -ComObject WScript.Shell
    $shortcut = $wsh.CreateShortcut($ShortcutPath)
    $shortcut.TargetPath = $TargetPath
    $shortcut.WorkingDirectory = $WorkingDirectory
    $shortcut.Description = $Description
    $shortcut.Save()
}

# ---------------------------------------------------------------------------
# UNINSTALL MODE
# ---------------------------------------------------------------------------
if ($Uninstall) {
    Write-Step "Uninstalling WinNet Control..."

    $svc = Get-Service -Name "WinNetControlService" -ErrorAction SilentlyContinue
    if ($svc) {
        if (-not (Test-IsAdministrator)) {
            throw "WinNetControlService is installed. Re-run this uninstall command from an Administrator PowerShell window to remove the service cleanly."
        }
        if ($svc.Status -ne "Stopped") {
            Write-Step "Stopping WinNetControlService..."
            & sc.exe stop WinNetControlService | Out-Null
            Start-Sleep -Seconds 2
        }
        Write-Step "Deleting WinNetControlService..."
        & sc.exe delete WinNetControlService | Out-Null
        Write-Ok "Windows service removed."
    }

    $startMenuLink = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\WinNet Control.lnk"
    $desktopLink = Join-Path ([Environment]::GetFolderPath("Desktop")) "WinNet Control.lnk"
    foreach ($lnk in @($startMenuLink, $desktopLink)) {
        if (Test-Path $lnk) {
            Remove-Item -Path $lnk -Force
            Write-Ok "Removed shortcut: $lnk"
        }
    }

    if (Test-Path $InstallDir) {
        Remove-Item -Path $InstallDir -Recurse -Force
        Write-Ok "Removed installation directory: $InstallDir"
    }

    Write-Host "`nWinNet Control has been uninstalled. Any JSON backups saved elsewhere on disk were preserved." -ForegroundColor Green
    exit 0
}

# ---------------------------------------------------------------------------
# INSTALL / UPDATE MODE
# ---------------------------------------------------------------------------
Write-Host "============================================================" -ForegroundColor DarkCyan
Write-Host "  WinNet Control — Windows GitHub Installer" -ForegroundColor White
Write-Host "============================================================" -ForegroundColor DarkCyan

if (-not $LocalSource) {
    Assert-ValidRepoUrl -Url $RepoUrl
    Assert-ValidBranch -BranchName $Branch
}

if ($InstallService -and -not (Test-IsAdministrator)) {
    throw "-InstallService requires an Administrator PowerShell window. Right-click PowerShell -> 'Run as administrator' and re-run."
}

Write-Step "Checking prerequisites..."
if (-not $LocalSource) {
    Ensure-Tool -CommandName "git" -DisplayName "Git" -WingetId "Git.Git" -DownloadUrl "https://git-scm.com/download/win"
}
Ensure-Tool -CommandName "node" -DisplayName "Node.js (LTS)" -WingetId "OpenJS.NodeJS.LTS" -DownloadUrl "https://nodejs.org/"
Ensure-Tool -CommandName "npm" -DisplayName "npm" -WingetId "OpenJS.NodeJS.LTS" -DownloadUrl "https://nodejs.org/"

if (-not $WebOnly) {
    Ensure-Tool -CommandName "dotnet" -DisplayName ".NET 8 SDK" -WingetId "Microsoft.DotNet.SDK.8" -DownloadUrl "https://dotnet.microsoft.com/download/dotnet/8.0"
    $sdkList = & dotnet --list-sdks
    if (-not ($sdkList -match '^8\.')) {
        if ($AutoInstallPrereqs -and (Get-Command winget -ErrorAction SilentlyContinue)) {
            Write-Step "Installing .NET 8 SDK via winget..."
            & winget install --id Microsoft.DotNet.SDK.8 --exact --accept-source-agreements --accept-package-agreements
        } else {
            throw ".NET 8 SDK is required (found other versions only). Re-run with -AutoInstallPrereqs or install from https://dotnet.microsoft.com/download/dotnet/8.0"
        }
    }
    Write-Ok ".NET 8 SDK verified."
}

$sourceDir = if ($LocalSource) {
    (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
} else {
    Join-Path $InstallDir "src"
}
$appDir = Join-Path $InstallDir "app"
$serviceDir = Join-Path $appDir "service"

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null

if ($LocalSource) {
    if (-not (Test-Path (Join-Path $sourceDir "package.json"))) {
        throw "Local source folder '$sourceDir' does not contain package.json."
    }
    Write-Ok "Using local project folder: $sourceDir"
} elseif (Test-Path (Join-Path $sourceDir ".git")) {
    Write-Step "Updating existing WinNet Control clone in $sourceDir..."
    Push-Location $sourceDir
    try {
        & git fetch origin $Branch
        & git checkout $Branch
        & git pull --ff-only origin $Branch
    } finally {
        Pop-Location
    }
    Write-Ok "Repository synced."
} else {
    Write-Step "Cloning WinNet Control from $RepoUrl ($Branch)..."
    & git clone --depth 1 --branch $Branch $RepoUrl $sourceDir
    Write-Ok "Repository synced."
}

Write-Step "Installing frontend packages and building control console..."
Push-Location $sourceDir
try {
    if (Test-Path "package-lock.json") {
        & npm ci
    } else {
        & npm install
    }
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
    Write-Ok "Frontend compiled into dist/."
} finally {
    Pop-Location
}

if ($WebOnly) {
    Write-Host "`nWinNet Control Web Console is installed in: $sourceDir" -ForegroundColor Green
    Write-Host "Launch anytime with:" -ForegroundColor White
    Write-Host "  cd `"$sourceDir`"; npm run dev" -ForegroundColor Yellow
    Write-Host "Then open http://localhost:3000 in your browser.`n" -ForegroundColor White
    exit 0
}

Write-Step "Building & testing native .NET 8 Desktop Shell and Windows Service..."
$nativeDir = Join-Path $sourceDir "native"
Push-Location $nativeDir
try {
    & dotnet test "WinNetControl.sln" --configuration Release
    if ($LASTEXITCODE -ne 0) { throw "Native .NET unit tests failed." }
    Write-Ok "Native .NET 8 unit tests passed."

    New-Item -ItemType Directory -Path $appDir -Force | Out-Null
    New-Item -ItemType Directory -Path $serviceDir -Force | Out-Null

    & dotnet publish "WinNet.Desktop\WinNet.Desktop.csproj" -c Release -r win-x64 --self-contained false -o $appDir
    if ($LASTEXITCODE -ne 0) { throw "Failed to publish WinNet.Desktop." }

    & dotnet publish "WinNet.Service\WinNet.Service.csproj" -c Release -r win-x64 --self-contained false -o $serviceDir
    if ($LASTEXITCODE -ne 0) { throw "Failed to publish WinNet.Service." }

    $wwwrootDir = Join-Path $appDir "wwwroot"
    if (Test-Path $wwwrootDir) { Remove-Item -Path $wwwrootDir -Recurse -Force }
    Copy-Item -Path (Join-Path $sourceDir "dist") -Destination $wwwrootDir -Recurse -Force
    Write-Ok "Bundled compiled UI into $wwwrootDir."
} finally {
    Pop-Location
}

Write-Step "Creating Windows Start Menu & Desktop shortcuts..."
$desktopExe = Join-Path $appDir "WinNet.Desktop.exe"
$startMenuLink = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\WinNet Control.lnk"
New-Shortcut -ShortcutPath $startMenuLink -TargetPath $desktopExe -WorkingDirectory $appDir -Description "WinNet Control — Windows Internet & VPN Routing Console"
Write-Ok "Start Menu shortcut created."

if ($CreateDesktopShortcut) {
    $desktopLink = Join-Path ([Environment]::GetFolderPath("Desktop")) "WinNet Control.lnk"
    New-Shortcut -ShortcutPath $desktopLink -TargetPath $desktopExe -WorkingDirectory $appDir -Description "WinNet Control — Windows Internet & VPN Routing Console"
    Write-Ok "Desktop shortcut created."
}

if ($InstallService) {
    Write-Step "Registering WinNetControlService (Demand Start)..."
    $serviceExe = Join-Path $serviceDir "WinNet.Service.exe"
    $existingSvc = Get-Service -Name "WinNetControlService" -ErrorAction SilentlyContinue
    if ($existingSvc) {
        if ($existingSvc.Status -ne "Stopped") {
            & sc.exe stop WinNetControlService | Out-Null
            Start-Sleep -Seconds 2
        }
        & sc.exe delete WinNetControlService | Out-Null
        Start-Sleep -Seconds 1
    }

    & sc.exe create WinNetControlService binPath= "`"$serviceExe`"" start= demand DisplayName= "WinNet Control Service"
    if ($LASTEXITCODE -ne 0) { throw "Failed to register WinNetControlService." }
    & sc.exe start WinNetControlService
    Write-Ok "WinNetControlService registered and started."
} else {
    Write-Warn "Native Windows Service was NOT installed (safe default). To enable live Windows service control later, re-run as Administrator with -InstallService."
}

Write-Host "`n============================================================" -ForegroundColor Green
Write-Host "  WinNet Control Installed Successfully!" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  App Location : $desktopExe"
Write-Host "  Uninstall    : & `"$(Join-Path $sourceDir 'scripts\install-winnet.ps1')`" -Uninstall"
Write-Host "  Note         : Kernel WFP driver (WinNetCallout.sys) is never auto-installed."
Write-Host "                 See docs\ARCHITECTURE_AND_QA.md for WDK signing & VM setup.`n"
