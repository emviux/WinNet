import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  AppVpnPolicyMode,
  ConfigurationProfile,
  NativeServiceStatus,
  RoutingBackendType,
  RunningProcessEntry,
} from '../types/winnet';
import {
  evaluateLayerAVpnTransport,
  isPhysicalAdapter,
  resolveEffectiveAppRoute,
} from '../engine/routingEngine';

interface RunningAppsViewProps {
  profile: ConfigurationProfile;
  backend: RoutingBackendType;
  serviceStatus: NativeServiceStatus;
  runningProcesses: RunningProcessEntry[];
  onApplyLiveProcessRoute: (
    proc: RunningProcessEntry,
    selection: {
      vpnPolicy: AppVpnPolicyMode;
      targetVpnProviderId?: string;
      physicalAdapterId?: string;
      strictPhysicalBinding: boolean;
    }
  ) => void;
  onRequestReconnect: (proc: RunningProcessEntry) => void;
  onRefreshProcesses: () => void;
}

type RouteQuickOption = {
  value: string;
  label: string;
  vpnPolicy: AppVpnPolicyMode;
  targetVpnProviderId?: string;
  physicalAdapterId?: string;
  strictPhysicalBinding: boolean;
};

const ENFORCEMENT_META: Record<
  RunningProcessEntry['enforcementStatus'],
  { label: string; tone: string }
> = {
  NotApplied: { label: 'Not Configured', tone: 'text-[#94A3B8]' },
  ConfigSavedPendingNative: {
    label: 'Config Saved (Native Service Required)',
    tone: 'text-[#F59E0B]',
  },
  EnforcedNewConnectionsOnly: {
    label: 'Enforced (New Connections Only)',
    tone: 'text-[#22C55E]',
  },
  EnforcedAllConnections: {
    label: 'Enforced (All Active Flows)',
    tone: 'text-[#22C55E]',
  },
  RequiresReconnect: {
    label: 'Applied — Existing Sockets Need Reconnect',
    tone: 'text-[#F59E0B]',
  },
  FailedRolledBack: {
    label: 'Apply Failed (Rolled Back)',
    tone: 'text-[#EF4444]',
  },
};

