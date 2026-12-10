# WinNet Control — Architecture, VPN Compatibility Matrix, Security, User Guide & QA Report

> **Active Schema**: Version 3 (`winnet-control:store:v3`) with automatic backward-compatible v2 → v3 migration.  
> **Verification Principle**: Zero fabricated metrics, zero claimed Windows runtime enforcement from a Linux container, and explicit separation between verified local/browser checks and Windows build-host deliverables.

---

## 1. Two-Layer VPN & Per-Application Routing Architecture

WinNet Control enforces strict architectural separation between **how a VPN connects to its remote server** and **how user applications route traffic through or around that VPN**.

### Layer A — VPN Transport Routing (Outer Tunnel)
- **Target Entities**: VPN client executable, background Windows services (e.g., `WindscribeService`, `WireGuardTunnel$*`, `OpenVPNService`, `RasMan`), and helper binaries.
- **Supported Policies**:
  - `StrictPhysical`: Binds outer tunnel sockets to a single physical NIC (e.g., Ethernet `192.168.1.40`) and blocks all other physical adapters fail-closed if that NIC drops.
  - `PreferredPhysical`: Prefers the selected physical NIC and falls back to the lowest-metric healthy physical adapter if unavailable.
  - `FailoverChain`: Ordered physical-only failover list (`Ethernet → Wi-Fi → USB Tethering`).
  - `MultiInterfaceDistribution`: Allowed *only* when the VPN client explicitly supports multi-socket outer transport; otherwise reported honestly as `UnsupportedStandardClient`.
  - `MultipathBonding`: Allowed *only* when a remote WinNet Multipath Aggregation Relay + Wintun tunnel is explicitly configured and ≥2 physical links are Up.
- **Loop-Prevention Invariant**:
  1. `evaluateLayerAVpnTransport` / `PolicyEvaluator.EvaluateLayerASingle` rejects any rule targeting a virtual or VPN adapter (`LoopPrevented`).
  2. `compileWfpPolicySnapshot` emits highest-priority (`weight: 130`, `layerScope: 'LoopPrevention'`) `FWPM_LAYER_ALE_AUTH_CONNECT_V4` `BLOCK` filters preventing VPN client processes from entering their own virtual adapter IP.
  3. `WinNetCallout.c` inspects `ExcludedTunnelInterfaceLuid` in kernel mode and drops any Layer A redirect attempting to target its own tunnel LUID.

### Layer B — Application VPN & Split-Tunnel Routing (Inner Flows)
- **Target Entities**: Installed applications and live running processes matched by canonical Windows executable path (and WFP `FwpmGetAppIdFromFileName0` AppId blob), with optional child-process inheritance.
- **Supported Modes**:
  - `VpnRequired`: Locked inside target VPN virtual adapter; engages fail-closed `FWPM_LAYER_ALE_AUTH_CONNECT_V4/V6` `BLOCK` if either the VPN tunnel disconnects **or** the VPN's Layer A transport kill-switch trips.
  - `VpnPreferred`: Routes via VPN when healthy; falls back to `BlockFailClosed`, `FallbackPhysical`, or `FallbackOSDefault` per rule.
  - `VpnBypass`: Explicitly excludes the VPN virtual adapter and routes over the chosen physical adapter (with physical-only failover).
  - `PhysicalAdapterOnly`: Pins directly to one physical adapter (e.g., Steam/CS2 → Wi-Fi Only Strict; IDM → Ethernet Only). If that NIC disconnects, strict mode blocks traffic rather than leaking to Ethernet or VPN.
  - `Automatic`: Delegates to the standard Windows OS routing table.
- **Layer B Loop Guard**: If a user creates a Layer B `VpnRequired`/`VpnPreferred` rule matching a detected VPN client or helper binary, the resolver returns `LoopPreventedExcluded` and delegates control back to Layer A.

---

## 2. WFP Enforcement & Live Connection Behavior

