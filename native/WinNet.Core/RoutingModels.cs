namespace WinNet.Core;

public enum AdapterStatus
{
    Up,
    Degraded,
    Down
}

public enum RoutingMode
{
    Strict,
    Preferred,
    Failover,
    MultiConnection
}

public enum AppDnsBehavior
{
    AdapterDNS,
    SystemDefault,
    Custom
}

public enum DistributionAlgorithm
{
    Weighted,
    RoundRobin,
    LowestLatency,
    LowestPacketLoss,
    AvailableCapacity
}

public enum VpnConnectionState
{
    Connected,
    Disconnected,
    Connecting,
    Degraded,
    Unknown
}

public enum VpnTransportMode
{
    StrictPhysical,
    PreferredPhysical,
    FailoverChain,
    MultiInterfaceDistribution,
    MultipathBonding
}

public enum AppVpnPolicyMode
{
    VpnRequired,
    VpnPreferred,
    VpnBypass,
    PhysicalAdapterOnly,
    Automatic
}

public enum VpnFallbackBehavior
{
    BlockFailClosed,
    FallbackPhysical,
    FallbackOSDefault
}

public enum AppIpv6Policy
{
    FollowAdapter,
    BlockIpv6ToPreventLeak
}

public enum LayerATransportState
{
    BoundToPhysical,
    FailoverPhysicalActive,
    TransportKillSwitchBlocked,
    MultiInterfaceDistributed,
    BondingArmed,
    UnsupportedStandardClient,
    LoopPrevented,
    Disabled
}

public enum EnforcementState
{
    Bound,
    VpnTunnelBound,
    VpnBypassedPhysical,
    FailoverActive,
    KillSwitchBlocked,
    Distributed,
    DefaultOS,
    LoopPreventedExcluded,
    Disabled
}

public sealed record AdapterDescriptor(
    string Id,
    string InterfaceAlias,
    string Type,
    AdapterStatus Status,
    string Ipv4Address,
    string Ipv6Address,
    IReadOnlyList<string> DnsServers,
    int Metric,
    int LinkSpeedMbps,
    bool IsVpnVirtualAdapter = false,
    string? VpnProviderId = null
);

public sealed record VpnProviderProfile(
    string Id,
    string Name,
    string Vendor,
    string IntegrationStatus,
    VpnConnectionState ConnectionState,
    string? VirtualAdapterId,
    string ClientExecutablePath,
    IReadOnlyList<string> ServiceNames,
    IReadOnlyList<string> HelperExecutablePaths,
    string TunnelProtocol,
    bool SupportsMultiInterfaceTransport
);

public sealed record VpnTransportRule(
    string Id,
    string VpnProviderId,
    VpnTransportMode Mode,
    string PrimaryPhysicalAdapterId,
    IReadOnlyList<string> FailoverPhysicalAdapterIds,
    IReadOnlyList<string> DistributionAdapterIds,
    bool StrictFailClosed,
    bool IncludeServiceAndHelperProcesses,
    bool PreventTunnelSelfLoop,
    bool Enabled
);

public sealed record AppRouteRule(
    string Id,
    string AppName,
    string ExecutablePath,
    string AssignedAdapterId,
    RoutingMode RoutingMode,
    IReadOnlyList<string> FailoverChainIds,
    AppDnsBehavior DnsBehavior,
    string CustomDnsServer,
    bool IncludeChildProcesses,
    bool Enabled,
    AppVpnPolicyMode VpnPolicy = AppVpnPolicyMode.Automatic,
    string? TargetVpnProviderId = null,
    string? PhysicalAdapterId = null,
    bool StrictPhysicalBinding = false,
    VpnFallbackBehavior VpnFallbackBehavior = VpnFallbackBehavior.BlockFailClosed,
    bool KillSwitchEnabled = false,
    AppIpv6Policy Ipv6Policy = AppIpv6Policy.FollowAdapter
);

public sealed record MultipathParticipant(string AdapterId, int Weight, bool Enabled);

public sealed record MultipathPolicy(
    bool ConnectionDistributionEnabled,
    DistributionAlgorithm Algorithm,
    IReadOnlyList<MultipathParticipant> Participants,
    bool BondingEnabled,
    string BondingProtocol,
    string RelayEndpoint,
    int RelayPort,
    int JitterBufferMs
);

public sealed record LayerATransportDecision(
    string RuleId,
    string VpnProviderId,
    string VpnName,
    LayerATransportState State,
    IReadOnlyList<string> EffectivePhysicalAdapterIds,
    string? SourceIpv4,
    IReadOnlyList<string> BoundProcesses,
    bool LoopPreventionActive,
    bool EnforceFailClosedBlock,
    string Reason
);

public sealed record EffectiveRouteDecision(
    string RuleId,
    string ExecutablePath,
    EnforcementState State,
    IReadOnlyList<string> EffectiveAdapterIds,
    string? SourceIpv4,
    string? SourceIpv6,
    string? EffectiveDnsIpv4,
    bool EnforceFailClosedBlock,
    string Reason,
    bool BlockIpv6Leak = false,
    bool UsesVpnTunnel = false
);

public sealed record ProcessIdentity(
    int Pid,
    DateTime ProcessStartTimeUtc,
    string ExecutablePath
);

public sealed record RunningProcessDescriptor(
    int Pid,
    string ProcessStartTimeUtc,
    int? ParentPid,
    string AppName,
    string ExecutablePath,
    bool IsVpnClientProcess,
    string? VpnProviderId,
    bool IsChildProcess,
    int ActiveSocketCount,
    int ExistingConnectionsOnOldPath,
    string? MeasuredAdapterId,
    string EnforcementStatus,
    string Source
);

public sealed record VpnAuditRecord(
    string Id,
    string TimestampUtc,
    string Layer,
    string Summary,
    string Outcome
);

public sealed record RoutingPolicySnapshot(
    int SchemaVersion,
    string Backend,
    string ProfileId,
    string ProfileName,
    IReadOnlyList<AdapterDescriptor> Adapters,
    IReadOnlyList<AppRouteRule> AppRoutes,
    MultipathPolicy Multipath,
    IReadOnlyList<VpnProviderProfile>? VpnProviders = null,
    IReadOnlyList<VpnTransportRule>? VpnTransportRules = null
);

public interface IRoutingBackend : IAsyncDisposable
{
    string BackendId { get; }
    bool SupportsKernelUdpKillSwitch { get; }
    bool SupportsPerAppDnsInterception { get; }

    Task<BackendApplyResult> ApplyPolicyAsync(
        RoutingPolicySnapshot policy,
        IReadOnlyList<LayerATransportDecision> layerADecisions,
        IReadOnlyList<EffectiveRouteDecision> layerBDecisions,
        CancellationToken cancellationToken = default
    );

    Task ClearAllFiltersAsync(CancellationToken cancellationToken = default);
}

public sealed record BackendApplyResult(
    bool Success,
    int AppliedFilterCount,
    string Message,
    IReadOnlyList<string> Warnings,
    bool VerifiedEnforced = false,
    bool RolledBack = false
);