export function RunningAppsView({
  profile,
  backend,
  serviceStatus,
  runningProcesses,
  onApplyLiveProcessRoute,
  onRequestReconnect,
  onRefreshProcesses,
}: RunningAppsViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<
    'All' | 'UsingVpn' | 'Bypass' | 'VpnClients' | 'Children' | 'NeedsReconnect'
  >('All');
  const [sortBy, setSortBy] = useState<'name' | 'pid' | 'sockets'>('name');
  const [groupByExe, setGroupByExe] = useState(false);
  const [draftSelections, setDraftSelections] = useState<Record<string, string>>({});

  const physicalAdapters = useMemo(
    () => profile.adapters.filter(isPhysicalAdapter),
    [profile.adapters]
  );

  const quickOptions = useMemo<RouteQuickOption[]>(() => {
    const opts: RouteQuickOption[] = [];
    for (const vpn of profile.vpnProviders) {
      opts.push({
        value: `vpn-req:${vpn.id}`,
        label: `${vpn.name} (VPN Required)`,
        vpnPolicy: 'VpnRequired',
        targetVpnProviderId: vpn.id,
        strictPhysicalBinding: false,
      });
    }
    for (const nic of physicalAdapters) {
      opts.push({
        value: `phys-strict:${nic.id}`,
        label: `${nic.interfaceAlias} Only (${nic.type} · Strict)`,
        vpnPolicy: 'PhysicalAdapterOnly',
        physicalAdapterId: nic.id,
        strictPhysicalBinding: true,
      });
      opts.push({
        value: `bypass:${nic.id}`,
        label: `VPN Bypass → ${nic.interfaceAlias}`,
        vpnPolicy: 'VpnBypass',
        physicalAdapterId: nic.id,
        strictPhysicalBinding: false,
      });
    }
    opts.push({
      value: 'auto',
      label: 'Automatic (Windows Default)',
      vpnPolicy: 'Automatic',
      strictPhysicalBinding: false,
    });
    return opts;
  }, [profile.vpnProviders, physicalAdapters]);

  const enrichedProcesses = useMemo(() => {
    return runningProcesses.map((proc) => {
      const matchedRule = profile.appRoutes.find(
        (r) => r.executablePath.toLowerCase() === proc.executablePath.toLowerCase()
      );
      const decision = matchedRule
        ? resolveEffectiveAppRoute(matchedRule, profile, backend)
        : null;
      const transportRule = proc.isVpnClientProcess
        ? profile.vpnTransportRules.find((tr) => tr.vpnProviderId === proc.vpnProviderId)
        : undefined;
      const layerA = transportRule ? evaluateLayerAVpnTransport(transportRule, profile) : null;

      let currentOptionValue = 'auto';
      if (matchedRule) {
        if (matchedRule.vpnPolicy === 'VpnRequired' && matchedRule.targetVpnProviderId) {
          currentOptionValue = `vpn-req:${matchedRule.targetVpnProviderId}`;
        } else if (
          matchedRule.vpnPolicy === 'PhysicalAdapterOnly' &&
          matchedRule.physicalAdapterId
        ) {
          currentOptionValue = `phys-strict:${matchedRule.physicalAdapterId}`;
        } else if (matchedRule.vpnPolicy === 'VpnBypass' && matchedRule.physicalAdapterId) {
          currentOptionValue = `bypass:${matchedRule.physicalAdapterId}`;
        }
      }

      return { proc, matchedRule, decision, layerA, currentOptionValue };
    });
  }, [runningProcesses, profile, backend]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = enrichedProcesses.filter(({ proc, decision }) => {
      if (filter === 'UsingVpn' && !decision?.usesVpnTunnel) return false;
      if (filter === 'Bypass' && decision?.enforcementState !== 'VpnBypassedPhysical') return false;
      if (filter === 'VpnClients' && !proc.isVpnClientProcess) return false;
      if (filter === 'Children' && !proc.isChildProcess) return false;
      if (filter === 'NeedsReconnect' && proc.existingConnectionsOnOldPath === 0) return false;
      if (!q) return true;
      return (
        proc.appName.toLowerCase().includes(q) ||
        proc.executablePath.toLowerCase().includes(q) ||
        String(proc.pid).includes(q)
      );
    });

    const sorted = [...list].sort((a, b) => {
      if (sortBy === 'pid') return a.proc.pid - b.proc.pid;
      if (sortBy === 'sockets') return b.proc.activeSocketCount - a.proc.activeSocketCount;
      return a.proc.appName.localeCompare(b.proc.appName);
    });

    if (!groupByExe) return sorted;

    // Group identical executables together while showing total instance count
    const seen = new Map<string, (typeof sorted)[number] & { groupedCount?: number }>();
    for (const item of sorted) {
      const key = item.proc.executablePath.toLowerCase();
      const existing = seen.get(key);
      if (!existing) {
        seen.set(key, { ...item, groupedCount: 1 });
      } else {
        existing.groupedCount = (existing.groupedCount ?? 1) + 1;
      }
    }
    return Array.from(seen.values());
  }, [enrichedProcesses, search, filter, sortBy, groupByExe]);

  const handleApplyInline = (proc: RunningProcessEntry, currentOptionValue: string) => {
    const key = `${proc.pid}:${proc.processStartTimeUtc}`;
    const selectedValue = draftSelections[key] ?? currentOptionValue;
    const opt = quickOptions.find((o) => o.value === selectedValue);
    if (!opt) return;
    onApplyLiveProcessRoute(proc, {
      vpnPolicy: opt.vpnPolicy,
      targetVpnProviderId: opt.targetVpnProviderId,
      physicalAdapterId: opt.physicalAdapterId,
      strictPhysicalBinding: opt.strictPhysicalBinding,
    });
  };

  return (
    <div className="space-y-6">
      {/* Runtime Honesty & Existing Connection Explanation Banner */}
      <section className="flex flex-col gap-3 border border-[#232E40] bg-[#141B26] p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
            <span
              className={
                serviceStatus.mode === 'NativeServiceConnected'
                  ? 'font-semibold text-[#22C55E]'
                  : 'font-semibold text-[#F59E0B]'
              }
            >
              {serviceStatus.mode === 'NativeServiceConnected'
                ? 'Live Windows IP Helper Process Table'
                : 'Standalone Preview Session (Native Service Required for Live OS Enforcement)'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Identity Anchor: PID + Start Time + Canonical Path</span>
          </div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            Running Applications — Live Traffic Control
          </h2>
          <p className="max-w-3xl text-xs text-[#94A3B8]">
            Change any running application&apos;s route inline without relaunching it. New sockets
            immediately use the updated policy; already-open TCP sockets remain on their original
            interface until reconnected. WinNet never terminates an application automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefreshProcesses}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8]" />
          Refresh Process List
        </button>
      </section>

      {/* Search, Filters, Sort & Grouping Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search app, .exe, or PID..."
              className="w-full rounded-md border border-[#232E40] bg-[#141B26] py-2 pl-9 pr-3 text-xs text-[#F1F5F9] placeholder-[#94A3B8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#232E40] bg-[#141B26] p-1">
            {(
              [
                ['All', 'All'],
                ['UsingVpn', 'Using VPN'],
                ['Bypass', 'VPN Bypass'],
                ['VpnClients', 'VPN Clients'],
                ['Children', 'Child Procs'],
                ['NeedsReconnect', 'Stale Sockets'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  filter === id ? 'bg-[#1A2332] text-[#38BDF8]' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setGroupByExe((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              groupByExe
                ? 'border-[#38BDF8] bg-[#1A2332] text-[#38BDF8]'
                : 'border-[#232E40] bg-[#141B26] text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {groupByExe ? 'Grouped by .exe' : 'Group by .exe'}
          </button>

          <div className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#141B26] px-2.5 py-1.5 text-xs text-[#94A3B8]">
            <ArrowUpDown className="h-3.5 w-3.5" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'name' | 'pid' | 'sockets')}
              className="bg-transparent text-xs text-[#F1F5F9] focus:outline-none"
            >
              <option value="name" className="bg-[#141B26]">
                Sort: Name
              </option>
              <option value="pid" className="bg-[#141B26]">
                Sort: PID
              </option>
              <option value="sockets" className="bg-[#141B26]">
                Sort: Open Sockets
              </option>
            </select>
          </div>
        </div>
      </section>

      {/* Running Process Table with Inline Live Policy Editor */}
      <section className="border border-[#232E40] bg-[#141B26]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-[#94A3B8]">
            No running processes match the selected filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                  <th className="px-5 py-3">Process & Identity</th>
                  <th className="px-4 py-3">Current Path & VPN Status</th>
                  <th className="px-4 py-3">Sockets & Enforcement</th>
                  <th className="px-5 py-3">Quick Live Policy Assignment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40]">
                {filtered.map((item) => {
                  const { proc, decision, layerA, currentOptionValue } = item;
                  const groupedCount = 'groupedCount' in item ? (item.groupedCount as number) : 1;
                  const rowKey = `${proc.pid}:${proc.processStartTimeUtc}`;
                  const selectedValue = draftSelections[rowKey] ?? currentOptionValue;
                  const enfMeta = ENFORCEMENT_META[proc.enforcementStatus];

                  return (
                    <tr key={rowKey} className="transition-colors hover:bg-[#1A2332]/70">
                      <td className="px-5 py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-2 font-medium text-[#F1F5F9]">
                          <span>{proc.appName}</span>
                          {groupedCount > 1 && (
                            <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
                              ({groupedCount} instances)
                            </span>
                          )}
                          {proc.isChildProcess && (
                            <span className="text-xs font-normal text-[#94A3B8]">
                              · Child of PID {proc.parentPid}
                            </span>
                          )}
                          {proc.isVpnClientProcess && (
                            <span className="text-xs font-semibold text-[#38BDF8]">
                              · Layer A VPN Client
                            </span>
                          )}
                        </div>
                        <div className="max-w-xs truncate font-mono text-xs text-[#94A3B8]">
                          {proc.executablePath}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                          PID {proc.pid} · Started{' '}
                          {new Date(proc.processStartTimeUtc).toLocaleTimeString([], {
                            hour12: false,
                          })}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top text-xs">
                        {proc.isVpnClientProcess && layerA ? (
                          <>
                            <div className="font-semibold text-[#38BDF8]">
                              Layer A Outer Transport: {layerA.effectivePhysicalAdapterNames.join(' / ')}
                            </div>
                            <div className="mt-0.5 text-[#94A3B8]">
                              Excluded from Layer B tunnel (Loop Prevention Active)
                            </div>
                          </>
                        ) : decision ? (
                          <>
                            <div
                              className={`font-semibold ${
                                decision.enforcementState === 'KillSwitchBlocked'
                                  ? 'text-[#EF4444]'
                                  : decision.usesVpnTunnel
                                    ? 'text-[#22C55E]'
                                    : 'text-[#F1F5F9]'
                              }`}
                            >
                              {decision.effectiveAdapterNames.join(' / ')}
                            </div>
                            <div className="mt-0.5 text-[#94A3B8]">
                              {decision.usesVpnTunnel
                                ? `VPN Active (${decision.vpnProviderName})`
                                : decision.enforcementState === 'VpnBypassedPhysical'
                                  ? 'VPN Bypassed (Direct Physical)'
                                  : decision.enforcementState}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="font-medium text-[#F1F5F9]">Automatic (OS Default)</div>
                            <div className="mt-0.5 text-[#94A3B8]">No custom rule assigned</div>
                          </>
                        )}
                        <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                          Activity: {proc.networkActivityLabel}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top text-xs">
                        <div className={`font-medium ${enfMeta.tone}`}>{enfMeta.label}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                          Open sockets: {proc.activeSocketCount}
                          {proc.existingConnectionsOnOldPath > 0 && (
                            <span className="ml-1.5 text-[#F59E0B]">
                              · {proc.existingConnectionsOnOldPath} on previous path
                            </span>
                          )}
                        </div>
                        {proc.existingConnectionsOnOldPath > 0 && (
                          <button
                            type="button"
                            onClick={() => onRequestReconnect(proc)}
                            className="mt-1.5 inline-flex items-center gap-1 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-1 text-[11px] font-medium text-[#F59E0B] hover:bg-[#F59E0B]/20"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            Reconnect Existing Sockets
                          </button>
                        )}
                      </td>

                      <td className="px-5 py-3.5 align-top">
                        {proc.isVpnClientProcess ? (
                          <div className="inline-flex items-center gap-1.5 text-xs text-[#22C55E]">
                            <ShieldCheck className="h-4 w-4 shrink-0" />
                            <span>Protected by Layer A Transport</span>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={selectedValue}
                              onChange={(e) =>
                                setDraftSelections((prev) => ({
                                  ...prev,
                                  [rowKey]: e.target.value,
                                }))
                              }
                              aria-label={`Select route for ${proc.appName}`}
                              className="min-w-[190px] rounded-md border border-[#232E40] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-[#F1F5F9]"
                            >
                              {quickOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleApplyInline(proc, currentOptionValue)}
                              className="rounded-md bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap"
                            >
                              Apply Live
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
