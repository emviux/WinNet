import type {
  AppRouteRule,
  ConfigurationProfile,
  EffectiveRouteDecision,
  LayerATransportDecision,
  MultipathConfig,
  MultipathShare,
  NetworkAdapter,
  RoutingBackendType,
  RunningProcessEntry,
  VpnProviderProfile,
  VpnTransportRule,
  WfpFilterSpec,
} from '../types/winnet';

const IPV4_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

const IPV6_REGEX =
  /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|::1|::|fe80:(:[0-9a-fA-F]{0,4}){0,4}(%[0-9a-zA-Z]{1,})?)$/;

const WINDOWS_EXE_REGEX =
  /^[A-Za-z]:\\(?:[^<>:"/\\|?*\r\n]+\\)*[^<>:"/\\|?*\r\n]+\.(?:exe|com|bat|cmd|msi)$/i;

const PORT_SPEC_REGEX = /^(Any|\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?)*)$/i;

export function isValidIpv4(ip: string): boolean {
  return IPV4_REGEX.test(ip.trim());
}

export function isValidIpv6(ip: string): boolean {
  return IPV6_REGEX.test(ip.trim());
}

export function isValidWindowsExePath(path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed || trimmed.includes('..')) return false;
  return WINDOWS_EXE_REGEX.test(trimmed);
}

export function isValidPortSpec(spec: string): boolean {
  const trimmed = spec.trim();
  if (!PORT_SPEC_REGEX.test(trimmed)) return false;
  if (trimmed.toLowerCase() === 'any') return true;
  const segments = trimmed.split(',');
  for (const seg of segments) {
    const bounds = seg.split('-').map((n) => Number(n));
    for (const port of bounds) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    }
    if (bounds.length === 2 && bounds[0] > bounds[1]) return false;
  }
  return true;
}

export function isValidMtu(mtu: number): boolean {
  return Number.isInteger(mtu) && mtu >= 576 && mtu <= 9000;
}

export function isValidHostname(host: string): boolean {
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) return false;
  return /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(
    trimmed
  );
}

export function isPhysicalAdapter(adapter: NetworkAdapter): boolean {
  return !adapter.isVpnVirtualAdapter && adapter.type !== 'VPN' && adapter.type !== 'Virtual';
}

export function isVpnClientExecutable(
  executablePath: string,
  vpnProviders: VpnProviderProfile[]
): VpnProviderProfile | null {
  const normalized = executablePath.trim().toLowerCase();
  if (!normalized) return null;
  for (const provider of vpnProviders) {
    if (provider.clientExecutablePath.trim().toLowerCase() === normalized) {
      return provider;
    }
    if (provider.helperExecutablePaths.some((h) => h.trim().toLowerCase() === normalized)) {
      return provider;
    }
  }
  return null;
}

export function computeMultipathShares(
  adapters: NetworkAdapter[],
  multipath: MultipathConfig
): MultipathShare[] {
  const adapterMap = new Map(adapters.map((a) => [a.id, a]));
  const eligible = multipath.participantAdapters
    .map((p) => ({ participant: p, adapter: adapterMap.get(p.adapterId) }))
    .filter(
      (
        item
      ): item is {
        participant: (typeof multipath.participantAdapters)[number];
        adapter: NetworkAdapter;
      } => Boolean(item.adapter)
    );

  const activeHealthy = eligible.filter(
    (item) =>
      item.participant.enabled &&
      item.adapter.status !== 'Down' &&
      item.participant.weight > 0 &&
      isPhysicalAdapter(item.adapter)
  );

  const totalWeight = activeHealthy.reduce((sum, item) => sum + item.participant.weight, 0);
  const totalSpeed = activeHealthy.reduce((sum, item) => sum + Math.max(1, item.adapter.linkSpeedMbps), 0);

  return eligible.map(({ participant, adapter }) => {
    const isActive =
      participant.enabled &&
      adapter.status !== 'Down' &&
      participant.weight > 0 &&
      isPhysicalAdapter(adapter);
    let sharePercent = 0;

    if (isActive) {
      if (multipath.distributionAlgorithm === 'RoundRobin') {
        sharePercent = Math.round((100 / activeHealthy.length) * 10) / 10;
      } else if (
        multipath.distributionAlgorithm === 'LowestLatency' ||
        multipath.distributionAlgorithm === 'LowestPacketLoss'
      ) {
        const bestMetric = Math.min(...activeHealthy.map((x) => x.adapter.metric));
        const winners = activeHealthy.filter((x) => x.adapter.metric === bestMetric);
        sharePercent =
          adapter.metric === bestMetric ? Math.round((100 / winners.length) * 10) / 10 : 0;
      } else if (multipath.distributionAlgorithm === 'AvailableCapacity') {
        sharePercent =
          totalSpeed > 0
            ? Math.round((Math.max(1, adapter.linkSpeedMbps) / totalSpeed) * 1000) / 10
            : 0;
      } else {
        sharePercent =
          totalWeight > 0 ? Math.round((participant.weight / totalWeight) * 1000) / 10 : 0;
      }
    }

    return {
      adapterId: adapter.id,
      adapterName: `${adapter.interfaceAlias} (${adapter.type})`,
      type: adapter.type,
      status: adapter.status,
      weight: participant.weight,
      sharePercent,
      linkSpeedMbps: adapter.linkSpeedMbps,
    };
  });
}

/**
 * LAYER A — Evaluates how a VPN client's outer transport connects to the VPN server.
 * Enforces explicit routing-loop prevention (never binds a VPN client onto its own virtual adapter).
 */
