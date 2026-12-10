import { useMemo, useState } from 'react';
import { Edit3, Plus, Search, ShieldAlert, Trash2, X } from 'lucide-react';
import type {
  AdapterStatus,
  AppDnsBehavior,
  AppIpv6Policy,
  AppRouteRule,
  AppVpnPolicyMode,
  ConfigurationProfile,
  ExistingConnectionPolicy,
  RoutingBackendType,
  VpnConnectionState,
  VpnFallbackBehavior,
} from '../types/winnet';
import {
  isPhysicalAdapter,
  isValidIpv4,
  isValidWindowsExePath,
  resolveEffectiveAppRoute,
} from '../engine/routingEngine';

interface VpnAppPoliciesViewProps {
  profile: ConfigurationProfile;
  backend: RoutingBackendType;
  onUpdateRoutes: (routes: AppRouteRule[], auditSummary: string) => void;
  onToggleAdapterStatus: (adapterId: string, status: AdapterStatus) => void;
  onToggleVpnState: (providerId: string, state: VpnConnectionState) => void;
  onDispatchNative: () => void;
}

const POLICY_LABELS: Record<AppVpnPolicyMode, string> = {
  VpnRequired: 'VPN Required',
  VpnPreferred: 'VPN Preferred',
  VpnBypass: 'VPN Bypass',
  PhysicalAdapterOnly: 'Physical Adapter Only',
  Automatic: 'Automatic',
};

