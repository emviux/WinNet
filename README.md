# WinNet Control

**WinNet Control** is a local-first Windows Internet Management, VPN-aware per-application routing, and live traffic control console paired with a native `.NET 8 LTS` Windows service, WebView2 desktop shell, and KMDF/WFP callout driver architecture.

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
| Installer Script | Inno Setup 6 | `/native/packaging/WinNetControl.iss` |

---

## Quick Start (Web Console & Automated Tests)

```bash
npm install
npm run dev          # Starts the control console on http://localhost:3000
npm run build        # Production frontend bundle
npm run lint         # TypeScript type-check (tsc --noEmit)
npx tsx tests/winnet.engine.test.ts   # Runs the 20-point automated test suite
```

---

## Building & Deploying Native Windows Components

> **Important**: Native `.NET 8` Windows binaries and KMDF/WFP kernel drivers must be compiled on a Windows 10/11 build host. Privileged services and drivers are **never** installed silently.

```powershell
# 1. Run .NET 8 unit tests & publish native binaries (Windows 10/11 + .NET 8 SDK)
cd native
dotnet test WinNetControl.sln
dotnet publish WinNet.Service/WinNet.Service.csproj -c Release -r win-x64 --self-contained false
dotnet publish WinNet.Desktop/WinNet.Desktop.csproj -c Release -r win-x64 --self-contained false

# 2. Bundle frontend assets into WebView2 wwwroot
cd ..
npm run build
# Copy dist/* into native/WinNet.Desktop/bin/Release/net8.0-windows/wwwroot/

# 3. Optional: Register Windows Service (Explicit Administrator Approval Required)
sc.exe create WinNetControlService binPath= "C:\Program Files\WinNetControl\WinNet.Service.exe" start= demand
sc.exe start WinNetControlService
```

### WFP Driver Signing & Safe Recovery
- Compile `/native/WinNet.Driver.Wfp/WinNetCallout.c` using Visual Studio + WDK `10.0.22621+`.
- **Development VM**: Enable test signing (`bcdedit /set testsigning on`) inside an isolated Windows VM.
- **Production Windows**: Sign with an EV Code Signing certificate and complete Microsoft Hardware Dev Center attestation (WHQL).
- **Emergency Recovery**: All WFP filters live in a non-boot-time sublayer. Running `sc stop WinNetControlService && sc stop WinNetCallout` immediately restores default Windows routing.

---

## Documentation
- [Architecture, VPN Compatibility Matrix, Security, User Guide & QA Report](/docs/ARCHITECTURE_AND_QA.md)
- [Release Notes](/docs/RELEASE_NOTES.md)
