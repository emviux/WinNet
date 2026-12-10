import { useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import type { ConfigurationProfile, PerAppProxyOverride, ProxyConfig } from '../types/winnet';
import { isValidWindowsExePath } from '../engine/routingEngine';
import { generateProxyScript } from '../engine/scriptGenerator';
import { downloadTextFile } from '../engine/storage';

interface ProxyViewProps {
  profile: ConfigurationProfile;
  onUpdateProxy: (next: ProxyConfig) => void;
  onNotify: (msg: string) => void;
}

export function ProxyView({ profile, onUpdateProxy, onNotify }: ProxyViewProps) {
  const { proxy } = profile;
  const [newAppName, setNewAppName] = useState('');
  const [newExePath, setNewExePath] = useState('C:\\Program Files\\');
  const [newProtocol, setNewProtocol] = useState<'HTTP' | 'SOCKS5'>('SOCKS5');
  const [newHost, setNewHost] = useState('127.0.0.1');
  const [newPort, setNewPort] = useState(10808);
  const [formError, setFormError] = useState<string | null>(null);

  const handleAddOverride = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!newAppName.trim()) {
      setFormError('Enter an application name.');
      return;
    }
    if (!isValidWindowsExePath(newExePath)) {
      setFormError('Enter a valid absolute Windows executable path (.exe).');
      return;
    }
    if (!newHost.trim() || newPort < 1 || newPort > 65535) {
      setFormError('Enter a valid proxy host and port (1–65535).');
      return;
    }

    const entry: PerAppProxyOverride = {
      id: `proxy-app-${Date.now()}`,
      appName: newAppName.trim(),
      executablePath: newExePath.trim(),
      protocol: newProtocol,
      host: newHost.trim(),
      port: newPort,
      enabled: true,
    };
    onUpdateProxy({
      ...proxy,
      perAppOverrides: [...proxy.perAppOverrides, entry],
    });
    setNewAppName('');
    setNewExePath('C:\\Program Files\\');
    onNotify(`Added per-app proxy override for ${entry.appName}`);
  };

  const toggleOverride = (id: string) => {
    onUpdateProxy({
      ...proxy,
      perAppOverrides: proxy.perAppOverrides.map((o) =>
        o.id === id ? { ...o, enabled: !o.enabled } : o
      ),
    });
  };

  const removeOverride = (id: string) => {
    onUpdateProxy({
      ...proxy,
      perAppOverrides: proxy.perAppOverrides.filter((o) => o.id !== id),
    });
  };

  const handleExportPs = () => {
    downloadTextFile('winnet-proxy.ps1', generateProxyScript(profile));
    onNotify('Downloaded winnet-proxy.ps1');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">System & Per-App Proxy Management</h2>
          <p className="text-xs text-[#94A3B8]">
            Manage Windows WinINET system proxy, PAC auto-configuration, and per-executable proxy forwarding rules.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportPs}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
          Export Proxy .ps1
        </button>
      </div>

      {/* System Proxy Settings */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="border border-[#232E40] bg-[#141B26] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Windows System Proxy</h3>
            <button
              type="button"
              onClick={() =>
                onUpdateProxy({ ...proxy, systemProxyEnabled: !proxy.systemProxyEnabled })
              }
              className={`rounded-md px-3 py-1 text-xs font-semibold ${
                proxy.systemProxyEnabled
                  ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/40'
                  : 'bg-[#1A2332] text-[#94A3B8] border border-[#232E40]'
              }`}
            >
              {proxy.systemProxyEnabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-[#94A3B8]">Protocol</label>
              <select
                value={proxy.protocol}
                onChange={(e) =>
                  onUpdateProxy({ ...proxy, protocol: e.target.value as 'HTTP' | 'SOCKS5' })
                }
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
              >
                <option value="HTTP">HTTP / HTTPS</option>
                <option value="SOCKS5">SOCKS5</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Server Host</label>
              <input
                type="text"
                value={proxy.server}
                onChange={(e) => onUpdateProxy({ ...proxy, server: e.target.value })}
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Port</label>
              <input
                type="number"
                min={1}
                max={65535}
                value={proxy.port}
                onChange={(e) =>
                  onUpdateProxy({
                    ...proxy,
                    port: Math.max(1, Math.min(65535, Number(e.target.value) || 8080)),
                  })
                }
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#94A3B8]">Bypass List (semicolon-separated)</label>
            <input
              type="text"
              value={proxy.bypassList}
              onChange={(e) => onUpdateProxy({ ...proxy, bypassList: e.target.value })}
              className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
            />
          </div>

          <div className="border-t border-[#232E40] pt-3 space-y-2.5">
            <label className="flex items-center gap-2.5 text-xs text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={proxy.pacEnabled}
                onChange={(e) => onUpdateProxy({ ...proxy, pacEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#38BDF8]"
              />
              Use Proxy Auto-Configuration (PAC) script URL
            </label>
            {proxy.pacEnabled && (
              <input
                type="url"
                value={proxy.pacUrl}
                onChange={(e) => onUpdateProxy({ ...proxy, pacUrl: e.target.value })}
                placeholder="http://127.0.0.1:8080/proxy.pac"
                className="w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
              />
            )}
          </div>
        </div>

        {/* Add Per-App Proxy Override */}
        <form
          onSubmit={handleAddOverride}
          className="border border-[#232E40] bg-[#141B26] p-5 space-y-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Add Per-Application Proxy Override</h3>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Enforced by WinNet.Service when steering proxy-compatible apps via the User-Mode Bind Proxy backend.
            </p>
          </div>

          {formError && (
            <div className="border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#94A3B8]">App Name</label>
              <input
                type="text"
                value={newAppName}
                onChange={(e) => setNewAppName(e.target.value)}
                placeholder="Mozilla Firefox"
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Protocol</label>
              <select
                value={newProtocol}
                onChange={(e) => setNewProtocol(e.target.value as 'HTTP' | 'SOCKS5')}
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
              >
                <option value="SOCKS5">SOCKS5</option>
                <option value="HTTP">HTTP</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#94A3B8]">Windows Executable Path</label>
            <input
              type="text"
              value={newExePath}
              onChange={(e) => setNewExePath(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs text-[#94A3B8]">Proxy Host</label>
              <input
                type="text"
                value={newHost}
                onChange={(e) => setNewHost(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Port</label>
              <input
                type="number"
                min={1}
                max={65535}
                value={newPort}
                onChange={(e) => setNewPort(Number(e.target.value))}
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
              />
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Per-App Override
          </button>
        </form>
      </section>

      {/* Per-App Overrides Table */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="border-b border-[#232E40] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#F1F5F9]">Configured Per-App Proxy Overrides</h3>
        </div>
        {proxy.perAppOverrides.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-[#94A3B8]">
            No per-application proxy overrides configured.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                  <th className="px-5 py-3">Enabled</th>
                  <th className="px-4 py-3">Application</th>
                  <th className="px-4 py-3">Endpoint</th>
                  <th className="px-5 py-3 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40]">
                {proxy.perAppOverrides.map((item) => (
                  <tr key={item.id} className="hover:bg-[#1A2332]/70">
                    <td className="px-5 py-3">
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={() => toggleOverride(item.id)}
                        className="h-4 w-4 accent-[#38BDF8]"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#F1F5F9]">{item.appName}</div>
                      <div className="font-mono text-xs text-[#94A3B8]">{item.executablePath}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#F1F5F9] tabular-nums">
                      {item.protocol}://{item.host}:{item.port}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => removeOverride(item.id)}
                        className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                        aria-label={`Remove ${item.appName} proxy`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
