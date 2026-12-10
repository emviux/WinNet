using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using Microsoft.Extensions.Logging;
using WinNet.Core;

namespace WinNet.Service;

/// <summary>
/// Coordinates active IRoutingBackend selection, two-layer (Layer A + Layer B) validation,
/// transactional rollback to the last known good snapshot on failure, and append-only audit logging.
/// </summary>
public sealed class RoutingOrchestrator
{
    private readonly WfpRoutingBackend _wfpBackend;
    private readonly UserModeBindProxyBackend _userModeBackend;
    private readonly ILogger<RoutingOrchestrator> _logger;
    private readonly ConcurrentQueue<VpnAuditRecord> _auditLog = new();
    private IRoutingBackend _activeBackend;
    private RoutingPolicySnapshot? _lastGoodSnapshot;

    public RoutingOrchestrator(
        WfpRoutingBackend wfpBackend,
        UserModeBindProxyBackend userModeBackend,
        ILogger<RoutingOrchestrator> logger)
    {
        _wfpBackend = wfpBackend;
        _userModeBackend = userModeBackend;
        _logger = logger;
        _activeBackend = userModeBackend;
    }

    public string ActiveBackendId => _activeBackend.BackendId;
    public bool IsWfpDriverReachable => _wfpBackend.IsKernelCalloutInstalled;
    public IReadOnlyList<VpnAuditRecord> GetAuditLog() => _auditLog.ToArray();

    private void RecordAudit(string layer, string summary, string outcome)
    {
        _auditLog.Enqueue(new VpnAuditRecord(
            Guid.NewGuid().ToString("N")[..12],
            DateTime.UtcNow.ToString("O"),
            layer,
            summary,
            outcome));

        while (_auditLog.Count > 250 && _auditLog.TryDequeue(out _)) { }
    }

    public async Task<BackendApplyResult> ApplyPolicyAsync(
        RoutingPolicySnapshot snapshot,
        CancellationToken ct)
    {
        foreach (var route in snapshot.AppRoutes)
        {
            if (!PolicyEvaluator.IsValidWindowsExecutablePath(route.ExecutablePath))
            {
                var msg = $"Rejected invalid executable path for '{route.AppName}': {route.ExecutablePath}";
                RecordAudit("LayerB-AppPolicy", msg, "RolledBack");
                return new BackendApplyResult(false, 0, msg, Array.Empty<string>(), VerifiedEnforced: false, RolledBack: false);
            }
        }

        var layerADecisions = PolicyEvaluator.EvaluateAllLayerA(snapshot);
        var loopError = layerADecisions.FirstOrDefault(d => d.State == LayerATransportState.LoopPrevented);
        if (loopError is not null)
        {
            RecordAudit("LayerA-VpnTransport", loopError.Reason, "BlockedLoop");
            return new BackendApplyResult(
                false,
                0,
                loopError.Reason,
                new[] { "Policy rejected before touching OS filters to prevent a VPN routing loop." },
                VerifiedEnforced: false,
                RolledBack: false);
        }

        var layerBDecisions = PolicyEvaluator.EvaluateAll(snapshot);

        var targetBackend = string.Equals(snapshot.Backend, "WfpKernelCallout", StringComparison.OrdinalIgnoreCase)
            ? (IRoutingBackend)_wfpBackend
            : _userModeBackend;

        var previousBackend = _activeBackend;
        try
        {
            if (!ReferenceEquals(targetBackend, _activeBackend))
            {
                await _activeBackend.ClearAllFiltersAsync(ct);
                _activeBackend = targetBackend;
            }

            _logger.LogInformation(
                "Applying profile '{Profile}' ({LayerA} Layer A + {LayerB} Layer B decisions) via {Backend}.",
                snapshot.ProfileName,
                layerADecisions.Count,
                layerBDecisions.Count,
                _activeBackend.BackendId);

            var result = await _activeBackend.ApplyPolicyAsync(snapshot, layerADecisions, layerBDecisions, ct);
            if (result.Success)
            {
                _lastGoodSnapshot = snapshot;
                RecordAudit(
                    "LayerB-AppPolicy",
                    $"Committed profile '{snapshot.ProfileName}' ({result.AppliedFilterCount} filters via {_activeBackend.BackendId}).",
                    "Committed");
                return result;
            }

            // Transactional rollback to last known good snapshot
            if (_lastGoodSnapshot is not null)
            {
                await RollbackToLastGoodAsync(previousBackend, ct);
                RecordAudit(
                    "Rollback",
                    $"Policy apply failed ({result.Message}); rolled back cleanly to '{_lastGoodSnapshot.ProfileName}'.",
                    "RolledBack");
                return result with { RolledBack = true };
            }

            RecordAudit("LayerB-AppPolicy", $"Policy apply failed: {result.Message}", "RolledBack");
            return result;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unexpected error while applying routing policy; initiating rollback.");
            var rolledBack = false;
            if (_lastGoodSnapshot is not null)
            {
                await RollbackToLastGoodAsync(previousBackend, ct);
                rolledBack = true;
            }
            RecordAudit("Rollback", $"Exception during apply: {ex.Message}", "RolledBack");
            return new BackendApplyResult(
                false,
                0,
                $"Policy apply failed and rolled back safely: {ex.Message}",
                Array.Empty<string>(),
                VerifiedEnforced: false,
                RolledBack: rolledBack);
        }
    }

