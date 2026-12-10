using System.Net;

namespace WinNet.Core;

public static class PolicyEvaluator
{
    public static bool IsValidWindowsExecutablePath(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) return false;
        var trimmed = path.Trim();
        if (trimmed.Contains("..", StringComparison.Ordinal)) return false;
        if (trimmed.Length < 7 || trimmed[1] != ':' || trimmed[2] != '\\') return false;
        return trimmed.EndsWith(".exe", StringComparison.OrdinalIgnoreCase);
    }

    public static bool IsPhysicalAdapter(AdapterDescriptor adapter)
    {
        return !adapter.IsVpnVirtualAdapter
            && !string.Equals(adapter.Type, "VPN", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(adapter.Type, "Virtual", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Verifies (PID + StartTimeUtc + Canonical Path) to prevent PID-reuse misrouting.
    /// </summary>
    public static bool VerifyProcessIdentityMatch(ProcessIdentity expected, ProcessIdentity current)
    {
        return expected.Pid == current.Pid
            && Math.Abs((expected.ProcessStartTimeUtc - current.ProcessStartTimeUtc).TotalMilliseconds) < 1000
            && string.Equals(
                expected.ExecutablePath.Trim(),
                current.ExecutablePath.Trim(),
                StringComparison.OrdinalIgnoreCase);
    }

    public static bool IsVpnClientExecutable(string executablePath, IReadOnlyList<VpnProviderProfile>? providers)
    {
        if (providers is null || providers.Count == 0 || string.IsNullOrWhiteSpace(executablePath))
        {
            return false;
        }

        var normalized = executablePath.Trim();
        foreach (var provider in providers)
        {
            if (string.Equals(provider.ClientExecutablePath.Trim(), normalized, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            if (provider.HelperExecutablePaths.Any(h =>
                string.Equals(h.Trim(), normalized, StringComparison.OrdinalIgnoreCase)))
            {
                return true;
            }
        }
        return false;
    }

    public static IReadOnlyList<LayerATransportDecision> EvaluateAllLayerA(RoutingPolicySnapshot snapshot)
    {
        var rules = snapshot.VpnTransportRules;
        if (rules is null || rules.Count == 0)
        {
            return Array.Empty<LayerATransportDecision>();
        }

        var adapterMap = snapshot.Adapters.ToDictionary(a => a.Id, StringComparer.OrdinalIgnoreCase);
        var providerMap = (snapshot.VpnProviders ?? Array.Empty<VpnProviderProfile>())
            .ToDictionary(p => p.Id, StringComparer.OrdinalIgnoreCase);

        var results = new List<LayerATransportDecision>(rules.Count);
        foreach (var rule in rules)
        {
            results.Add(EvaluateLayerASingle(rule, snapshot, adapterMap, providerMap));
        }
        return results;
    }

    public static LayerATransportDecision EvaluateLayerASingle(
        VpnTransportRule rule,
        RoutingPolicySnapshot snapshot,
        IReadOnlyDictionary<string, AdapterDescriptor> adapterMap,
        IReadOnlyDictionary<string, VpnProviderProfile> providerMap)
    {
        providerMap.TryGetValue(rule.VpnProviderId, out var provider);
        var vpnName = provider?.Name ?? rule.VpnProviderId;
        var boundProcesses = new List<string>();
        if (provider is not null)
        {
            if (!string.IsNullOrWhiteSpace(provider.ClientExecutablePath))
            {
                boundProcesses.Add(provider.ClientExecutablePath);
            }
            if (rule.IncludeServiceAndHelperProcesses)
            {
                boundProcesses.AddRange(provider.HelperExecutablePaths);
            }
        }

        if (!rule.Enabled)
        {
            return new LayerATransportDecision(
                rule.Id,
                rule.VpnProviderId,
                vpnName,
                LayerATransportState.Disabled,
                Array.Empty<string>(),
                null,
                boundProcesses,
                rule.PreventTunnelSelfLoop,
                false,
                "Layer A VPN transport rule is disabled.");
        }

        adapterMap.TryGetValue(rule.PrimaryPhysicalAdapterId, out var primary);

        // Explicit routing-loop prevention: reject any rule attempting to route VPN transport into a VPN/virtual adapter.
        if (primary is not null && (!IsPhysicalAdapter(primary) ||
            string.Equals(primary.Id, provider?.VirtualAdapterId, StringComparison.OrdinalIgnoreCase)))
        {
            return new LayerATransportDecision(
                rule.Id,
                rule.VpnProviderId,
                vpnName,
                LayerATransportState.LoopPrevented,
                Array.Empty<string>(),
                null,
                boundProcesses,
                true,
                true,
                $"Routing loop prevented: Layer A transport for {vpnName} cannot bind to virtual/VPN adapter '{primary.InterfaceAlias}'.");
        }

        if (rule.Mode == VpnTransportMode.MultipathBonding)
        {
            if (provider is not null && !provider.SupportsMultiInterfaceTransport)
            {
                return new LayerATransportDecision(
                    rule.Id,
                    rule.VpnProviderId,
                    vpnName,
                    LayerATransportState.UnsupportedStandardClient,
                    Array.Empty<string>(),
                    null,
                    boundProcesses,
                    true,
                    rule.StrictFailClosed,
                    $"{vpnName} does not support native single-stream multipath bonding. Use a dedicated WinNet Multipath Relay instead.");
            }

            var physicals = snapshot.Adapters
                .Where(a => IsPhysicalAdapter(a) && a.Status != AdapterStatus.Down)
                .ToList();

            if (!snapshot.Multipath.BondingEnabled || string.IsNullOrWhiteSpace(snapshot.Multipath.RelayEndpoint) || physicals.Count < 2)
            {
                return new LayerATransportDecision(
                    rule.Id,
                    rule.VpnProviderId,
                    vpnName,
                    LayerATransportState.TransportKillSwitchBlocked,
                    Array.Empty<string>(),
                    null,
                    boundProcesses,
                    true,
                    true,
                    "Multipath bonding requires an explicitly configured relay endpoint and at least 2 healthy physical adapters.");
            }

            return new LayerATransportDecision(
                rule.Id,
                rule.VpnProviderId,
                vpnName,
                LayerATransportState.BondingArmed,
                physicals.Select(a => a.Id).ToList(),
                physicals[0].Ipv4Address,
                boundProcesses,
                true,
                rule.StrictFailClosed,
                $"Multipath bonding relay {snapshot.Multipath.RelayEndpoint}:{snapshot.Multipath.RelayPort} armed across {physicals.Count} physical NICs.");
        }

        if (rule.Mode == VpnTransportMode.MultiInterfaceDistribution)
        {
            if (provider is not null && !provider.SupportsMultiInterfaceTransport)
            {
                return new LayerATransportDecision(
                    rule.Id,
                    rule.VpnProviderId,
                    vpnName,
                    LayerATransportState.UnsupportedStandardClient,
                    Array.Empty<string>(),
                    null,
                    boundProcesses,
                    true,
                    rule.StrictFailClosed,
                    $"Standard {vpnName} single-socket transport cannot split one tunnel across multiple NICs.");
            }

            var healthyDist = rule.DistributionAdapterIds
                .Select(id => adapterMap.TryGetValue(id, out var a) ? a : null)
                .Where(a => a is not null && IsPhysicalAdapter(a) && a.Status != AdapterStatus.Down)
                .Cast<AdapterDescriptor>()
                .ToList();

            if (healthyDist.Count > 0)
            {
                return new LayerATransportDecision(
                    rule.Id,
                    rule.VpnProviderId,
                    vpnName,
                    LayerATransportState.MultiInterfaceDistributed,
                    healthyDist.Select(a => a.Id).ToList(),
                    healthyDist[0].Ipv4Address,
                    boundProcesses,
                    true,
                    rule.StrictFailClosed,
                    $"Distributing multi-interface transport flows across {healthyDist.Count} physical adapters.");
            }
        }

        if (rule.Mode == VpnTransportMode.FailoverChain)
        {
            var chain = new List<string> { rule.PrimaryPhysicalAdapterId };
            foreach (var id in rule.FailoverPhysicalAdapterIds)
            {
                if (!chain.Contains(id, StringComparer.OrdinalIgnoreCase))
                {
                    chain.Add(id);
                }
            }

            var chosen = chain
                .Select(id => adapterMap.TryGetValue(id, out var a) ? a : null)
                .FirstOrDefault(a => a is not null && IsPhysicalAdapter(a) && a.Status == AdapterStatus.Up)
                ?? chain
                    .Select(id => adapterMap.TryGetValue(id, out var a) ? a : null)
                    .FirstOrDefault(a => a is not null && IsPhysicalAdapter(a) && a.Status == AdapterStatus.Degraded);

            if (chosen is not null)
            {
                var isPrimary = string.Equals(chosen.Id, rule.PrimaryPhysicalAdapterId, StringComparison.OrdinalIgnoreCase);
                return new LayerATransportDecision(
                    rule.Id,
                    rule.VpnProviderId,
                    vpnName,
                    isPrimary ? LayerATransportState.BoundToPhysical : LayerATransportState.FailoverPhysicalActive,
                    new[] { chosen.Id },
                    chosen.Ipv4Address,
                    boundProcesses,
                    true,
                    rule.StrictFailClosed,
                    isPrimary
                        ? $"Layer A bound to primary physical adapter {chosen.InterfaceAlias}."
                        : $"Primary physical NIC offline; Layer A failed over to {chosen.InterfaceAlias}.");
            }

            return new LayerATransportDecision(
                rule.Id,
                rule.VpnProviderId,
                vpnName,
                LayerATransportState.TransportKillSwitchBlocked,
                Array.Empty<string>(),
                null,
                boundProcesses,
                true,
                true,
                "All physical adapters in VPN transport failover chain are down; transport blocked fail-closed.");
        }

        // StrictPhysical or PreferredPhysical
        if (primary is not null && primary.Status != AdapterStatus.Down)
        {
            return new LayerATransportDecision(
                rule.Id,
                rule.VpnProviderId,
                vpnName,
                LayerATransportState.BoundToPhysical,
                new[] { primary.Id },
                primary.Ipv4Address,
                boundProcesses,
                true,
                rule.StrictFailClosed || rule.Mode == VpnTransportMode.StrictPhysical,
                $"Layer A VPN transport bound to physical adapter {primary.InterfaceAlias} ({primary.Ipv4Address}).");
        }

        if (rule.Mode == VpnTransportMode.StrictPhysical || rule.StrictFailClosed)
        {
            return new LayerATransportDecision(
                rule.Id,
                rule.VpnProviderId,
                vpnName,
                LayerATransportState.TransportKillSwitchBlocked,
                Array.Empty<string>(),
                null,
                boundProcesses,
                true,
                true,
                $"Physical adapter '{primary?.InterfaceAlias ?? rule.PrimaryPhysicalAdapterId}' is down; strict Layer A transport kill-switch active.");
        }

        var fallbackPhysical = snapshot.Adapters
            .Where(a => IsPhysicalAdapter(a) && a.Status != AdapterStatus.Down)
            .OrderBy(a => a.Metric)
            .FirstOrDefault();

        return new LayerATransportDecision(
            rule.Id,
            rule.VpnProviderId,
            vpnName,
            fallbackPhysical is not null ? LayerATransportState.FailoverPhysicalActive : LayerATransportState.TransportKillSwitchBlocked,
            fallbackPhysical is not null ? new[] { fallbackPhysical.Id } : Array.Empty<string>(),
            fallbackPhysical?.Ipv4Address,
            boundProcesses,
            true,
            fallbackPhysical is null,
            fallbackPhysical is not null
                ? $"Preferred physical NIC offline; VPN transport fell back to {fallbackPhysical.InterfaceAlias}."
                : "No healthy physical adapter available for VPN transport.");
    }

    public static IReadOnlyList<EffectiveRouteDecision> EvaluateAll(RoutingPolicySnapshot snapshot)
    {
        var adapterMap = snapshot.Adapters.ToDictionary(a => a.Id, StringComparer.OrdinalIgnoreCase);
        var layerADecisions = EvaluateAllLayerA(snapshot)
            .ToDictionary(d => d.VpnProviderId, StringComparer.OrdinalIgnoreCase);
        var results = new List<EffectiveRouteDecision>(snapshot.AppRoutes.Count);

        foreach (var rule in snapshot.AppRoutes)
        {
            results.Add(EvaluateSingle(rule, snapshot, adapterMap, layerADecisions));
        }

        return results;
    }

    public static EffectiveRouteDecision EvaluateSingle(
        AppRouteRule rule,
        RoutingPolicySnapshot snapshot,
        IReadOnlyDictionary<string, AdapterDescriptor> adapterMap,
        IReadOnlyDictionary<string, LayerATransportDecision>? layerADecisions = null)
    {
        if (!rule.Enabled)
        {
            return new EffectiveRouteDecision(
                rule.Id,
                rule.ExecutablePath,
                EnforcementState.Disabled,
                Array.Empty<string>(),
                null,
                null,
                null,
                false,
                "Rule disabled; OS routing table applies.");
        }

        // Loop prevention: VPN client/helper executables must never be routed back into a VPN tunnel by Layer B.
        if (IsVpnClientExecutable(rule.ExecutablePath, snapshot.VpnProviders)
            && (rule.VpnPolicy == AppVpnPolicyMode.VpnRequired || rule.VpnPolicy == AppVpnPolicyMode.VpnPreferred))
        {
            return new EffectiveRouteDecision(
                rule.Id,
                rule.ExecutablePath,
                EnforcementState.LoopPreventedExcluded,
                Array.Empty<string>(),
                null,
                null,
                null,
                false,
                "Routing loop prevented: VPN client executable excluded from Layer B VPN tunnel routing; controlled exclusively by Layer A transport.");
        }

        var blockIpv6 = rule.Ipv6Policy == AppIpv6Policy.BlockIpv6ToPreventLeak;

        // Layer B VPN-aware policies (VpnRequired, VpnPreferred, VpnBypass, PhysicalAdapterOnly)
        if (rule.VpnPolicy == AppVpnPolicyMode.VpnRequired || rule.VpnPolicy == AppVpnPolicyMode.VpnPreferred)
        {
            var provider = (snapshot.VpnProviders ?? Array.Empty<VpnProviderProfile>())
                .FirstOrDefault(p => string.Equals(p.Id, rule.TargetVpnProviderId, StringComparison.OrdinalIgnoreCase))
                ?? (snapshot.VpnProviders ?? Array.Empty<VpnProviderProfile>()).FirstOrDefault();

            AdapterDescriptor? vpnAdapter = null;
            if (provider?.VirtualAdapterId is not null)
            {
                adapterMap.TryGetValue(provider.VirtualAdapterId, out vpnAdapter);
            }
            vpnAdapter ??= adapterMap.TryGetValue(rule.AssignedAdapterId, out var a) ? a : null;

            var layerABlocked = provider is not null
                && layerADecisions is not null
                && layerADecisions.TryGetValue(provider.Id, out var layerA)
                && (layerA.State == LayerATransportState.TransportKillSwitchBlocked
                    || layerA.State == LayerATransportState.LoopPrevented);

            var vpnHealthy = provider is not null
                && provider.ConnectionState == VpnConnectionState.Connected
                && vpnAdapter is not null
                && vpnAdapter.Status != AdapterStatus.Down
                && !layerABlocked;

            if (vpnHealthy && vpnAdapter is not null)
            {
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    EnforcementState.VpnTunnelBound,
                    new[] { vpnAdapter.Id },
                    vpnAdapter.Ipv4Address,
                    blockIpv6 || string.IsNullOrWhiteSpace(vpnAdapter.Ipv6Address) ? null : vpnAdapter.Ipv6Address,
                    ResolveDns(rule, vpnAdapter),
                    rule.VpnPolicy == AppVpnPolicyMode.VpnRequired || rule.KillSwitchEnabled,
                    $"Layer B routed through VPN tunnel '{vpnAdapter.InterfaceAlias}' ({vpnAdapter.Ipv4Address}).",
                    BlockIpv6Leak: blockIpv6,
                    UsesVpnTunnel: true);
            }

            if (rule.VpnPolicy == AppVpnPolicyMode.VpnRequired
                || rule.KillSwitchEnabled
                || rule.VpnFallbackBehavior == VpnFallbackBehavior.BlockFailClosed)
            {
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    EnforcementState.KillSwitchBlocked,
                    Array.Empty<string>(),
                    null,
                    null,
                    null,
                    true,
                    layerABlocked
                        ? "VPN Layer A transport kill-switch triggered; Layer B VPN-required app blocked fail-closed."
                        : "VPN tunnel disconnected or unavailable; Layer B fail-closed kill-switch blocking outbound traffic.",
                    BlockIpv6Leak: true,
                    UsesVpnTunnel: false);
            }

            if (rule.VpnFallbackBehavior == VpnFallbackBehavior.FallbackPhysical
                && !string.IsNullOrWhiteSpace(rule.PhysicalAdapterId)
                && adapterMap.TryGetValue(rule.PhysicalAdapterId, out var fallbackPhys)
                && IsPhysicalAdapter(fallbackPhys)
                && fallbackPhys.Status != AdapterStatus.Down)
            {
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    EnforcementState.VpnBypassedPhysical,
                    new[] { fallbackPhys.Id },
                    fallbackPhys.Ipv4Address,
                    blockIpv6 || string.IsNullOrWhiteSpace(fallbackPhys.Ipv6Address) ? null : fallbackPhys.Ipv6Address,
                    ResolveDns(rule, fallbackPhys),
                    rule.StrictPhysicalBinding,
                    $"VPN unavailable; VpnPreferred fell back to physical adapter {fallbackPhys.InterfaceAlias}.",
                    BlockIpv6Leak: blockIpv6,
                    UsesVpnTunnel: false);
            }

            var osPhysical = snapshot.Adapters
                .Where(a => IsPhysicalAdapter(a) && a.Status != AdapterStatus.Down)
                .OrderBy(a => a.Metric)
                .FirstOrDefault();

            return new EffectiveRouteDecision(
                rule.Id,
                rule.ExecutablePath,
                EnforcementState.DefaultOS,
                osPhysical is not null ? new[] { osPhysical.Id } : Array.Empty<string>(),
                osPhysical?.Ipv4Address,
                null,
                osPhysical is not null ? ResolveDns(rule, osPhysical) : null,
                false,
                "VPN unavailable; VpnPreferred fell back to OS default physical route.",
                BlockIpv6Leak: blockIpv6,
                UsesVpnTunnel: false);
        }

        if (rule.VpnPolicy == AppVpnPolicyMode.VpnBypass || rule.VpnPolicy == AppVpnPolicyMode.PhysicalAdapterOnly)
        {
            var targetId = !string.IsNullOrWhiteSpace(rule.PhysicalAdapterId)
                ? rule.PhysicalAdapterId!
                : rule.AssignedAdapterId;

            adapterMap.TryGetValue(targetId, out var physical);

            if (physical is not null && IsPhysicalAdapter(physical) && physical.Status != AdapterStatus.Down)
            {
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    EnforcementState.VpnBypassedPhysical,
                    new[] { physical.Id },
                    physical.Ipv4Address,
                    blockIpv6 || string.IsNullOrWhiteSpace(physical.Ipv6Address) ? null : physical.Ipv6Address,
                    ResolveDns(rule, physical),
                    rule.StrictPhysicalBinding || rule.VpnPolicy == AppVpnPolicyMode.PhysicalAdapterOnly || rule.RoutingMode == RoutingMode.Strict,
                    $"Bypassing VPN; bound directly to physical adapter {physical.InterfaceAlias} ({physical.Ipv4Address}).",
                    BlockIpv6Leak: blockIpv6,
                    UsesVpnTunnel: false);
            }

            if (rule.StrictPhysicalBinding
                || rule.VpnPolicy == AppVpnPolicyMode.PhysicalAdapterOnly
                || rule.RoutingMode == RoutingMode.Strict
                || rule.KillSwitchEnabled)
            {
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    EnforcementState.KillSwitchBlocked,
                    Array.Empty<string>(),
                    null,
                    null,
                    null,
                    true,
                    $"Physical adapter '{physical?.InterfaceAlias ?? targetId}' is down; strict physical-only kill-switch active (blocked from VPN or other NICs).",
                    BlockIpv6Leak: true,
                    UsesVpnTunnel: false);
            }

            var altPhysical = snapshot.Adapters
                .Where(a => IsPhysicalAdapter(a) && a.Status != AdapterStatus.Down)
                .OrderBy(a => a.Metric)
                .FirstOrDefault();

            return new EffectiveRouteDecision(
                rule.Id,
                rule.ExecutablePath,
                altPhysical is not null ? EnforcementState.FailoverActive : EnforcementState.KillSwitchBlocked,
                altPhysical is not null ? new[] { altPhysical.Id } : Array.Empty<string>(),
                altPhysical?.Ipv4Address,
                null,
                altPhysical is not null ? ResolveDns(rule, altPhysical) : null,
                altPhysical is null,
                altPhysical is not null
                    ? $"Primary bypass NIC down; non-strict bypass moved to physical adapter {altPhysical.InterfaceAlias}."
                    : "No healthy physical adapters available for VPN bypass.",
                BlockIpv6Leak: blockIpv6,
                UsesVpnTunnel: false);
        }

        // Standard Automatic / legacy v2 routing modes
        adapterMap.TryGetValue(rule.AssignedAdapterId, out var assigned);

        if (rule.RoutingMode == RoutingMode.Strict)
        {
            if (assigned is not null && assigned.Status != AdapterStatus.Down)
            {
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    EnforcementState.Bound,
                    new[] { assigned.Id },
                    assigned.Ipv4Address,
                    blockIpv6 || string.IsNullOrWhiteSpace(assigned.Ipv6Address) ? null : assigned.Ipv6Address,
                    ResolveDns(rule, assigned),
                    true,
                    $"Strict bind to {assigned.InterfaceAlias} ({assigned.Ipv4Address}) with non-matching source block.",
                    BlockIpv6Leak: blockIpv6,
                    UsesVpnTunnel: !IsPhysicalAdapter(assigned));
            }

            return new EffectiveRouteDecision(
                rule.Id,
                rule.ExecutablePath,
                EnforcementState.KillSwitchBlocked,
                Array.Empty<string>(),
                null,
                null,
                null,
                true,
                $"Assigned adapter '{assigned?.InterfaceAlias ?? rule.AssignedAdapterId}' is down; fail-closed WFP kill-switch active.",
                BlockIpv6Leak: true);
        }

        if (rule.RoutingMode == RoutingMode.Failover)
        {
            var chain = new List<string> { rule.AssignedAdapterId };
            foreach (var id in rule.FailoverChainIds)
            {
                if (!chain.Contains(id, StringComparer.OrdinalIgnoreCase))
                {
                    chain.Add(id);
                }
            }

            var selected = chain
                .Select(id => adapterMap.TryGetValue(id, out var c) ? c : null)
                .FirstOrDefault(c => c is not null && c.Status == AdapterStatus.Up)
                ?? chain
                    .Select(id => adapterMap.TryGetValue(id, out var c) ? c : null)
                    .FirstOrDefault(c => c is not null && c.Status == AdapterStatus.Degraded);

            if (selected is not null)
            {
                var isPrimary = string.Equals(selected.Id, rule.AssignedAdapterId, StringComparison.OrdinalIgnoreCase);
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    isPrimary ? EnforcementState.Bound : EnforcementState.FailoverActive,
                    new[] { selected.Id },
                    selected.Ipv4Address,
                    blockIpv6 || string.IsNullOrWhiteSpace(selected.Ipv6Address) ? null : selected.Ipv6Address,
                    ResolveDns(rule, selected),
                    false,
                    isPrimary
                        ? $"Bound to primary adapter {selected.InterfaceAlias}."
                        : $"Primary offline; failed over automatically to {selected.InterfaceAlias}.",
                    BlockIpv6Leak: blockIpv6,
                    UsesVpnTunnel: !IsPhysicalAdapter(selected));
            }

            return new EffectiveRouteDecision(
                rule.Id,
                rule.ExecutablePath,
                EnforcementState.KillSwitchBlocked,
                Array.Empty<string>(),
                null,
                null,
                null,
                true,
                "All adapters in failover chain are offline.",
                BlockIpv6Leak: true);
        }

        if (rule.RoutingMode == RoutingMode.MultiConnection && snapshot.Multipath.ConnectionDistributionEnabled)
        {
            var healthyParticipants = snapshot.Multipath.Participants
                .Where(p => p.Enabled && p.Weight > 0 && adapterMap.TryGetValue(p.AdapterId, out var a) && IsPhysicalAdapter(a) && a.Status != AdapterStatus.Down)
                .Select(p => adapterMap[p.AdapterId])
                .ToList();

            if (healthyParticipants.Count > 0)
            {
                var primary = healthyParticipants[0];
                return new EffectiveRouteDecision(
                    rule.Id,
                    rule.ExecutablePath,
                    EnforcementState.Distributed,
                    healthyParticipants.Select(a => a.Id).ToList(),
                    primary.Ipv4Address,
                    blockIpv6 || string.IsNullOrWhiteSpace(primary.Ipv6Address) ? null : primary.Ipv6Address,
                    ResolveDns(rule, primary),
                    false,
                    $"Distributing independent sockets across {healthyParticipants.Count} physical adapters ({snapshot.Multipath.Algorithm}).",
                    BlockIpv6Leak: blockIpv6);
            }
        }

        if (assigned is not null && assigned.Status != AdapterStatus.Down)
        {
            return new EffectiveRouteDecision(
                rule.Id,
                rule.ExecutablePath,
                EnforcementState.Bound,
                new[] { assigned.Id },
                assigned.Ipv4Address,
                blockIpv6 || string.IsNullOrWhiteSpace(assigned.Ipv6Address) ? null : assigned.Ipv6Address,
                ResolveDns(rule, assigned),
                false,
                $"Bound to preferred adapter {assigned.InterfaceAlias}.",
                BlockIpv6Leak: blockIpv6,
                UsesVpnTunnel: !IsPhysicalAdapter(assigned));
        }

        var osDefault = snapshot.Adapters
            .Where(a => a.Status != AdapterStatus.Down)
            .OrderBy(a => a.Metric)
            .FirstOrDefault();

        return new EffectiveRouteDecision(
            rule.Id,
            rule.ExecutablePath,
            EnforcementState.DefaultOS,
            osDefault is not null ? new[] { osDefault.Id } : Array.Empty<string>(),
            osDefault?.Ipv4Address,
            osDefault is not null && !blockIpv6 && !string.IsNullOrWhiteSpace(osDefault.Ipv6Address) ? osDefault.Ipv6Address : null,
            osDefault is not null ? ResolveDns(rule, osDefault) : null,
            false,
            "Preferred adapter offline; fell back to OS default route.",
            BlockIpv6Leak: blockIpv6);
    }

    private static string? ResolveDns(AppRouteRule rule, AdapterDescriptor adapter)
    {
        if (rule.DnsBehavior == AppDnsBehavior.Custom && IPAddress.TryParse(rule.CustomDnsServer, out _))
        {
            return rule.CustomDnsServer.Trim();
        }

        if (rule.DnsBehavior == AppDnsBehavior.AdapterDNS && adapter.DnsServers.Count > 0)
        {
            return adapter.DnsServers[0];
        }

        return null;
    }
}

