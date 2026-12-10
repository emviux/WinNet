import { useState } from 'react';
import { Download, Globe, Loader2, Search } from 'lucide-react';
import type { ConfigurationProfile, DnsConfig, DohLookupResult } from '../types/winnet';
import { BUILTIN_DNS_PRESETS } from '../engine/defaults';
import { runLiveDohLookup } from '../engine/diagnostics';
import { generateDnsScript } from '../engine/scriptGenerator';
import { downloadTextFile } from '../engine/storage';

interface DnsViewProps {
  profile: ConfigurationProfile;
  onUpdateDns: (next: DnsConfig) => void;
  onNotify: (msg: string) => void;
}

export function DnsView({ profile, onUpdateDns, onNotify }: DnsViewProps) {
  const { dns } = profile;
  const [lookupDomain, setLookupDomain] = useState('cloudflare.com');
  const [recordType, setRecordType] = useState<'A' | 'AAAA' | 'MX' | 'TXT' | 'CNAME' | 'NS'>('A');
  const [resolverChoice, setResolverChoice] = useState<'cloudflare' | 'google'>('cloudflare');
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [lookupResult, setLookupResult] = useState<DohLookupResult | null>(null);

  const selectPreset = (presetId: string) => {
    const preset = BUILTIN_DNS_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onUpdateDns({
      ...dns,
      activePresetId: preset.id,
      ipv4Primary: preset.ipv4Primary,
      ipv4Secondary: preset.ipv4Secondary,
      ipv6Primary: preset.ipv6Primary,
      ipv6Secondary: preset.ipv6Secondary,
      dohTemplate: preset.dohTemplate,
      dohEnabled: Boolean(preset.dohTemplate),
    });
    onNotify(`DNS preset switched to ${preset.name}`);
  };

  const handleRunLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoadingLookup(true);
    try {
      const result = await runLiveDohLookup(lookupDomain, recordType, resolverChoice);
      setLookupResult(result);
    } finally {
      setLoadingLookup(false);
    }
  };

  const handleExportDnsPs = () => {
    downloadTextFile('winnet-dns.ps1', generateDnsScript(profile));
    onNotify('Downloaded winnet-dns.ps1');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">DNS Resolver & Windows 11 DoH</h2>
          <p className="text-xs text-[#94A3B8]">
            Configure global IPv4/IPv6 resolvers, encrypted DNS-over-HTTPS templates, and run live DoH queries.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportDnsPs}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
          Export DNS .ps1
        </button>
      </div>

      {/* Curated DNS Presets Grid */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {BUILTIN_DNS_PRESETS.map((preset) => {
          const isSelected = dns.activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => selectPreset(preset.id)}
              className={`border p-4 text-left transition-colors ${
                isSelected
                  ? 'border-[#38BDF8] bg-[#1A2332]'
                  : 'border-[#232E40] bg-[#141B26] hover:border-[#334155]'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                <span>{preset.provider} · {preset.category}</span>
                {isSelected && <span className="font-semibold text-[#38BDF8]">Active</span>}
              </div>
              <div className="mt-1 text-sm font-semibold text-[#F1F5F9]">{preset.name}</div>
              <div className="mt-1.5 font-mono text-xs text-[#F1F5F9] tabular-nums">
                {preset.ipv4Primary
                  ? `${preset.ipv4Primary} / ${preset.ipv4Secondary}`
                  : 'Assigned by DHCP'}
              </div>
              <p className="mt-1.5 text-xs text-[#94A3B8]">{preset.description}</p>
            </button>
          );
        })}
      </section>

      {/* Custom IPv4 / IPv6 / DoH Settings + Live DoH Lookup */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="border border-[#232E40] bg-[#141B26] p-5 space-y-4">
          <h3 className="text-sm font-semibold text-[#F1F5F9]">Custom Resolver & Leak Protection</h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#94A3B8]">Primary IPv4 DNS</label>
              <input
                type="text"
                value={dns.ipv4Primary}
                onChange={(e) =>
                  onUpdateDns({ ...dns, activePresetId: 'custom', ipv4Primary: e.target.value })
                }
                placeholder="1.1.1.1"
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Secondary IPv4 DNS</label>
              <input
                type="text"
                value={dns.ipv4Secondary}
                onChange={(e) =>
                  onUpdateDns({ ...dns, activePresetId: 'custom', ipv4Secondary: e.target.value })
                }
                placeholder="1.0.0.1"
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#94A3B8]">Primary IPv6 DNS</label>
              <input
                type="text"
                value={dns.ipv6Primary}
                onChange={(e) =>
                  onUpdateDns({ ...dns, activePresetId: 'custom', ipv6Primary: e.target.value })
                }
                placeholder="2606:4700:4700::1111"
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Secondary IPv6 DNS</label>
              <input
                type="text"
                value={dns.ipv6Secondary}
                onChange={(e) =>
                  onUpdateDns({ ...dns, activePresetId: 'custom', ipv6Secondary: e.target.value })
                }
                placeholder="2606:4700:4700::1001"
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#94A3B8]">Windows 11 DoH Template URL</label>
            <input
              type="url"
              value={dns.dohTemplate}
              onChange={(e) => onUpdateDns({ ...dns, dohTemplate: e.target.value })}
              placeholder="https://cloudflare-dns.com/dns-query"
              className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
            />
          </div>

          <div className="space-y-2.5 pt-1">
            <label className="flex items-center gap-2.5 text-xs text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={dns.dohEnabled}
                onChange={(e) => onUpdateDns({ ...dns, dohEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#38BDF8]"
              />
              Enable DNS-over-HTTPS (DoH) auto-upgrade without unencrypted UDP fallback
            </label>
            <label className="flex items-center gap-2.5 text-xs text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={dns.enforceStrictDnsLeakProtection}
                onChange={(e) =>
                  onUpdateDns({ ...dns, enforceStrictDnsLeakProtection: e.target.checked })
                }
                className="h-4 w-4 accent-[#38BDF8]"
              />
              Enforce WFP port 53/853 leak prevention for Strict-routed applications
            </label>
          </div>
        </div>

        {/* Live DoH Query Tool */}
        <div className="border border-[#232E40] bg-[#141B26] p-5">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Live DNS-over-HTTPS Lookup</h3>
          </div>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Executes a real HTTPS DNS query against public DoH JSON resolvers.
          </p>

          <form onSubmit={handleRunLookup} className="mt-4 flex flex-wrap gap-2">
            <input
              type="text"
              value={lookupDomain}
              onChange={(e) => setLookupDomain(e.target.value)}
              placeholder="domain.com"
              className="min-w-[160px] flex-1 rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
            />
            <select
              value={recordType}
              onChange={(e) =>
                setRecordType(e.target.value as 'A' | 'AAAA' | 'MX' | 'TXT' | 'CNAME' | 'NS')
              }
              className="rounded-md border border-[#232E40] bg-[#0B0F17] px-2.5 py-2 font-mono text-xs text-[#F1F5F9]"
            >
              <option value="A">A</option>
              <option value="AAAA">AAAA</option>
              <option value="MX">MX</option>
              <option value="TXT">TXT</option>
              <option value="CNAME">CNAME</option>
              <option value="NS">NS</option>
            </select>
            <select
              value={resolverChoice}
              onChange={(e) => setResolverChoice(e.target.value as 'cloudflare' | 'google')}
              className="rounded-md border border-[#232E40] bg-[#0B0F17] px-2.5 py-2 text-xs text-[#F1F5F9]"
            >
              <option value="cloudflare">Cloudflare</option>
              <option value="google">Google</option>
            </select>
            <button
              type="submit"
              disabled={loadingLookup}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-60 whitespace-nowrap"
            >
              {loadingLookup ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              Resolve
            </button>
          </form>

          <div className="mt-4 border border-[#232E40] bg-[#0B0F17]">
            {!lookupResult ? (
              <div className="px-4 py-8 text-center text-xs text-[#94A3B8]">
                Submit a hostname above to inspect live DNS records, TTLs, and resolver latency.
              </div>
            ) : lookupResult.error ? (
              <div className="px-4 py-4 text-xs text-[#EF4444]">{lookupResult.error}</div>
            ) : (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232E40] px-4 py-2 text-xs text-[#94A3B8]">
                  <span>
                    {lookupResult.resolver} · RCODE{' '}
                    <span className="font-mono text-[#F1F5F9]">{lookupResult.status}</span>
                  </span>
                  <span className="font-mono text-[#22C55E] tabular-nums">
                    {lookupResult.durationMs} ms · {lookupResult.answers.length} records
                  </span>
                </div>
                {lookupResult.answers.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-[#94A3B8]">
                    No {lookupResult.recordType} records returned for {lookupResult.domain}.
                  </div>
                ) : (
                  <div className="divide-y divide-[#232E40] font-mono text-xs">
                    {lookupResult.answers.map((ans, idx) => (
                      <div
                        key={`${ans.name}-${idx}`}
                        className="flex items-center justify-between gap-3 px-4 py-2"
                      >
                        <span className="break-all text-[#F1F5F9]">{ans.data}</span>
                        <span className="shrink-0 text-[#94A3B8] tabular-nums">
                          TTL {ans.TTL}s
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