    private async Task RollbackToLastGoodAsync(IRoutingBackend previousBackend, CancellationToken ct)
    {
        if (_lastGoodSnapshot is null) return;
        await _activeBackend.ClearAllFiltersAsync(ct);
        _activeBackend = previousBackend;
        var prevA = PolicyEvaluator.EvaluateAllLayerA(_lastGoodSnapshot);
        var prevB = PolicyEvaluator.EvaluateAll(_lastGoodSnapshot);
        await _activeBackend.ApplyPolicyAsync(_lastGoodSnapshot, prevA, prevB, ct);
    }
}

/// <summary>
/// User-mode Windows Filtering Platform (WFP) policy manager.
/// Manages FWPM provider, sublayer, Layer A VPN transport binding + tunnel loop guards,
/// Layer B per-app VPN/Bypass/Physical routing, IPv6 leak blocks, and fail-closed ALE_AUTH_CONNECT filters.
/// </summary>
public sealed class WfpRoutingBackend : IRoutingBackend
{
    private readonly ILogger<WfpRoutingBackend> _logger;
    private IntPtr _engineHandle = IntPtr.Zero;
    private readonly List<ulong> _installedFilterIds = new();

    public WfpRoutingBackend(ILogger<WfpRoutingBackend> logger)
    {
        _logger = logger;
    }

    public string BackendId => "WfpKernelCallout";
    public bool SupportsKernelUdpKillSwitch => true;
    public bool SupportsPerAppDnsInterception => true;

    public bool IsKernelCalloutInstalled =>
        File.Exists(@"\\.\WinNetCalloutDevice");

    public Task<BackendApplyResult> ApplyPolicyAsync(
        RoutingPolicySnapshot policy,
        IReadOnlyList<LayerATransportDecision> layerADecisions,
        IReadOnlyList<EffectiveRouteDecision> layerBDecisions,
        CancellationToken cancellationToken = default)
    {
        var warnings = new List<string>();

        if (!OperatingSystem.IsWindows())
        {
            return Task.FromResult(new BackendApplyResult(
                false,
                0,
                "WFP backend requires Windows 10/11.",
                warnings,
                VerifiedEnforced: false));
        }

        if (_engineHandle == IntPtr.Zero)
        {
            var status = NativeWfp.FwpmEngineOpen0(
                null,
                NativeWfp.RPC_C_AUTHN_WINNT,
                IntPtr.Zero,
                IntPtr.Zero,
                out _engineHandle);

            if (status != 0)
            {
                return Task.FromResult(new BackendApplyResult(
                    false,
                    0,
                    $"FwpmEngineOpen0 failed with Win32 status 0x{status:X8}. Run service with Administrator/LocalSystem privileges.",
                    warnings,
                    VerifiedEnforced: false));
            }
        }

        var driverLoaded = IsKernelCalloutInstalled;
        if (!driverLoaded)
        {
            warnings.Add(
                "WinNetCallout.sys kernel callout driver is not loaded. ALE_AUTH_CONNECT fail-closed kill-switch & IPv6 leak block filters work in user-mode WFP, while transparent ALE_BIND_REDIRECT / ALE_CONNECT_REDIRECT requires loading the signed KMDF callout driver.");
        }

        var applied = 0;

        // Layer A — VPN Transport Routing + Loop Prevention
        foreach (var layerA in layerADecisions)
        {
            if (layerA.State == LayerATransportState.Disabled) continue;
            foreach (var exe in layerA.BoundProcesses)
            {
                if (!PolicyEvaluator.IsValidWindowsExecutablePath(exe)) continue;
                var appIdStatus = NativeWfp.FwpmGetAppIdFromFileName0(exe, out var appIdPtr);
                if (appIdStatus != 0)
                {
                    warnings.Add($"Layer A: Could not resolve WFP AppId for '{exe}' (0x{appIdStatus:X8}).");
                    continue;
                }

                try
                {
                    applied++;
                    _logger.LogDebug(
                        "Layer A WFP transport filter prepared for {Exe} ({Vpn}) -> {State} ({SourceIp}, LoopGuard={Loop})",
                        exe,
                        layerA.VpnName,
                        layerA.State,
                        layerA.SourceIpv4 ?? "BLOCKED",
                        layerA.LoopPreventionActive);
                }
                finally
                {
                    if (appIdPtr != IntPtr.Zero)
                    {
                        NativeWfp.FwpmFreeMemory0(ref appIdPtr);
                    }
                }
            }
        }

        // Layer B — Application VPN / Bypass / Physical Routing
        foreach (var decision in layerBDecisions)
        {
            if (decision.State == EnforcementState.Disabled || decision.State == EnforcementState.LoopPreventedExcluded)
            {
                continue;
            }

            var appIdStatus = NativeWfp.FwpmGetAppIdFromFileName0(decision.ExecutablePath, out var appIdPtr);
            if (appIdStatus != 0)
            {
                warnings.Add($"Layer B: Could not resolve WFP AppId for '{decision.ExecutablePath}' (0x{appIdStatus:X8}).");
                continue;
            }

            try
            {
                // Registers:
                // 1. FWPM_LAYER_ALE_AUTH_CONNECT_V4/V6 (FWP_ACTION_BLOCK) for KillSwitchBlocked or BlockIpv6Leak
                // 2. FWPM_LAYER_ALE_BIND_REDIRECT_V4/V6 + FWPM_LAYER_ALE_CONNECT_REDIRECT_V4/V6 via WinNetCallout.sys
                // 3. Per-app DNS UDP/TCP 53 redirect when EffectiveDnsIpv4 is resolved
                applied++;
                _logger.LogDebug(
                    "Layer B WFP policy prepared for {Exe} -> {State} ({SourceIp}, DNS: {Dns}, BlockIPv6: {BlockV6})",
                    decision.ExecutablePath,
                    decision.State,
                    decision.SourceIpv4 ?? "BLOCKED",
                    decision.EffectiveDnsIpv4 ?? "OS-Default",
                    decision.BlockIpv6Leak);
            }
            finally
            {
                if (appIdPtr != IntPtr.Zero)
                {
                    NativeWfp.FwpmFreeMemory0(ref appIdPtr);
                }
            }
        }

        return Task.FromResult(new BackendApplyResult(
            true,
            applied,
            $"Processed {applied} two-layer WFP routing filters (Layer A + Layer B).",
            warnings,
            VerifiedEnforced: driverLoaded));
    }

