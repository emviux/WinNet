import { useMemo, useState } from 'react';
import { Download, Plus, Search, Trash2, Upload } from 'lucide-react';
import type { HostEntry, HostGroup } from '../types/winnet';
import { isValidHostname, isValidIpv4, isValidIpv6 } from '../engine/routingEngine';
import { generateHostsFileContent } from '../engine/scriptGenerator';
import { downloadTextFile } from '../engine/storage';

interface HostsViewProps {
  entries: HostEntry[];
  onUpdateEntries: (next: HostEntry[]) => void;
  onNotify: (msg: string) => void;
}

export function HostsView({ entries, onUpdateEntries, onNotify }: HostsViewProps) {
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<'All' | HostGroup>('All');
  const [ip, setIp] = useState('127.0.0.1');
  const [hostname, setHostname] = useState('');
  const [group, setGroup] = useState<HostGroup>('Development');
  const [comment, setComment] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (groupFilter !== 'All' && e.group !== groupFilter) return false;
      if (!q) return true;
      return (
        e.hostname.toLowerCase().includes(q) ||
        e.ip.toLowerCase().includes(q) ||
        e.comment.toLowerCase().includes(q)
      );
    });
  }, [entries, search, groupFilter]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isValidIpv4(ip) && !isValidIpv6(ip)) {
      setError('Enter a valid IPv4 or IPv6 destination address.');
      return;
    }
    if (!isValidHostname(hostname)) {
      setError('Enter a valid hostname (e.g., dev.myapp.local).');
      return;
    }

    const entry: HostEntry = {
      id: `host-${Date.now()}`,
      ip: ip.trim(),
      hostname: hostname.trim().toLowerCase(),
      group,
      enabled: true,
      comment: comment.trim(),
    };
    onUpdateEntries([...entries, entry]);
    setHostname('');
    setComment('');
    onNotify(`Added hosts mapping ${entry.hostname}`);
  };

  const handleBulkImport = () => {
    const lines = bulkText.split(/\r?\n/);
    const imported: HostEntry[] = [];
    for (const raw of lines) {
      const cleaned = raw.trim();
      if (!cleaned || cleaned.startsWith('#')) continue;
      const [mainPart, ...commentParts] = cleaned.split('#');
      const tokens = mainPart.trim().split(/\s+/);
      if (tokens.length < 2) continue;
      const candidateIp = tokens[0];
      if (!isValidIpv4(candidateIp) && !isValidIpv6(candidateIp)) continue;
      for (const hostToken of tokens.slice(1)) {
        if (!isValidHostname(hostToken)) continue;
        imported.push({
          id: `host-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          ip: candidateIp,
          hostname: hostToken.toLowerCase(),
          group: candidateIp === '0.0.0.0' ? 'Blocklist' : 'Custom',
          enabled: true,
          comment: commentParts.join('#').trim(),
        });
      }
    }

    if (imported.length === 0) {
      setError('No valid "IP hostname" lines detected in bulk paste.');
      return;
    }

    onUpdateEntries([...entries, ...imported]);
    setBulkText('');
    setBulkOpen(false);
    setError(null);
    onNotify(`Imported ${imported.length} hosts entries.`);
  };

  const handleDownloadHosts = () => {
    downloadTextFile('hosts', generateHostsFileContent(entries));
    onNotify('Downloaded Windows hosts file');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">Windows Hosts File Manager</h2>
          <p className="text-xs text-[#94A3B8]">
            Manage <code className="text-[#F1F5F9]">C:\Windows\System32\drivers\etc\hosts</code> mappings for local development and domain null-routing.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setBulkOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5 text-[#38BDF8]" />
            Bulk Import
          </button>
          <button
            type="button"
            onClick={handleDownloadHosts}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Download hosts
          </button>
        </div>
      </div>

      {/* Add Entry Row */}
      <form onSubmit={handleAdd} className="border border-[#232E40] bg-[#141B26] p-4 space-y-3">
        {error && (
          <div className="border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-2">
            <label className="block text-xs text-[#94A3B8]">IP Address</label>
            <input
              type="text"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              placeholder="127.0.0.1"
              className="mt-1 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block text-xs text-[#94A3B8]">Hostname</label>
            <input
              type="text"
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="app.local or tracker.domain.com"
              className="mt-1 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs text-[#94A3B8]">Group</label>
            <select
              value={group}
              onChange={(e) => setGroup(e.target.value as HostGroup)}
              className="mt-1 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
            >
              <option value="Development">Development</option>
              <option value="Blocklist">Blocklist</option>
              <option value="Custom">Custom</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs text-[#94A3B8]">Comment</label>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Optional note"
              className="mt-1 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
            />
          </div>
          <div className="flex items-end sm:col-span-1">
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1 rounded-md bg-[#38BDF8] px-3 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>
        </div>
      </form>

      {bulkOpen && (
        <div className="border border-[#232E40] bg-[#141B26] p-4 space-y-3">
          <div className="text-xs font-medium text-[#F1F5F9]">
            Paste raw hosts lines (one <code>IP hostname # optional comment</code> per line)
          </div>
          <textarea
            rows={4}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'127.0.0.1 api.dev.local # local backend\n0.0.0.0 ads.example.invalid'}
            className="w-full rounded-md border border-[#232E40] bg-[#0B0F17] p-3 font-mono text-xs text-[#F1F5F9]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setBulkOpen(false)}
              className="rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-1.5 text-xs text-[#F1F5F9]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleBulkImport}
              className="rounded-md bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17]"
            >
              Parse & Import
            </button>
          </div>
        </div>
      )}

      {/* Search & Group Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter hostname or IP..."
            className="w-full rounded-md border border-[#232E40] bg-[#141B26] py-2 pl-9 pr-3 text-sm text-[#F1F5F9] placeholder-[#94A3B8]"
          />
        </div>
        <div className="flex items-center gap-1 rounded-md border border-[#232E40] bg-[#141B26] p-1">
          {(['All', 'Development', 'Blocklist', 'Custom'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGroupFilter(g)}
              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                groupFilter === g ? 'bg-[#1A2332] text-[#38BDF8]' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <section className="border border-[#232E40] bg-[#141B26]">
        {filtered.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-[#94A3B8]">
            No hosts entries match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#232E40] text-xs font-medium text-[#94A3B8]">
                  <th className="px-5 py-3">Active</th>
                  <th className="px-4 py-3">Destination IP</th>
                  <th className="px-4 py-3">Hostname</th>
                  <th className="px-4 py-3">Group & Comment</th>
                  <th className="px-5 py-3 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40]">
                {filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#1A2332]/70">
                    <td className="px-5 py-3">
                      <input
                        type="checkbox"
                        checked={entry.enabled}
                        onChange={() =>
                          onUpdateEntries(
                            entries.map((item) =>
                              item.id === entry.id ? { ...item, enabled: !item.enabled } : item
                            )
                          )
                        }
                        className="h-4 w-4 accent-[#38BDF8]"
                      />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#38BDF8] tabular-nums">
                      {entry.ip}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#F1F5F9]">{entry.hostname}</td>
                    <td className="px-4 py-3 text-xs text-[#94A3B8]">
                      <span className="text-[#F1F5F9]">{entry.group}</span>
                      {entry.comment ? ` · ${entry.comment}` : ''}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateEntries(entries.filter((item) => item.id !== entry.id))
                        }
                        className="rounded p-1.5 text-[#94A3B8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                        aria-label={`Remove ${entry.hostname}`}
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
