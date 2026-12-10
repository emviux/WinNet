import { useState } from 'react';
import { Activity, Copy, Download, Play, Square, Trash2, Wrench } from 'lucide-react';
import type { LiveLatencySample, RepairSelection } from '../types/winnet';
import { computeLatencyStats, PROBE_TARGETS } from '../engine/diagnostics';
import { generateRepairScript } from '../engine/scriptGenerator';
import { downloadTextFile } from '../engine/storage';

interface DiagnosticsViewProps {
  probeTargetId: string;
  onChangeProbeTarget: (id: string) => void;
  samples: LiveLatencySample[];
  isProbing: boolean;
  onToggleProbe: () => void;
  onSingleProbe: () => void;
  onClearSamples: () => void;
  repair: RepairSelection;
  onUpdateRepair: (next: RepairSelection) => void;
  onNotify: (msg: string) => void;
}

const REPAIR_ITEMS: Array<{ key: keyof RepairSelection; label: string; detail: string }> = [
  { key: 'flushDns', label: 'Flush DNS Resolver Cache', detail: 'Clear-DnsClientCache / ipconfig /flushdns' },
  { key: 'clearArp', label: 'Clear ARP Neighbor Cache', detail: 'netsh interface ip delete arpcache' },
  { key: 'releaseRenew', label: 'Release & Renew DHCP Leases', detail: 'ipconfig /release && ipconfig /renew' },
  { key: 'resetWinsock', label: 'Reset Winsock Catalog', detail: 'netsh winsock reset (reboot recommended)' },
  { key: 'resetTcpIp', label: 'Reset TCP/IP Stack', detail: 'netsh int ip reset (reboot recommended)' },
  { key: 'restartWlan', label: 'Restart WLAN AutoConfig Service', detail: 'Restart-Service WlanSvc -Force' },
];

