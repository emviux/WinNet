import { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Search, Trash2, X } from 'lucide-react';
import type {
  FirewallAction,
  FirewallDirection,
  FirewallProfileScope,
  FirewallProtocol,
  FirewallRule,
} from '../types/winnet';
import { isValidPortSpec, isValidWindowsExePath } from '../engine/routingEngine';
import { generateFirewallScript } from '../engine/scriptGenerator';
import { downloadTextFile } from '../engine/storage';

interface FirewallViewProps {
  rules: FirewallRule[];
  onUpdateRules: (next: FirewallRule[]) => void;
  onNotify: (msg: string) => void;
}

const NEW_RULE = (): FirewallRule => ({
  id: `fw-${Date.now()}`,
  name: '',
  appPath: 'C:\\Program Files\\',
  direction: 'Outbound',
  action: 'Block',
  protocol: 'TCP',
  ports: '443',
  profiles: ['Private', 'Public'],
  enabled: true,
  notes: '',
});

export function FirewallView({ rules, onUpdateRules, onNotify }: FirewallViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'All' | 'Allow' | 'Block' | 'Inbound' | 'Outbound'>('All');
  const [editing, setEditing] = useState<FirewallRule | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter((r) => {
      if (filter === 'Allow' && r.action !== 'Allow') return false;
      if (filter === 'Block' && r.action !== 'Block') return false;
      if (filter === 'Inbound' && r.direction !== 'Inbound') return false;
      if (filter === 'Outbound' && r.direction !== 'Outbound') return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.appPath.toLowerCase().includes(q) ||
        r.ports.toLowerCase().includes(q)
      );
    });
  }, [rules, search, filter]);

  const openEditor = (rule?: FirewallRule) => {
    setError(null);
    if (rule) {
      setIsNew(false);
      setEditing({ ...rule, profiles: [...rule.profiles] });
    } else {
      setIsNew(true);
      setEditing(NEW_RULE());
    }
  };

  const toggleProfileScope = (scope: FirewallProfileScope) => {
    if (!editing) return;
    const exists = editing.profiles.includes(scope);
    const next = exists
      ? editing.profiles.filter((p) => p !== scope)
      : [...editing.profiles, scope];
    if (next.length === 0) return;
    setEditing({ ...editing, profiles: next });
  };

  const handleSave = () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      setError('Rule display name is required.');
      return;
    }
    if (!isValidWindowsExePath(editing.appPath)) {
      setError('Enter a valid absolute Windows executable path (.exe).');
      return;
    }
    if (editing.protocol !== 'Any' && !isValidPortSpec(editing.ports)) {
      setError('Ports must be "Any", a port number, comma-separated list, or range (e.g. 80,443,27000-27100).');
      return;
    }

    const sanitized: FirewallRule = {
      ...editing,
      name: editing.name.trim(),
      appPath: editing.appPath.trim(),
      ports: editing.protocol === 'Any' ? 'Any' : editing.ports.trim() || 'Any',
    };

    if (isNew) {
      onUpdateRules([...rules, sanitized]);
      onNotify(`Added firewall rule "${sanitized.name}"`);
    } else {
      onUpdateRules(rules.map((r) => (r.id === sanitized.id ? sanitized : r)));
      onNotify(`Updated firewall rule "${sanitized.name}"`);
    }
    setEditing(null);
  };

  const handleExportPs = () => {
    downloadTextFile('winnet-firewall.ps1', generateFirewallScript(rules));
    onNotify('Downloaded winnet-firewall.ps1');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">Windows Defender Firewall Rules</h2>
          <p className="text-xs text-[#94A3B8]">
            Manage executable-level inbound and outbound firewall policies across Domain, Private, and Public profiles.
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
            New Rule
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search rule, executable, or port..."
            className="w-full rounded-md border border-[#232E40] bg-[#141B26] py-2 pl-9 pr-3 text-sm text-[#F1F5F9] placeholder-[#94A3B8] focus:border-[#38BDF8] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-md border border-[#232E40] bg-[#141B26] p-1">
          {(['All', 'Allow', 'Block', 'Inbound', 'Outbound'] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setFilter(item)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === item
                  ? 'bg-[#1A2332] text-[#38BDF8]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <section className="border border-[#232E40] bg-[#141B26]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#F1F5F9]">No matching firewall rules</p>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Clear your filters or create a new Windows Defender Firewall rule.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilter('All');
              }}
              className="mt-4 rounded-md border border-[#232E40] bg-[#1A2332] px-3.5 py-1.5 text-xs font-medium text-[#F1F5F9]"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                  <th className="px-5 py-3">Enabled</th>
                  <th className="px-4 py-3">Rule & Program</th>
                  <th className="px-4 py-3">Direction & Action</th>
                  <th className="px-4 py-3">Protocol / Ports</th>
                  <th className="px-4 py-3">Profiles</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40]">
                {filtered.map((rule) => (
                  <tr key={rule.id} className="transition-colors hover:bg-[#1A2332]/70">
                    <td className="px-5 py-3.5 align-top">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={() =>
                          onUpdateRules(
                            rules.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r))
                          )
                        }
                        aria-label={`Toggle ${rule.name}`}
                        className="h-4 w-4 accent-[#38BDF8]"
                      />
                    </td>
                    <td className="px-4 py-3.5 align-top">
                      <div className="font-medium text-[#F1F5F9]">{rule.name}</div>
                      <div className="max-w-xs truncate font-mono text-xs text-[#94A3B8]">
                        {rule.appPath}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 align-top text-xs">
                      <span className="text-[#94A3B8]">{rule.direction} · </span>
                      <span
                        className={
                          rule.action === 'Allow'
                            ? 'font-semibold text-[#22C55E]'
                            : 'font-semibold text-[#EF4444]'
                        }
                      >
                        {rule.action}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 align-top font-mono text-xs text-[#F1F5F9] tabular-nums">
                      {rule.protocol} / {rule.ports}
                    </td>
                    <td className="px-4 py-3.5 align-top text-xs text-[#94A3B8]">
                      {rule.profiles.join(' · ')}
                    </td>
                    <td className="px-5 py-3.5 align-top text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditor(rule)}
                          className="rounded p-1.5 text-[#94A3B8] hover:bg-[#232E40] hover:text-[#F1F5F9]"
                          aria-label={`Edit ${rule.name}`}
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateRules(rules.filter((r) => r.id !== rule.id));
                            onNotify(`Deleted rule "${rule.name}"`);
                          }}
                          className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                          aria-label={`Delete ${rule.name}`}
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
        )}
      </section>

      {editing && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-lg flex-col border-l border-[#232E40] bg-[#0F141E]">
            <div className="flex items-center justify-between border-b border-[#232E40] px-6 py-4">
              <h3 className="text-base font-semibold text-[#F1F5F9]">
                {isNew ? 'New Firewall Rule' : 'Edit Firewall Rule'}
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

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Rule Name</label>
                <input
                  type="text"
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder="WinNet — Block Telemetry"
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Program Executable Path
                </label>
                <input
                  type="text"
                  value={editing.appPath}
                  onChange={(e) => setEditing({ ...editing, appPath: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Direction</label>
                  <select
                    value={editing.direction}
                    onChange={(e) =>
                      setEditing({ ...editing, direction: e.target.value as FirewallDirection })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  >
                    <option value="Outbound">Outbound</option>
                    <option value="Inbound">Inbound</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Action</label>
                  <select
                    value={editing.action}
                    onChange={(e) =>
                      setEditing({ ...editing, action: e.target.value as FirewallAction })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  >
                    <option value="Allow">Allow</option>
                    <option value="Block">Block</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Protocol</label>
                  <select
                    value={editing.protocol}
                    onChange={(e) =>
                      setEditing({ ...editing, protocol: e.target.value as FirewallProtocol })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-sm text-[#F1F5F9]"
                  >
                    <option value="TCP">TCP</option>
                    <option value="UDP">UDP</option>
                    <option value="Any">Any</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">Ports</label>
                  <input
                    type="text"
                    disabled={editing.protocol === 'Any'}
                    value={editing.ports}
                    onChange={(e) => setEditing({ ...editing, ports: e.target.value })}
                    placeholder="80,443 or 27000-27100"
                    className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 font-mono text-xs text-[#F1F5F9] disabled:opacity-40"
                  />
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-[#94A3B8]">Firewall Profiles</div>
                <div className="mt-2 flex gap-2">
                  {(['Domain', 'Private', 'Public'] as FirewallProfileScope[]).map((scope) => {
                    const active = editing.profiles.includes(scope);
                    return (
                      <button
                        key={scope}
                        type="button"
                        onClick={() => toggleProfileScope(scope)}
                        className={`rounded border px-3 py-1.5 text-xs font-medium ${
                          active
                            ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                            : 'border-[#232E40] text-[#94A3B8]'
                        }`}
                      >
                        {scope}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Notes</label>
                <textarea
                  rows={2}
                  value={editing.notes}
                  onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
                />
              </div>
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
                Save Rule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
