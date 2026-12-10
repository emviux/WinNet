import {
  Activity,
  ArrowUpRight,
  Cpu,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import type {
  ConfigurationProfile,
  LiveLatencySample,
  NativeServiceStatus,
  RoutingBackendType,
  WorkspaceSection,
} from '../types/winnet';
import { computeLatencyStats, type BrowserNetworkSnapshot } from '../engine/diagnostics';
import {
  compileWfpPolicySnapshot,
  computeMultipathShares,
  evaluateLayerAVpnTransport,
  resolveEffectiveAppRoute,
} from '../engine/routingEngine';

interface OverviewViewProps {
  profile: ConfigurationProfile;
  backend: RoutingBackendType;
  browserNet: BrowserNetworkSnapshot;
  serviceStatus: NativeServiceStatus;
  latencySamples: LiveLatencySample[];
  isProbing: boolean;
  onToggleProbe: () => void;
  onSingleProbe: () => void;
  onProbeNativeService: () => void;
  onNavigate: (section: WorkspaceSection) => void;
  onOpenExport: () => void;
}

function LatencySparkline({ samples }: { samples: LiveLatencySample[] }) {
  const valid = samples.filter((s): s is LiveLatencySample & { rttMs: number } => s.rttMs !== null);
  if (valid.length < 2) {
    return (
      <div className="flex h-28 items-center justify-center border border-[#232E40] bg-[#0B0F17] text-xs text-[#94A3B8]">
        Run a live probe to plot measured HTTP round-trip latency.
      </div>
    );
  }

  const width = 560;
  const height = 112;
  const padX = 12;
  const padY = 14;
  const values = valid.map((v) => v.rttMs);
  const maxVal = Math.max(...values, 10);
  const minVal = Math.min(...values, 0);
  const range = Math.max(maxVal - minVal, 1);

  const points = valid
    .map((sample, idx) => {
      const x = padX + (idx / Math.max(valid.length - 1, 1)) * (width - padX * 2);
      const y = height - padY - ((sample.rttMs - minVal) / range) * (height - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPoints = `${padX},${height - padY} ${points} ${width - padX},${height - padY}`;

  return (
    <div className="border border-[#232E40] bg-[#0B0F17] p-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-24 w-full"
        role="img"
        aria-label="Measured HTTP latency sparkline"
      >
        <defs>
          <linearGradient id="winnetLatencyFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#232E40" strokeDasharray="3 3" />
        <line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          stroke="#232E40"
          strokeDasharray="3 3"
        />
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="#232E40"
        />
        <polygon points={areaPoints} fill="url(#winnetLatencyFill)" />
        <polyline
          points={points}
          fill="none"
          stroke="#38BDF8"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export function OverviewView({
  profile,
  backend,
  browserNet,
  serviceStatus,
  latencySamples,
  isProbing,
  onToggleProbe,
  onSingleProbe,
  onProbeNativeService,
  onNavigate,
  onOpenExport,
}: OverviewViewProps) {
  const upAdapters = profile.adapters.filter((a) => a.status === 'Up').length;
  const decisions = profile.appRoutes.map((r) => resolveEffectiveAppRoute(r, profile, backend));
  const activeRoutes = profile.appRoutes.filter((r) => r.enabled).length;
  const strictRoutes = profile.appRoutes.filter((r) => r.enabled && (r.routingMode === 'Strict' || r.killSwitchEnabled)).length;
  const killSwitchCount = decisions.filter((d) => d.enforcementState === 'KillSwitchBlocked').length;
  const vpnBoundCount = decisions.filter((d) => d.usesVpnTunnel).length;
  const vpnBypassCount = decisions.filter((d) => d.enforcementState === 'VpnBypassedPhysical').length;
  const primaryVpn = profile.vpnProviders.find((v) => v.connectionState === 'Connected') ?? profile.vpnProviders[0];
  const primaryVpnTransportRule = primaryVpn
    ? profile.vpnTransportRules.find((r) => r.vpnProviderId === primaryVpn.id)
    : undefined;
  const primaryLayerADecision = primaryVpnTransportRule
    ? evaluateLayerAVpnTransport(primaryVpnTransportRule, profile)
    : null;
  const compiledFilters = compileWfpPolicySnapshot(profile, backend);
  const multipathShares = computeMultipathShares(profile.adapters, profile.multipath).filter(
    (s) => s.sharePercent > 0
  );
  const stats = computeLatencyStats(latencySamples);

  return (
    <div className="space-y-6">
      {/* Runtime Mode & Native Service Status Strip */}
      <section className="flex flex-col gap-4 border border-[#232E40] bg-[#141B26] p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
            <span
              className={
                serviceStatus.mode === 'NativeServiceConnected'
                  ? 'font-medium text-[#22C55E]'
                  : 'font-medium text-[#38BDF8]'
              }
            >
              {serviceStatus.mode === 'NativeServiceConnected'
                ? 'Native Service Connected'
                : 'Local Companion Mode'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Backend:{' '}
              {backend === 'WfpKernelCallout'
                ? 'WFP ALE Callout Engine'
                : 'User-Mode Socket Bind Proxy'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{compiledFilters.length} compiled filters</span>
          </div>
          <h2 className="text-lg font-semibold text-[#F1F5F9]">{profile.name}</h2>
          <p className="max-w-3xl text-sm text-[#94A3B8]">{serviceStatus.message}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onProbeNativeService}
            className="inline-flex items-center gap-2 rounded-md border border-[#232E40] bg-[#1A2332] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] transition-colors hover:border-[#38BDF8]/50 hover:bg-[#1E293B] whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8]" />
            Check Local Service
          </button>
          <button
            type="button"
            onClick={() => onNavigate('native-suite')}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] transition-colors hover:bg-[#7DD3FC] whitespace-nowrap shrink-0"
          >
            <Cpu className="h-3.5 w-3.5" />
            Native Windows Suite
          </button>
        </div>
      </section>

      {/* Primary KPI Grid — Single Elevation Flat Hairline Columns */}
      <section className="grid grid-cols-1 divide-y divide-[#232E40] border border-[#232E40] bg-[#141B26] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">VPN Transport & Tunnel</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-xl font-semibold ${
                primaryVpn?.connectionState === 'Connected'
                  ? 'text-[#22C55E]'
                  : primaryVpn?.connectionState === 'Degraded'
                    ? 'text-[#F59E0B]'
                    : 'text-[#94A3B8]'
              }`}
            >
              {primaryVpn ? primaryVpn.name.split(' ')[0] : 'None'}
            </span>
            <span className="font-mono text-xs text-[#94A3B8]">
              {primaryVpn?.connectionState ?? 'Disconnected'}
            </span>
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            Layer A:{' '}
            <span className="text-[#F1F5F9]">
              {primaryLayerADecision?.effectivePhysicalAdapterNames.join(' + ') || 'Not bound'}
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">Configured Adapters</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-[#F1F5F9] tabular-nums">
            {upAdapters} / {profile.adapters.length} Up
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            {browserNet.online ? 'Browser Online' : 'Browser Offline'} ·{' '}
            {multipathShares.length} multipath links
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">Layer B App Policies</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-[#F1F5F9] tabular-nums">
            {vpnBoundCount} VPN · {vpnBypassCount} Bypass
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            <span className="font-mono tabular-nums">{activeRoutes}</span> active ·{' '}
            <span className="font-mono tabular-nums">{strictRoutes}</span> strict
            {killSwitchCount > 0 ? (
              <span className="text-[#EF4444]"> · {killSwitchCount} Blocked</span>
            ) : (
              <span> · Loop guard active</span>
            )}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">Multipath Distribution</div>
          <div className="mt-1.5 text-xl font-semibold text-[#F1F5F9]">
            {profile.multipath.connectionDistributionEnabled
              ? profile.multipath.distributionAlgorithm
              : 'Disabled'}
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            <span className="font-mono tabular-nums">{multipathShares.length}</span> physical links ·{' '}
            {profile.multipath.bondingEnabled && profile.multipath.relayEndpoint
              ? 'Bonding Relay Set'
              : 'Flow Distribution'}
          </div>
        </div>
      </section>

      {/* Live Latency Telemetry + Quick Actions */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="border border-[#232E40] bg-[#141B26] p-5 lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F1F5F9]">Live HTTP Round-Trip Probe</h3>
              <p className="text-xs text-[#94A3B8]">
                Real browser-measured fetch latency · Zero simulated telemetry
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSingleProbe}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap shrink-0"
              >
                <Activity className="h-3.5 w-3.5 text-[#38BDF8]" />
                Ping Once
              </button>
              <button
                type="button"
                onClick={onToggleProbe}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isProbing
                    ? 'bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/40 hover:bg-[#EF4444]/25'
                    : 'bg-[#38BDF8] text-[#0B0F17] hover:bg-[#7DD3FC]'
                }`}
              >
                {isProbing ? (
                  <>
                    <Square className="h-3 w-3" />
                    Stop Monitor
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3" />
                    Start Monitor
                  </>
                )}
              </button>
            </div>
          </div>

          <LatencySparkline samples={latencySamples} />

          <div className="mt-3 grid grid-cols-2 gap-4 border-t border-[#232E40] pt-3 text-xs sm:grid-cols-4">
            <div>
              <span className="text-[#94A3B8]">Minimum</span>
              <div className="mt-0.5 font-mono text-sm font-medium text-[#F1F5F9] tabular-nums">
                {stats.min !== null ? `${stats.min} ms` : '—'}
              </div>
            </div>
            <div>
              <span className="text-[#94A3B8]">Average</span>
              <div className="mt-0.5 font-mono text-sm font-medium text-[#F1F5F9] tabular-nums">
                {stats.avg !== null ? `${stats.avg} ms` : '—'}
              </div>
            </div>
            <div>
              <span className="text-[#94A3B8]">Jitter</span>
              <div className="mt-0.5 font-mono text-sm font-medium text-[#F1F5F9] tabular-nums">
                {stats.jitter !== null ? `${stats.jitter} ms` : '—'}
              </div>
            </div>
            <div>
              <span className="text-[#94A3B8]">Probe Loss</span>
              <div className="mt-0.5 font-mono text-sm font-medium text-[#F1F5F9] tabular-nums">
                {latencySamples.length > 0 ? `${stats.lossPct}%` : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Security & Quick Workflow Actions */}
        <div className="flex flex-col justify-between border border-[#232E40] bg-[#141B26] p-5">
          <div>
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Active Protection Summary</h3>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Direct entry points to core Windows networking modules.
            </p>
            <div className="mt-4 divide-y divide-[#232E40] text-sm">
              <button
                type="button"
                onClick={() => onNavigate('vpn-connections')}
                className="flex w-full items-center justify-between py-2.5 text-left text-[#F1F5F9] transition-colors hover:text-[#38BDF8]"
              >
                <span>VPN Connections & Layer A Transport</span>
                <ArrowUpRight className="h-4 w-4 text-[#94A3B8]" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('vpn-app-policies')}
                className="flex w-full items-center justify-between py-2.5 text-left text-[#F1F5F9] transition-colors hover:text-[#38BDF8]"
              >
                <span>Application VPN & Bypass Policies</span>
                <ArrowUpRight className="h-4 w-4 text-[#94A3B8]" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('running-apps')}
                className="flex w-full items-center justify-between py-2.5 text-left text-[#F1F5F9] transition-colors hover:text-[#38BDF8]"
              >
                <span>Live Running Applications Control</span>
                <ArrowUpRight className="h-4 w-4 text-[#94A3B8]" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('vpn-diagnostics')}
                className="flex w-full items-center justify-between py-2.5 text-left text-[#F1F5F9] transition-colors hover:text-[#38BDF8]"
              >
                <span>VPN Leak Diagnostics & Audit Log</span>
                <ArrowUpRight className="h-4 w-4 text-[#94A3B8]" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('multipath')}
                className="flex w-full items-center justify-between py-2.5 text-left text-[#F1F5F9] transition-colors hover:text-[#38BDF8]"
              >
                <span>Multi-Internet & Bonding Modes</span>
                <ArrowUpRight className="h-4 w-4 text-[#94A3B8]" />
              </button>
            </div>
          </div>

          <div className="mt-4 border-t border-[#232E40] pt-4">
            <button
              type="button"
              onClick={onOpenExport}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-[#232E40] bg-[#1A2332] px-4 py-2 text-xs font-medium text-[#F1F5F9] transition-colors hover:border-[#38BDF8]/50 hover:bg-[#1E293B]"
            >
              <ShieldCheck className="h-4 w-4 text-[#38BDF8]" />
              Inspect & Export Scripts / WFP Policy
            </button>
          </div>
        </div>
      </section>

      {/* Active Per-App Routing Policy Preview Table */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232E40] px-5 py-4">
          <div>
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Per-Application Routing Overview</h3>
            <p className="text-xs text-[#94A3B8]">
              Live policy resolution based on current adapter link states
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('app-routing')}
            className="text-xs font-medium text-[#38BDF8] hover:underline whitespace-nowrap shrink-0"
          >
            Manage all rules
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                <th className="px-5 py-3">Application</th>
                <th className="px-4 py-3">Policy Mode</th>
                <th className="px-4 py-3">Effective Route</th>
                <th className="px-4 py-3">Source IP</th>
                <th className="px-4 py-3">Effective DNS</th>
                <th className="px-5 py-3 text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232E40]">
              {decisions.map((decision) => {
                const rule = profile.appRoutes.find((r) => r.id === decision.ruleId);
                const stateColor =
                  decision.enforcementState === 'Bound' ||
                  decision.enforcementState === 'Distributed' ||
                  decision.enforcementState === 'VpnTunnelBound' ||
                  decision.enforcementState === 'VpnBypassedPhysical'
                    ? 'text-[#22C55E]'
                    : decision.enforcementState === 'FailoverActive' ||
                        decision.enforcementState === 'DefaultOS' ||
                        decision.enforcementState === 'LoopPreventedExcluded'
                      ? 'text-[#F59E0B]'
                      : decision.enforcementState === 'KillSwitchBlocked'
                        ? 'text-[#EF4444]'
                        : 'text-[#94A3B8]';

                return (
                  <tr key={decision.ruleId} className="transition-colors hover:bg-[#1A2332]/70">
                    <td className="px-5 py-3">
                      <div className="font-medium text-[#F1F5F9]">{decision.appName}</div>
                      <div className="max-w-xs truncate font-mono text-xs text-[#94A3B8]">
                        {decision.executablePath}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#F1F5F9]">
                      {rule?.routingMode ?? '—'}
                      {rule?.includeChildProcesses ? ' · +Children' : ''}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#F1F5F9]">
                      {decision.effectiveAdapterNames.join(' / ')}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#94A3B8] tabular-nums">
                      {decision.sourceIpv4 ?? '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#94A3B8]">
                      {decision.effectiveDns}
                      {decision.dnsLeakWarning && (
                        <span className="ml-1.5 text-[#F59E0B]">(Leak Risk)</span>
                      )}
                    </td>
                    <td className={`px-5 py-3 text-right text-xs font-medium ${stateColor}`}>
                      {decision.enforcementState}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
