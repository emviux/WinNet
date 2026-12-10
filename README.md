# WinNet Control

**WinNet Control** is a local-first Windows Internet Management, VPN-aware per-application routing, and live traffic control console paired with a native `.NET 8 LTS` Windows service, WebView2 desktop shell, and KMDF/WFP callout driver architecture.

---

## Install on Windows 10/11

### Option 1: Install via WinGet (Fastest — 1 Command)

Once published to the Windows Package Manager (`microsoft/winget-pkgs`), users install WinNet Control (including automatic `.NET 8 Desktop Runtime` and `WebView2` dependency resolution) with one command in **PowerShell** or **Command Prompt**:

```powershell
winget install --id WinNetControl.WinNetControl -e
```

To update or uninstall later via WinGet:

```powershell
winget upgrade --id WinNetControl.WinNetControl -e
winget uninstall --id WinNetControl.WinNetControl -e
```

> **Maintainer Note:** Microsoft's WinGet catalog requires a public GitHub Release hosting `WinNetControl-Setup-x64.exe` plus a one-time PR to `microsoft/winget-pkgs`. Everything needed is already included in this repo—see **[Enable `winget install` in 3 Steps](#enable-winget-install-for-your-github-repo-3-steps)** below.

---

### Option 2: Direct Installer Download from GitHub Releases (`.exe`)