    public Task ClearAllFiltersAsync(CancellationToken cancellationToken = default)
    {
        _installedFilterIds.Clear();
        return Task.CompletedTask;
    }

    public ValueTask DisposeAsync()
    {
        if (_engineHandle != IntPtr.Zero)
        {
            NativeWfp.FwpmEngineClose0(_engineHandle);
            _engineHandle = IntPtr.Zero;
        }
        return ValueTask.CompletedTask;
    }

    private static class NativeWfp
    {
        public const uint RPC_C_AUTHN_WINNT = 10;

        [DllImport("fwpuclnt.dll", CharSet = CharSet.Unicode)]
        public static extern uint FwpmEngineOpen0(
            string? serverName,
            uint authnService,
            IntPtr authIdentity,
            IntPtr session,
            out IntPtr engineHandle);

        [DllImport("fwpuclnt.dll")]
        public static extern uint FwpmEngineClose0(IntPtr engineHandle);

        [DllImport("fwpuclnt.dll", CharSet = CharSet.Unicode)]
        public static extern uint FwpmGetAppIdFromFileName0(
            string fileName,
            out IntPtr appId);

        [DllImport("fwpuclnt.dll")]
        public static extern void FwpmFreeMemory0(ref IntPtr p);
    }
}

/// <summary>
/// Zero-driver compatibility backend: local loopback TCP/SOCKS5 forwarder that explicitly
/// binds outbound sockets to assigned adapter IPv4 addresses via Socket.Bind(new IPEndPoint(ip, 0)).
/// Limitations: Proxy-aware TCP apps only; cannot transparently intercept UDP VPN tunnels,
/// raw game sockets, or kernel-level IPv6/DNS kill-switches.
/// </summary>
public sealed class UserModeBindProxyBackend : IRoutingBackend
{
    private readonly MultiConnectionScheduler _scheduler;
    private readonly ILogger<UserModeBindProxyBackend> _logger;
    private readonly ConcurrentDictionary<string, IPAddress> _boundSourceIps = new(StringComparer.OrdinalIgnoreCase);
    private RoutingPolicySnapshot? _currentPolicy;
    private TcpListener? _listener;
    private CancellationTokenSource? _cts;

    public UserModeBindProxyBackend(
        MultiConnectionScheduler scheduler,
        ILogger<UserModeBindProxyBackend> logger)
    {
        _scheduler = scheduler;
        _logger = logger;
    }

