import { useState } from 'react';
import { Download, Edit3, Plus, Trash2, X } from 'lucide-react';
import type {
  AdapterStatus,
  AdapterType,
  Ipv4Mode,
  Ipv6Mode,
  NetworkAdapter,
} from '../types/winnet';
import { isValidIpv4, isValidIpv6, isValidMtu } from '../engine/routingEngine';
import { generateAdapterScript } from '../engine/scriptGenerator';
import { downloadTextFile } from '../engine/storage';

interface AdaptersViewProps {
  adapters: NetworkAdapter[];
  onUpdateAdapters: (next: NetworkAdapter[]) => void;
  onNotify: (msg: string) => void;
}

const NEW_ADAPTER = (): NetworkAdapter => ({
  id: `nic-${Date.now()}`,
  interfaceAlias: 'Ethernet 3',
  friendlyName: 'New Windows Network Adapter',
  description: 'Custom interface profile',
  type: 'Ethernet',
  status: 'Up',
  macAddress: '02-00-00-00-00-01',
  ipv4Mode: 'DHCP',
  ipv4Address: '192.168.1.100',
  subnetMask: '255.255.255.0',
  ipv4Gateway: '192.168.1.1',
  ipv6Mode: 'Auto',
  ipv6Address: '',
  ipv6PrefixLength: 64,
  dnsServers: ['1.1.1.1', '1.0.0.1'],
  mtu: 1500,
  metered: false,
  metric: 30,
  linkSpeedMbps: 1000,
});