export function evaluateLayerAVpnTransport(
  rule: VpnTransportRule,
  profile: ConfigurationProfile
): LayerATransportDecision {
  const provider = profile.vpnProviders.find((p) => p.id === rule.vpnProviderId);
  const adapterMap = new Map(profile.adapters.map((a) => [a.id, a]));
  const vpnName = provider?.name ?? rule.vpnProviderId;

  const boundProcesses = provider
    ? Array.from(
        new Set([
          provider.clientExecutablePath,
          ...(rule.includeServiceAndHelperProcesses ? provider.helperExecutablePaths : []),
        ])
      ).filter(Boolean)
    : [];
  const boundServices =
    provider && rule.includeServiceAndHelperProcesses ? [...provider.serviceNames] : [];

  if (!rule.enabled) {
    return {
      ruleId: rule.id,
      vpnProviderId: rule.vpnProviderId,
      vpnName,
      state: 'Disabled',
      effectivePhysicalAdapterIds: [],
      effectivePhysicalAdapterNames: ['OS Default Physical Route'],
      sourceIpv4: null,
      boundProcesses,
      boundServices,
      loopPreventionActive: true,
      reason: 'Layer A transport rule disabled; VPN client uses Windows default routing table.',
      wfpLayers: [],
    };
  }

  const primaryAdapter = adapterMap.get(rule.primaryPhysicalAdapterId);

  // CRITICAL LOOP PREVENTION INVARIANT:
  // A VPN client's outer transport MUST NEVER be routed through its own VPN virtual adapter
  // (or any VPN virtual adapter).
  if (
    primaryAdapter &&
    (!isPhysicalAdapter(primaryAdapter) ||
      (provider?.virtualAdapterId && primaryAdapter.id === provider.virtualAdapterId))
  ) {
    return {
      ruleId: rule.id,
      vpnProviderId: rule.vpnProviderId,
      vpnName,
      state: 'LoopPrevented',
      effectivePhysicalAdapterIds: [],
      effectivePhysicalAdapterNames: ['Blocked — Tunnel Self-Loop Prevented'],
      sourceIpv4: null,
      boundProcesses,
      boundServices,
      loopPreventionActive: true,
      reason: `Routing loop prevented: ${vpnName} outer transport cannot bind to virtual/VPN adapter "${primaryAdapter.interfaceAlias}". Select a physical adapter (Ethernet, Wi-Fi, or USB Tethering).`,
      wfpLayers: ['FWPM_LAYER_ALE_AUTH_CONNECT_V4 (Loop Guard Block)'],
    };
  }

  // Mode 3 — Explicit Multipath Bonding
  if (rule.mode === 'MultipathBonding') {
    const relayConfigured = Boolean(
      profile.multipath.bondingEnabled &&
        profile.multipath.relayEndpoint.trim() &&
        profile.multipath.relayPort > 0
    );
    const healthyPhysical = profile.adapters.filter((a) => isPhysicalAdapter(a) && a.status !== 'Down');
    if (relayConfigured && healthyPhysical.length >= 2) {
      return {
        ruleId: rule.id,
        vpnProviderId: rule.vpnProviderId,
        vpnName,
        state: 'BondingArmed',
        effectivePhysicalAdapterIds: healthyPhysical.map((a) => a.id),
        effectivePhysicalAdapterNames: healthyPhysical.map((a) => a.interfaceAlias),
        sourceIpv4: healthyPhysical[0].ipv4Address,
        boundProcesses,
        boundServices,
        loopPreventionActive: true,
        reason: `Configured to traverse WinNet multipath relay (${profile.multipath.relayEndpoint}:${profile.multipath.relayPort}) across ${healthyPhysical.length} physical links. Requires deployed remote relay + Wintun adapter.`,
        wfpLayers: ['WinNet Multipath Wintun Tunnel', 'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4'],
      };
    }

    return {
      ruleId: rule.id,
      vpnProviderId: rule.vpnProviderId,
      vpnName,
      state: 'UnsupportedStandardClient',
      effectivePhysicalAdapterIds: primaryAdapter && primaryAdapter.status !== 'Down' ? [primaryAdapter.id] : [],
      effectivePhysicalAdapterNames:
        primaryAdapter && primaryAdapter.status !== 'Down'
          ? [`Fallback Single Link (${primaryAdapter.interfaceAlias})`]
          : ['Relay Unconfigured'],
      sourceIpv4: primaryAdapter && primaryAdapter.status !== 'Down' ? primaryAdapter.ipv4Address : null,
      boundProcesses,
      boundServices,
      loopPreventionActive: true,
      reason: `True multipath bonding requires an enabled remote aggregation relay and >=2 healthy physical links. Standard ${provider?.vendor ?? 'VPN'} servers do not natively bond single flows.`,
      wfpLayers: [],
    };
  }

  // Mode 2 — Multi-Interface Distribution
  if (rule.mode === 'MultiInterfaceDistribution') {
    if (!provider?.supportsMultiInterfaceTransport) {
      return {
        ruleId: rule.id,
        vpnProviderId: rule.vpnProviderId,
        vpnName,
        state: 'UnsupportedStandardClient',
        effectivePhysicalAdapterIds: primaryAdapter && primaryAdapter.status !== 'Down' ? [primaryAdapter.id] : [],
        effectivePhysicalAdapterNames:
          primaryAdapter && primaryAdapter.status !== 'Down'
            ? [`Single Link Only (${primaryAdapter.interfaceAlias})`]
            : ['Unavailable'],
        sourceIpv4: primaryAdapter && primaryAdapter.status !== 'Down' ? primaryAdapter.ipv4Address : null,
        boundProcesses,
        boundServices,
        loopPreventionActive: true,
        reason: `${vpnName} (${provider?.tunnelProtocol ?? 'Standard VPN'}) maintains a single outer tunnel socket and does not natively distribute outer transport across multiple NICs. Use Strict Physical, Failover, or Mode 3 Multipath Bonding with a relay.`,
        wfpLayers: [],
      };
    }

    const candidates = rule.distributionAdapterIds
      .map((id) => adapterMap.get(id))
      .filter((a): a is NetworkAdapter => Boolean(a && isPhysicalAdapter(a) && a.status !== 'Down'));

    if (candidates.length > 0) {
      return {
        ruleId: rule.id,
        vpnProviderId: rule.vpnProviderId,
        vpnName,
        state: 'MultiInterfaceDistributed',
        effectivePhysicalAdapterIds: candidates.map((a) => a.id),
        effectivePhysicalAdapterNames: candidates.map((a) => a.interfaceAlias),
        sourceIpv4: candidates[0].ipv4Address,
        boundProcesses,
        boundServices,
        loopPreventionActive: true,
        reason: `Distributing independent VPN transport flows across ${candidates.map((c) => c.interfaceAlias).join(' + ')}.`,
        wfpLayers: ['FWPM_LAYER_ALE_CONNECT_REDIRECT_V4', 'FWPM_LAYER_ALE_CONNECT_REDIRECT_V6'],
      };
    }
  }

  // Strict Physical Adapter Binding (Fail-Closed Transport Kill-Switch)
  if (rule.mode === 'StrictPhysical' || rule.strictFailClosed) {
    if (primaryAdapter && primaryAdapter.status !== 'Down') {
      return {
        ruleId: rule.id,
        vpnProviderId: rule.vpnProviderId,
        vpnName,
        state: 'BoundToPhysical',
        effectivePhysicalAdapterIds: [primaryAdapter.id],
        effectivePhysicalAdapterNames: [primaryAdapter.interfaceAlias],
        sourceIpv4: primaryAdapter.ipv4Address,
        boundProcesses,
        boundServices,
        loopPreventionActive: true,
        reason: `${vpnName} outer transport strictly bound to ${primaryAdapter.interfaceAlias} (${primaryAdapter.ipv4Address}). Non-matching physical adapters and self-tunnel routes are blocked.`,
        wfpLayers: [
          'FWPM_LAYER_ALE_BIND_REDIRECT_V4 (Physical Source IP)',
          'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4 (Outer Transport)',
          'FWPM_LAYER_ALE_AUTH_CONNECT_V4 (Block non-assigned NICs + self-tunnel)',
        ],
      };
    }

    return {
      ruleId: rule.id,
      vpnProviderId: rule.vpnProviderId,
      vpnName,
      state: 'TransportKillSwitchBlocked',
      effectivePhysicalAdapterIds: [],
      effectivePhysicalAdapterNames: ['Blocked — Transport Strict Fail-Closed'],
      sourceIpv4: null,
      boundProcesses,
      boundServices,
      loopPreventionActive: true,
      reason: `Assigned physical adapter "${primaryAdapter?.interfaceAlias ?? 'Unknown'}" is offline. Strict transport kill-switch blocks ${vpnName} from silently switching to another physical adapter.`,
      wfpLayers: [
        'FWPM_LAYER_ALE_AUTH_CONNECT_V4 (FWP_ACTION_BLOCK)',
        'FWPM_LAYER_ALE_AUTH_CONNECT_V6 (FWP_ACTION_BLOCK)',
      ],
    };
  }

  // Failover Chain (Physical adapters only)
  if (rule.mode === 'FailoverChain') {
    const chainIds = Array.from(
      new Set([rule.primaryPhysicalAdapterId, ...rule.failoverPhysicalAdapterIds])
    );
    const chosen =
      chainIds
        .map((id) => adapterMap.get(id))
        .find((a): a is NetworkAdapter => Boolean(a && isPhysicalAdapter(a) && a.status === 'Up')) ??
      chainIds
        .map((id) => adapterMap.get(id))
        .find((a): a is NetworkAdapter => Boolean(a && isPhysicalAdapter(a) && a.status === 'Degraded'));

    if (chosen) {
      const isPrimary = chosen.id === rule.primaryPhysicalAdapterId;
      return {
        ruleId: rule.id,
        vpnProviderId: rule.vpnProviderId,
        vpnName,
        state: isPrimary ? 'BoundToPhysical' : 'FailoverPhysicalActive',
        effectivePhysicalAdapterIds: [chosen.id],
        effectivePhysicalAdapterNames: [chosen.interfaceAlias],
        sourceIpv4: chosen.ipv4Address,
        boundProcesses,
        boundServices,
        loopPreventionActive: true,
        reason: isPrimary
          ? `${vpnName} outer transport running on primary physical adapter ${chosen.interfaceAlias}.`
          : `Primary physical link offline; ${vpnName} outer transport failed over to ${chosen.interfaceAlias}.`,
        wfpLayers: [
          'FWPM_LAYER_ALE_BIND_REDIRECT_V4',
          'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4',
        ],
      };
    }

    return {
      ruleId: rule.id,
      vpnProviderId: rule.vpnProviderId,
      vpnName,
      state: 'TransportKillSwitchBlocked',
      effectivePhysicalAdapterIds: [],
      effectivePhysicalAdapterNames: ['All Physical Transport Links Offline'],
      sourceIpv4: null,
      boundProcesses,
      boundServices,
      loopPreventionActive: true,
      reason: `Every physical adapter in ${vpnName}'s failover chain is offline.`,
      wfpLayers: ['FWPM_LAYER_ALE_AUTH_CONNECT_V4 (FWP_ACTION_BLOCK)'],
    };
  }

  // Preferred Physical Adapter
  if (primaryAdapter && primaryAdapter.status !== 'Down') {
    return {
      ruleId: rule.id,
      vpnProviderId: rule.vpnProviderId,
      vpnName,
      state: 'BoundToPhysical',
      effectivePhysicalAdapterIds: [primaryAdapter.id],
      effectivePhysicalAdapterNames: [primaryAdapter.interfaceAlias],
      sourceIpv4: primaryAdapter.ipv4Address,
      boundProcesses,
      boundServices,
      loopPreventionActive: true,
      reason: `${vpnName} outer transport bound to preferred physical adapter ${primaryAdapter.interfaceAlias}.`,
      wfpLayers: ['FWPM_LAYER_ALE_BIND_REDIRECT_V4', 'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4'],
    };
  }

  const fallbackPhysical = [...profile.adapters]
    .filter((a) => isPhysicalAdapter(a) && a.status !== 'Down')
    .sort((a, b) => a.metric - b.metric)[0];

  return {
    ruleId: rule.id,
    vpnProviderId: rule.vpnProviderId,
    vpnName,
    state: fallbackPhysical ? 'FailoverPhysicalActive' : 'TransportKillSwitchBlocked',
    effectivePhysicalAdapterIds: fallbackPhysical ? [fallbackPhysical.id] : [],
    effectivePhysicalAdapterNames: fallbackPhysical
      ? [`OS Physical Fallback (${fallbackPhysical.interfaceAlias})`]
      : ['No Healthy Physical Adapter'],
    sourceIpv4: fallbackPhysical?.ipv4Address ?? null,
    boundProcesses,
    boundServices,
    loopPreventionActive: true,
    reason: fallbackPhysical
      ? `Preferred physical adapter offline; outer transport fell back to ${fallbackPhysical.interfaceAlias}.`
      : 'No healthy physical adapter available for VPN transport.',
    wfpLayers: fallbackPhysical ? ['FWPM_LAYER_ALE_CONNECT_REDIRECT_V4'] : [],
  };
}

