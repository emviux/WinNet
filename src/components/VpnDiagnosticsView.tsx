import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  ConfigurationProfile,
  NativeServiceStatus,
  RoutingBackendType,
  VpnDiagnosticReport,
} from '../types/winnet';
import { runVpnDiagnosticsSuite } from '../engine/vpnDiagnostics';

interface VpnDiagnosticsViewProps {
  profile: ConfigurationProfile;
  backend: RoutingBackendType;
  serviceStatus: NativeServiceStatus;
  onSaveDiagnosticReport: (report: VpnDiagnosticReport) => void;
}

export function VpnDiagnosticsView({
  profile,
  backend,
  serviceStatus,
  onSaveDiagnosticReport,
}: VpnDiagnosticsViewProps) {
  const [running, setRunning] = useState(false);
  const latestReport = profile.diagnosticsHistory[0] ?? null;

  const handleRunSuite = async () => {
    setRunning(true);
    try {
      const report = await runVpnDiagnosticsSuite(profile, backend, serviceStatus);
      onSaveDiagnosticReport(report);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-4 border border-[#232E40] bg-[#141B26] p-5">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            VPN Routing, Leak & Kill-Switch Verification Suite
          </h2>
          <p className="mt-1 max-w-3xl text-xs text-[#94A3B8]">
            Explicitly compares configured routing policies against verified runtime enforcement.
            Unsupported browser checks are marked unavailable rather than fabricated.
          </p>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={() => void handleRunSuite()}
          className="inline-flex items-center gap-2 rounded-md bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#0B0F17] hover:bg-[#7DD3FC] disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          {running ? 'Running Verification...' : 'Run VPN Diagnostics'}
        </button>
      </section>

      {/* Latest Report Results */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232E40] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Configured vs. Verified Enforcement</h3>
          </div>
          {latestReport && (
            <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
              Executed {new Date(latestReport.executedAt).toLocaleString()} ·{' '}
              {latestReport.runtimeMode}
            </span>
          )}
        </div>

        {!latestReport ? (
          <div className="px-6 py-12 text-center text-xs text-[#94A3B8]">
            Click <strong className="text-[#F1F5F9]">Run VPN Diagnostics</strong> to test loop
            prevention, fail-closed kill-switches, DNS/IPv6 leak posture, live DoH, and egress
            visibility.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#232E40] text-[#94A3B8]">
                  <th className="px-5 py-3">Verification Check</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Configured Policy</th>
                  <th className="px-5 py-3">Verified Observation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232E40]">
                {latestReport.checks.map((chk) => {
                  const statusColor =
                    chk.status === 'Pass'
                      ? 'text-[#22C55E]'
                      : chk.status === 'Warn'
                        ? 'text-[#F59E0B]'
                        : chk.status === 'Fail'
                          ? 'text-[#EF4444]'
                          : 'text-[#94A3B8]';
                  return (
                    <tr key={chk.id} className="hover:bg-[#1A2332]/60">
                      <td className="px-5 py-3 align-top">
                        <div className="font-medium text-[#F1F5F9]">{chk.name}</div>
                        <div className="text-[11px] text-[#94A3B8]">{chk.category}</div>
                      </td>
                      <td className={`px-4 py-3 align-top font-semibold whitespace-nowrap ${statusColor}`}>
                        <span className="inline-flex items-center gap-1.5">
                          {chk.status === 'Pass' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : chk.status === 'Fail' ? (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {chk.status === 'UnavailableInBrowser'
                            ? 'Unavailable (Browser)'
                            : chk.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 align-top text-[#94A3B8]">{chk.configuredSummary}</td>
                      <td className="px-5 py-3 align-top text-[#F1F5F9]">
                        {chk.verifiedSummary}
                        {typeof chk.measuredMs === 'number' && (
                          <span className="ml-2 font-mono text-[#38BDF8] tabular-nums">
                            ({chk.measuredMs} ms)
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Auditable Routing Policy Change Log */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="flex items-center justify-between border-b border-[#232E40] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#F1F5F9]">
              Routing Policy Audit Log ({profile.auditLog.length})
            </h3>
          </div>
          <span className="text-xs text-[#94A3B8]">Immutable change & rollback trail</span>
        </div>

        {profile.auditLog.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-[#94A3B8]">
            No routing policy mutations recorded yet.
          </div>
        ) : (
          <div className="max-h-64 divide-y divide-[#232E40] overflow-y-auto text-xs">
            {profile.auditLog.slice(0, 20).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5"
              >
                <div>
                  <span className="font-mono text-[#38BDF8]">{entry.layer}</span>
                  <span className="mx-2 text-[#232E40]">·</span>
                  <span className="text-[#F1F5F9]">{entry.summary}</span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                  <span
                    className={
                      entry.outcome === 'Committed'
                        ? 'text-[#22C55E]'
                        : entry.outcome === 'BlockedLoop' || entry.outcome === 'RolledBack'
                          ? 'text-[#EF4444]'
                          : 'text-[#F59E0B]'
                    }
                  >
                    {entry.outcome}
                  </span>
                  <span className="text-[#94A3B8]">
                    {new Date(entry.timestamp).toLocaleTimeString([], { hour12: false })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