export function VpnAppPoliciesView({
  profile,
  backend,
  onUpdateRoutes,
  onToggleAdapterStatus,
  onToggleVpnState,
  onDispatchNative,
}: VpnAppPoliciesViewProps) {
  const [search, setSearch] = useState('');
  const [policyFilter, setPolicyFilter] = useState<'All' | AppVpnPolicyMode>('All');
  const [editing, setEditing] = useState<AppRouteRule | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const physicalAdapters = useMemo(
    () => profile.adapters.filter(isPhysicalAdapter),
    [profile.adapters]
  );

  const filteredRoutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profile.appRoutes.filter((r) => {
      if (policyFilter !== 'All' && r.vpnPolicy !== policyFilter) return false;
      if (!q) return true;
      return (
        r.appName.toLowerCase().includes(q) ||
        r.executablePath.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
      );
    });
  }, [profile.appRoutes, search, policyFilter]);

  const openEditor = (rule?: AppRouteRule) => {
    setFormError(null);
    if (rule) {
      setIsNew(false);
      setEditing({ ...rule, failoverChainIds: [...rule.failoverChainIds] });
    } else {
      const defaultPhysical = physicalAdapters[0]?.id ?? profile.adapters[0]?.id ?? '';
      const defaultVpn = profile.vpnProviders[0]?.id;
      setIsNew(true);
      setEditing({
        id: `route-${Date.now()}`,
        appName: '',
        executablePath: 'C:\\Program Files\\',
        category: 'Browser',
        assignedAdapterId: defaultPhysical,
        routingMode: 'Strict',
        failoverChainIds: [defaultPhysical],
        dnsBehavior: 'AdapterDNS',
        customDnsServer: '',
        includeChildProcesses: true,
        enabled: true,
        notes: '',
        vpnPolicy: 'VpnRequired',
        targetVpnProviderId: defaultVpn,
        physicalAdapterId: defaultPhysical,
        strictPhysicalBinding: true,
        vpnFallbackBehavior: 'BlockFailClosed',
        killSwitchEnabled: true,
        ipv6Policy: 'BlockIpv6ToPreventLeak',
        existingConnectionPolicy: 'PromptReconnect',
      });
    }
  };

  const handleSave = () => {
    if (!editing) return;
    if (!editing.appName.trim()) {
      setFormError('Application name is required.');
      return;
    }
    if (!isValidWindowsExePath(editing.executablePath)) {
      setFormError('Enter a valid absolute Windows executable path (.exe).');
      return;
    }
    if (editing.dnsBehavior === 'Custom' && !isValidIpv4(editing.customDnsServer)) {
      setFormError('Enter a valid IPv4 address for custom per-app DNS.');
      return;
    }

    // Keep assignedAdapterId synced cleanly with Layer B policy
    const targetVpn = profile.vpnProviders.find((p) => p.id === editing.targetVpnProviderId);
    const derivedAdapterId =
      editing.vpnPolicy === 'VpnRequired' || editing.vpnPolicy === 'VpnPreferred'
        ? targetVpn?.virtualAdapterId ?? editing.assignedAdapterId
        : editing.physicalAdapterId ?? editing.assignedAdapterId;

    const sanitized: AppRouteRule = {
      ...editing,
      appName: editing.appName.trim(),
      executablePath: editing.executablePath.trim(),
      assignedAdapterId: derivedAdapterId,
    };

    const nextRoutes = isNew
      ? [...profile.appRoutes, sanitized]
      : profile.appRoutes.map((r) => (r.id === sanitized.id ? sanitized : r));

    onUpdateRoutes(
      nextRoutes,
      `${isNew ? 'Created' : 'Updated'} Layer B policy for ${sanitized.appName}: ${POLICY_LABELS[sanitized.vpnPolicy]}`
    );
    setEditing(null);
  };

  return (
    <div className="space-y-6">
      {/* Live Disconnect & Strict Isolation Verification Strip */}
      <section className="border border-[#232E40] bg-[#141B26] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              Interactive VPN & Physical Disconnect Verification
            </h2>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Disconnect Windscribe VPN or toggle Ethernet / Wi-Fi below to verify that VPN Required
              apps block instead of leaking, while Wi-Fi Only games block instead of failing over to
              Ethernet.
            </p>
          </div>
          <button
            type="button"
            onClick={onDispatchNative}
            className="rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap"
          >
            Push Layer B to Service
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#232E40] pt-4 sm:grid-cols-2 lg:grid-cols-4">
          {profile.vpnProviders.slice(0, 1).map((vpn) => (
            <div
              key={vpn.id}
              className="flex items-center justify-between gap-2 border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs"
            >
              <span className="truncate font-medium text-[#F1F5F9]">{vpn.name}</span>
              <button
                type="button"
                onClick={() =>
                  onToggleVpnState(
                    vpn.id,
                    vpn.connectionState === 'Connected' ? 'Disconnected' : 'Connected'
                  )
                }
                className={`rounded px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                  vpn.connectionState === 'Connected'
                    ? 'bg-[#22C55E]/20 text-[#22C55E]'
                    : 'bg-[#EF4444]/20 text-[#EF4444]'
                }`}
              >
                {vpn.connectionState}
              </button>
            </div>
          ))}

          {physicalAdapters.map((nic) => (
            <div
              key={nic.id}
              className="flex items-center justify-between gap-2 border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs"
            >
              <span className="truncate font-medium text-[#F1F5F9]">
                {nic.interfaceAlias} ({nic.type})
              </span>
              <button
                type="button"
                onClick={() =>
                  onToggleAdapterStatus(nic.id, nic.status === 'Up' ? 'Down' : 'Up')
                }
                className={`rounded px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                  nic.status === 'Up'
                    ? 'bg-[#22C55E]/20 text-[#22C55E]'
                    : 'bg-[#EF4444]/20 text-[#EF4444]'
                }`}
              >
                {nic.status}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search application or .exe path..."
              className="w-full rounded-md border border-[#232E40] bg-[#141B26] py-2 pl-9 pr-3 text-sm text-[#F1F5F9] placeholder-[#94A3B8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#232E40] bg-[#141B26] p-1">
            {(
              ['All', 'VpnRequired', 'VpnPreferred', 'VpnBypass', 'PhysicalAdapterOnly', 'Automatic'] as const
            ).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPolicyFilter(mode)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  policyFilter === mode
                    ? 'bg-[#1A2332] text-[#38BDF8]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {mode === 'All' ? 'All Policies' : POLICY_LABELS[mode]}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => openEditor()}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          Add App VPN Policy
        </button>
      </div>

      {/* Layer B Policy Matrix */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                <th className="px-5 py-3">Application</th>
                <th className="px-4 py-3">Layer B Policy</th>
                <th className="px-4 py-3">Effective Network Path</th>
                <th className="px-4 py-3">Leak & Kill-Switch</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232E40]">
              {filteredRoutes.map((rule) => {
                const decision = resolveEffectiveAppRoute(rule, profile, backend);
                const tone =
                  decision.enforcementState === 'VpnTunnelBound' ||
                  decision.enforcementState === 'VpnBypassedPhysical' ||
                  decision.enforcementState === 'Bound' ||
                  decision.enforcementState === 'Distributed'
                    ? 'text-[#22C55E]'
                    : decision.enforcementState === 'FailoverActive' ||
                        decision.enforcementState === 'DefaultOS'
                      ? 'text-[#F59E0B]'
                      : decision.enforcementState === 'KillSwitchBlocked' ||
                          decision.enforcementState === 'LoopPreventedExcluded'
                        ? 'text-[#EF4444]'
                        : 'text-[#94A3B8]';

                return (
                  <tr key={rule.id} className="transition-colors hover:bg-[#1A2332]/70">
                    <td className="px-5 py-3.5 align-top">
                      <div className="font-medium text-[#F1F5F9]">{rule.appName}</div>
                      <div className="max-w-xs truncate font-mono text-xs text-[#94A3B8]">
                        {rule.executablePath}
                      </div>
                      <div className="mt-0.5 text-xs text-[#94A3B8]">
                        {rule.category} ·{' '}
                        {rule.includeChildProcesses ? 'Child tracking enabled' : 'Parent exe only'}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top text-xs">
                      <div className="font-semibold text-[#F1F5F9]">
                        {POLICY_LABELS[rule.vpnPolicy]}
                      </div>
                      <div className="mt-0.5 text-[#94A3B8]">
                        {rule.vpnPolicy === 'VpnRequired' || rule.vpnPolicy === 'VpnPreferred'
                          ? `Tunnel: ${
                              profile.vpnProviders.find((p) => p.id === rule.targetVpnProviderId)
                                ?.name ?? 'Default VPN'
                            }`
                          : rule.vpnPolicy === 'Automatic'
                            ? 'Windows Default'
                            : `Physical: ${
                                profile.adapters.find((a) => a.id === rule.physicalAdapterId)
                                  ?.interfaceAlias ?? 'Auto Physical'
                              }${rule.strictPhysicalBinding ? ' (Strict)' : ''}`}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top text-xs">
                      <div className={`font-semibold ${tone}`}>
                        {decision.effectiveAdapterNames.join(' / ')}
                      </div>
                      <div className="mt-0.5 text-[#94A3B8]">{decision.reason}</div>
                      {decision.sourceIpv4 && (
                        <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                          Source IP: {decision.sourceIpv4}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5 align-top text-xs">
                      <div className="font-mono text-[#F1F5F9]">{decision.effectiveDns}</div>
                      <div className="mt-0.5 text-[#94A3B8]">
                        IPv6:{' '}
                        {rule.ipv6Policy === 'BlockIpv6ToPreventLeak'
                          ? 'Blocked (Leak Guard)'
                          : 'Follow Adapter'}
                      </div>
                      {(decision.dnsLeakWarning || decision.ipv6LeakWarning) && (
                        <div className="mt-1 inline-flex items-center gap-1 text-[#F59E0B]">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          {decision.dnsLeakWarning ? 'DNS Leak Risk' : 'IPv6 Leak Risk'}
                        </div>
                      )}
                    </td>

                    <td className="px-5 py-3.5 align-top text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditor(rule)}
                          className="rounded p-1.5 text-[#94A3B8] hover:bg-[#232E40] hover:text-[#F1F5F9]"
                          aria-label={`Edit ${rule.appName} VPN policy`}
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateRoutes(
                              profile.appRoutes.filter((r) => r.id !== rule.id),
                              `Removed Layer B VPN policy for ${rule.appName}`
                            )
                          }
                          className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                          aria-label={`Delete ${rule.appName} VPN policy`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Slide-Over Layer B Editor */}
      {editing && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-lg flex-col border-l border-[#232E40] bg-[#0F141E]">
            <div className="flex items-center justify-between border-b border-[#232E40] px-6 py-4">
              <h3 className="text-base font-semibold text-[#F1F5F9]">
                {isNew ? 'New Application VPN Policy' : `Edit ${editing.appName}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded p-1 text-[#94A3B8] hover:text-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-sm">
              {formError && (
                <div className="border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs text-[#94A3B8]">Application Name</label>
                <input
                  type="text"
                  value={editing.appName}
                  onChange={(e) => setEditing({ ...editing, appName: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Windows Executable Path</label>
                <input
                  type="text"
                  value={editing.executablePath}
                  onChange={(e) => setEditing({ ...editing, executablePath: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Layer B VPN Routing Policy</label>
                <select
                  value={editing.vpnPolicy}
                  onChange={(e) =>
                    setEditing({ ...editing, vpnPolicy: e.target.value as AppVpnPolicyMode })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                >
                  <option value="VpnRequired">VPN Required (Fail-Closed Kill-Switch)</option>
                  <option value="VpnPreferred">VPN Preferred (Configurable Fallback)</option>
                  <option value="VpnBypass">VPN Bypass (Never Use VPN)</option>
                  <option value="PhysicalAdapterOnly">Physical Adapter Only (Direct Binding)</option>
                  <option value="Automatic">Automatic (Windows Default)</option>
                </select>
              </div>

              {(editing.vpnPolicy === 'VpnRequired' || editing.vpnPolicy === 'VpnPreferred') && (
                <div>
                  <label className="block text-xs text-[#94A3B8]">Target VPN Provider</label>
                  <select
                    value={editing.targetVpnProviderId ?? ''}
                    onChange={(e) =>
                      setEditing({ ...editing, targetVpnProviderId: e.target.value })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    {profile.vpnProviders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.connectionState})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {editing.vpnPolicy === 'VpnPreferred' && (
                <div>
                  <label className="block text-xs text-[#94A3B8]">VPN Disconnect Fallback</label>
                  <select
                    value={editing.vpnFallbackBehavior}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        vpnFallbackBehavior: e.target.value as VpnFallbackBehavior,
                      })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    <option value="BlockFailClosed">Block Traffic (Fail-Closed)</option>
                    <option value="FallbackPhysical">Fallback to Selected Physical Adapter</option>
                    <option value="FallbackOSDefault">Fallback to Windows Default</option>
                  </select>
                </div>
              )}

              {(editing.vpnPolicy === 'PhysicalAdapterOnly' ||
                editing.vpnPolicy === 'VpnBypass' ||
                (editing.vpnPolicy === 'VpnPreferred' &&
                  editing.vpnFallbackBehavior === 'FallbackPhysical')) && (
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    Assigned Physical Adapter (Independent per Bypass App)
                  </label>
                  <select
                    value={editing.physicalAdapterId ?? ''}
                    onChange={(e) =>
                      setEditing({ ...editing, physicalAdapterId: e.target.value })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    {physicalAdapters.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.interfaceAlias} · {a.type} ({a.ipv4Address})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#94A3B8]">DNS Policy</label>
                  <select
                    value={editing.dnsBehavior}
                    onChange={(e) =>
                      setEditing({ ...editing, dnsBehavior: e.target.value as AppDnsBehavior })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    <option value="AdapterDNS">Follow Assigned Interface DNS</option>
                    <option value="Custom">Custom Per-App DNS</option>
                    <option value="SystemDefault">Windows System Default</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-[#94A3B8]">IPv6 Leak Policy</label>
                  <select
                    value={editing.ipv6Policy}
                    onChange={(e) =>
                      setEditing({ ...editing, ipv6Policy: e.target.value as AppIpv6Policy })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    <option value="BlockIpv6ToPreventLeak">Block IPv6 (Leak Protection)</option>
                    <option value="FollowAdapter">Follow Adapter IPv6</option>
                  </select>
                </div>
              </div>

              {editing.dnsBehavior === 'Custom' && (
                <div>
                  <label className="block text-xs text-[#94A3B8]">Custom DNS IPv4</label>
                  <input
                    type="text"
                    value={editing.customDnsServer}
                    onChange={(e) => setEditing({ ...editing, customDnsServer: e.target.value })}
                    placeholder="9.9.9.9"
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-[#94A3B8]">Existing Open Connections</label>
                <select
                  value={editing.existingConnectionPolicy}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      existingConnectionPolicy: e.target.value as ExistingConnectionPolicy,
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                >
                  <option value="PromptReconnect">Apply to new sockets & prompt to reconnect existing</option>
                  <option value="NewConnectionsOnly">Apply to new connections only (leave open sockets untouched)</option>
                </select>
              </div>

              <div className="space-y-2 pt-1">
                {editing.vpnPolicy === 'PhysicalAdapterOnly' && (
                  <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
                    <input
                      type="checkbox"
                      checked={editing.strictPhysicalBinding}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          strictPhysicalBinding: e.target.checked,
                          killSwitchEnabled: e.target.checked,
                        })
                      }
                      className="h-4 w-4 accent-[#38BDF8]"
                    />
                    Strict Physical Kill-Switch (block app if chosen adapter disconnects)
                  </label>
                )}
                <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
                  <input
                    type="checkbox"
                    checked={editing.includeChildProcesses}
                    onChange={(e) =>
                      setEditing({ ...editing, includeChildProcesses: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#38BDF8]"
                  />
                  Track spawned child processes (best-effort; verify in Running Applications)
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#232E40] px-6 py-4">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-md border border-[#232E40] bg-[#1A2332] px-4 py-2 text-xs text-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="rounded-md bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#0B0F17]"
              >
                Save Policy
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
