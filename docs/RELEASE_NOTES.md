# WinNet Control — Release Notes

## v2.0.0 — VPN Integration, Two-Layer VPN Routing & Live Application Traffic Control (Schema v3)

### New Features
- **Two-Layer VPN Routing Engine**:
  - **Layer A (VPN Transport Routing)**: Bind VPN clients (`Windscribe`, `WireGuard`, `OpenVPN`, `Windows Built-In`, or custom providers) — including background services and helpers — to specific physical adapters (`StrictPhysical`, `PreferredPhysical`, `FailoverChain`, or relay-backed `MultipathBonding`).
  - **Layer B (Application VPN & Split-Tunnel Routing)**: Configure per-application policies independently (`VpnRequired`, `VpnPreferred`, `VpnBypass`, `PhysicalAdapterOnly`, `Automatic`) with per-app IPv6 leak blocking (`BlockIpv6ToPreventLeak`) and per-app DNS steering.
  - **Explicit Routing-Loop Prevention**: Automatically blocks any Layer A rule targeting a virtual/VPN adapter and excludes VPN client executables from Layer B tunnel routing (reinforced in both TypeScript/C# evaluators and kernel-mode WFP callout LUID checks).
- **Live Running Applications Control**:
  - Dedicated **Running Applications** workspace for real-time inline policy editing (`Apply Live`), search/sort/filter, parent/child process visibility, and honest enforcement state tracking (`ConfigSavedPendingNative` vs. `EnforcedNewConnectionsOnly`).
  - Protects against Windows PID reuse via `(PID + ProcessStartTimeUtc + Canonical Path)` verification.
  - Safe, non-destructive **Reconnect Existing Sockets** action (`SetTcpEntry` `MIB_TCP_STATE_DELETE_TCB`) that resets established TCP connections without terminating running apps.
- **3-Mode Multi-Internet & Bonding Controls**:
  - Explicitly distinguishes **Mode 1 (Single Interface VPN)**, **Mode 2 (Multi-Interface Flow Distribution across 5 strategies: Weighted, Round-Robin, Lowest Latency, Lowest Packet Loss, Available Capacity)**, and **Mode 3 (True Multipath Bonding via external Aggregation Relay + Wintun)**.
- **VPN & Leak Diagnostics + Audit Log**:
  - Side-by-side Configured vs. Verified enforcement auditing, non-destructive VPN & physical-NIC disconnect kill-switch dry-runs, live DoH verification, and a persistent routing policy audit log.
- **Native `.NET 8 LTS` Service & WFP Driver Enhancements**:
  - Added `VpnDiscoveryService.cs` (zero-credential Windows VPN detection), `LiveProcessMonitor.cs` (`GetExtendedTcpTable`/`GetExtendedUdpTable` + `SetTcpEntry`), `SecureSecretStore.cs` (Windows DPAPI secret storage), transactional policy rollback in `RoutingOrchestrator`, and IPv6 + kernel loop-guard callout support in `WinNetCallout.c`.

### Backward Compatibility & Migrations
- Automatic **Schema v2 → v3** migration for existing browser `localStorage` profiles and imported `.json` backups without losing existing adapters, app routes, firewall rules, DNS settings, or hosts entries.
- Ephemeral runtime PIDs are excluded from persisted JSON backups.