export function AdaptersView({ adapters, onUpdateAdapters, onNotify }: AdaptersViewProps) {
  const [editing, setEditing] = useState<NetworkAdapter | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [dnsText, setDnsText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const openEditor = (adapter?: NetworkAdapter) => {
    setError(null);
    if (adapter) {
      setIsNew(false);
      setEditing({ ...adapter, dnsServers: [...adapter.dnsServers] });
      setDnsText(adapter.dnsServers.join(', '));
    } else {
      const fresh = NEW_ADAPTER();
      setIsNew(true);
      setEditing(fresh);
      setDnsText(fresh.dnsServers.join(', '));
    }
  };

  const handleSave = () => {
    if (!editing) return;
    if (!editing.interfaceAlias.trim()) {
      setError('Windows Interface Alias is required (e.g., Ethernet, Wi-Fi).');
      return;
    }
    if (editing.ipv4Mode === 'Static') {
      if (!isValidIpv4(editing.ipv4Address) || !isValidIpv4(editing.subnetMask) || !isValidIpv4(editing.ipv4Gateway)) {
        setError('Static IPv4 mode requires valid IPv4 Address, Subnet Mask, and Gateway.');
        return;
      }
    }
    if (editing.ipv6Mode === 'Static' && !isValidIpv6(editing.ipv6Address)) {
      setError('Static IPv6 mode requires a valid IPv6 address.');
      return;
    }
    if (!isValidMtu(editing.mtu)) {
      setError('MTU must be an integer between 576 and 9000 bytes.');
      return;
    }

    const parsedDns = dnsText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const d of parsedDns) {
      if (!isValidIpv4(d) && !isValidIpv6(d)) {
        setError(`Invalid DNS address: ${d}`);
        return;
      }
    }

    const finalAdapter: NetworkAdapter = {
      ...editing,
      interfaceAlias: editing.interfaceAlias.trim(),
      friendlyName: editing.friendlyName.trim() || editing.interfaceAlias.trim(),
      dnsServers: parsedDns,
    };

    if (isNew) {
      onUpdateAdapters([...adapters, finalAdapter]);
      onNotify(`Added adapter ${finalAdapter.interfaceAlias}`);
    } else {
      onUpdateAdapters(adapters.map((a) => (a.id === finalAdapter.id ? finalAdapter : a)));
      onNotify(`Updated adapter ${finalAdapter.interfaceAlias}`);
    }
    setEditing(null);
  };

  const handleDelete = (id: string) => {
    if (adapters.length <= 1) {
      onNotify('Keep at least one adapter in the profile.');
      return;
    }
    onUpdateAdapters(adapters.filter((a) => a.id !== id));
    onNotify('Adapter removed from profile.');
  };

  const handleExportPs = () => {
    const script = generateAdapterScript(adapters);
    downloadTextFile('winnet-adapters.ps1', script);
    onNotify('Downloaded winnet-adapters.ps1');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">Windows Network Adapters</h2>
          <p className="text-xs text-[#94A3B8]">
            Configure IPv4/IPv6 addressing, gateways, MTU, metered status, and interface priority metrics.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportPs}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
            Export .ps1
          </button>
          <button
            type="button"
            onClick={() => openEditor()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Adapter
          </button>
        </div>
      </div>

      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                <th className="px-5 py-3">Interface</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">IPv4 Configuration</th>
                <th className="px-4 py-3">IPv6</th>
                <th className="px-4 py-3 text-right">MTU / Metric</th>
                <th className="px-4 py-3">DNS Servers</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232E40]">
              {adapters.map((adapter) => (
                <tr key={adapter.id} className="transition-colors hover:bg-[#1A2332]/70">
                  <td className="px-5 py-3.5 align-top">
                    <div className="font-medium text-[#F1F5F9]">{adapter.interfaceAlias}</div>
                    <div className="text-xs text-[#94A3B8]">
                      {adapter.friendlyName} · {adapter.type}
                      {adapter.metered ? ' · Metered' : ''}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                      MAC {adapter.macAddress} · {adapter.linkSpeedMbps} Mbps
                    </div>
                  </td>
                  <td className="px-4 py-3.5 align-top text-xs font-medium">
                    <span
                      className={
                        adapter.status === 'Up'
                          ? 'text-[#22C55E]'
                          : adapter.status === 'Degraded'
                            ? 'text-[#F59E0B]'
                            : 'text-[#EF4444]'
                      }
                    >
                      {adapter.status}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 align-top font-mono text-xs tabular-nums">
                    <div className="text-[#F1F5F9]">
                      {adapter.ipv4Address || 'DHCP Pending'} ({adapter.ipv4Mode})
                    </div>
                    <div className="text-[#94A3B8]">
                      GW {adapter.ipv4Gateway || '—'} · Mask {adapter.subnetMask || '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 align-top font-mono text-xs text-[#94A3B8]">
                    <div>{adapter.ipv6Mode}</div>
                    {adapter.ipv6Address && (
                      <div className="max-w-[160px] truncate">{adapter.ipv6Address}</div>
                    )}
                  </td>
                  <td className="px-4 py-3.5 align-top text-right font-mono text-xs text-[#F1F5F9] tabular-nums">
                    <div>{adapter.mtu} B</div>
                    <div className="text-[#94A3B8]">Metric {adapter.metric}</div>
                  </td>
                  <td className="px-4 py-3.5 align-top font-mono text-xs text-[#94A3B8] tabular-nums">
                    {adapter.dnsServers.length > 0 ? adapter.dnsServers.join(', ') : 'DHCP'}
                  </td>
                  <td className="px-5 py-3.5 align-top text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditor(adapter)}
                        className="rounded p-1.5 text-[#94A3B8] hover:bg-[#232E40] hover:text-[#F1F5F9]"
                        aria-label={`Edit ${adapter.interfaceAlias}`}
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(adapter.id)}
                        className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                        aria-label={`Delete ${adapter.interfaceAlias}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {editing && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-lg flex-col border-l border-[#232E40] bg-[#0F141E]">
            <div className="flex items-center justify-between border-b border-[#232E40] px-6 py-4">
              <h3 className="text-base font-semibold text-[#F1F5F9]">
                {isNew ? 'Add Network Adapter' : `Edit ${editing.interfaceAlias}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded p-1 text-[#94A3B8] hover:bg-[#1A2332] hover:text-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-sm">
              {error && (
                <div className="border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#EF4444]">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    Windows Interface Alias
                  </label>
                  <input
                    type="text"
                    value={editing.interfaceAlias}
                    onChange={(e) => setEditing({ ...editing, interfaceAlias: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Adapter Type</label>
                  <select
                    value={editing.type}
                    onChange={(e) => setEditing({ ...editing, type: e.target.value as AdapterType })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  >
                    <option value="Ethernet">Ethernet</option>
                    <option value="Wi-Fi">Wi-Fi</option>
                    <option value="USB Tethering">USB Tethering</option>
                    <option value="VPN">VPN</option>
                    <option value="Virtual">Virtual</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Hardware Name</label>
                  <input
                    type="text"
                    value={editing.friendlyName}
                    onChange={(e) => setEditing({ ...editing, friendlyName: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Link Status</label>
                  <select
                    value={editing.status}
                    onChange={(e) =>
                      setEditing({ ...editing, status: e.target.value as AdapterStatus })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  >
                    <option value="Up">Up</option>
                    <option value="Degraded">Degraded</option>
                    <option value="Down">Down</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">IPv4 Mode</label>
                  <select
                    value={editing.ipv4Mode}
                    onChange={(e) =>
                      setEditing({ ...editing, ipv4Mode: e.target.value as Ipv4Mode })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  >
                    <option value="DHCP">DHCP (Automatic)</option>
                    <option value="Static">Static IPv4</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">IPv4 Address</label>
                  <input
                    type="text"
                    value={editing.ipv4Address}
                    onChange={(e) => setEditing({ ...editing, ipv4Address: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Subnet Mask</label>
                  <input
                    type="text"
                    value={editing.subnetMask}
                    onChange={(e) => setEditing({ ...editing, subnetMask: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Default Gateway</label>
                  <input
                    type="text"
                    value={editing.ipv4Gateway}
                    onChange={(e) => setEditing({ ...editing, ipv4Gateway: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">IPv6 Mode</label>
                  <select
                    value={editing.ipv6Mode}
                    onChange={(e) =>
                      setEditing({ ...editing, ipv6Mode: e.target.value as Ipv6Mode })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  >
                    <option value="Auto">Auto (SLAAC / DHCPv6)</option>
                    <option value="Static">Static IPv6</option>
                    <option value="Disabled">Disabled</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">IPv6 Address</label>
                  <input
                    type="text"
                    disabled={editing.ipv6Mode === 'Disabled'}
                    value={editing.ipv6Address}
                    onChange={(e) => setEditing({ ...editing, ipv6Address: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9] disabled:opacity-40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">MTU (Bytes)</label>
                  <input
                    type="number"
                    min={576}
                    max={9000}
                    value={editing.mtu}
                    onChange={(e) => setEditing({ ...editing, mtu: Number(e.target.value) })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">OS Metric</label>
                  <input
                    type="number"
                    min={1}
                    max={9999}
                    value={editing.metric}
                    onChange={(e) => setEditing({ ...editing, metric: Number(e.target.value) })}
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Link Mbps</label>
                  <input
                    type="number"
                    min={1}
                    value={editing.linkSpeedMbps}
                    onChange={(e) =>
                      setEditing({ ...editing, linkSpeedMbps: Number(e.target.value) })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Adapter DNS Servers (comma-separated)
                </label>
                <input
                  type="text"
                  value={dnsText}
                  onChange={(e) => setDnsText(e.target.value)}
                  placeholder="1.1.1.1, 1.0.0.1"
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#F1F5F9]">
                <input
                  type="checkbox"
                  checked={editing.metered}
                  onChange={(e) => setEditing({ ...editing, metered: e.target.checked })}
                  className="h-4 w-4 accent-[#38BDF8]"
                />
                Mark as Windows Metered Connection (suppresses background Windows updates)
              </label>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-[#232E40] px-6 py-4">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-md border border-[#232E40] bg-[#1A2332] px-4 py-2 text-xs font-medium text-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="rounded-md bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC]"
              >
                Save Adapter
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