export function DiagnosticsView({
  probeTargetId,
  onChangeProbeTarget,
  samples,
  isProbing,
  onToggleProbe,
  onSingleProbe,
  onClearSamples,
  repair,
  onUpdateRepair,
  onNotify,
}: DiagnosticsViewProps) {
  const [scriptFormat, setScriptFormat] = useState<'ps1' | 'bat'>('ps1');
  const stats = computeLatencyStats(samples);
  const repairPreview = generateRepairScript(repair, scriptFormat);

  const handleCopyRepair = async () => {
    try {
      await navigator.clipboard.writeText(repairPreview);
      onNotify(`Copied repair ${scriptFormat.toUpperCase()} script to clipboard`);
    } catch {
      onNotify('Clipboard access blocked; use Download instead.');
    }
  };

  const handleDownloadRepair = () => {
    downloadTextFile(`winnet-repair.${scriptFormat}`, repairPreview);
    onNotify(`Downloaded winnet-repair.${scriptFormat}`);
  };

  return (
    <div className="space-y-6">
      {/* Live HTTP Latency Monitor */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#232E40] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-[#38BDF8]" />
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Real-Time Latency & Loss Prober</h2>
              <p className="text-xs text-[#94A3B8]">
                Measures real browser HTTP round-trip timings every 2 seconds · ICMP raw sockets require WinNet.Service on Windows
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={probeTargetId}
              onChange={(e) => onChangeProbeTarget(e.target.value)}
              className="rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-1.5 text-xs text-[#F1F5F9]"
            >
              {PROBE_TARGETS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onSingleProbe}
              className="rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
            >
              Single Probe
            </button>
            <button
              type="button"
              onClick={onToggleProbe}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                isProbing
                  ? 'border border-[#EF4444]/40 bg-[#EF4444]/15 text-[#EF4444]'
                  : 'bg-[#38BDF8] text-[#0B0F17]'
              }`}
            >
              {isProbing ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {isProbing ? 'Stop' : 'Continuous'}
            </button>
            {samples.length > 0 && (
              <button
                type="button"
                onClick={onClearSamples}
                className="rounded-md border border-[#232E40] p-1.5 text-[#94A3B8] hover:text-[#F1F5F9]"
                aria-label="Clear latency samples"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 divide-y divide-[#232E40] border-b border-[#232E40] sm:grid-cols-5 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-3">
            <div className="text-xs text-[#94A3B8]">Samples</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums">
              {samples.length}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-xs text-[#94A3B8]">Min RTT</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-[#22C55E] tabular-nums">
              {stats.min !== null ? `${stats.min} ms` : '—'}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-xs text-[#94A3B8]">Average RTT</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums">
              {stats.avg !== null ? `${stats.avg} ms` : '—'}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-xs text-[#94A3B8]">Jitter</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-[#38BDF8] tabular-nums">
              {stats.jitter !== null ? `${stats.jitter} ms` : '—'}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-xs text-[#94A3B8]">Loss</div>
            <div
              className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                stats.lossPct > 0 ? 'text-[#EF4444]' : 'text-[#F1F5F9]'
              }`}
            >
              {samples.length > 0 ? `${stats.lossPct}%` : '—'}
            </div>
          </div>
        </div>

        <div className="max-h-56 overflow-y-auto">
          {samples.length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-[#94A3B8]">
              No samples recorded yet. Click Single Probe or Continuous to run real latency measurements.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-[#232E40] font-sans text-[#94A3B8]">
                  <th className="px-5 py-2">Time</th>
                  <th className="px-4 py-2">Target</th>
                  <th className="px-4 py-2 text-right">RTT</th>
                  <th className="px-5 py-2 text-right">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40]">
                {[...samples].reverse().map((s) => (
                  <tr key={s.id} className="hover:bg-[#1A2332]/60">
                    <td className="px-5 py-2 text-[#94A3B8] tabular-nums">{s.timestamp}</td>
                    <td className="px-4 py-2 font-sans text-[#F1F5F9]">{s.target}</td>
                    <td className="px-4 py-2 text-right text-[#F1F5F9] tabular-nums">
                      {s.rttMs !== null ? `${s.rttMs} ms` : '—'}
                    </td>
                    <td
                      className={`px-5 py-2 text-right font-sans ${
                        s.ok ? 'text-[#22C55E]' : 'text-[#EF4444]'
                      }`}
                    >
                      {s.ok ? 'Reachable' : s.error || 'Failed'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Windows Network Repair Toolkit */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="border border-[#232E40] bg-[#141B26] p-5">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Windows Network Repair Builder</h3>
          </div>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Select safe Windows maintenance tasks to generate a clean Administrator repair script.
          </p>

          <div className="mt-4 divide-y divide-[#232E40] border-t border-[#232E40]">
            {REPAIR_ITEMS.map((item) => (
              <label
                key={item.key}
                className="flex cursor-pointer items-start gap-3 py-3 text-xs hover:bg-[#1A2332]/40"
              >
                <input
                  type="checkbox"
                  checked={repair[item.key]}
                  onChange={(e) => onUpdateRepair({ ...repair, [item.key]: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#38BDF8]"
                />
                <div>
                  <div className="font-medium text-[#F1F5F9]">{item.label}</div>
                  <div className="font-mono text-[11px] text-[#94A3B8]">{item.detail}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-col border border-[#232E40] bg-[#141B26]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232E40] px-5 py-3.5">
            <div className="flex items-center gap-1 rounded-md border border-[#232E40] bg-[#0B0F17] p-0.5">
              <button
                type="button"
                onClick={() => setScriptFormat('ps1')}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  scriptFormat === 'ps1' ? 'bg-[#1A2332] text-[#38BDF8]' : 'text-[#94A3B8]'
                }`}
              >
                PowerShell (.ps1)
              </button>
              <button
                type="button"
                onClick={() => setScriptFormat('bat')}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  scriptFormat === 'bat' ? 'bg-[#1A2332] text-[#38BDF8]' : 'text-[#94A3B8]'
                }`}
              >
                Batch (.bat)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyRepair}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy
              </button>
              <button
                type="button"
                onClick={handleDownloadRepair}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17]"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            </div>
          </div>

          <pre className="flex-1 overflow-auto bg-[#0B0F17] p-4 font-mono text-xs leading-relaxed text-[#F1F5F9]">
            {repairPreview}
          </pre>
        </div>
      </section>
    </div>
  );
}
