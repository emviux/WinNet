import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Edit3,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdapterStatus,
  AppDnsBehavior,
  AppRouteRule,
  ConfigurationProfile,
  RoutingBackendType,
  RoutingMode,
} from '../types/winnet';
import { DISCOVERABLE_WINDOWS_APPS } from '../engine/defaults';
import {
  compileWfpPolicySnapshot,
  isValidIpv4,
  isValidWindowsExePath,
  resolveEffectiveAppRoute,
} from '../engine/routingEngine';

interface AppRoutingViewProps {
  profile: ConfigurationProfile;
  backend: RoutingBackendType;
  onChangeBackend: (backend: RoutingBackendType) => void;
  onUpdateRoutes: (routes: AppRouteRule[]) => void;
  onToggleAdapterStatus: (adapterId: string, status: AdapterStatus) => void;
  onDispatchNative: () => void;
}

const EMPTY_RULE = (defaultAdapterId: string): AppRouteRule => ({
  id: `route-${Date.now()}`,
  appName: '',
  executablePath: 'C:\\Program Files\\',
  category: 'Browser',
  assignedAdapterId: defaultAdapterId,
  routingMode: 'Strict',
  failoverChainIds: defaultAdapterId ? [defaultAdapterId] : [],
  dnsBehavior: 'AdapterDNS',
  customDnsServer: '',
  includeChildProcesses: true,
  enabled: true,
  notes: '',
  vpnPolicy: 'Automatic',
  physicalAdapterId: defaultAdapterId,
  strictPhysicalBinding: true,
  vpnFallbackBehavior: 'BlockFailClosed',
  killSwitchEnabled: true,
  ipv6Policy: 'FollowAdapter',
  existingConnectionPolicy: 'NewConnectionsOnly',
});

