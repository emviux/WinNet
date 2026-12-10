import { AlertTriangle, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type {
  ConfigurationProfile,
  VpnTransportMode,
  VpnTransportRule,
} from '../types/winnet';
import {
  evaluateLayerAVpnTransport,
  isPhysicalAdapter,
} from '../engine/routingEngine';

interface VpnTransportViewProps {
  profile: ConfigurationProfile;
  onUpdateTransportRules: (next: VpnTransportRule[], auditSummary: string) => void;
  onDispatchNative: () => void;
}

export function VpnTransportView({
  profile,
  onUpdateTransportRules,
  onDispatchNative,
}: VpnTransportViewProps) {
  const physicalAdapters = profile.adapters.filter(isPhysicalAdapter);

  const updateRule = (id: string, patch: Partial<VpnTransportRule>, reason: string) => {
    const next = profile.vpnTransportRules.map((r) => (r.id === id ? { ...r, ...patch } : r));
    onUpdateTransportRules(next, reason);
  };

  const handleAddTransportRule = () => {
    const unconfigured = profile.vpnProviders.find(
      (p) => !profile.vpnTransportRules.some((r) => r.vpnProviderId === p.id)
    );
    const provider = unconfigured ?? profile.vpnProviders[0];
    if (!provider || physicalAdapters.length === 0) return;

    const newRule: VpnTransportRule = {
      id: `transport-${Date.now()}`,
      vpnProviderId: provider.id,
      mode: 'StrictPhysical',
      primaryPhysicalAdapterId: physicalAdapters[0].id,
      failoverPhysicalAdapterIds: physicalAdapters.slice(0, 2).map((a) => a.id),
      distributionAdapterIds: physicalAdapters.slice(0, 2).map((a) => a.id),
      strictFailClosed: true,
      includeServiceAndHelperProcesses: true,
      preventTunnelSelfLoop: true,
      enabled: true,
      notes: 'Outer VPN transport pinned to physical uplink.',
    };
    onUpdateTransportRules(
      [...profile.vpnTransportRules, newRule],
      `Added Layer A VPN transport rule for ${provider.name}.`
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            Layer A — VPN Outer Transport Routing
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Control which physical internet adapter each VPN client and its background services use to connect to the VPN server. Routing-loop prevention blocks self-tunnel binding automatically.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleAddTransportRule}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
            Add Transport Rule
          </button>
          <button
            type="button"
            onClick={onDispatchNative}
            className="rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap"
          >
            Push Layer A to Service
          </button>
        </div>
      </div>

      {/* Rules List */}
      <div className="space-y-4">
        {profile.vpnTransportRules.map((rule) => {
          const decision = evaluateLayerAVpnTransport(rule, profile);
          const provider = profile.vpnProviders.find((p) => p.id === rule.vpnProviderId);

          const tone =
            decision.state === 'BoundToPhysical' || decision.state === 'MultiInterfaceDistributed' || decision.state === 'BondingArmed'
              ? 'text-[#22C55E]'
              : decision.state === 'FailoverPhysicalActive' || decision.state === 'UnsupportedStandardClient'
                ? 'text-[#F59E0B]'
                : decision.state === 'TransportKillSwitchBlocked' || decision.state === 'LoopPrevented'
                  ? 'text-[#EF4444]'
                  : 'text-[#94A3B8]';

          return (
            <section key={rule.id} className="border border-[#232E40] bg-[#141B26]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232E40] px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) =>
                      updateRule(
                        rule.id,
                        { enabled: e.target.checked },
                        `${e.target.checked ? 'Enabled' : 'Disabled'} Layer A transport for ${decision.vpnName}`
                      )
                    }
                    className="h-4 w-4 accent-[#38BDF8]"
                    aria-label={`Toggle ${decision.vpnName} transport rule`}
                  />
                  <div>
                    <div className="text-sm font-semibold text-[#F1F5F9]">{decision.vpnName}</div>
                    <div className={`text-xs font-medium ${tone}`}>
                      {decision.state} · {decision.effectivePhysicalAdapterNames.join(' / ')}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1 text-[#22C55E]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Tunnel Loop Guard Active
                  </span>
                  {profile.vpnTransportRules.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateTransportRules(
                          profile.vpnTransportRules.filter((r) => r.id !== rule.id),
                          `Removed Layer A rule for ${decision.vpnName}`
                        )
                      }
                      className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                      aria-label={`Delete Layer A rule for ${decision.vpnName}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 p-5 lg:grid-cols-3">
                {/* Transport Policy Controls */}
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-xs text-[#94A3B8]">VPN Provider</label>
                    <select
                      value={rule.vpnProviderId}
                      onChange={(e) =>
                        updateRule(
                          rule.id,
                          { vpnProviderId: e.target.value },
                          `Reassigned Layer A provider to ${e.target.value}`
                        )
                      }
                      className="mt-1 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
                    >
                      {profile.vpnProviders.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.tunnelProtocol})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-[#94A3B8]">Transport Routing Policy</label>
                    <select
                      value={rule.mode}
                      onChange={(e) => {
                        const mode = e.target.value as VpnTransportMode;
                        updateRule(
                          rule.id,
                          {
                            mode,
                            strictFailClosed: mode === 'StrictPhysical',
                          },
                          `Updated ${decision.vpnName} Layer A mode to ${mode}`
                        );
                      }}
                      className="mt-1 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
                    >
                      <option value="StrictPhysical">Strict Physical Binding (Fail-Closed)</option>
                      <option value="PreferredPhysical">Preferred Physical Adapter</option>
                      <option value="FailoverChain">Physical Adapter Failover Chain</option>
                      <option value="MultiInterfaceDistribution">
                        Multi-Interface Distribution (Only if client supported)
                      </option>
                      <option value="MultipathBonding">
                        Multipath Bonding (Requires WinNet Remote Relay)
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      Primary Physical Adapter (Virtual NICs Excluded)
                    </label>
                    <select
                      value={rule.primaryPhysicalAdapterId}
                      onChange={(e) =>
                        updateRule(
                          rule.id,
                          { primaryPhysicalAdapterId: e.target.value },
                          `Bound ${decision.vpnName} outer transport to adapter ${e.target.value}`
                        )
                      }
                      className="mt-1 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
                    >
                      {physicalAdapters.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.interfaceAlias} · {a.type} ({a.ipv4Address}) — {a.status}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
                    <input
                      type="checkbox"
                      checked={rule.includeServiceAndHelperProcesses}
                      onChange={(e) =>
                        updateRule(
                          rule.id,
                          { includeServiceAndHelperProcesses: e.target.checked },
                          `Toggled helper/service binding for ${decision.vpnName}`
                        )
                      }
                      className="h-4 w-4 accent-[#38BDF8]"
                    />
                    Bind VPN background services & helper executables
                  </label>
                </div>

                {/* Resolved Entities & Process Separation */}
                <div className="space-y-3 border border-[#232E40] bg-[#0B0F17] p-4 text-xs">
                  <div className="font-semibold text-[#F1F5F9]">
                    Separated Layer A Process & Service Scope
                  </div>
                  <div>
                    <span className="text-[#94A3B8]">Bound Executables ({decision.boundProcesses.length}):</span>
                    <ul className="mt-1 space-y-1 font-mono text-[11px] text-[#F1F5F9]">
                      {decision.boundProcesses.map((p) => (
                        <li key={p} className="truncate">
                          {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <span className="text-[#94A3B8]">Windows Services:</span>
                    <div className="mt-0.5 font-mono text-[11px] text-[#38BDF8]">
                      {decision.boundServices.join(', ') || 'None specified'}
                    </div>
                  </div>
                  <div className="border-t border-[#232E40] pt-2 text-[#94A3B8]">
                    Excluded Virtual Tunnel:{' '}
                    <span className="font-mono text-[#F1F5F9]">
                      {profile.adapters.find((a) => a.id === provider?.virtualAdapterId)
                        ?.interfaceAlias ?? 'None'}
                    </span>
                  </div>
                </div>

                {/* Live Decision & WFP Enforcement Layers */}
                <div className="space-y-3 border border-[#232E40] bg-[#0B0F17] p-4 text-xs">
                  <div className="font-semibold text-[#F1F5F9]">Evaluated Transport Decision</div>
                  <p className="leading-relaxed text-[#94A3B8]">{decision.reason}</p>

                  {decision.state === 'UnsupportedStandardClient' && (
                    <div className="flex items-start gap-2 border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-2.5 text-[#F59E0B]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        Standard VPN clients do not natively bond multiple physical interfaces.
                        Configure a WinNet Multipath Relay in Multipath & Bonding or choose Strict
                        Physical / Failover.
                      </span>
                    </div>
                  )}

                  {decision.wfpLayers.length > 0 && (
                    <div className="border-t border-[#232E40] pt-2">
                      <div className="text-[11px] text-[#94A3B8]">Compiled WFP Layers:</div>
                      <ul className="mt-1 space-y-1 font-mono text-[11px] text-[#38BDF8]">
                        {decision.wfpLayers.map((layer) => (
                          <li key={layer}>{layer}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
