import { useState } from 'react';
import { ArrowUpRight, Lock, Plus, ShieldCheck, X } from 'lucide-react';
import type {
  ConfigurationProfile,
  NativeServiceStatus,
  RoutingBackendType,
  VpnConnectionState,
  VpnIntegrationStatus,
  VpnProviderProfile,
  VpnVendor,
  WorkspaceSection,
} from '../types/winnet';
import {
  evaluateLayerAVpnTransport,
  isPhysicalAdapter,
  isValidWindowsExePath,
  resolveEffectiveAppRoute,
} from '../engine/routingEngine';

interface VpnConnectionsViewProps {
  profile: ConfigurationProfile;
  backend: RoutingBackendType;
  serviceStatus: NativeServiceStatus;
  onUpdateProviders: (next: VpnProviderProfile[]) => void;
  onToggleVpnState: (providerId: string, state: VpnConnectionState) => void;
  onNavigate: (section: WorkspaceSection) => void;
  onNotify: (msg: string) => void;
}

const INTEGRATION_LABELS: Record<VpnIntegrationStatus, { label: string; tone: string }> = {
  ConnectedAndUsable: { label: 'Connected & Usable', tone: 'text-[#22C55E]' },
  Detected: { label: 'Detected', tone: 'text-[#38BDF8]' },
  PartiallySupported: { label: 'Partially Supported', tone: 'text-[#F59E0B]' },
  RequiresManualConfiguration: { label: 'Requires Manual Config', tone: 'text-[#F59E0B]' },
  Unsupported: { label: 'Unsupported', tone: 'text-[#EF4444]' },
};