function resolveDnsForRule(
  rule: AppRouteRule,
  effectiveAdapter: NetworkAdapter | undefined,
  profile: ConfigurationProfile,
  usesVpn: boolean
): { effectiveDns: string; dnsLeakWarning: boolean } {
  if (rule.dnsBehavior === 'Custom' && rule.customDnsServer.trim()) {
    return {
      effectiveDns: `${rule.customDnsServer.trim()} (Per-App Override)`,
      dnsLeakWarning: false,
    };
  }
  if (rule.dnsBehavior === 'AdapterDNS' && effectiveAdapter) {
    const dnsList =
      effectiveAdapter.dnsServers.length > 0
        ? effectiveAdapter.dnsServers.join(', ')
        : profile.dns.ipv4Primary || 'Adapter DHCP DNS';
    return {
      effectiveDns: `${dnsList} (${effectiveAdapter.interfaceAlias})`,
      dnsLeakWarning: false,
    };
  }
  const systemDns = profile.dns.ipv4Primary || 'Windows System Default';
  const leakRisk =
    usesVpn ||
    rule.vpnPolicy === 'VpnRequired' ||
    rule.routingMode === 'Strict' ||
    effectiveAdapter?.type === 'VPN';
  return {
    effectiveDns: `${systemDns} (System Default)`,
    dnsLeakWarning: leakRisk,
  };
}

