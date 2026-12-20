# WinNet Control

**WinNet Control** is a local-first Windows Internet Management, VPN-aware per-application routing, and live traffic control console paired with a native `.NET 8 LTS` Windows service, WebView2 desktop shell, and KMDF/WFP callout driver architecture.

---

## Install on Windows 10/11

### Option 1: Install via WinGet (Fastest — 1 Command)

After Microsoft accepts the package into the Windows Package Manager (`microsoft/winget-pkgs`), users can install WinNet Control with:

```powershell
winget install --id emviux.WinNet -e
```

To update or uninstall later via WinGet:

```powershell
winget upgrade --id emviux.WinNet -e
winget uninstall --id emviux.WinNet -e
```

> **Status:** WinGet publication requires Microsoft’s review and merge of the generated manifest submission. Until then, use the GitHub Release installer.

---

### Option 2: Direct Installer Download from GitHub Releases (`.exe`)

1. Open the **[Releases](https://github.com/emviux/WinNet/releases)** page on GitHub.
2. Download **`WinNetControl-Setup-x64.exe`** (and optionally verify it against `SHA256SUMS.txt`).
3. Run the installer. Registering `WinNetControlService` is an **opt-in checkbox** (unchecked by default); no kernel driver is ever auto-installed.

---

### Option 3: One-Command PowerShell Install from GitHub (Recommended)

Run this single command in **PowerShell** on Windows 10/11. It downloads the latest published installer, verifies its SHA-256 checksum, and launches the setup wizard. No Git, Node.js, or .NET SDK is required:

```powershell
& ([scriptblock]::Create((irm "https://raw.githubusercontent.com/emviux/WinNet/main/scripts/install-release.ps1")))
```

To install a specific release, add `-Version 2.0.0` after the closing `)))`.

#### Security-First Alternative (Download & Inspect Before Running)
```powershell
irm "https://raw.githubusercontent.com/emviux/WinNet/main/scripts/install-release.ps1" -OutFile "$env:TEMP\install-winnet-release.ps1"
notepad "$env:TEMP\install-winnet-release.ps1"
powershell -ExecutionPolicy Bypass -File "$env:TEMP\install-winnet-release.ps1"
```

For source builds and development, use `scripts/install-winnet.ps1`; it supports `-LocalSource`, `-WebOnly`, `-InstallService`, `-InstallDir`, and `-Uninstall`.

---

### Option 4: Manual Clone & Web Console Quick Start (Any OS)

```bash
git clone https://github.com/emviux/WinNet.git
cd WinNet
npm install
npm run dev                           # Starts the control console on http://localhost:3000
npm run lint                          # Strict TypeScript check (tsc --noEmit)
npx tsx tests/winnet.engine.test.ts   # Runs the 20-point automated test suite
```

---

## Maintainer: publish to WinGet

The tag workflow builds and tests the application, creates the GitHub Release assets, then stamps and validates the WinGet v1.6.0 manifests. The intended package ID is `emviux.WinNet`.

1. Push a version tag. The existing `v2.0.0` tag has no assets, so rerun its workflow or create a later tag after merging these changes:
   ```bash
   git tag v2.0.0
   git push origin main --tags
   ```
2. After the release contains `WinNetControl-Setup-x64.exe`, stamp and validate the manifest locally:
   ```powershell
   .\scripts\publish-winget.ps1 -Version "2.0.0" -SubmitToWingetPkgs
   ```
3. Submit the validated directory with `wingetcreate submit`. Microsoft must accept and merge the PR before users can install via:
   ```powershell
   winget install --id emviux.WinNet -e
   ```

*(Want to test the WinGet manifest locally before submitting? Run `.\scripts\publish-winget.ps1 -Version "2.0.0"`, then `winget settings --enable LocalManifestFiles`, then `winget install --manifest .\winget\manifests\w\WinNetControl\WinNetControl\2.0.0`.)*

---

## Current application scope

The repository currently provides a React/Vite control console, local policy and diagnostics views, a .NET 8 desktop shell, a .NET 8 service project, and automated policy-engine tests. The UI includes adapter, VPN, application-routing, DNS, firewall, proxy, hosts, diagnostics, and native-suite views.

The WFP driver source and advanced networking concepts in `docs/` are development material; they are not included in the installer and are not advertised here as completed end-user features.

---

## Architecture Overview

| Layer | Technology | Location |
|---|---|---|
| Control Console UI | React 19 + TypeScript + Tailwind CSS v4 (Vite) | `/src/` |
| Desktop Host Shell | C# / `.NET 8 LTS` + Microsoft Edge WebView2 | `/native/WinNet.Desktop/` |
| Privileged Windows Service | C# / `.NET 8 LTS` Worker Service + Named Pipe IPC + Loopback Bridge | `/native/WinNet.Service/` |
| Shared Policy Core & Tests | C# / `.NET 8 LTS` + xUnit | `/native/WinNet.Core/`, `/native/WinNet.Tests/` |
| Experimental driver source | Windows Filtering Platform C source and INF | `/native/WinNet.Driver.Wfp/` |
| WinGet Package Manifests | WinGet v1.6.0 YAML + SHA-256 Publisher | `/winget/manifests/...`, `/scripts/publish-winget.ps1` |
| One-Command Release Installer | PowerShell 5.1+ / PowerShell 7 | `/scripts/install-release.ps1` |
| Source-Build Installer | PowerShell 5.1+ / PowerShell 7 | `/scripts/install-winnet.ps1` |
| Desktop Setup Installer | Inno Setup 6 (`WinNetControl-Setup-x64.exe`) | `/native/packaging/WinNetControl.iss` |
| Automated Windows CI/Release | GitHub Actions (`windows-latest`) | `/.github/workflows/build-windows.yml` |

---

## Documentation
- [Architecture, VPN Compatibility Matrix, Security, User Guide & QA Report](/docs/ARCHITECTURE_AND_QA.md)
- [Release Notes](/docs/RELEASE_NOTES.md)