export function AppRoutingView({
  profile,
  backend,
  onChangeBackend,
  onUpdateRoutes,
  onToggleAdapterStatus,
  onDispatchNative,
}: AppRoutingViewProps) {
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'All' | RoutingMode>('All');
  const [editingRule, setEditingRule] = useState<AppRouteRule | null>(null);
  const [isNewRule, setIsNewRule] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showDiscovery, setShowDiscovery] = useState(false);
  const [showWfpInspector, setShowWfpInspector] = useState(false);

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profile.appRoutes.filter((rule) => {
      if (modeFilter !== 'All' && rule.routingMode !== modeFilter) return false;
      if (!q) return true;
      return (
        rule.appName.toLowerCase().includes(q) ||
        rule.executablePath.toLowerCase().includes(q) ||
        rule.notes.toLowerCase().includes(q)
      );
    });
  }, [profile.appRoutes, search, modeFilter]);

  const compiledFilters = useMemo(
    () => compileWfpPolicySnapshot(profile, backend),
    [profile, backend]
  );

  const openNewEditor = () => {
    setIsNewRule(true);
    setFormError(null);
    setEditingRule(EMPTY_RULE(profile.adapters[0]?.id ?? ''));
  };

  const openEdit = (rule: AppRouteRule) => {
    setIsNewRule(false);
    setFormError(null);
    setEditingRule({ ...rule, failoverChainIds: [...rule.failoverChainIds] });
  };

  const handleSaveRule = () => {
    if (!editingRule) return;
    if (!editingRule.appName.trim()) {
      setFormError('Application name is required.');
      return;
    }
    if (!isValidWindowsExePath(editingRule.executablePath)) {
      setFormError('Enter a valid absolute Windows executable path (e.g., C:\\Program Files\\App\\app.exe).');
      return;
    }
    if (
      editingRule.dnsBehavior === 'Custom' &&
      !isValidIpv4(editingRule.customDnsServer)
    ) {
      setFormError('Enter a valid IPv4 address for custom per-app DNS.');
      return;
    }

    const sanitized: AppRouteRule = {
      ...editingRule,
      appName: editingRule.appName.trim(),
      executablePath: editingRule.executablePath.trim(),
      failoverChainIds:
        editingRule.failoverChainIds.length > 0
          ? editingRule.failoverChainIds
          : [editingRule.assignedAdapterId],
    };

    if (isNewRule) {
      onUpdateRoutes([...profile.appRoutes, sanitized]);
    } else {
      onUpdateRoutes(profile.appRoutes.map((r) => (r.id === sanitized.id ? sanitized : r)));
    }
    setEditingRule(null);
  };

  const handleDeleteRule = (id: string) => {
    onUpdateRoutes(profile.appRoutes.filter((r) => r.id !== id));
  };

  const handleToggleEnabled = (id: string) => {
    onUpdateRoutes(
      profile.appRoutes.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  };

  const handleQuickAddDiscovered = (item: (typeof DISCOVERABLE_WINDOWS_APPS)[number]) => {
    const exists = profile.appRoutes.some(
      (r) => r.executablePath.toLowerCase() === item.executablePath.toLowerCase()
    );
    if (exists) return;
    const defaultAdapterId = profile.adapters[0]?.id ?? '';
    const newRule: AppRouteRule = {
      id: `route-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      appName: item.appName,
      executablePath: item.executablePath,
      category: item.category,
      assignedAdapterId: defaultAdapterId,
      routingMode: 'Preferred',
      failoverChainIds: profile.adapters.slice(0, 2).map((a) => a.id),
      dnsBehavior: 'AdapterDNS',
      customDnsServer: '',
      includeChildProcesses: true,
      enabled: true,
      notes: 'Added from Windows executable catalog.',
      vpnPolicy: 'Automatic',
      physicalAdapterId: defaultAdapterId,
      strictPhysicalBinding: false,
      vpnFallbackBehavior: 'FallbackOSDefault',
      killSwitchEnabled: false,
      ipv6Policy: 'FollowAdapter',
      existingConnectionPolicy: 'NewConnectionsOnly',
    };
    onUpdateRoutes([...profile.appRoutes, newRule]);
  };

  const moveFailoverItem = (idx: number, direction: -1 | 1) => {
    if (!editingRule) return;
    const next = [...editingRule.failoverChainIds];
    const swapIdx = idx + direction;
    if (swapIdx < 0 || swapIdx >= next.length) return;
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    setEditingRule({ ...editingRule, failoverChainIds: next });
  };

  const toggleAdapterInChain = (adapterId: string) => {
    if (!editingRule) return;
    const exists = editingRule.failoverChainIds.includes(adapterId);
    const next = exists
      ? editingRule.failoverChainIds.filter((id) => id !== adapterId)
      : [...editingRule.failoverChainIds, adapterId];
    setEditingRule({ ...editingRule, failoverChainIds: next });
  };

  return (
    <div className="space-y-6">
      {/* Routing Backend Selector & Interactive Failover Test Bar */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="border border-[#232E40] bg-[#141B26] p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Routing Enforcement Backend</h2>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Modular <code className="text-[#F1F5F9]">IRoutingBackend</code> architecture — never relies on PowerShell interface metrics for per-app steering.
              </p>
            </div>
            <button
              type="button"
              onClick={onDispatchNative}
              className="rounded-md bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap shrink-0"
            >
              Push to Service
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onChangeBackend('WfpKernelCallout')}
              className={`rounded-md border p-3 text-left transition-colors ${
                backend === 'WfpKernelCallout'
                  ? 'border-[#38BDF8] bg-[#1A2332]'
                  : 'border-[#232E40] bg-[#0B0F17] hover:border-[#334155]'
              }`}
            >
              <div className="text-xs font-semibold text-[#F1F5F9]">WFP ALE Callout Backend</div>
              <div className="mt-1 text-xs text-[#94A3B8]">
                Transparent TCP/UDP, IPv4/IPv6, per-app DNS redirect & fail-closed kill-switch. Requires signed KMDF callout driver on Windows.
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChangeBackend('UserModeBindProxy')}
              className={`rounded-md border p-3 text-left transition-colors ${
                backend === 'UserModeBindProxy'
                  ? 'border-[#38BDF8] bg-[#1A2332]'
                  : 'border-[#232E40] bg-[#0B0F17] hover:border-[#334155]'
              }`}
            >
              <div className="text-xs font-semibold text-[#F1F5F9]">User-Mode Socket Bind Proxy</div>
              <div className="mt-1 text-xs text-[#94A3B8]">
                Zero kernel driver required. Binds outbound TCP sockets explicitly via <code className="text-[#F1F5F9]">Socket.Bind(adapterIP)</code> for proxy-aware apps.
              </div>
            </button>
          </div>
        </div>

        {/* Live Link-State Simulator for Verifying Strict Kill-Switch & Failover */}
        <div className="border border-[#232E40] bg-[#141B26] p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Adapter Link-State Verification</h2>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Toggle adapter link states below to verify Strict fail-closed blocking, Preferred OS fallback, and Failover Chain switching immediately.
              </p>
            </div>
          </div>

          <div className="mt-4 divide-y divide-[#232E40] border-t border-[#232E40]">
            {profile.adapters.map((adapter) => (
              <div key={adapter.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                <div className="min-w-0">
                  <span className="font-medium text-[#F1F5F9]">{adapter.interfaceAlias}</span>
                  <span className="text-[#94A3B8]"> · {adapter.type} · </span>
                  <span className="font-mono text-[#94A3B8] tabular-nums">{adapter.ipv4Address}</span>
                </div>
                <div className="flex items-center gap-1 rounded-md bg-[#0B0F17] p-0.5 shrink-0">
                  {(['Up', 'Degraded', 'Down'] as AdapterStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => onToggleAdapterStatus(adapter.id, st)}
                      className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        adapter.status === st
                          ? st === 'Up'
                            ? 'bg-[#22C55E]/20 text-[#22C55E]'
                            : st === 'Degraded'
                              ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                              : 'bg-[#EF4444]/20 text-[#EF4444]'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Toolbar: Search, Mode Filters, Discovery Catalog, WFP Inspector, New Rule */}
      <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by app name or .exe path..."
              className="w-full rounded-md border border-[#232E40] bg-[#141B26] py-2 pl-9 pr-3 text-sm text-[#F1F5F9] placeholder-[#94A3B8] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-md border border-[#232E40] bg-[#141B26] p-1">
            {(['All', 'Strict', 'Preferred', 'Failover', 'MultiConnection'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModeFilter(m)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  modeFilter === m
                    ? 'bg-[#1A2332] text-[#38BDF8]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {m === 'MultiConnection' ? 'Multi-Conn' : m}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowDiscovery((v) => !v)}
            className="rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap shrink-0"
          >
            {showDiscovery ? 'Hide App Catalog' : 'Discover Windows Apps'}
          </button>
          <button
            type="button"
            onClick={() => setShowWfpInspector((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap shrink-0"
          >
            <Code2 className="h-3.5 w-3.5 text-[#38BDF8]" />
            WFP Filters ({compiledFilters.length})
          </button>
          <button
            type="button"
            onClick={openNewEditor}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add App Route
          </button>
        </div>
      </section>

      {/* Discoverable Windows Apps Quick-Add Strip */}
      {showDiscovery && (
        <section className="border border-[#232E40] bg-[#141B26] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#F1F5F9]">Windows Application Discovery Catalog</h3>
              <p className="text-xs text-[#94A3B8]">
                In Native Service Mode, WinNet.Service enumerates running processes and installed executables directly via Windows IP Helper & Process APIs. Add common Windows apps below or enter any custom path.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDiscovery(false)}
              className="text-[#94A3B8] hover:text-[#F1F5F9]"
              aria-label="Close app catalog"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {DISCOVERABLE_WINDOWS_APPS.map((item) => {
              const alreadyAdded = profile.appRoutes.some(
                (r) => r.executablePath.toLowerCase() === item.executablePath.toLowerCase()
              );
              return (
                <div
                  key={item.executablePath}
                  className="flex items-center justify-between gap-3 border border-[#232E40] bg-[#0B0F17] px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[#F1F5F9]">{item.appName}</div>
                    <div className="truncate font-mono text-[11px] text-[#94A3B8]">
                      {item.executablePath}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={alreadyAdded}
                    onClick={() => handleQuickAddDiscovered(item)}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                      alreadyAdded
                        ? 'text-[#94A3B8] opacity-60 cursor-not-allowed'
                        : 'bg-[#1A2332] text-[#38BDF8] hover:bg-[#232E40]'
                    }`}
                  >
                    {alreadyAdded ? 'Added' : 'Add'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Compiled WFP Filter Inspector */}
      {showWfpInspector && (
        <section className="border border-[#232E40] bg-[#141B26]">
          <div className="flex items-center justify-between border-b border-[#232E40] px-5 py-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F1F5F9]">Compiled WFP / IPC Filter Set</h3>
              <p className="text-xs text-[#94A3B8]">
                Exact layer filters generated for WinNet.Service ({compiledFilters.length} active entries)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowWfpInspector(false)}
              className="text-xs text-[#94A3B8] hover:text-[#F1F5F9]"
            >
              Close
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#232E40] text-[#94A3B8]">
                  <th className="px-5 py-2.5">Scope</th>
                  <th className="px-4 py-2.5">Filter Key</th>
                  <th className="px-4 py-2.5">WFP Layer</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Target IP / DNS</th>
                  <th className="px-5 py-2.5">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40] font-mono">
                {compiledFilters.map((f) => (
                  <tr key={f.filterKey} className="hover:bg-[#1A2332]/60">
                    <td className="px-5 py-2 font-sans text-[#94A3B8]">{f.layerScope}</td>
                    <td className="px-4 py-2 text-[#F1F5F9]">{f.filterKey}</td>
                    <td className="px-4 py-2 text-[#38BDF8]">{f.layer}</td>
                    <td
                      className={`px-4 py-2 font-semibold ${
                        f.action === 'BLOCK' ? 'text-[#EF4444]' : 'text-[#22C55E]'
                      }`}
                    >
                      {f.action}
                    </td>
                    <td className="px-4 py-2 text-[#F1F5F9] tabular-nums">
                      {f.targetSourceIp ?? f.targetDnsIp ?? '—'}
                    </td>
                    <td className="px-5 py-2 font-sans text-[#94A3B8]">{f.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Main Per-App Routing Table */}
      <section className="border border-[#232E40] bg-[#141B26]">
        {filteredRules.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#F1F5F9]">No matching application routes</p>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Adjust your search filter or add a Windows application routing rule.
            </p>
            <button
              type="button"
              onClick={openNewEditor}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add First App Route
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                  <th className="px-5 py-3">Enabled</th>
                  <th className="px-4 py-3">Application & Executable</th>
                  <th className="px-4 py-3">Policy & Failover</th>
                  <th className="px-4 py-3">Effective Route</th>
                  <th className="px-4 py-3">App DNS</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40]">
                {filteredRules.map((rule) => {
                  const decision = resolveEffectiveAppRoute(rule, profile, backend);
                  const assignedAdapter = profile.adapters.find((a) => a.id === rule.assignedAdapterId);
                  const stateTone =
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
                    <tr key={rule.id} className="transition-colors hover:bg-[#1A2332]/70">
                      <td className="px-5 py-3.5 align-top">
                        <button
                          type="button"
                          onClick={() => handleToggleEnabled(rule.id)}
                          aria-label={`Toggle ${rule.appName} route`}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            rule.enabled ? 'bg-[#38BDF8]' : 'bg-[#232E40]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#0B0F17] transition-transform ${
                              rule.enabled ? 'translate-x-4.5' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="font-medium text-[#F1F5F9]">{rule.appName}</div>
                        <div className="max-w-xs truncate font-mono text-xs text-[#94A3B8]">
                          {rule.executablePath}
                        </div>
                        <div className="mt-0.5 text-xs text-[#94A3B8]">
                          {rule.category} ·{' '}
                          {rule.includeChildProcesses ? 'Child processes inherited' : 'Parent exe only'}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs">
                        <div className="font-medium text-[#F1F5F9]">
                          {rule.routingMode} → {assignedAdapter?.interfaceAlias ?? 'Unassigned'}
                        </div>
                        {rule.routingMode === 'Failover' && (
                          <div className="mt-0.5 text-[#94A3B8]">
                            Chain:{' '}
                            {rule.failoverChainIds
                              .map((id) => profile.adapters.find((a) => a.id === id)?.interfaceAlias ?? id)
                              .join(' → ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs">
                        <div className={`font-medium ${stateTone}`}>
                          {decision.enforcementState} · {decision.effectiveAdapterNames.join(' / ')}
                        </div>
                        <div className="mt-0.5 text-[#94A3B8]">{decision.reason}</div>
                      </td>
                      <td className="px-4 py-3.5 align-top font-mono text-xs text-[#94A3B8]">
                        <div>{decision.effectiveDns}</div>
                        {decision.dnsLeakWarning && (
                          <div className="mt-0.5 inline-flex items-center gap-1 font-sans text-[#F59E0B]">
                            <ShieldAlert className="h-3 w-3" />
                            System DNS may bypass VPN/Strict interface
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 align-top text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(rule)}
                            className="rounded p-1.5 text-[#94A3B8] hover:bg-[#232E40] hover:text-[#F1F5F9]"
                            aria-label={`Edit ${rule.appName}`}
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRule(rule.id)}
                            className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                            aria-label={`Delete ${rule.appName}`}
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
        )}
      </section>

      {/* Slide-over Rule Editor */}
      {editingRule && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-lg flex-col border-l border-[#232E40] bg-[#0F141E]">
            <div className="flex items-center justify-between border-b border-[#232E40] px-6 py-4">
              <h3 className="text-base font-semibold text-[#F1F5F9]">
                {isNewRule ? 'Add Application Route' : `Edit ${editingRule.appName}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="rounded p-1 text-[#94A3B8] hover:bg-[#1A2332] hover:text-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-sm">
              {formError && (
                <div className="border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#EF4444]">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Application Name</label>
                <input
                  type="text"
                  value={editingRule.appName}
                  onChange={(e) => setEditingRule({ ...editingRule, appName: e.target.value })}
                  placeholder="e.g., Google Chrome"
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Windows Executable Path (WFP AppId Source)
                </label>
                <input
                  type="text"
                  value={editingRule.executablePath}
                  onChange={(e) =>
                    setEditingRule({ ...editingRule, executablePath: e.target.value })
                  }
                  placeholder="C:\Program Files\Google\Chrome\Application\chrome.exe"
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Primary Adapter</label>
                  <select
                    value={editingRule.assignedAdapterId}
                    onChange={(e) =>
                      setEditingRule({ ...editingRule, assignedAdapterId: e.target.value })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
                  >
                    {profile.adapters.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.interfaceAlias} ({a.type})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Routing Mode</label>
                  <select
                    value={editingRule.routingMode}
                    onChange={(e) =>
                      setEditingRule({
                        ...editingRule,
                        routingMode: e.target.value as RoutingMode,
                      })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="Strict">Strict (Fail-Closed Kill-Switch)</option>
                    <option value="Preferred">Preferred (OS Default Fallback)</option>
                    <option value="Failover">Automatic Failover Chain</option>
                    <option value="MultiConnection">Multi-Connection Distribution</option>
                  </select>
                </div>
              </div>

              {editingRule.routingMode === 'Failover' && (
                <div className="border border-[#232E40] bg-[#141B26] p-3.5">
                  <div className="text-xs font-medium text-[#F1F5F9]">Ordered Failover Chain</div>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Select and order adapters from highest to lowest priority.
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {profile.adapters.map((a) => {
                      const included = editingRule.failoverChainIds.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => toggleAdapterInChain(a.id)}
                          className={`rounded border px-2.5 py-1 text-xs transition-colors ${
                            included
                              ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                              : 'border-[#232E40] text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          {a.interfaceAlias}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 divide-y divide-[#232E40] border-t border-[#232E40]">
                    {editingRule.failoverChainIds.map((id, idx) => {
                      const adapter = profile.adapters.find((a) => a.id === id);
                      return (
                        <div key={id} className="flex items-center justify-between py-2 text-xs">
                          <span className="font-mono text-[#F1F5F9]">
                            {idx + 1}. {adapter?.interfaceAlias ?? id} ({adapter?.type ?? 'Unknown'})
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveFailoverItem(idx, -1)}
                              className="rounded p-1 text-[#94A3B8] hover:bg-[#1A2332] disabled:opacity-30"
                              aria-label="Move up"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === editingRule.failoverChainIds.length - 1}
                              onClick={() => moveFailoverItem(idx, 1)}
                              className="rounded p-1 text-[#94A3B8] hover:bg-[#1A2332] disabled:opacity-30"
                              aria-label="Move down"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">App DNS Behavior</label>
                  <select
                    value={editingRule.dnsBehavior}
                    onChange={(e) =>
                      setEditingRule({
                        ...editingRule,
                        dnsBehavior: e.target.value as AppDnsBehavior,
                      })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="AdapterDNS">Follow Assigned Adapter DNS</option>
                    <option value="Custom">Custom Per-App DNS</option>
                    <option value="SystemDefault">Windows System Default</option>
                  </select>
                </div>

                {editingRule.dnsBehavior === 'Custom' && (
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">Custom DNS IPv4</label>
                    <input
                      type="text"
                      value={editingRule.customDnsServer}
                      onChange={(e) =>
                        setEditingRule({ ...editingRule, customDnsServer: e.target.value })
                      }
                      placeholder="9.9.9.9"
                      className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#F1F5F9]">
                <input
                  type="checkbox"
                  checked={editingRule.includeChildProcesses}
                  onChange={(e) =>
                    setEditingRule({ ...editingRule, includeChildProcesses: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#38BDF8]"
                />
                Apply policy to spawned child processes (launcher / helper subprocess tracking)
              </label>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Notes</label>
                <textarea
                  rows={2}
                  value={editingRule.notes}
                  onChange={(e) => setEditingRule({ ...editingRule, notes: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-[#232E40] px-6 py-4">
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="rounded-md border border-[#232E40] bg-[#1A2332] px-4 py-2 text-xs font-medium text-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRule}
                className="rounded-md bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC]"
              >
                Save Route
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