function isVpnUsableForLayerB(
  provider: VpnProviderProfile | undefined,
  profile: ConfigurationProfile
): { usable: boolean; virtualAdapter?: NetworkAdapter; blockReason?: string } {
  if (!provider) {
    return { usable: false, blockReason: 'No VPN provider selected.' };
  }
  if (provider.connectionState !== 'Connected') {
    return {
      usable: false,
      blockReason: `${provider.name} is ${provider.connectionState}.`,
    };
  }
  const virtualAdapter = profile.adapters.find((a) => a.id === provider.virtualAdapterId);
  if (!virtualAdapter || virtualAdapter.status === 'Down') {
    return {
      usable: false,
      blockReason: `${provider.name} virtual adapter is offline or unmapped.`,
    };
  }

  // Check Layer A transport dependency: if Layer A transport is blocked by strict kill-switch or loop guard,
  // the VPN tunnel cannot carry traffic!
  const transportRule = profile.vpnTransportRules.find(
    (tr) => tr.vpnProviderId === provider.id && tr.enabled
  );
  if (transportRule) {
    const layerA = evaluateLayerAVpnTransport(transportRule, profile);
    if (
      layerA.state === 'TransportKillSwitchBlocked' ||
      layerA.state === 'LoopPrevented'
    ) {
      return {
        usable: false,
        virtualAdapter,
        blockReason: `${provider.name} Layer A transport unavailable (${layerA.reason})`,
      };
    }
  }

  return { usable: true, virtualAdapter };
}

/**
 * LAYER B — Deterministic VPN-Aware Per-Application Route Resolver.
 * Handles:
 *  - Routing-loop exclusion if executable is a VPN client/helper process
 *  - VpnRequired (fail-closed kill-switch + IPv6 leak blocking)
 *  - VpnPreferred (VPN when usable, configurable physical/OS/block fallback)
 *  - VpnBypass (explicitly skips VPN tunnel onto chosen physical NIC)
 *  - PhysicalAdapterOnly (pins directly to chosen physical NIC with optional strict kill-switch)
 *  - MultiConnection Distribution (Tier 1 multi-socket across physical links)
 *  - Automatic (Windows OS default)
 */