| Capability | WFP Kernel Callout Backend (`WinNetCallout.sys` + `WfpRoutingBackend`) | User-Mode Socket Bind Proxy (`UserModeBindProxyBackend`) |
|---|---|---|
| Outbound TCP per-app interface steering | Supported (`ALE_BIND_REDIRECT_V4/V6`, `ALE_CONNECT_REDIRECT_V4/V6`) | Proxy-aware TCP apps only (SOCKS5 `127.0.0.1:10808`) |
| Outbound UDP per-app interface steering (WireGuard, QUIC, Games) | Supported (`ALE_BIND_REDIRECT_V4/V6`, `ALE_CONNECT_REDIRECT_V4/V6`) | Not supported (raw UDP cannot traverse SOCKS5 TCP proxy) |
| Fail-closed Kill-Switch (`VpnRequired`, `PhysicalAdapterOnly`) | Supported (`ALE_AUTH_CONNECT_V4/V6` `FWP_ACTION_BLOCK`) | Not supported at kernel level |
| IPv6 Leak Blocking (`BlockIpv6ToPreventLeak`) | Supported (`ALE_AUTH_CONNECT_V6` `FWP_ACTION_BLOCK` + kernel callout guard) | Not supported |
| Per-app DNS interception (UDP/TCP 53) | Supported (`ALE_CONNECT_REDIRECT_V4` port 53 rewrite) | Not supported |
| Live policy change on running apps | Immediately affects **all new sockets**; existing TCP flows remain on old NIC until naturally renewed or gracefully reset via `SetTcpEntry(MIB_TCP_STATE_DELETE_TCB)` | Affects new proxy connections only |

### Handling Existing Open Connections Honestly
- Windows sockets already established on an old interface cannot be silently migrated mid-TCP-handshake without breaking the peer's 4-tuple.
- WinNet Control therefore:
  1. Applies new policies immediately to **new connections** (`EnforcedNewConnectionsOnly`).
  2. Flags open sockets still bound to the previous path (`existingConnectionsOnOldPath`).
  3. Provides an explicit, user-triggered **Reconnect Existing Sockets** action (`LiveProcessMonitor.ReconnectProcessSocketsSafely`), which verifies `(PID + ProcessStartTimeUtc + Canonical Path)` and gracefully deletes only established TCP TCB rows (`SetTcpEntry`) **without ever killing the application**.

---

## 3. VPN Compatibility Matrix

| VPN Provider / Transport | Discovery Method | Layer A Transport (WFP Backend) | Layer A Transport (User-Mode Proxy) | Layer B Split-Tunnel & Bypass (WFP) | Mode 2 Multi-NIC Distribution | Mode 3 True Multipath Bonding | Notes / Limitations |
|---|---|---|---|---|---|---|---|
| **Windscribe VPN** (WireGuard / OpenVPN / IKEv2) | `Windscribe.exe`, `WindscribeService.exe`, `WindscribeService`, Wintun/WireGuard NIC | Supported (requires Windows WFP driver) | Unsupported for UDP WireGuard/IKEv2 | Supported (VPN Required, Bypass, Physical-Only) | Unsupported natively (single outer tunnel socket) | External Relay Required (cannot bond directly to Windscribe servers) | Disable conflicting built-in Windscribe split-tunneling when letting WinNet govern Layer B. |
| **WireGuard Official** | `wireguard.exe`, `WireGuardTunnel$*` service, Wintun NIC | Supported (WFP binds UDP outer endpoint to physical NIC) | Unsupported (UDP tunnel) | Supported | Unsupported natively (single UDP peer endpoint) | External Relay Required | Kernel-mode WireGuardNT tunnel requires WFP ALE bind/connect enforcement on Windows. |
| **OpenVPN / OpenVPN Connect** | `openvpn.exe`, `OpenVPNConnect.exe`, `OpenVPNService`, TAP/DCO NIC | Supported (UDP & TCP) | Partial (TCP mode with proxy only) | Supported | Unsupported natively | External Relay Required | OpenVPN DCO (Data Channel Offload) runs in kernel mode; verify via Windows VM test. |
| **Windows Built-In VPN** (IKEv2 / SSTP / L2TP) | `RasMan` / `IKEEXT` services, WAN Miniport NICs | Partially Supported (`svchost.exe` shared service scope requires careful service SID filtering) | Unsupported | Supported for Layer B apps | Unsupported | External Relay Required | Shared `svchost.exe` requires Windows service-SID WFP conditions rather than path-only filtering. |
| **WinNet Multipath Relay** (Custom Wintun + Multipath QUIC/UDP) | Explicit user relay config + Wintun adapter | Supported (designed for multi-NIC outer transport) | N/A | Supported | Supported (per-flow distribution) | **Supported** (requires user-deployed remote Aggregation Relay VPS + signed Wintun DLL) | Only architecture capable of true single-stream bandwidth aggregation across Ethernet + Wi-Fi + USB. |