1. Open the **[Releases](https://github.com/<YOUR_USERNAME>/<YOUR_REPO>/releases)** page on GitHub.
2. Download **`WinNetControl-Setup-x64.exe`** (and optionally verify it against `SHA256SUMS.txt`).
3. Run the installer. Registering `WinNetControlService` is an **opt-in checkbox** (unchecked by default); no kernel driver is ever auto-installed.

---

### Option 3: One-Command PowerShell Install from Source (Before WinGet PR Approval)

Replace `<YOUR_USERNAME>/<YOUR_REPO>` with your GitHub repository path and run in **PowerShell** (auto-installs Git, Node.js LTS, and `.NET 8 SDK` via `winget` if missing):

```powershell
& ([scriptblock]::Create((irm "https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/scripts/install-winnet.ps1"))) -RepoUrl "https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git" -AutoInstallPrereqs
```

#### Security-First Alternative (Download & Inspect Before Running)
```powershell
irm "https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/scripts/install-winnet.ps1" -OutFile "$env:TEMP\install-winnet.ps1"
notepad "$env:TEMP\install-winnet.ps1"
powershell -ExecutionPolicy Bypass -File "$env:TEMP\install-winnet.ps1" -RepoUrl "https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git" -AutoInstallPrereqs
```

**Useful Flags:** `-WebOnly` (browser console only, no .NET SDK), `-InstallService` (explicit Administrator service registration), `-InstallDir "D:\Tools\WinNetControl"`, `-Uninstall`.

---

### Option 4: Manual Clone & Web Console Quick Start (Any OS)

```bash
git clone https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
cd <YOUR_REPO>
npm install
npm run dev                           # Starts the control console on http://localhost:3000
npm run lint                          # Strict TypeScript check (tsc --noEmit)
npx tsx tests/winnet.engine.test.ts   # Runs the 20-point automated test suite
```

---

## Enable `winget install` for Your GitHub Repo (3 Steps)

This repository already contains the automated Windows Release workflow (`.github/workflows/build-windows.yml`), Inno Setup script (`native/packaging/WinNetControl.iss`), WinGet v1.6.0 manifests (`winget/manifests/w/WinNetControl/WinNetControl/2.0.0/`), and SHA-256 publisher script (`scripts/publish-winget.ps1`).

1. **Push a version tag to GitHub** — GitHub Actions automatically tests, builds, compiles `WinNetControl-Setup-x64.exe`, generates `SHA256SUMS.txt`, and publishes a GitHub Release:
   ```bash
   git tag v2.0.0
   git push origin main --tags
   ```
2. **Stamp the real Release URL & SHA-256 and validate the WinGet manifest** on Windows PowerShell:
   ```powershell
   .\scripts\publish-winget.ps1 -Owner "<YOUR_USERNAME>" -Repo "<YOUR_REPO>" -Version "2.0.0"
   ```
3. **Submit to `microsoft/winget-pkgs`** (one command via Microsoft's official `wingetcreate` CLI — or pass `-SubmitToWingetPkgs` in Step 2):
   ```powershell
   winget install Microsoft.WingetCreate
   wingetcreate submit .\winget\manifests\w\WinNetControl\WinNetControl\2.0.0
   ```
   Once Microsoft's automated validation bot merges the PR, `winget install --id WinNetControl.WinNetControl -e` works worldwide for every Windows 10/11 user.

*(Want to test the WinGet manifest locally before submitting? Run `winget settings --enable LocalManifestFiles` followed by `winget install --manifest .\winget\manifests\w\WinNetControl\WinNetControl\2.0.0`.)*

---

## Optional: WFP Kernel Driver & Emergency Recovery

- **WFP Callout Driver (`WinNetCallout.sys`)**: Required for transparent kernel-level TCP/UDP per-app redirection, Layer A VPN transport binding, and fail-closed kill-switches. Compile `/native/WinNet.Driver.Wfp/WinNetCallout.c` in Visual Studio with **WDK 10.0.22621+**. Use `bcdedit /set testsigning on` in an isolated VM for development, or EV Code Signing + Microsoft Hardware Dev Center attestation (WHQL) for production Windows.
- **Instant Emergency Recovery** (removes all dynamic WFP filters and restores default Windows routing immediately):
  ```powershell
  sc.exe stop WinNetControlService; sc.exe stop WinNetCallout
  ```

---

## Key Capabilities

### Two-Layer VPN & Per-Application Routing
- **Layer A — VPN Transport Routing**: Controls which physical adapter(s) a VPN client (`Windscribe`, `WireGuard`, `OpenVPN`, `Windows Built-In`, or custom clients) uses to establish its outer connection to the VPN server, covering client executables, background services, and helpers with strict fail-closed binding or failover chains.
- **Layer B — Application VPN & Split-Tunnel Routing**: Independently controls per-application network paths (`VpnRequired`, `VpnPreferred`, `VpnBypass`, `PhysicalAdapterOnly`, `Automatic`) so apps can be pinned to a VPN tunnel, bypassed directly onto Wi-Fi/Ethernet/USB Tethering, or blocked fail-closed when their assigned interface drops.
- **Explicit Routing-Loop Prevention**: Prevents VPN client transport processes from ever being routed back into their own virtual tunnel adapter at policy evaluation, WFP filter compilation, and kernel callout layers.

### Live Application Traffic Control
- Dedicated **Running Applications** view with inline quick route policy switching (`Apply Live`) and real-time parent/child process visibility.
- Protects against Windows PID-reuse race conditions by verifying `(PID + ProcessStartTimeUtc + Canonical Executable Path)` before applying live socket actions.
- Transparently distinguishes saved local policies (`ConfigSavedPendingNative`) from kernel-enforced rules (`EnforcedNewConnectionsOnly`) and offers safe, non-destructive TCP socket reconnect (`SetTcpEntry` `MIB_TCP_STATE_DELETE_TCB`) without killing running applications.

### Multi-Internet Transport & Bandwidth Modes
1. **Mode 1 — Single Interface VPN**: Standard VPN tunnel over one physical adapter with strict binding or failover.
2. **Mode 2 — Multi-Interface Flow Distribution**: Distributes independent sockets across physical links (`Weighted`, `RoundRobin`, `LowestLatency`, `LowestPacketLoss`, `AvailableCapacity`).
3. **Mode 3 — True Multipath Bonding**: Explicitly requires a remote WinNet Multipath Aggregation Relay + Wintun virtual adapter; standard Windscribe/OpenVPN/WireGuard servers cannot natively bond single TCP/UDP streams.

### Core Windows Networking Modules
- Network Adapter Configuration (IPv4/IPv6, MTU, metric, metered status)
- DNS & Live DNS-over-HTTPS (DoH) Diagnostics + IPv6/DNS Leak Auditing
- System & Per-Application Proxy Controls
- Windows Defender Firewall Rule Manager
- Hosts File Manager & Repair Script Generator
- Local-First JSON Backup/Restore with Automatic Schema v2 → v3 Migration

---

## Architecture Overview

| Layer | Technology | Location |
|---|---|---|
| Control Console UI | React 19 + TypeScript + Tailwind CSS v4 (Vite) | `/src/` |
| Desktop Host Shell | C# / `.NET 8 LTS` + Microsoft Edge WebView2 | `/native/WinNet.Desktop/` |
| Privileged Windows Service | C# / `.NET 8 LTS` Worker Service + Named Pipe IPC + Loopback Bridge | `/native/WinNet.Service/` |
| Shared Policy Core & Tests | C# / `.NET 8 LTS` + xUnit | `/native/WinNet.Core/`, `/native/WinNet.Tests/` |
| Kernel Callout Driver | KMDF / Windows Filtering Platform (WFP) C Driver + INF | `/native/WinNet.Driver.Wfp/` |
| WinGet Package Manifests | WinGet v1.6.0 YAML + SHA-256 Publisher | `/winget/manifests/...`, `/scripts/publish-winget.ps1` |
| One-Command Installer | PowerShell 5.1+ / PowerShell 7 | `/scripts/install-winnet.ps1` |
| Desktop Setup Installer | Inno Setup 6 (`WinNetControl-Setup-x64.exe`) | `/native/packaging/WinNetControl.iss` |
| Automated Windows CI/Release | GitHub Actions (`windows-latest`) | `/.github/workflows/build-windows.yml` |

---

## Documentation
- [Architecture, VPN Compatibility Matrix, Security, User Guide & QA Report](/docs/ARCHITECTURE_AND_QA.md)
- [Release Notes](/docs/RELEASE_NOTES.md)
