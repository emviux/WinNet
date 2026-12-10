# WinNet Control

**WinNet Control** is a local-first Windows Internet Management, VPN-aware per-application routing, and live traffic control console paired with a native `.NET 8 LTS` Windows service, WebView2 desktop shell, and KMDF/WFP callout driver architecture.

---

## Install from GitHub (Windows 10/11)

> **Before running:** Replace `<YOUR_USERNAME>/<YOUR_REPO>` below with your GitHub repository path (for example, `myname/winnet-control`).

### Option 1: One-Command PowerShell Install (Recommended)

Open **PowerShell** on Windows 10/11 and run **one command** to clone, build, verify tests, install into `%LOCALAPPDATA%\WinNetControl`, and create Start Menu + Desktop shortcuts (auto-installs Git, Node.js LTS, and .NET 8 SDK via `winget` if missing):

```powershell
& ([scriptblock]::Create((irm "https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/scripts/install-winnet.ps1"))) -RepoUrl "https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git" -AutoInstallPrereqs
```

#### Security-First Alternative (Download & Inspect Before Running)
If you prefer to review the installer script before executing it:

```powershell
irm "https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/scripts/install-winnet.ps1" -OutFile "$env:TEMP\install-winnet.ps1"
notepad "$env:TEMP\install-winnet.ps1"
powershell -ExecutionPolicy Bypass -File "$env:TEMP\install-winnet.ps1" -RepoUrl "https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git" -AutoInstallPrereqs
```

#### Common Installer Flags
- **Web Console Only (no `.NET 8 SDK` needed):** add `-WebOnly`
- **Also Register the Native Windows Service (Admin PowerShell required):** add `-InstallService`
- **Custom Install Folder:** add `-InstallDir "D:\Tools\WinNetControl"`
- **Uninstall Cleanly (keeps your exported JSON backups):**
  ```powershell
  & "$env:LOCALAPPDATA\WinNetControl\src\scripts\install-winnet.ps1" -Uninstall
  ```

> **Safe-by-Default Guarantee:** Running the standard installer **never** installs kernel drivers, **never** enables Windows Test Signing, and **never** registers privileged background services without your explicit `-InstallService` flag and Administrator approval.

---

### Option 2: Download Prebuilt Windows Bundle from GitHub Actions / Releases

This repository includes an automated GitHub Actions workflow (`.github/workflows/build-windows.yml`). Whenever code is pushed to `main` or a Release is published:
1. Open the **Actions** (or **Releases**) tab on GitHub.
2. Download **`WinNetControl-win-x64.zip`** (or `WinNetControl-Setup-x64.exe` if compiled with Inno Setup).
3. Extract the ZIP and double-click **`WinNet.Desktop.exe`** (requires [.NET 8 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/8.0) and Microsoft Edge WebView2, which is built into Windows 11).

---

### Option 3: Manual Clone & Web Console Quick Start (Any OS)

If you just want to run the web control console and automated test suite locally without building the native desktop shell:

```bash
git clone https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
cd <YOUR_REPO>
npm install
npm run dev                           # Starts the control console on http://localhost:3000
npm run lint                          # Strict TypeScript check (tsc --noEmit)
npx tsx tests/winnet.engine.test.ts   # Runs the 20-point automated test suite
```

---

### Option 4: Optional Native Service & WFP Kernel Driver Setup (Advanced)

1. **Register Native Windows Service (`WinNet.Service`)** — run PowerShell **as Administrator**:
   ```powershell
   & "$env:LOCALAPPDATA\WinNetControl\src\scripts\install-winnet.ps1" -RepoUrl "https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git" -InstallService
   ```
2. **Build & Sign WFP Kernel Callout Driver (`WinNetCallout.sys`)** — required for transparent kernel-level TCP/UDP per-app redirection, Layer A VPN transport binding, and fail-closed kill-switches:
   - Open `/native/WinNet.Driver.Wfp/WinNetCallout.c` in Visual Studio with **WDK 10.0.22621+**.
   - **Isolated Dev VM:** Enable test signing (`bcdedit /set testsigning on`) and install your test-signed build.
   - **Production Windows 10/11:** Sign with an EV Code Signing certificate and complete Microsoft Hardware Dev Center attestation (WHQL).
3. **Instant Emergency Recovery (Restores Default Windows Routing):**
   ```powershell
   sc.exe stop WinNetControlService; sc.exe stop WinNetCallout
   ```
   All WFP filters live in a non-boot-time sublayer, so stopping the service/driver immediately removes dynamic rules without reboot locks.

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
| One-Command Installer | PowerShell 5.1+ / PowerShell 7 | `/scripts/install-winnet.ps1` |
| Desktop Setup Installer | Inno Setup 6 | `/native/packaging/WinNetControl.iss` |
| Automated Windows CI Build | GitHub Actions (`windows-latest`) | `/.github/workflows/build-windows.yml` |

---

## Publishing a Release Installer (For Maintainers)

1. Push this repository to GitHub (GitHub Actions will automatically verify tests and build `WinNetControl-win-x64.zip`).
2. Update `<YOUR_USERNAME>/<YOUR_REPO>` in `README.md` and the default `-RepoUrl` in `scripts/install-winnet.ps1` to your live GitHub repo URL.
3. Optional: To build a single-file `.exe` setup wizard on Windows, open `/native/packaging/WinNetControl.iss` in [Inno Setup 6](https://jrsoftware.org/isinfo.php) after running `install-winnet.ps1` and upload `WinNetControl-Setup-x64.exe` to **GitHub Releases**.

---

## Documentation
- [Architecture, VPN Compatibility Matrix, Security, User Guide & QA Report](/docs/ARCHITECTURE_AND_QA.md)
- [Release Notes](/docs/RELEASE_NOTES.md)