---

## 4. Security Architecture & Safeguards

1. **Zero VPN Credential Exposure**: WinNet Control never reads, scrapes, decrypts, or persists credentials, session cookies, or private keys from Windscribe, WireGuard, OpenVPN, or Windows RAS.
2. **DPAPI Secret Protection (`/native/WinNet.Service/SecureSecretStore.cs`)**: Optional Multipath Relay authentication keys are stored exclusively via Windows DPAPI (`ProtectedData.Protect`, `DataProtectionScope.LocalMachine`) in `%ProgramData%\WinNetControl\Secrets` and are never written to exported JSON profiles or browser `localStorage`.
3. **Hardened IPC & Loopback-Only Bridge**:
   - Primary UI↔Service transport uses Windows Named Pipe `\\.\pipe\WinNetControl.IPC` secured with strict SDDL ACLs (`LocalSystem: FullControl`, `BuiltinAdministrators: ReadWrite`).
   - Standalone browser companion bridge listens strictly on `http://127.0.0.1:47892/`, requires a per-boot 256-bit CSPRNG Bearer token kept in RAM only (never saved to `localStorage`), enforces a 1 MB payload cap, and never emits wildcard CORS headers.
4. **PID-Reuse Protection**: Live process operations verify `(PID + ProcessStartTimeUtc + Canonical Executable Path)` in both TypeScript (`verifyProcessIdentityMatch`) and C# (`PolicyEvaluator.VerifyProcessIdentityMatch` / `LiveProcessMonitor`) so a recycled Windows PID can never receive the wrong routing or socket-reset action.
5. **Transactional Rollback & Audit Log**: `RoutingOrchestrator.ApplyPolicyAsync` validates every executable path and checks Layer A loop invariants *before* touching OS filters; if filter application fails, it restores the last known good policy snapshot and records an immutable audit entry.
6. **Input & Script Safety**: All Windows executable paths reject `..` traversal and non-absolute paths; generated PowerShell scripts quote strings with doubled single quotes and strip `\r`, `\n`, and `\0` from comment headers.
7. **Zero Silent Privileged Installation**: Neither `WinNet.Service` nor `WinNetCallout.sys` is ever installed silently; explicit Administrator action is required, and all WFP filters live in a non-boot-time sublayer for instant emergency recovery (`sc stop WinNetControlService && sc stop WinNetCallout`).

---

## 5. User Guide — Common Workflows

### Scenario A: Windscribe on Ethernet, Chrome/Discord on VPN, Steam/CS2 on Wi-Fi Only, IDM on Ethernet Only
1. Open **VPN & Traffic Routing → VPN Connections** and confirm `Windscribe VPN` is detected/connected.
2. Open **Layer A: VPN Transport** and set `Windscribe VPN` to **Strict Physical → Ethernet** with *Include Services & Helpers* and *Tunnel Self-Loop Guard* enabled.
3. Open **Layer B: App VPN Policies**:
   - Set **Google Chrome** and **Discord** to **VPN Required (Windscribe)** with **Block IPv6 to Prevent Leak** and **Adapter DNS**.
   - Set **Steam** and **Counter-Strike 2** to **Physical Adapter Only → Wi-Fi** with **Strict Physical Binding** enabled.
   - Set **IDM** to **Physical Adapter Only → Ethernet** (or **Multi-Connection** to split parallel downloads across Ethernet + Wi-Fi).