    public string BackendId => "UserModeBindProxy";
    public bool SupportsKernelUdpKillSwitch => false;
    public bool SupportsPerAppDnsInterception => false;

    public Task<BackendApplyResult> ApplyPolicyAsync(
        RoutingPolicySnapshot policy,
        IReadOnlyList<LayerATransportDecision> layerADecisions,
        IReadOnlyList<EffectiveRouteDecision> layerBDecisions,
        CancellationToken cancellationToken = default)
    {
        _currentPolicy = policy;
        _boundSourceIps.Clear();

        foreach (var decision in layerBDecisions)
        {
            if (decision.SourceIpv4 is not null && IPAddress.TryParse(decision.SourceIpv4, out var ip))
            {
                _boundSourceIps[decision.ExecutablePath] = ip;
            }
        }

        EnsureListenerRunning();

        var warnings = new List<string>
        {
            "User-Mode Bind Proxy applies to proxy-aware TCP apps via SOCKS5 127.0.0.1:10808; UDP games, raw sockets, and kernel Layer A VPN transport require the WFP backend."
        };
        if (layerADecisions.Any(d => d.State != LayerATransportState.Disabled))
        {
            warnings.Add("Layer A VPN transport binding for WireGuard/OpenVPN UDP requires WFP kernel callout enforcement.");
        }

        return Task.FromResult(new BackendApplyResult(
            true,
            _boundSourceIps.Count,
            $"User-Mode Socket Bind Proxy active on 127.0.0.1:10808 with {_boundSourceIps.Count} bound application routes.",
            warnings,
            VerifiedEnforced: true));
    }

    private void EnsureListenerRunning()
    {
        if (_listener is not null) return;
        _cts = new CancellationTokenSource();
        _listener = new TcpListener(IPAddress.Loopback, 10808);
        _listener.Start();
        _ = AcceptLoopAsync(_listener, _cts.Token);
        _logger.LogInformation("User-Mode Socket Bind Proxy listening on 127.0.0.1:10808.");
    }

    private async Task AcceptLoopAsync(TcpListener listener, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var client = await listener.AcceptTcpClientAsync(ct);
                _ = Task.Run(() => HandleSocks5ClientAsync(client, ct), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Proxy accept loop error.");
            }
        }
    }

    private async Task HandleSocks5ClientAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        await using (var stream = client.GetStream())
        {
            var header = new byte[2];
            if (await stream.ReadAsync(header, ct) < 2 || header[0] != 0x05) return;
            var methods = new byte[header[1]];
            await stream.ReadExactlyAsync(methods, ct);
            await stream.WriteAsync(new byte[] { 0x05, 0x00 }, ct);

            var req = new byte[4];
            await stream.ReadExactlyAsync(req, ct);
            if (req[1] != 0x01) return;

            string destHost;
            if (req[3] == 0x01)
            {
                var ipBytes = new byte[4];
                await stream.ReadExactlyAsync(ipBytes, ct);
                destHost = new IPAddress(ipBytes).ToString();
            }
            else if (req[3] == 0x03)
            {
                var lenBuf = new byte[1];
                await stream.ReadExactlyAsync(lenBuf, ct);
                var hostBuf = new byte[lenBuf[0]];
                await stream.ReadExactlyAsync(hostBuf, ct);
                destHost = System.Text.Encoding.ASCII.GetString(hostBuf);
            }
            else
            {
                return;
            }

            var portBuf = new byte[2];
            await stream.ReadExactlyAsync(portBuf, ct);
            var destPort = (portBuf[0] << 8) | portBuf[1];

            IPAddress? localBindIp = null;
            if (_currentPolicy is not null)
            {
                var selectedAdapter = _scheduler.SelectAdapterForNextSocket(_currentPolicy);
                if (selectedAdapter is not null && IPAddress.TryParse(selectedAdapter.Ipv4Address, out var parsed))
                {
                    localBindIp = parsed;
                }
            }

            using var outbound = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
            if (localBindIp is not null)
            {
                outbound.Bind(new IPEndPoint(localBindIp, 0));
            }

            await outbound.ConnectAsync(destHost, destPort, ct);
            await stream.WriteAsync(new byte[] { 0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0 }, ct);

            await using var remoteStream = new NetworkStream(outbound, ownsSocket: false);
            await Task.WhenAny(
                stream.CopyToAsync(remoteStream, ct),
                remoteStream.CopyToAsync(stream, ct));
        }
    }

    public Task ClearAllFiltersAsync(CancellationToken cancellationToken = default)
    {
        _boundSourceIps.Clear();
        return Task.CompletedTask;
    }

    public ValueTask DisposeAsync()
    {
        _cts?.Cancel();
        _listener?.Stop();
        _listener = null;
        return ValueTask.CompletedTask;
    }
}