export function resolveEffectiveAppRoute(
  rule: AppRouteRule,
  profile: ConfigurationProfile,
  backend: RoutingBackendType
): EffectiveRouteDecision {
  const adapterMap = new Map(profile.adapters.map((a) => [a.id, a]));
  const backendCapabilityNote =
    backend === 'WfpKernelCallout'
      ? 'WFP ALE Bind/Connect Redirect (TCP/UDP, IPv4/IPv6 + Kill-Switch + Loop Guard)'
      : 'User-Mode Local Socket-Bind Proxy (TCP/HTTP/SOCKS5 only; no kernel UDP kill-switch)';

  if (!rule.enabled) {
    return {
      ruleId: rule.id,
      appName: rule.appName,
      executablePath: rule.executablePath,
      enforcementState: 'Disabled',
      effectiveAdapterIds: [],
      effectiveAdapterNames: ['OS Default Route'],
      sourceIpv4: null,
      effectiveDns: profile.dns.ipv4Primary || 'Windows System Default',
      dnsLeakWarning: false,
      ipv6LeakWarning: false,
      usesVpnTunnel: false,
      reason: 'Rule disabled; Windows default routing table applies.',
      wfpLayers: [],
      backendCapabilityNote,
    };
  }

  // CRITICAL LOOP-PREVENTION GUARD:
  // Never allow Layer B to route a VPN client's own executable inside a VPN tunnel.
  const matchedVpnClient = isVpnClientExecutable(rule.executablePath, profile.vpnProviders);
  if (matchedVpnClient && (rule.vpnPolicy === 'VpnRequired' || rule.vpnPolicy === 'VpnPreferred')) {
    return {
      ruleId: rule.id,
      appName: rule.appName,
      executablePath: rule.executablePath,
      enforcementState: 'LoopPreventedExcluded',
      effectiveAdapterIds: [],
      effectiveAdapterNames: [`Excluded from Tunnel (Governed by Layer A: ${matchedVpnClient.name})`],
      sourceIpv4: null,
      effectiveDns: 'Layer A Physical Transport DNS',
      dnsLeakWarning: false,
      ipv6LeakWarning: false,
      usesVpnTunnel: false,
      vpnProviderName: matchedVpnClient.name,
      reason: `Routing-loop safeguard: ${rule.appName} is a ${matchedVpnClient.name} transport executable and cannot be routed into its own VPN tunnel. Configure its physical uplink in Layer A (VPN Transport Routing).`,
      wfpLayers: ['LoopPrevention Exclusion (Layer A Priority)'],
      backendCapabilityNote,
    };
  }

  const ipv6LeakWarningForVpn = (adapter: NetworkAdapter | undefined) =>
    Boolean(
      adapter &&
        adapter.ipv6Mode === 'Disabled' &&
        rule.ipv6Policy !== 'BlockIpv6ToPreventLeak'
    );

  // 1. LAYER B: VPN REQUIRED (FAIL-CLOSED KILL-SWITCH)
  if (rule.vpnPolicy === 'VpnRequired') {
    const provider =
      profile.vpnProviders.find((p) => p.id === rule.targetVpnProviderId) ??
      profile.vpnProviders.find((p) => p.virtualAdapterId === rule.assignedAdapterId) ??
      profile.vpnProviders[0];
    const check = isVpnUsableForLayerB(provider, profile);

    if (check.usable && check.virtualAdapter) {
      const dnsInfo = resolveDnsForRule(rule, check.virtualAdapter, profile, true);
      const layers = [
        'FWPM_LAYER_ALE_BIND_REDIRECT_V4 (VPN Virtual IP)',
        'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4 (Tunnel Route)',
        'FWPM_LAYER_ALE_AUTH_CONNECT_V4 (Block non-VPN NICs)',
      ];
      if (rule.ipv6Policy === 'BlockIpv6ToPreventLeak') {
        layers.push('FWPM_LAYER_ALE_AUTH_CONNECT_V6 (FWP_ACTION_BLOCK — IPv6 Leak Guard)');
      }
      return {
        ruleId: rule.id,
        appName: rule.appName,
        executablePath: rule.executablePath,
        enforcementState: 'VpnTunnelBound',
        effectiveAdapterIds: [check.virtualAdapter.id],
        effectiveAdapterNames: [`${provider.name} (${check.virtualAdapter.interfaceAlias})`],
        sourceIpv4: check.virtualAdapter.ipv4Address,
        effectiveDns: dnsInfo.effectiveDns,
        dnsLeakWarning: dnsInfo.dnsLeakWarning,
        ipv6LeakWarning: ipv6LeakWarningForVpn(check.virtualAdapter),
        usesVpnTunnel: true,
        vpnProviderName: provider.name,
        reason: `Locked exclusively inside ${provider.name} tunnel (${check.virtualAdapter.ipv4Address}). Direct physical fallback is blocked.`,
        wfpLayers: layers,
        backendCapabilityNote,
      };
    }

    return {
      ruleId: rule.id,
      appName: rule.appName,
      executablePath: rule.executablePath,
      enforcementState: 'KillSwitchBlocked',
      effectiveAdapterIds: [],
      effectiveAdapterNames: [`Blocked — ${provider?.name ?? 'VPN'} Kill-Switch Active`],
      sourceIpv4: null,
      effectiveDns: 'Blocked (VPN DNS Leak Prevention)',
      dnsLeakWarning: false,
      ipv6LeakWarning: false,
      usesVpnTunnel: false,
      vpnProviderName: provider?.name,
      reason: `VPN Required fail-closed kill-switch engaged: ${check.blockReason} Traffic will NOT leak onto ordinary physical adapters.`,
      wfpLayers: [
        'FWPM_LAYER_ALE_AUTH_CONNECT_V4 (FWP_ACTION_BLOCK)',
        'FWPM_LAYER_ALE_AUTH_CONNECT_V6 (FWP_ACTION_BLOCK)',
      ],
      backendCapabilityNote,
    };
  }

  // 2. LAYER B: VPN PREFERRED (CONFIGURABLE FALLBACK)
  if (rule.vpnPolicy === 'VpnPreferred') {
    const provider =
      profile.vpnProviders.find((p) => p.id === rule.targetVpnProviderId) ??
      profile.vpnProviders[0];
    const check = isVpnUsableForLayerB(provider, profile);

    if (check.usable && check.virtualAdapter) {
      const dnsInfo = resolveDnsForRule(rule, check.virtualAdapter, profile, true);
      return {
        ruleId: rule.id,
        appName: rule.appName,
        executablePath: rule.executablePath,
        enforcementState: 'VpnTunnelBound',
        effectiveAdapterIds: [check.virtualAdapter.id],
        effectiveAdapterNames: [`${provider.name} (${check.virtualAdapter.interfaceAlias})`],
        sourceIpv4: check.virtualAdapter.ipv4Address,
        effectiveDns: dnsInfo.effectiveDns,
        dnsLeakWarning: dnsInfo.dnsLeakWarning,
        ipv6LeakWarning: ipv6LeakWarningForVpn(check.virtualAdapter),
        usesVpnTunnel: true,
        vpnProviderName: provider.name,
        reason: `Routed through preferred VPN ${provider.name}. Fallback policy: ${rule.vpnFallbackBehavior}.`,
        wfpLayers: [
          'FWPM_LAYER_ALE_BIND_REDIRECT_V4',
          'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4',
        ],
        backendCapabilityNote,
      };
    }

    if (rule.vpnFallbackBehavior === 'BlockFailClosed') {
      return {
        ruleId: rule.id,
        appName: rule.appName,
        executablePath: rule.executablePath,
        enforcementState: 'KillSwitchBlocked',
        effectiveAdapterIds: [],
        effectiveAdapterNames: ['Blocked (Configured VPN Fallback: Block)'],
        sourceIpv4: null,
        effectiveDns: 'Blocked',
        dnsLeakWarning: false,
        ipv6LeakWarning: false,
        usesVpnTunnel: false,
        vpnProviderName: provider?.name,
        reason: `${provider?.name ?? 'VPN'} unavailable (${check.blockReason}); fallback configured to fail closed.`,
        wfpLayers: [
          'FWPM_LAYER_ALE_AUTH_CONNECT_V4 (FWP_ACTION_BLOCK)',
          'FWPM_LAYER_ALE_AUTH_CONNECT_V6 (FWP_ACTION_BLOCK)',
        ],
        backendCapabilityNote,
      };
    }

    if (rule.vpnFallbackBehavior === 'FallbackPhysical') {
      const fallbackPhysical =
        adapterMap.get(rule.physicalAdapterId ?? '') ??
        profile.adapters.find((a) => isPhysicalAdapter(a) && a.status !== 'Down');
      if (fallbackPhysical && isPhysicalAdapter(fallbackPhysical) && fallbackPhysical.status !== 'Down') {
        const dnsInfo = resolveDnsForRule(rule, fallbackPhysical, profile, false);
        return {
          ruleId: rule.id,
          appName: rule.appName,
          executablePath: rule.executablePath,
          enforcementState: 'FailoverActive',
          effectiveAdapterIds: [fallbackPhysical.id],
          effectiveAdapterNames: [`Fallback Physical (${fallbackPhysical.interfaceAlias})`],
          sourceIpv4: fallbackPhysical.ipv4Address,
          effectiveDns: dnsInfo.effectiveDns,
          dnsLeakWarning: dnsInfo.dnsLeakWarning,
          ipv6LeakWarning: false,
          usesVpnTunnel: false,
          reason: `${provider?.name ?? 'VPN'} unavailable; fell back to physical adapter ${fallbackPhysical.interfaceAlias}.`,
          wfpLayers: [
            'FWPM_LAYER_ALE_BIND_REDIRECT_V4',
            'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4',
          ],
          backendCapabilityNote,
        };
      }
    }

    const osFallback = [...profile.adapters]
      .filter((a) => isPhysicalAdapter(a) && a.status !== 'Down')
      .sort((a, b) => a.metric - b.metric)[0];
    const dnsInfo = resolveDnsForRule(rule, osFallback, profile, false);
    return {
      ruleId: rule.id,
      appName: rule.appName,
      executablePath: rule.executablePath,
      enforcementState: 'DefaultOS',
      effectiveAdapterIds: osFallback ? [osFallback.id] : [],
      effectiveAdapterNames: osFallback
        ? [`OS Default (${osFallback.interfaceAlias})`]
        : ['No Active Adapter'],
      sourceIpv4: osFallback?.ipv4Address ?? null,
      effectiveDns: dnsInfo.effectiveDns,
      dnsLeakWarning: false,
      ipv6LeakWarning: false,
      usesVpnTunnel: false,
      reason: `${provider?.name ?? 'VPN'} unavailable; fell back to Windows OS default route.`,
      wfpLayers: [],
      backendCapabilityNote,
    };
  }

  // 3. MULTI-CONNECTION DISTRIBUTION (Physical Links)
  if (rule.routingMode === 'MultiConnection' && profile.multipath.connectionDistributionEnabled) {
    const shares = computeMultipathShares(profile.adapters, profile.multipath).filter(
      (s) => s.sharePercent > 0
    );
    if (shares.length > 0) {
      const primaryEffective = adapterMap.get(shares[0].adapterId);
      const dnsInfo = resolveDnsForRule(rule, primaryEffective, profile, false);
      return {
        ruleId: rule.id,
        appName: rule.appName,
        executablePath: rule.executablePath,
        enforcementState: 'Distributed',
        effectiveAdapterIds: shares.map((s) => s.adapterId),
        effectiveAdapterNames: shares.map((s) => `${s.adapterName} ${s.sharePercent}%`),
        sourceIpv4: primaryEffective?.ipv4Address || null,
        effectiveDns: dnsInfo.effectiveDns,
        dnsLeakWarning: dnsInfo.dnsLeakWarning,
        ipv6LeakWarning: false,
        usesVpnTunnel: false,
        reason: `Bypasses VPN and distributes independent sockets across ${shares.length} physical adapters (${profile.multipath.distributionAlgorithm}).`,
        wfpLayers: [
          'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4 (Multi-Socket Distributor)',
          'FWPM_LAYER_ALE_CONNECT_REDIRECT_V6',
        ],
        backendCapabilityNote,
      };
    }
  }

  // 4. LAYER B: PHYSICAL ADAPTER ONLY / VPN BYPASS
  if (rule.vpnPolicy === 'PhysicalAdapterOnly' || rule.vpnPolicy === 'VpnBypass') {
    const targetPhysicalId = rule.physicalAdapterId || rule.assignedAdapterId;
    const targetAdapter = adapterMap.get(targetPhysicalId);
    const isStrict =
      rule.vpnPolicy === 'PhysicalAdapterOnly' &&
      (rule.strictPhysicalBinding || rule.killSwitchEnabled || rule.routingMode === 'Strict');

    if (targetAdapter && isPhysicalAdapter(targetAdapter) && targetAdapter.status !== 'Down') {
      const dnsInfo = resolveDnsForRule(rule, targetAdapter, profile, false);
      const layers = [
        'FWPM_LAYER_ALE_BIND_REDIRECT_V4 (Physical Bypass Source IP)',
        'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4 (Exclude VPN Virtual NIC)',
      ];
      if (isStrict) {
        layers.push(
          `FWPM_LAYER_ALE_AUTH_CONNECT_V4 (Block any NIC other than ${targetAdapter.interfaceAlias})`
        );
      }
      return {
        ruleId: rule.id,
        appName: rule.appName,
        executablePath: rule.executablePath,
        enforcementState: 'VpnBypassedPhysical',
        effectiveAdapterIds: [targetAdapter.id],
        effectiveAdapterNames: [`${targetAdapter.interfaceAlias} (VPN Bypass)`],
        sourceIpv4: targetAdapter.ipv4Address,
        effectiveDns: dnsInfo.effectiveDns,
        dnsLeakWarning: dnsInfo.dnsLeakWarning,
        ipv6LeakWarning: false,
        usesVpnTunnel: false,
        reason: isStrict
          ? `VPN bypassed; strictly pinned to physical ${targetAdapter.interfaceAlias} (${targetAdapter.ipv4Address}). Will block if ${targetAdapter.interfaceAlias} disconnects.`
          : `VPN bypassed; routed directly via physical ${targetAdapter.interfaceAlias} (${targetAdapter.ipv4Address}).`,
        wfpLayers: layers,
        backendCapabilityNote,
      };
    }

    // Target physical adapter is Down!
    if (isStrict) {
      return {
        ruleId: rule.id,
        appName: rule.appName,
        executablePath: rule.executablePath,
        enforcementState: 'KillSwitchBlocked',
        effectiveAdapterIds: [],
        effectiveAdapterNames: [
          `Blocked — Strict ${targetAdapter?.interfaceAlias ?? 'Physical'} Kill-Switch`,
        ],
        sourceIpv4: null,
        effectiveDns: 'Blocked (Strict Physical Binding)',
        dnsLeakWarning: false,
        ipv6LeakWarning: false,
        usesVpnTunnel: false,
        reason: `Physical adapter "${targetAdapter?.interfaceAlias ?? 'Unknown'}" is offline. Strict physical-only kill-switch blocks traffic instead of failing over to Ethernet or VPN.`,
        wfpLayers: [
          'FWPM_LAYER_ALE_AUTH_CONNECT_V4 (FWP_ACTION_BLOCK)',
          'FWPM_LAYER_ALE_AUTH_CONNECT_V6 (FWP_ACTION_BLOCK)',
        ],
        backendCapabilityNote,
      };
    }

    // Non-strict VPN Bypass: check failover chain (physical only) or best physical adapter
    const physicalFallback =
      rule.failoverChainIds
        .map((id) => adapterMap.get(id))
        .find((a): a is NetworkAdapter => Boolean(a && isPhysicalAdapter(a) && a.status !== 'Down')) ??
      [...profile.adapters]
        .filter((a) => isPhysicalAdapter(a) && a.status !== 'Down')
        .sort((a, b) => a.metric - b.metric)[0];

    if (physicalFallback) {
      const dnsInfo = resolveDnsForRule(rule, physicalFallback, profile, false);
      return {
        ruleId: rule.id,
        appName: rule.appName,
        executablePath: rule.executablePath,
        enforcementState: 'FailoverActive',
        effectiveAdapterIds: [physicalFallback.id],
        effectiveAdapterNames: [`${physicalFallback.interfaceAlias} (Physical Bypass Failover)`],
        sourceIpv4: physicalFallback.ipv4Address,
        effectiveDns: dnsInfo.effectiveDns,
        dnsLeakWarning: false,
        ipv6LeakWarning: false,
        usesVpnTunnel: false,
        reason: `Primary physical adapter offline; VPN bypass failed over to physical ${physicalFallback.interfaceAlias}.`,
        wfpLayers: ['FWPM_LAYER_ALE_BIND_REDIRECT_V4', 'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4'],
        backendCapabilityNote,
      };
    }

    return {
      ruleId: rule.id,
      appName: rule.appName,
      executablePath: rule.executablePath,
      enforcementState: 'KillSwitchBlocked',
      effectiveAdapterIds: [],
      effectiveAdapterNames: ['No Physical Adapter Online (VPN Bypass)'],
      sourceIpv4: null,
      effectiveDns: 'Unavailable',
      dnsLeakWarning: false,
      ipv6LeakWarning: false,
      usesVpnTunnel: false,
      reason: 'All physical adapters are offline; VPN Bypass prevents routing through VPN tunnel.',
      wfpLayers: ['FWPM_LAYER_ALE_AUTH_CONNECT_V4 (FWP_ACTION_BLOCK)'],
      backendCapabilityNote,
    };
  }

  // 5. LEGACY / AUTOMATIC ROUTING (Failover / Preferred / Strict / Automatic)
  const assigned = adapterMap.get(rule.assignedAdapterId);

  if (rule.vpnPolicy === 'Automatic') {
    const defaultAdapter = [...profile.adapters]
      .filter((a) => a.status !== 'Down')
      .sort((a, b) => a.metric - b.metric)[0];
    return {
      ruleId: rule.id,
      appName: rule.appName,
      executablePath: rule.executablePath,
      enforcementState: 'DefaultOS',
      effectiveAdapterIds: defaultAdapter ? [defaultAdapter.id] : [],
      effectiveAdapterNames: defaultAdapter
        ? [`Windows Automatic (${defaultAdapter.interfaceAlias})`]
        : ['No Active Adapter'],
      sourceIpv4: defaultAdapter?.ipv4Address ?? null,
      effectiveDns: profile.dns.ipv4Primary || 'Windows System Default',
      dnsLeakWarning: false,
      ipv6LeakWarning: false,
      usesVpnTunnel: Boolean(defaultAdapter?.isVpnVirtualAdapter),
      reason: 'Automatic policy: follows Windows system default routing metric.',
      wfpLayers: [],
      backendCapabilityNote,
    };
  }

  // Fallback for any custom routingMode
  if (assigned && assigned.status !== 'Down') {
    const dnsInfo = resolveDnsForRule(rule, assigned, profile, Boolean(assigned.isVpnVirtualAdapter));
    return {
      ruleId: rule.id,
      appName: rule.appName,
      executablePath: rule.executablePath,
      enforcementState: 'Bound',
      effectiveAdapterIds: [assigned.id],
      effectiveAdapterNames: [assigned.interfaceAlias],
      sourceIpv4: assigned.ipv4Address,
      effectiveDns: dnsInfo.effectiveDns,
      dnsLeakWarning: dnsInfo.dnsLeakWarning,
      ipv6LeakWarning: false,
      usesVpnTunnel: Boolean(assigned.isVpnVirtualAdapter),
      reason: `Bound to ${assigned.interfaceAlias}.`,
      wfpLayers: ['FWPM_LAYER_ALE_BIND_REDIRECT_V4', 'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4'],
      backendCapabilityNote,
    };
  }

  return {
    ruleId: rule.id,
    appName: rule.appName,
    executablePath: rule.executablePath,
    enforcementState: 'DefaultOS',
    effectiveAdapterIds: [],
    effectiveAdapterNames: ['OS Default Route'],
    sourceIpv4: null,
    effectiveDns: profile.dns.ipv4Primary || 'Windows System Default',
    dnsLeakWarning: false,
    ipv6LeakWarning: false,
    usesVpnTunnel: false,
    reason: 'Fallback to Windows default routing.',
    wfpLayers: [],
    backendCapabilityNote,
  };
}