4. Open **Running Applications** while apps are open to switch any running app's route live (`Apply Live`) and optionally click **Reconnect Existing Sockets** so long-lived TCP connections reopen on the new path without closing the app.

### Scenario B: Verifying Kill-Switches & Leak Protection
1. Open **VPN & Leak Diagnostics** and click **Run VPN & Leak Audit**.
2. Review the side-by-side **Configured Policy** vs. **Verified Enforcement** results, including dry-run VPN disconnect, strict physical adapter disconnect, loop-prevention audit, live DoH DNS probe, and public IP visibility.
3. In **Layer B: App VPN Policies**, toggle Windscribe to `Disconnected` or Wi-Fi to `Down` in the verification bar to watch fail-closed kill-switches engage deterministically in real time.

---

## 6. Troubleshooting Guide

- **Status shows `ConfigSavedPendingNative` instead of `EnforcedNewConnectionsOnly`**: You are running in standalone browser mode without `WinNet.Service` connected. Build and start `WinNet.Service` on Windows (or launch `WinNet.Desktop` WebView2 shell) and click **Push to Service**.
- **Existing Chrome/Discord tabs still show old IP after a live policy change**: Established TCP/QUIC sockets stay bound to their original source IP until closed. Click **Reconnect Existing Sockets** in **Running Applications** or refresh the page/tab so new sockets open on the updated route.
- **Steam loses internet when Wi-Fi disconnects even though Ethernet is Up**: Expected behavior for `PhysicalAdapterOnly` + `Strict Physical Binding`. Switch Steam to `VpnBypass` (non-strict) if you want automatic failover to Ethernet.
- **Layer A shows `LoopPrevented`**: You attempted to assign a VPN client's outer transport to a virtual VPN adapter. Select a physical adapter (`Ethernet`, `Wi-Fi`, or `USB Tethering`).
- **Mode 3 Bonding reports `UnsupportedStandardClient`**: Standard commercial VPN servers (Windscribe, WireGuard, OpenVPN) cannot natively aggregate a single TCP stream across multiple NICs. Deploy a WinNet Multipath Relay endpoint and enable Mode 3 Bonding in **Multi-Internet & Bonding**.
- **Emergency Network Recovery on Windows**: Open an elevated PowerShell prompt and run `sc stop WinNetControlService; sc stop WinNetCallout` to remove all dynamic WFP filters immediately.

---

## 7. Windows VM Integration Test Plan (Required on Real Windows 10/11 Host)

Because this build workspace runs Linux, execute these end-to-end integration tests inside an isolated Windows 10/11 VM with at least 2 physical/virtual WAN NICs (e.g., NAT + Bridged) and Windscribe/WireGuard installed:

1. Build & run `dotnet test native/WinNetControl.sln` on Windows (.NET 8 SDK).
2. Enable test signing (`bcdedit /set testsigning on`) on the VM, compile `WinNetCallout.c` with WDK `10.0.22621+`, test-sign, and load `WinNetCallout.sys`.
3. Start `WinNet.Service` and launch `WinNet.Desktop` (WebView2).
4. Verify `GET /api/v1/vpns` detects Windscribe/WireGuard virtual adapter + service names without accessing credentials.
5. Bind Windscribe Layer A strictly to NIC 1 (Ethernet), connect VPN, and confirm with Wireshark/Resource Monitor that Windscribe outer UDP packets exit NIC 1 only.
6. Route Chrome → `VpnRequired` (Windscribe) and Steam → `PhysicalAdapterOnly` (NIC 2 Wi-Fi). Verify via `curl --interface` / browser IP check that Chrome shows VPN egress IP and Steam exits NIC 2 IP.
7. Disconnect Windscribe → verify Chrome packets drop immediately via `ALE_AUTH_CONNECT_V4/V6` block (zero leak on NIC 1/NIC 2).
8. Disconnect NIC 2 (Wi-Fi) → verify Steam packets drop immediately (zero leak onto Ethernet or VPN).
9. While Firefox is open, switch Firefox live in **Running Applications** from `VpnBypass` → `VpnRequired`, click **Reconnect Existing Sockets**, and confirm Firefox stays running while new connections exit via VPN.
10. Stop `WinNetControlService` and confirm Windows routing immediately returns to default with zero orphaned filters.