export function VpnConnectionsView({
  profile,
  backend,
  serviceStatus,
  onUpdateProviders,
  onToggleVpnState,
  onNavigate,
  onNotify,
}: VpnConnectionsViewProps) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [vendor, setVendor] = useState<VpnVendor>('Custom');
  const [exePath, setExePath] = useState('C:\\Program Files\\');
  const [serviceName, setServiceName] = useState('');
  const [virtualAdapterId, setVirtualAdapterId] = useState('');
  const [protocol, setProtocol] = useState<VpnProviderProfile['tunnelProtocol']>('WireGuard');
  const [error, setError] = useState<string | null>(null);

  const decisions = profile.appRoutes
    .filter((r) => r.enabled)
    .map((r) => resolveEffectiveAppRoute(r, profile, backend));
  const appsUsingVpn = decisions.filter((d) => d.usesVpnTunnel).length;
  const appsBypassingVpn = decisions.filter(
    (d) => d.enforcementState === 'VpnBypassedPhysical'
  ).length;
  const strictPoliciesCount =
    profile.appRoutes.filter(
      (r) =>
        r.enabled &&
        (r.vpnPolicy === 'VpnRequired' ||
          (r.vpnPolicy === 'PhysicalAdapterOnly' && r.strictPhysicalBinding) ||
          r.killSwitchEnabled)
    ).length +
    profile.vpnTransportRules.filter((t) => t.enabled && t.strictFailClosed).length;

  const physicalUp = profile.adapters.filter(
    (a) => isPhysicalAdapter(a) && a.status === 'Up'
  ).length;
  const connectedVpns = profile.vpnProviders.filter((v) => v.connectionState === 'Connected');

  const handleAddProvider = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Provider name is required.');
      return;
    }
    if (!isValidWindowsExePath(exePath)) {
      setError('Enter a valid absolute Windows executable path (.exe).');
      return;
    }

    const newProvider: VpnProviderProfile = {
      id: `vpn-${Date.now()}`,
      name: name.trim(),
      vendor,
      integrationStatus: virtualAdapterId ? 'Detected' : 'RequiresManualConfiguration',
      connectionState: 'Disconnected',
      virtualAdapterId: virtualAdapterId || null,
      clientExecutablePath: exePath.trim(),
      serviceNames: serviceName.trim() ? [serviceName.trim()] : [],
      helperExecutablePaths: [],
      tunnelProtocol: protocol,
      supportsMultiInterfaceTransport: false,
      discoverySource: 'ManualConfiguration',
      notes: 'Manually added VPN provider profile. Zero credentials stored.',
    };

    onUpdateProviders([...profile.vpnProviders, newProvider]);
    setAdding(false);
    setName('');
    setExePath('C:\\Program Files\\');
    setServiceName('');
    onNotify(`Added VPN provider "${newProvider.name}"`);
  };

  return (
    <div className="space-y-6">
      {/* VPN Overview KPI Strip */}
      <section className="grid grid-cols-1 divide-y divide-[#232E40] border border-[#232E40] bg-[#141B26] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">VPN Connection State</div>
          <div className="mt-1.5 text-lg font-semibold text-[#F1F5F9]">
            {connectedVpns.length > 0 ? connectedVpns[0].name : 'No Active VPN'}
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            <span className={connectedVpns.length > 0 ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
              {connectedVpns.length > 0 ? `${connectedVpns.length} Connected` : 'Disconnected'}
            </span>
            {' · '}
            {profile.vpnProviders.length} providers tracked
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">Split-Tunnel Traffic Balance</div>
          <div className="mt-1.5 font-mono text-lg font-semibold text-[#F1F5F9] tabular-nums">
            {appsUsingVpn} VPN · {appsBypassingVpn} Bypass
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            <span className="font-mono tabular-nums">{strictPoliciesCount}</span> strict fail-closed policies
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">Physical Uplinks Available</div>
          <div className="mt-1.5 font-mono text-lg font-semibold text-[#F1F5F9] tabular-nums">
            {physicalUp} Physical Up
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            {profile.adapters
              .filter(isPhysicalAdapter)
              .map((a) => `${a.interfaceAlias} (${a.status})`)
              .join(' · ')}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#94A3B8]">Routing Enforcement Health</div>
          <div
            className={`mt-1.5 text-lg font-semibold ${
              serviceStatus.mode === 'NativeServiceConnected'
                ? 'text-[#22C55E]'
                : 'text-[#38BDF8]'
            }`}
          >
            {serviceStatus.mode === 'NativeServiceConnected'
              ? 'Native Service Enforcing'
              : 'Configured (Local Mode)'}
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            {serviceStatus.mode === 'NativeServiceConnected'
              ? 'WFP / IPC active on Windows'
              : 'Connect WinNet.Service for live OS enforcement'}
          </div>
        </div>
      </section>

      {/* Header & Security Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            VPN Provider Discovery & Entity Separation
          </h2>
          <p className="text-xs text-[#94A3B8]">
            WinNet tracks VPN client executables, background services, virtual tunnel adapters, and outer physical transports separately. No VPN credentials or keys are stored or extracted.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('vpn-transport')}
            className="inline-flex items-center gap-1 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
          >
            Layer A Transport
            <ArrowUpRight className="h-3.5 w-3.5 text-[#38BDF8]" />
          </button>
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add VPN Provider
          </button>
        </div>
      </div>

      {/* VPN Provider Table */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                <th className="px-5 py-3">VPN Provider & Client Entities</th>
                <th className="px-4 py-3">Integration Status</th>
                <th className="px-4 py-3">Virtual Tunnel Adapter</th>
                <th className="px-4 py-3">Layer A Outer Transport</th>
                <th className="px-5 py-3 text-right">Tunnel State (Verify Fail-Closed)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232E40]">
              {profile.vpnProviders.map((provider) => {
                const virtualNic = profile.adapters.find((a) => a.id === provider.virtualAdapterId);
                const transportRule = profile.vpnTransportRules.find(
                  (t) => t.vpnProviderId === provider.id
                );
                const layerA = transportRule
                  ? evaluateLayerAVpnTransport(transportRule, profile)
                  : null;
                const integrationMeta = INTEGRATION_LABELS[provider.integrationStatus];

                return (
                  <tr key={provider.id} className="transition-colors hover:bg-[#1A2332]/70">
                    <td className="px-5 py-4 align-top">
                      <div className="flex items-center gap-2 font-medium text-[#F1F5F9]">
                        <Lock className="h-3.5 w-3.5 text-[#38BDF8]" />
                        <span>{provider.name}</span>
                        <span className="text-xs font-normal text-[#94A3B8]">
                          · {provider.tunnelProtocol}
                        </span>
                      </div>
                      <div className="mt-1 max-w-sm truncate font-mono text-xs text-[#94A3B8]">
                        Client: {provider.clientExecutablePath}
                      </div>
                      <div className="mt-0.5 text-xs text-[#94A3B8]">
                        Services: {provider.serviceNames.join(', ') || 'None'} · Helpers:{' '}
                        {provider.helperExecutablePaths.length}
                      </div>
                      <p className="mt-1 max-w-md text-xs text-[#94A3B8]">{provider.notes}</p>
                    </td>

                    <td className="px-4 py-4 align-top text-xs">
                      <div className={`font-semibold ${integrationMeta.tone}`}>
                        {integrationMeta.label}
                      </div>
                      <div className="mt-0.5 text-[#94A3B8]">{provider.discoverySource}</div>
                      <div className="mt-1 text-[#94A3B8]">
                        Multi-NIC Native:{' '}
                        <span className="text-[#F1F5F9]">
                          {provider.supportsMultiInterfaceTransport ? 'Supported' : 'Single-Socket Only'}
                        </span>
                      </div>
                    </td>

                    <td className="px-4 py-4 align-top text-xs">
                      {virtualNic ? (
                        <>
                          <div className="font-medium text-[#F1F5F9]">
                            {virtualNic.interfaceAlias}
                          </div>
                          <div className="font-mono text-[#94A3B8] tabular-nums">
                            {virtualNic.ipv4Address} · {virtualNic.status}
                          </div>
                          <div className="font-mono text-[11px] text-[#94A3B8]">
                            DNS: {virtualNic.dnsServers.join(', ') || 'None'}
                          </div>
                        </>
                      ) : (
                        <span className="text-[#F59E0B]">No virtual adapter mapped</span>
                      )}
                    </td>

                    <td className="px-4 py-4 align-top text-xs">
                      {layerA ? (
                        <>
                          <div className="font-medium text-[#F1F5F9]">
                            {layerA.effectivePhysicalAdapterNames.join(' / ')}
                          </div>
                          <div className="mt-0.5 text-[#94A3B8]">
                            {layerA.state} · Loop Guard Active
                          </div>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigate('vpn-transport')}
                          className="text-[#38BDF8] hover:underline"
                        >
                          Configure Layer A Rule
                        </button>
                      )}
                    </td>

                    <td className="px-5 py-4 align-top text-right">
                      <div className="inline-flex items-center gap-1 rounded-md bg-[#0B0F17] p-0.5">
                        {(['Connected', 'Degraded', 'Disconnected'] as VpnConnectionState[]).map(
                          (st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => onToggleVpnState(provider.id, st)}
                              className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                                provider.connectionState === st
                                  ? st === 'Connected'
                                    ? 'bg-[#22C55E]/20 text-[#22C55E]'
                                    : st === 'Degraded'
                                      ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                                      : 'bg-[#EF4444]/20 text-[#EF4444]'
                                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                              }`}
                            >
                              {st}
                            </button>
                          )
                        )}
                      </div>
                      <div className="mt-1.5 text-[11px] text-[#94A3B8]">
                        Syncs linked virtual adapter status
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Security & Credential Guarantee Strip */}
      <section className="flex items-start gap-3 border border-[#232E40] bg-[#141B26] px-5 py-4 text-xs text-[#94A3B8]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#22C55E]" />
        <div>
          <span className="font-semibold text-[#F1F5F9]">Zero-Credential Discovery Policy:</span>{' '}
          WinNet Control discovers VPN adapters, services, and executables using standard Windows
          interface and service APIs only. It never reads VPN account credentials, auth cookies, or
          WireGuard/OpenVPN private keys from installed third-party VPN clients.
        </div>
      </section>

      {/* Add Custom VPN Provider Modal */}
      {adding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleAddProvider}
            className="w-full max-w-lg border border-[#232E40] bg-[#0F141E]"
          >
            <div className="flex items-center justify-between border-b border-[#232E40] px-6 py-4">
              <h3 className="text-base font-semibold text-[#F1F5F9]">Register VPN Provider</h3>
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="rounded p-1 text-[#94A3B8] hover:text-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 px-6 py-5 text-sm">
              {error && (
                <div className="border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#94A3B8]">Provider Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Mullvad / Proton / Custom VPN"
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Vendor Family</label>
                  <select
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value as VpnVendor)}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    <option value="Windscribe">Windscribe</option>
                    <option value="WireGuard">WireGuard</option>
                    <option value="OpenVPN">OpenVPN</option>
                    <option value="WindowsBuiltIn">Windows Built-In</option>
                    <option value="Custom">Custom Provider</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Client Executable Path</label>
                <input
                  type="text"
                  value={exePath}
                  onChange={(e) => setExePath(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#94A3B8]">Windows Service Name</label>
                  <input
                    type="text"
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    placeholder="Optional (e.g. WindscribeService)"
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Tunnel Protocol</label>
                  <select
                    value={protocol}
                    onChange={(e) =>
                      setProtocol(e.target.value as VpnProviderProfile['tunnelProtocol'])
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    <option value="WireGuard">WireGuard</option>
                    <option value="OpenVPN-UDP">OpenVPN UDP</option>
                    <option value="OpenVPN-TCP">OpenVPN TCP</option>
                    <option value="IKEv2">IKEv2</option>
                    <option value="MultipathQUIC">Multipath QUIC</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Mapped VPN Virtual Adapter</label>
                <select
                  value={virtualAdapterId}
                  onChange={(e) => setVirtualAdapterId(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                >
                  <option value="">Unmapped (Configure Later)</option>
                  {profile.adapters
                    .filter((a) => a.type === 'VPN' || a.isVpnVirtualAdapter)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.interfaceAlias} ({a.ipv4Address})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#232E40] px-6 py-4">
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="rounded-md border border-[#232E40] bg-[#1A2332] px-4 py-2 text-xs text-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#0B0F17]"
              >
                Register Provider
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