/**
 * Compiles BOTH Layer A (VPN Outer Transport + Loop Prevention) and Layer B (Per-App VPN/Bypass)
 * into explicit WFP filter payloads for WinNet.Service.
 */
export function compileWfpPolicySnapshot(
  profile: ConfigurationProfile,
  backend: RoutingBackendType
): WfpFilterSpec[] {
  const specs: WfpFilterSpec[] = [];

  // --- LAYER A: VPN Outer Transport Filters (Highest Weight = 120 to enforce Loop Prevention) ---
  for (const transportRule of profile.vpnTransportRules) {
    if (!transportRule.enabled) continue;
    const provider = profile.vpnProviders.find((p) => p.id === transportRule.vpnProviderId);
    const decision = evaluateLayerAVpnTransport(transportRule, profile);
    const virtualNic = profile.adapters.find((a) => a.id === provider?.virtualAdapterId);

    for (const procPath of decision.boundProcesses) {
      // Explicit tunnel self-loop guard: never let VPN client traffic enter its own virtual NIC
      if (virtualNic && virtualNic.ipv4Address) {
        specs.push({
          filterKey: `winnet.loopguard.${transportRule.id}.${procPath.split('\\').pop()}`,
          layerScope: 'LoopPrevention',
          appPath: procPath,
          layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V4',
          action: 'BLOCK',
          targetSourceIp: virtualNic.ipv4Address,
          weight: 130,
          description: `Loop Guard: Prevent ${decision.vpnName} process from routing back into ${virtualNic.interfaceAlias}`,
        });
      }

      if (
        decision.state === 'TransportKillSwitchBlocked' ||
        decision.state === 'LoopPrevented'
      ) {
        specs.push({
          filterKey: `winnet.layerA.block.v4.${transportRule.id}.${procPath.split('\\').pop()}`,
          layerScope: 'LayerA-VpnTransport',
          appPath: procPath,
          layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V4',
          action: 'BLOCK',
          weight: 125,
          description: `Layer A Transport Strict Fail-Closed block for ${decision.vpnName}`,
        });
        specs.push({
          filterKey: `winnet.layerA.block.v6.${transportRule.id}.${procPath.split('\\').pop()}`,
          layerScope: 'LayerA-VpnTransport',
          appPath: procPath,
          layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V6',
          action: 'BLOCK',
          weight: 125,
          description: `Layer A IPv6 Transport Strict Fail-Closed block for ${decision.vpnName}`,
        });
      } else if (decision.sourceIpv4) {
        specs.push({
          filterKey: `winnet.layerA.bind.v4.${transportRule.id}.${procPath.split('\\').pop()}`,
          layerScope: 'LayerA-VpnTransport',
          appPath: procPath,
          layer: 'FWPM_LAYER_ALE_BIND_REDIRECT_V4',
          action: 'REDIRECT',
          targetSourceIp: decision.sourceIpv4,
          weight: 120,
          description: `Layer A: Bind ${decision.vpnName} outer transport to ${decision.effectivePhysicalAdapterNames[0]} (${decision.sourceIpv4})`,
        });
        if (transportRule.mode === 'StrictPhysical' || transportRule.strictFailClosed) {
          specs.push({
            filterKey: `winnet.layerA.strictguard.${transportRule.id}.${procPath.split('\\').pop()}`,
            layerScope: 'LayerA-VpnTransport',
            appPath: procPath,
            layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V4',
            action: 'BLOCK',
            targetSourceIp: `!${decision.sourceIpv4}`,
            weight: 122,
            description: `Layer A Strict Guard: Block ${decision.vpnName} outer transport on any NIC other than ${decision.sourceIpv4}`,
          });
        }
      }
    }
  }

  // --- LAYER B: Application VPN / Bypass / Physical Filters ---
  for (const rule of profile.appRoutes) {
    if (!rule.enabled) continue;
    const decision = resolveEffectiveAppRoute(rule, profile, backend);

    if (decision.enforcementState === 'LoopPreventedExcluded') {
      continue;
    }

    if (decision.enforcementState === 'KillSwitchBlocked') {
      specs.push({
        filterKey: `winnet.killswitch.v4.${rule.id}`,
        layerScope: 'LayerB-AppPolicy',
        appPath: rule.executablePath,
        layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V4',
        action: 'BLOCK',
        weight: 100,
        description: `Fail-closed kill-switch block for ${rule.appName}`,
      });
      specs.push({
        filterKey: `winnet.killswitch.v6.${rule.id}`,
        layerScope: 'LayerB-AppPolicy',
        appPath: rule.executablePath,
        layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V6',
        action: 'BLOCK',
        weight: 100,
        description: `IPv6 fail-closed kill-switch block for ${rule.appName}`,
      });
      continue;
    }

    if (decision.sourceIpv4) {
      specs.push({
        filterKey: `winnet.bind.v4.${rule.id}`,
        layerScope: 'LayerB-AppPolicy',
        appPath: rule.executablePath,
        layer: 'FWPM_LAYER_ALE_BIND_REDIRECT_V4',
        action: 'REDIRECT',
        targetSourceIp: decision.sourceIpv4,
        weight: 80,
        description: `Bind ${rule.appName} local socket source IP to ${decision.sourceIpv4}`,
      });
      specs.push({
        filterKey: `winnet.connect.v4.${rule.id}`,
        layerScope: 'LayerB-AppPolicy',
        appPath: rule.executablePath,
        layer: 'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4',
        action: 'REDIRECT',
        targetSourceIp: decision.sourceIpv4,
        weight: 80,
        description: `Steer ${rule.appName} via ${decision.effectiveAdapterNames[0]}`,
      });

      if (
        rule.vpnPolicy === 'VpnRequired' ||
        (rule.vpnPolicy === 'PhysicalAdapterOnly' && rule.strictPhysicalBinding) ||
        rule.killSwitchEnabled
      ) {
        specs.push({
          filterKey: `winnet.strictguard.v4.${rule.id}`,
          layerScope: 'LayerB-AppPolicy',
          appPath: rule.executablePath,
          layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V4',
          action: 'BLOCK',
          targetSourceIp: `!${decision.sourceIpv4}`,
          weight: 90,
          description: `Block ${rule.appName} on any source address other than ${decision.sourceIpv4}`,
        });
      }

      if (rule.ipv6Policy === 'BlockIpv6ToPreventLeak') {
        specs.push({
          filterKey: `winnet.ipv6leakguard.${rule.id}`,
          layerScope: 'LayerB-AppPolicy',
          appPath: rule.executablePath,
          layer: 'FWPM_LAYER_ALE_AUTH_CONNECT_V6',
          action: 'BLOCK',
          weight: 92,
          description: `Block direct IPv6 egress for ${rule.appName} to prevent IPv6 VPN leak`,
        });
      }
    }

    if (rule.dnsBehavior !== 'SystemDefault') {
      const adapter = profile.adapters.find((a) => a.id === decision.effectiveAdapterIds[0]);
      const targetDns =
        rule.dnsBehavior === 'Custom'
          ? rule.customDnsServer.trim()
          : adapter?.dnsServers[0] || profile.dns.ipv4Primary;

      if (targetDns && isValidIpv4(targetDns)) {
        specs.push({
          filterKey: `winnet.dns.v4.${rule.id}`,
          layerScope: 'LayerB-AppPolicy',
          appPath: rule.executablePath,
          layer: 'FWPM_LAYER_ALE_CONNECT_REDIRECT_V4 (UDP/TCP 53)',
          action: 'REDIRECT',
          targetDnsIp: targetDns,
          weight: 85,
          description: `Redirect ${rule.appName} DNS queries to ${targetDns}`,
        });
      }
    }
  }

  return specs;
}

/**
 * Validates PID + ProcessStartTimeUtc identity before applying live policy changes
 * (protects against PID reuse race conditions).
 */
export function verifyProcessIdentityMatch(
  target: RunningProcessEntry,
  expectedPid: number,
  expectedStartTimeUtc: string,
  expectedExePath: string
): boolean {
  return (
    target.pid === expectedPid &&
    target.processStartTimeUtc === expectedStartTimeUtc &&
    target.executablePath.trim().toLowerCase() === expectedExePath.trim().toLowerCase()
  );
}