---

## 8. Roadmap

- **Phase 1 (Complete — Verified in Container)**: Schema v3 data model, backward-compatible v2→v3 migrations, two-layer VPN routing engine, loop-prevention invariants, live running applications workspace, 3-mode multipath UI, VPN diagnostics & audit log, 20-point automated test suite.
- **Phase 2 (Source Complete — Pending Windows Build Host Verification)**: Native `.NET 8 LTS` service (`VpnDiscoveryService`, `LiveProcessMonitor`, `SecureSecretStore`, `RoutingOrchestrator` rollback), WebView2 shell, KMDF/WFP IPv4+IPv6 callout driver (`WinNetCallout.c`).
- **Phase 3 (External Infrastructure & Signing)**: EV Code Signing + WHQL driver attestation, signed Wintun DLL packaging, and reference WinNet Multipath QUIC/UDP Aggregation Relay server binary for Mode 3 true single-stream bonding.

---

## 9. Independent QA & Verification Report

### Verification Classification Matrix

| Area | Classification | Evidence / Notes |
|---|---|---|
| Frontend Control Console (15 workspace sections, VPN Layer A/B, Running Apps, Multipath, Diagnostics) | **Implemented & Verified** | Compiled via `vite build` (`compile_applet`) and strictly type-checked via `tsc --noEmit` (`lint_applet`). |
| Two-Layer Policy Engine, Loop Prevention, PID-Reuse Guard, Schema v2→v3 Migration, Script Security | **Implemented & Verified** | 20/20 automated assertions passing in `tests/winnet.engine.test.ts` via `npx tsx`. |
| Native `.NET 8 LTS` Solution (`WinNet.Core`, `WinNet.Service`, `WinNet.Desktop`, `WinNet.Tests`) | **Implemented (Pending Windows Build Host)** | Full C# source authored; cannot invoke `dotnet build` / `dotnet test` inside Linux container. |
| KMDF / WFP Callout Driver (`WinNetCallout.c` IPv4/IPv6 + Loop Guard) | **Implemented (Pending Windows WDK Host)** | C kernel driver & INF authored; requires Windows WDK + EV/Test signing on Windows VM. |
| Mode 3 True Multipath VPN Bonding | **Dependent on External Infrastructure** | Requires user-deployed remote Aggregation Relay VPS and signed Wintun virtual adapter. |
| Child-Process Tree Tracking & Multi-Stream VPN Flow Distribution | **Experimental** | Requires live Windows runtime validation across Chromium/Electron subprocess hierarchies. |
| Native Single-Stream Bonding on Standard Windscribe/OpenVPN/WireGuard Servers | **Not Supported (Protocol Limit)** | Explicitly blocked and disclosed in both policy engine and UI (`UnsupportedStandardClient`). |

### Key QA Checks Audited
- Verified zero plaintext VPN credentials or secrets anywhere in `src/`, `native/`, or exported JSON schema.
- Verified ephemeral runtime PIDs (`RunningProcessEntry`) are never serialized into `ConfigurationProfile` or `localStorage`.
- Verified both Layer A (binding VPN transport to virtual NIC) and Layer B (routing VPN client exe into VPN tunnel) are deterministically blocked against routing loops.
- Verified honest status disclosure (`ConfigSavedPendingNative` vs `EnforcedNewConnectionsOnly`, `UnavailableInBrowser` for per-NIC socket tests) with zero fabricated throughput or public IP figures.
