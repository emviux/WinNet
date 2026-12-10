import { AlertTriangle, CheckCircle2, Layers, Lock, Server } from 'lucide-react';
import type {
  BondingProtocol,
  ConfigurationProfile,
  DistributionAlgorithm,
  MultipathConfig,
} from '../types/winnet';
import { computeMultipathShares, isPhysicalAdapter } from '../engine/routingEngine';

interface MultipathViewProps {
  profile: ConfigurationProfile;
  onUpdateMultipath: (next: MultipathConfig) => void;
}

export function MultipathView({ profile, onUpdateMultipath }: MultipathViewProps) {
  const { multipath, adapters } = profile;
  const physicalAdapters = adapters.filter(isPhysicalAdapter);
  const shares = computeMultipathShares(adapters, multipath);
  const activeDistributedApps = profile.appRoutes.filter(
    (r) => r.enabled && r.routingMode === 'MultiConnection'
  );

  const updateParticipant = (adapterId: string, patch: { weight?: number; enabled?: boolean }) => {
    const exists = multipath.participantAdapters.some((p) => p.adapterId === adapterId);
    const nextList = exists
      ? multipath.participantAdapters.map((p) =>
          p.adapterId === adapterId ? { ...p, ...patch } : p
        )
      : [
          ...multipath.participantAdapters,
          { adapterId, weight: patch.weight ?? 25, enabled: patch.enabled ?? true },
        ];
    onUpdateMultipath({ ...multipath, participantAdapters: nextList });
  };

  const relayConfigured = Boolean(multipath.relayEndpoint.trim() && multipath.relayPort > 0);

  return (
    <div className="space-y-6">
      {/* Three-Mode Operating Matrix */}
      <section className="border border-[#232E40] bg-[#141B26] p-5">
        <h2 className="text-sm font-semibold text-[#F1F5F9]">
          Multi-Internet VPN Transport & Bandwidth Bonding (3 Distinct Modes)
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3 text-xs">
          <div className="border border-[#232E40] bg-[#0B0F17] p-3.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#F1F5F9]">
              <Lock className="h-3.5 w-3.5 text-[#38BDF8]" />
              Mode 1 — Single Interface VPN
            </div>
            <p className="mt-1.5 text-[#94A3B8]">
              Pins a standard VPN client (e.g., Windscribe → Ethernet) to one physical NIC while
              other apps independently use Wi-Fi or USB Tethering via Layer B bypass rules.
            </p>
          </div>
          <div className="border border-[#232E40] bg-[#0B0F17] p-3.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#F1F5F9]">
              <Layers className="h-3.5 w-3.5 text-[#38BDF8]" />
              Mode 2 — Multi-Interface Flow Distribution
            </div>
            <p className="mt-1.5 text-[#94A3B8]">
              Distributes independent sockets across physical links locally (no remote server). Does
              not speed up a single TCP stream, and standard VPN clients do not natively use
              multiple NICs for one tunnel.
            </p>
          </div>
          <div className="border border-[#232E40] bg-[#0B0F17] p-3.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#F1F5F9]">
              <Server className="h-3.5 w-3.5 text-[#38BDF8]" />
              Mode 3 — True Multipath Bonding
            </div>
            <p className="mt-1.5 text-[#94A3B8]">
              Combines Ethernet + Wi-Fi + USB Tethering into one logical encrypted tunnel via Wintun
              + Multipath QUIC/UDP to an explicitly configured remote Aggregation Relay server.
            </p>
          </div>
        </div>
      </section>

      {/* Mode 2: Multi-Interface Flow Distribution */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#232E40] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Layers className="h-4 w-4 text-[#38BDF8]" />
            <div>
              <h3 className="text-sm font-semibold text-[#F1F5F9]">
                Mode 2: Multi-Interface Flow Distribution (Local-Only)
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Distributes independent outbound sockets across healthy physical adapters · Zero external server required
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdateMultipath({
                ...multipath,
                connectionDistributionEnabled: !multipath.connectionDistributionEnabled,
              })
            }
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              multipath.connectionDistributionEnabled
                ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/40'
                : 'bg-[#1A2332] text-[#94A3B8] border border-[#232E40]'
            }`}
          >
            {multipath.connectionDistributionEnabled ? 'Distribution Enabled' : 'Distribution Paused'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-3">
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">Distribution Strategy</label>
              <select
                value={multipath.distributionAlgorithm}
                onChange={(e) =>
                  onUpdateMultipath({
                    ...multipath,
                    distributionAlgorithm: e.target.value as DistributionAlgorithm,
                  })
                }
                className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-sm text-[#F1F5F9]"
              >
                <option value="Weighted">Weighted Distribution</option>
                <option value="RoundRobin">Equal Round-Robin</option>
                <option value="LowestLatency">Lowest Measured Latency</option>
                <option value="LowestPacketLoss">Lowest Packet Loss</option>
                <option value="AvailableCapacity">Available Link Capacity</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Health Probe (sec)</label>
                <input
                  type="number"
                  min={2}
                  max={60}
                  value={multipath.failoverCheckIntervalSec}
                  onChange={(e) =>
                    onUpdateMultipath({
                      ...multipath,
                      failoverCheckIntervalSec: Math.max(2, Math.min(60, Number(e.target.value) || 5)),
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Latency Cutoff (ms)</label>
                <input
                  type="number"
                  min={20}
                  max={2000}
                  value={multipath.failoverLatencyThresholdMs}
                  onChange={(e) =>
                    onUpdateMultipath({
                      ...multipath,
                      failoverLatencyThresholdMs: Math.max(
                        20,
                        Math.min(2000, Number(e.target.value) || 250)
                      ),
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#F1F5F9]">
              <input
                type="checkbox"
                checked={multipath.autoFailback}
                onChange={(e) =>
                  onUpdateMultipath({ ...multipath, autoFailback: e.target.checked })
                }
                className="h-4 w-4 accent-[#38BDF8]"
              />
              Automatically restore primary link after 3 consecutive healthy probes
            </label>

            <div className="border-t border-[#232E40] pt-3 text-xs text-[#94A3B8]">
              Apps using Multi-Connection Distribution:{' '}
              <span className="font-medium text-[#F1F5F9]">
                {activeDistributedApps.length > 0
                  ? activeDistributedApps.map((a) => a.appName).join(', ')
                  : 'None assigned (set app routing mode to MultiConnection)'}
              </span>
            </div>
          </div>

          {/* Physical Adapter Weight Table */}
          <div className="lg:col-span-2">
            <div className="mb-2 text-xs font-medium text-[#94A3B8]">
              Physical Uplinks & Computed Flow Distribution (VPN Virtual NICs Excluded)
            </div>
            <div className="divide-y divide-[#232E40] border border-[#232E40] bg-[#0B0F17]">
              {physicalAdapters.map((adapter) => {
                const participant = multipath.participantAdapters.find(
                  (p) => p.adapterId === adapter.id
                ) ?? { adapterId: adapter.id, weight: 0, enabled: false };
                const share = shares.find((s) => s.adapterId === adapter.id)?.sharePercent ?? 0;

                return (
                  <div key={adapter.id} className="space-y-2 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <label className="flex items-center gap-2.5 font-medium text-[#F1F5F9]">
                        <input
                          type="checkbox"
                          checked={participant.enabled}
                          onChange={(e) =>
                            updateParticipant(adapter.id, {
                              enabled: e.target.checked,
                              weight: participant.weight || 25,
                            })
                          }
                          className="h-4 w-4 accent-[#38BDF8]"
                        />
                        <span>{adapter.interfaceAlias}</span>
                        <span className="text-[#94A3B8]">· {adapter.type}</span>
                        <span
                          className={
                            adapter.status === 'Up'
                              ? 'text-[#22C55E]'
                              : adapter.status === 'Degraded'
                                ? 'text-[#F59E0B]'
                                : 'text-[#EF4444]'
                          }
                        >
                          · {adapter.status}
                        </span>
                      </label>

                      <div className="flex items-center gap-3 font-mono tabular-nums">
                        <span className="text-[#94A3B8]">{adapter.linkSpeedMbps} Mbps link</span>
                        <span className="font-semibold text-[#38BDF8]">{share}% share</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={!participant.enabled || multipath.distributionAlgorithm !== 'Weighted'}
                        value={participant.weight}
                        onChange={(e) =>
                          updateParticipant(adapter.id, { weight: Number(e.target.value) })
                        }
                        className="h-1.5 flex-1 accent-[#38BDF8] disabled:opacity-40"
                      />
                      <span className="w-16 text-right font-mono text-xs text-[#94A3B8] tabular-nums">
                        Wt {participant.weight}
                      </span>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1A2332]">
                      <div
                        className="h-full bg-[#38BDF8] transition-all duration-150"
                        style={{ width: `${Math.min(100, share)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Mode 3: True Single-Flow Bandwidth Aggregation (Remote Relay) */}
      <section className="border border-[#232E40] bg-[#141B26]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#232E40] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Server className="h-4 w-4 text-[#38BDF8]" />
            <div>
              <h3 className="text-sm font-semibold text-[#F1F5F9]">
                Mode 3: True Multipath Bonding (External Relay Dependent)
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Physical adapters → WinNet Wintun multipath engine → encrypted tunnel → remote aggregation endpoint → Internet
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdateMultipath({ ...multipath, bondingEnabled: !multipath.bondingEnabled })
            }
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              multipath.bondingEnabled
                ? 'bg-[#38BDF8] text-[#0B0F17]'
                : 'bg-[#1A2332] text-[#94A3B8] border border-[#232E40]'
            }`}
          >
            {multipath.bondingEnabled ? 'Bonding Profile Armed' : 'Configure Bonding Profile'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Bonding Protocol</label>
                <select
                  value={multipath.bondingProtocol}
                  onChange={(e) =>
                    onUpdateMultipath({
                      ...multipath,
                      bondingProtocol: e.target.value as BondingProtocol,
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-sm text-[#F1F5F9]"
                >
                  <option value="MultipathQUIC">Multipath QUIC Tunnel (Recommended)</option>
                  <option value="WintunUDP">Wintun L3 UDP Striping Tunnel</option>
                  <option value="MPTCPProxy">MPTCP Relay Proxy (RFC 8684)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Virtual Adapter Alias
                </label>
                <input
                  type="text"
                  value={multipath.virtualAdapterName}
                  onChange={(e) =>
                    onUpdateMultipath({ ...multipath, virtualAdapterName: e.target.value })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Remote Aggregation Relay Host / IP
                </label>
                <input
                  type="text"
                  value={multipath.relayEndpoint}
                  onChange={(e) =>
                    onUpdateMultipath({ ...multipath, relayEndpoint: e.target.value })
                  }
                  placeholder="relay.yourdomain.example"
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9] placeholder-[#94A3B8]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Relay Port</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={multipath.relayPort}
                  onChange={(e) =>
                    onUpdateMultipath({
                      ...multipath,
                      relayPort: Math.max(1, Math.min(65535, Number(e.target.value) || 4433)),
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Relay Auth (Windows DPAPI Protected)
                </label>
                <select
                  value={multipath.relayAuthMode}
                  onChange={(e) =>
                    onUpdateMultipath({
                      ...multipath,
                      relayAuthMode: e.target.value as MultipathConfig['relayAuthMode'],
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9]"
                >
                  <option value="Ed25519Key">Ed25519 Keypair (DPAPI Stored)</option>
                  <option value="TLSClientCert">mTLS Client Certificate</option>
                  <option value="PreSharedKey">Pre-Shared Key (DPAPI Stored)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Reorder Jitter Buffer (ms)
                </label>
                <input
                  type="number"
                  min={10}
                  max={250}
                  value={multipath.jitterBufferMs}
                  onChange={(e) =>
                    onUpdateMultipath({
                      ...multipath,
                      jitterBufferMs: Math.max(10, Math.min(250, Number(e.target.value) || 35)),
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#232E40] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-[#F1F5F9] tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between border border-[#232E40] bg-[#0B0F17] p-4 text-xs">
            <div className="space-y-3">
              <div className="flex items-center gap-2 font-semibold text-[#F1F5F9]">
                {relayConfigured && multipath.bondingEnabled ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
                    Relay Endpoint Configured (Requires Remote Server Deployment)
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
                    External Aggregation Relay Required — Not Supported on Standard VPN Servers
                  </>
                )}
              </div>

              <div className="space-y-2 text-[#94A3B8]">
                <p>
                  <span className="font-medium text-[#F1F5F9]">Standard VPN Reality:</span> Standard
                  Windscribe, OpenVPN, and WireGuard endpoints bind to a single outer peer address
                  and cannot bond Ethernet + Wi-Fi for one TCP stream.
                </p>
                <p>
                  <span className="font-medium text-[#F1F5F9]">True Bonding Protocol:</span> Uses a
                  signed Wintun virtual adapter (`{multipath.virtualAdapterName}`), sequence-numbered
                  packet striping with jitter reordering ({multipath.jitterBufferMs} ms), and
                  DPAPI-protected key auth to your self-hosted relay.
                </p>
              </div>
            </div>

            <div className="mt-4 border-t border-[#232E40] pt-3 font-mono text-[11px] text-[#94A3B8]">
              Status:{' '}
              {!multipath.bondingEnabled
                ? 'Not Active — Mode 1/2 Active'
                : relayConfigured
                  ? `Armed for ${multipath.relayEndpoint}:${multipath.relayPort} (Requires verified relay handshake)`
                  : 'Relay Endpoint Missing — Enter your remote relay host'}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