/// <summary>
/// Thread-safe multi-interface socket scheduler for Mode 2 Flow Distribution.
/// Strictly restricts distribution candidates to healthy physical adapters.
/// </summary>
public sealed class MultiConnectionScheduler
{
    private long _counter;

    public AdapterDescriptor? SelectAdapterForNextSocket(RoutingPolicySnapshot snapshot)
    {
        var adapterMap = snapshot.Adapters.ToDictionary(a => a.Id, StringComparer.OrdinalIgnoreCase);
        var active = snapshot.Multipath.Participants
            .Where(p => p.Enabled
                && p.Weight > 0
                && adapterMap.TryGetValue(p.AdapterId, out var a)
                && PolicyEvaluator.IsPhysicalAdapter(a)
                && a.Status != AdapterStatus.Down)
            .Select(p => (Participant: p, Adapter: adapterMap[p.AdapterId]))
            .ToList();

        if (active.Count == 0) return null;

        if (snapshot.Multipath.Algorithm == DistributionAlgorithm.LowestLatency)
        {
            return active.OrderBy(x => x.Adapter.Metric).First().Adapter;
        }

        if (snapshot.Multipath.Algorithm == DistributionAlgorithm.LowestPacketLoss)
        {
            return active
                .OrderBy(x => x.Adapter.Status == AdapterStatus.Up ? 0 : 1)
                .ThenBy(x => x.Adapter.Metric)
                .First().Adapter;
        }

        if (snapshot.Multipath.Algorithm == DistributionAlgorithm.AvailableCapacity)
        {
            return active.OrderByDescending(x => x.Adapter.LinkSpeedMbps).First().Adapter;
        }

        if (snapshot.Multipath.Algorithm == DistributionAlgorithm.RoundRobin)
        {
            var idx = (int)(Interlocked.Increment(ref _counter) % active.Count);
            return active[idx].Adapter;
        }

        var totalWeight = active.Sum(x => x.Participant.Weight);
        var slot = (int)(Interlocked.Increment(ref _counter) % totalWeight);
        var cursor = 0;
        foreach (var item in active)
        {
            cursor += item.Participant.Weight;
            if (slot < cursor)
            {
                return item.Adapter;
            }
        }

        return active[0].Adapter;
    }
}
