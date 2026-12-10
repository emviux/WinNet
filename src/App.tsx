import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  Download,
  FileText,
  Globe,
  HardDrive,
  Layers,
  LayoutDashboard,
  Lock,
  Menu,
  Network,
  PlayCircle,
  Route,
  ServerCog,
  Shield,
  ShieldCheck,
  Sliders,
  Waypoints,
  X,
} from 'lucide-react';
import type {
  AdapterStatus,
  AppRouteRule,
  AppVpnPolicyMode,
  ConfigurationProfile,
  LiveLatencySample,
  NativeServiceStatus,
  ProfileSnapshot,
  RoutingBackendType,
  RunningProcessEntry,
  VpnAuditEntry,
  VpnConnectionState,
  VpnDiagnosticReport,
  VpnTransportRule,
  WinNetStoreState,
  WorkspaceSection,
} from './types/winnet';
import {
  createInitialStoreState,
  createStandaloneRunningProcesses,
} from './engine/defaults';
import {
  getBrowserNetworkSnapshot,
  measureHttpLatency,
  PROBE_TARGETS,
  type BrowserNetworkSnapshot,
} from './engine/diagnostics';
import {
  dispatchPolicyToNativeService,
  probeNativeService,
  requestProcessSocketReconnect,
} from './engine/nativeBridge';
import {
  evaluateLayerAVpnTransport,
  verifyProcessIdentityMatch,
} from './engine/routingEngine';
import {
  createSnapshotFromProfile,
  loadStoreState,
  saveStoreState,
} from './engine/storage';
import { OverviewView } from './components/OverviewView';
import { VpnConnectionsView } from './components/VpnConnectionsView';
import { VpnTransportView } from './components/VpnTransportView';
import { VpnAppPoliciesView } from './components/VpnAppPoliciesView';
import { RunningAppsView } from './components/RunningAppsView';
import { VpnDiagnosticsView } from './components/VpnDiagnosticsView';
import { AppRoutingView } from './components/AppRoutingView';
import { MultipathView } from './components/MultipathView';
import { AdaptersView } from './components/AdaptersView';
import { DnsView } from './components/DnsView';
import { ProxyView } from './components/ProxyView';
import { FirewallView } from './components/FirewallView';
import { HostsView } from './components/HostsView';
import { DiagnosticsView } from './components/DiagnosticsView';
import { NativeSuiteView } from './components/NativeSuiteView';
import { ExportScriptModal, ProfilesBackupModal } from './components/Modals';

const NAV_ITEMS: Array<{
  id: WorkspaceSection;
  label: string;
  group: 'Overview' | 'VPN & Traffic Routing' | 'Windows Network' | 'Operations';
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Overview', group: 'Overview', icon: LayoutDashboard },
  { id: 'vpn-connections', label: 'VPN Connections', group: 'VPN & Traffic Routing', icon: Lock },
  {
    id: 'vpn-transport',
    label: 'VPN Transport (Layer A)',
    group: 'VPN & Traffic Routing',
    icon: Waypoints,
  },
  {
    id: 'vpn-app-policies',
    label: 'App VPN Policies (Layer B)',
    group: 'VPN & Traffic Routing',
    icon: Sliders,
  },
  {
    id: 'running-apps',
    label: 'Running Applications',
    group: 'VPN & Traffic Routing',
    icon: PlayCircle,
  },
  {
    id: 'multipath',
    label: 'Multi-Internet Bonding',
    group: 'VPN & Traffic Routing',
    icon: Layers,
  },
  {
    id: 'vpn-diagnostics',
    label: 'VPN Diagnostics',
    group: 'VPN & Traffic Routing',
    icon: ShieldCheck,
  },
  { id: 'app-routing', label: 'WFP Filter Matrix', group: 'Windows Network', icon: Route },
  { id: 'adapters', label: 'Adapters & IP', group: 'Windows Network', icon: Network },
  { id: 'dns', label: 'DNS & DoH', group: 'Windows Network', icon: Globe },
  { id: 'proxy', label: 'Proxy', group: 'Windows Network', icon: ServerCog },
  { id: 'firewall', label: 'Defender Firewall', group: 'Windows Network', icon: Shield },
  { id: 'hosts', label: 'Hosts File', group: 'Windows Network', icon: FileText },
  { id: 'diagnostics', label: 'Latency & Repair', group: 'Operations', icon: Activity },
  { id: 'native-suite', label: 'Native Windows Suite', group: 'Operations', icon: Cpu },
];

export default function App() {
  const [store, setStore] = useState<WinNetStoreState>(() => loadStoreState());
  const [section, setSection] = useState<WorkspaceSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Ephemeral runtime process table — strictly kept in RAM, never persisted into saved profile JSON
  const [runningProcesses, setRunningProcesses] = useState<RunningProcessEntry[]>(() =>
    createStandaloneRunningProcesses()
  );

  const [browserNet, setBrowserNet] = useState<BrowserNetworkSnapshot>(() =>
    getBrowserNetworkSnapshot()
  );
  const [probeTargetId, setProbeTargetId] = useState<string>(PROBE_TARGETS[0].id);
  const [latencySamples, setLatencySamples] = useState<LiveLatencySample[]>([]);
  const [isProbing, setIsProbing] = useState(false);

  const [serviceStatus, setServiceStatus] = useState<NativeServiceStatus>({
    mode: 'StandaloneLocalMode',
    lastCheckedAt: new Date().toISOString(),
    message:
      'Running in Local Browser Mode (WinNet.Service not detected on 127.0.0.1). Profiles auto-save locally; live WFP packet steering requires WinNet.Service on Windows.',
  });

  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => {
    saveStoreState(store);
  }, [store]);

  useEffect(() => {
    const syncNet = () => setBrowserNet(getBrowserNetworkSnapshot());
    window.addEventListener('online', syncNet);
    window.addEventListener('offline', syncNet);
    return () => {
      window.removeEventListener('online', syncNet);
      window.removeEventListener('offline', syncNet);
    };
  }, []);

  const activeProfile = useMemo<ConfigurationProfile>(() => {
    return store.profiles.find((p) => p.id === store.activeProfileId) ?? store.profiles[0];
  }, [store.profiles, store.activeProfileId]);

  const updateActiveProfile = useCallback(
    (
      updater: (profile: ConfigurationProfile) => ConfigurationProfile,
      auditEntry?: Omit<VpnAuditEntry, 'id' | 'timestamp'>
    ) => {
      setStore((prev) => ({
        ...prev,
        lastSavedAt: new Date().toISOString(),
        profiles: prev.profiles.map((p) => {
          if (p.id !== prev.activeProfileId) return p;
          const next = updater(p);
          const nextAudit = auditEntry
            ? [
                {
                  ...auditEntry,
                  id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                  timestamp: new Date().toISOString(),
                },
                ...next.auditLog,
              ].slice(0, 100)
            : next.auditLog;
          return { ...next, auditLog: nextAudit, updatedAt: new Date().toISOString() };
        }),
      }));
    },
    []
  );

  const runSingleProbe = useCallback(async () => {
    const target = PROBE_TARGETS.find((t) => t.id === probeTargetId) ?? PROBE_TARGETS[0];
    const sample = await measureHttpLatency(target.url, target.label);
    setLatencySamples((prev) => [...prev.slice(-29), sample]);
  }, [probeTargetId]);

  useEffect(() => {
    if (!isProbing) return;
    void runSingleProbe();
    const timer = window.setInterval(() => {
      void runSingleProbe();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [isProbing, runSingleProbe]);

  const handleProbeNativeService = useCallback(async () => {
    const status = await probeNativeService(store.serviceBridge.endpointUrl);
    setServiceStatus(status);
    notify(
      status.mode === 'NativeServiceConnected'
        ? `Connected to WinNet.Service (${status.serviceVersion})`
        : 'WinNet.Service not detected on 127.0.0.1 — staying in Local Companion Mode'
    );
  }, [store.serviceBridge.endpointUrl, notify]);

  const handleDispatchPolicy = useCallback(async () => {
    const result = await dispatchPolicyToNativeService(
      store.serviceBridge.endpointUrl,
      activeProfile,
      store.selectedRoutingBackend
    );
    notify(result.message);
  }, [store.serviceBridge.endpointUrl, activeProfile, store.selectedRoutingBackend, notify]);

  const handleToggleAdapterStatus = (adapterId: string, status: AdapterStatus) => {
    updateActiveProfile(
      (p) => ({
        ...p,
        adapters: p.adapters.map((a) => (a.id === adapterId ? { ...a, status } : a)),
        vpnProviders: p.vpnProviders.map((vp) =>
          vp.virtualAdapterId === adapterId
            ? {
                ...vp,
                connectionState:
                  status === 'Up' ? 'Connected' : status === 'Degraded' ? 'Degraded' : 'Disconnected',
              }
            : vp
        ),
      }),
      {
        layer: 'LayerA-VpnTransport',
        summary: `Adapter ${adapterId} state set to ${status} for policy verification.`,
        outcome: 'Committed',
      }
    );
  };

  const handleToggleVpnState = (providerId: string, state: VpnConnectionState) => {
    const targetAdapterStatus: AdapterStatus =
      state === 'Connected' ? 'Up' : state === 'Degraded' ? 'Degraded' : 'Down';
    updateActiveProfile(
      (p) => {
        const provider = p.vpnProviders.find((vp) => vp.id === providerId);
        return {
          ...p,
          vpnProviders: p.vpnProviders.map((vp) =>
            vp.id === providerId
              ? {
                  ...vp,
                  connectionState: state,
                  integrationStatus:
                    state === 'Connected' && vp.virtualAdapterId
                      ? 'ConnectedAndUsable'
                      : vp.virtualAdapterId
                        ? 'Detected'
                        : 'RequiresManualConfiguration',
                }
              : vp
          ),
          adapters: p.adapters.map((a) =>
            provider?.virtualAdapterId && a.id === provider.virtualAdapterId
              ? { ...a, status: targetAdapterStatus }
              : a
          ),
        };
      },
      {
        layer: 'LayerA-VpnTransport',
        summary: `VPN provider ${providerId} tunnel state transitioned to ${state}.`,
        outcome: 'Committed',
      }
    );
  };

  const handleUpdateVpnTransportRules = (next: VpnTransportRule[], auditSummary: string) => {
    // Validate loop prevention before committing
    const hasLoop = next.some((rule) => {
      const dec = evaluateLayerAVpnTransport(rule, { ...activeProfile, vpnTransportRules: next });
      return dec.state === 'LoopPrevented';
    });

    if (hasLoop) {
      updateActiveProfile((p) => p, {
        layer: 'LayerA-VpnTransport',
        summary: `Blocked unsafe Layer A self-loop configuration (${auditSummary}).`,
        outcome: 'BlockedLoop',
      });
      notify('Routing loop prevented: VPN outer transport cannot bind to a virtual VPN adapter.');
      return;
    }

    updateActiveProfile((p) => ({ ...p, vpnTransportRules: next }), {
      layer: 'LayerA-VpnTransport',
      summary: auditSummary,
      outcome:
        serviceStatus.mode === 'NativeServiceConnected'
          ? 'Committed'
          : 'PendingNativeEnforcement',
    });
    notify(auditSummary);
  };

  const handleApplyLiveProcessRoute = useCallback(
    async (
      proc: RunningProcessEntry,
      selection: {
        vpnPolicy: AppVpnPolicyMode;
        targetVpnProviderId?: string;
        physicalAdapterId?: string;
        strictPhysicalBinding: boolean;
      }
    ) => {
      // PID + Start Time + Executable identity guard against PID reuse
      const currentMatch = runningProcesses.find((p) =>
        verifyProcessIdentityMatch(p, proc.pid, proc.processStartTimeUtc, proc.executablePath)
      );
      if (!currentMatch) {
        notify(`Refused update: PID ${proc.pid} identity changed since last scan (PID reuse guard).`);
        return;
      }

      const targetVpn = activeProfile.vpnProviders.find(
        (v) => v.id === selection.targetVpnProviderId
      );
      const targetAdapterId =
        selection.vpnPolicy === 'VpnRequired' || selection.vpnPolicy === 'VpnPreferred'
          ? targetVpn?.virtualAdapterId ?? activeProfile.adapters[0]?.id ?? ''
          : selection.physicalAdapterId ?? activeProfile.adapters[0]?.id ?? '';

      const existingRule = activeProfile.appRoutes.find(
        (r) => r.executablePath.toLowerCase() === proc.executablePath.toLowerCase()
      );

      const updatedRule: AppRouteRule = existingRule
        ? {
            ...existingRule,
            enabled: true,
            assignedAdapterId: targetAdapterId,
            vpnPolicy: selection.vpnPolicy,
            targetVpnProviderId: selection.targetVpnProviderId,
            physicalAdapterId: selection.physicalAdapterId,
            strictPhysicalBinding: selection.strictPhysicalBinding,
            killSwitchEnabled:
              selection.vpnPolicy === 'VpnRequired' || selection.strictPhysicalBinding,
            ipv6Policy:
              selection.vpnPolicy === 'VpnRequired'
                ? 'BlockIpv6ToPreventLeak'
                : existingRule.ipv6Policy,
          }
        : {
            id: `route-live-${Date.now()}`,
            appName: proc.appName,
            executablePath: proc.executablePath,
            category: proc.category === 'VPNClient' ? 'System' : proc.category,
            assignedAdapterId: targetAdapterId,
            routingMode: selection.strictPhysicalBinding ? 'Strict' : 'Preferred',
            failoverChainIds: [targetAdapterId],
            dnsBehavior: 'AdapterDNS',
            customDnsServer: '',
            includeChildProcesses: true,
            enabled: true,
            notes: 'Configured live from Running Applications.',
            vpnPolicy: selection.vpnPolicy,
            targetVpnProviderId: selection.targetVpnProviderId,
            physicalAdapterId: selection.physicalAdapterId,
            strictPhysicalBinding: selection.strictPhysicalBinding,
            vpnFallbackBehavior: 'BlockFailClosed',
            killSwitchEnabled:
              selection.vpnPolicy === 'VpnRequired' || selection.strictPhysicalBinding,
            ipv6Policy:
              selection.vpnPolicy === 'VpnRequired' ? 'BlockIpv6ToPreventLeak' : 'FollowAdapter',
            existingConnectionPolicy: 'PromptReconnect',
          };

      const nextRoutes = existingRule
        ? activeProfile.appRoutes.map((r) => (r.id === existingRule.id ? updatedRule : r))
        : [...activeProfile.appRoutes, updatedRule];

      const nextProfile: ConfigurationProfile = { ...activeProfile, appRoutes: nextRoutes };

      const dispatchResult =
        serviceStatus.mode === 'NativeServiceConnected'
          ? await dispatchPolicyToNativeService(
              store.serviceBridge.endpointUrl,
              nextProfile,
              store.selectedRoutingBackend
            )
          : { ok: false, verifiedEnforced: false, message: '' };

      updateActiveProfile(() => nextProfile, {
        layer: 'LiveProcess',
        summary: `Updated live policy for ${proc.appName} (PID ${proc.pid}) -> ${selection.vpnPolicy}.`,
        outcome: dispatchResult.verifiedEnforced ? 'Committed' : 'PendingNativeEnforcement',
      });

      // Honestly track existing sockets on previous interface & real enforcement status
      setRunningProcesses((prev) =>
        prev.map((item) => {
          if (item.executablePath.toLowerCase() !== proc.executablePath.toLowerCase()) {
            return item;
          }
          const pathChanged = item.measuredAdapterId !== targetAdapterId;
          const staleSockets = pathChanged ? item.activeSocketCount : 0;
          const status = dispatchResult.verifiedEnforced
            ? staleSockets > 0
              ? 'RequiresReconnect'
              : 'EnforcedNewConnectionsOnly'
            : 'ConfigSavedPendingNative';

          return {
            ...item,
            existingConnectionsOnOldPath: staleSockets,
            enforcementStatus: status,
            lastPolicyAppliedAt: new Date().toISOString(),
          };
        })
      );

      notify(
        dispatchResult.verifiedEnforced
          ? `Applied live policy to ${proc.appName}. New sockets use new route; existing sockets can be reconnected safely.`
          : `Saved policy for ${proc.appName} locally (not yet OS-enforced without WinNet.Service). Existing sockets flagged.`
      );
    },
    [
      runningProcesses,
      activeProfile,
      serviceStatus.mode,
      store.serviceBridge.endpointUrl,
      store.selectedRoutingBackend,
      updateActiveProfile,
      notify,
    ]
  );

  const handleRequestReconnect = useCallback(
    async (proc: RunningProcessEntry) => {
      const res = await requestProcessSocketReconnect(store.serviceBridge.endpointUrl, proc);
      if (res.ok) {
        setRunningProcesses((prev) =>
          prev.map((p) =>
            p.pid === proc.pid && p.processStartTimeUtc === proc.processStartTimeUtc
              ? {
                  ...p,
                  existingConnectionsOnOldPath: 0,
                  enforcementStatus: 'EnforcedAllConnections',
                }
              : p
          )
        );
      }
      notify(res.message);
    },
    [store.serviceBridge.endpointUrl, notify]
  );

  const handleRefreshProcesses = () => {
    if (serviceStatus.mode === 'NativeServiceConnected') {
      notify('Requested live process inventory refresh from WinNet.Service.');
      return;
    }
    setRunningProcesses((prev) => [...prev]);
    notify('Process view refreshed (Standalone Preview Mode — connect WinNet.Service for live Windows PIDs).');
  };

  const handleSaveDiagnosticReport = (report: VpnDiagnosticReport) => {
    updateActiveProfile((p) => ({
      ...p,
      diagnosticsHistory: [report, ...p.diagnosticsHistory].slice(0, 20),
    }));
    notify('VPN diagnostics & leak verification completed.');
  };

  const handleSelectProfile = (id: string) => {
    setStore((prev) => ({ ...prev, activeProfileId: id }));
    const chosen = store.profiles.find((p) => p.id === id);
    if (chosen) notify(`Switched to profile "${chosen.name}"`);
  };

  const handleDuplicateProfile = (name: string) => {
    const clone: ConfigurationProfile = {
      ...(JSON.parse(JSON.stringify(activeProfile)) as ConfigurationProfile),
      id: `profile-${Date.now()}`,
      name,
      updatedAt: new Date().toISOString(),
    };
    setStore((prev) => ({
      ...prev,
      activeProfileId: clone.id,
      profiles: [...prev.profiles, clone],
    }));
    notify(`Created profile "${name}"`);
  };

  const handleDeleteProfile = (id: string) => {
    if (store.profiles.length <= 1) return;
    setStore((prev) => {
      const remaining = prev.profiles.filter((p) => p.id !== id);
      return {
        ...prev,
        activeProfileId: prev.activeProfileId === id ? remaining[0].id : prev.activeProfileId,
        profiles: remaining,
      };
    });
    notify('Profile deleted');
  };

  const handleCreateSnapshot = (reason: string) => {
    const snap = createSnapshotFromProfile(activeProfile, reason);
    setStore((prev) => ({
      ...prev,
      snapshots: [snap, ...prev.snapshots].slice(0, 20),
    }));
    notify('Recovery snapshot saved locally');
  };

  const handleRestoreSnapshot = (snapshot: ProfileSnapshot) => {
    updateActiveProfile(
      () => ({
        ...(JSON.parse(JSON.stringify(snapshot.data)) as ConfigurationProfile),
        id: activeProfile.id,
      }),
      {
        layer: 'Rollback',
        summary: `Restored configuration snapshot "${snapshot.reason}".`,
        outcome: 'RolledBack',
      }
    );
    notify(`Restored snapshot "${snapshot.reason}"`);
  };

  const handleResetDefaults = () => {
    const fresh = createInitialStoreState();
    setStore(fresh);
    setRunningProcesses(createStandaloneRunningProcesses());
    setBackupModalOpen(false);
    notify('Restored factory default WinNet Control profiles');
  };

  const activeNavMeta = NAV_ITEMS.find((item) => item.id === section) ?? NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-[#232E40] px-5">
        <span className="font-display text-base font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap">
          WinNet Control
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="rounded p-1 text-[#94A3B8] hover:text-[#F1F5F9] lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Workspace sections">
        {(['Overview', 'VPN & Traffic Routing', 'Windows Network', 'Operations'] as const).map(
          (groupName) => (
            <div key={groupName}>
              <div className="px-2.5 pb-1.5 text-[11px] font-medium text-[#94A3B8]">
                {groupName}
              </div>
              <div className="space-y-0.5">
                {NAV_ITEMS.filter((i) => i.group === groupName).map((item) => {
                  const Icon = item.icon;
                  const isActive = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSection(item.id);
                        setMobileNavOpen(false);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[#1A2332] font-medium text-[#38BDF8]'
                          : 'text-[#94A3B8] hover:bg-[#141B26] hover:text-[#F1F5F9]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )
        )}
      </nav>

      <div className="border-t border-[#232E40] px-5 py-3.5 text-xs text-[#94A3B8]">
        <div className="truncate font-medium text-[#F1F5F9]">{activeProfile.name}</div>
        <div className="mt-0.5 font-mono text-[11px] tabular-nums">
          Schema v3 · Saved {new Date(store.lastSavedAt).toLocaleTimeString([], { hour12: false })}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-[#232E40] bg-[#0F141E] lg:block">
        {renderSidebarContent()}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="w-64 border-r border-[#232E40] bg-[#0F141E]">
            {renderSidebarContent()}
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/60"
            aria-label="Close menu backdrop"
          />
        </div>
      )}

      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[#232E40] bg-[#0B0F17]/95 px-4 backdrop-blur-sm sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md border border-[#232E40] p-1.5 text-[#94A3B8] hover:text-[#F1F5F9] lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-[#94A3B8] sm:inline whitespace-nowrap">
                {activeProfile.name}
              </span>
              <span className="hidden text-[#232E40] sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                {activeNavMeta.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setBackupModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#141B26] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] transition-colors hover:border-[#38BDF8]/50 hover:bg-[#1A2332] whitespace-nowrap shrink-0"
            >
              <HardDrive className="h-3.5 w-3.5 text-[#38BDF8]" />
              Profiles & Backup
            </button>
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-1.5 text-xs font-semibold text-[#0B0F17] transition-colors hover:bg-[#7DD3FC] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export Script
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6">
          {section === 'overview' && (
            <OverviewView
              profile={activeProfile}
              backend={store.selectedRoutingBackend}
              browserNet={browserNet}
              serviceStatus={serviceStatus}
              latencySamples={latencySamples}
              isProbing={isProbing}
              onToggleProbe={() => setIsProbing((v) => !v)}
              onSingleProbe={() => void runSingleProbe()}
              onProbeNativeService={() => void handleProbeNativeService()}
              onNavigate={setSection}
              onOpenExport={() => setExportModalOpen(true)}
            />
          )}

          {section === 'vpn-connections' && (
            <VpnConnectionsView
              profile={activeProfile}
              backend={store.selectedRoutingBackend}
              serviceStatus={serviceStatus}
              onUpdateProviders={(vpnProviders) =>
                updateActiveProfile((p) => ({ ...p, vpnProviders }), {
                  layer: 'LayerA-VpnTransport',
                  summary: 'Updated registered VPN provider profiles.',
                  outcome: 'Committed',
                })
              }
              onToggleVpnState={handleToggleVpnState}
              onNavigate={setSection}
              onNotify={notify}
            />
          )}

          {section === 'vpn-transport' && (
            <VpnTransportView
              profile={activeProfile}
              onUpdateTransportRules={handleUpdateVpnTransportRules}
              onDispatchNative={() => void handleDispatchPolicy()}
            />
          )}

          {section === 'vpn-app-policies' && (
            <VpnAppPoliciesView
              profile={activeProfile}
              backend={store.selectedRoutingBackend}
              onUpdateRoutes={(appRoutes, auditSummary) => {
                updateActiveProfile((p) => ({ ...p, appRoutes }), {
                  layer: 'LayerB-AppPolicy',
                  summary: auditSummary,
                  outcome:
                    serviceStatus.mode === 'NativeServiceConnected'
                      ? 'Committed'
                      : 'PendingNativeEnforcement',
                });
                notify(auditSummary);
              }}
              onToggleAdapterStatus={handleToggleAdapterStatus}
              onToggleVpnState={handleToggleVpnState}
              onDispatchNative={() => void handleDispatchPolicy()}
            />
          )}

          {section === 'running-apps' && (
            <RunningAppsView
              profile={activeProfile}
              backend={store.selectedRoutingBackend}
              serviceStatus={serviceStatus}
              runningProcesses={runningProcesses}
              onApplyLiveProcessRoute={(proc, selection) =>
                void handleApplyLiveProcessRoute(proc, selection)
              }
              onRequestReconnect={(proc) => void handleRequestReconnect(proc)}
              onRefreshProcesses={handleRefreshProcesses}
            />
          )}

          {section === 'vpn-diagnostics' && (
            <VpnDiagnosticsView
              profile={activeProfile}
              backend={store.selectedRoutingBackend}
              serviceStatus={serviceStatus}
              onSaveDiagnosticReport={handleSaveDiagnosticReport}
            />
          )}

          {section === 'app-routing' && (
            <AppRoutingView
              profile={activeProfile}
              backend={store.selectedRoutingBackend}
              onChangeBackend={(b: RoutingBackendType) =>
                setStore((prev) => ({ ...prev, selectedRoutingBackend: b }))
              }
              onUpdateRoutes={(routes) =>
                updateActiveProfile((p) => ({ ...p, appRoutes: routes }), {
                  layer: 'LayerB-AppPolicy',
                  summary: 'Updated application routing matrix.',
                  outcome: 'Committed',
                })
              }
              onToggleAdapterStatus={handleToggleAdapterStatus}
              onDispatchNative={() => void handleDispatchPolicy()}
            />
          )}

          {section === 'multipath' && (
            <MultipathView
              profile={activeProfile}
              onUpdateMultipath={(multipath) =>
                updateActiveProfile((p) => ({ ...p, multipath }), {
                  layer: 'Multipath',
                  summary: `Updated multipath config (Dist: ${multipath.connectionDistributionEnabled ? multipath.distributionAlgorithm : 'Off'}, Bonding: ${multipath.bondingEnabled ? multipath.bondingProtocol : 'Off'}).`,
                  outcome: 'Committed',
                })
              }
            />
          )}

          {section === 'adapters' && (
            <AdaptersView
              adapters={activeProfile.adapters}
              onUpdateAdapters={(adapters) =>
                updateActiveProfile((p) => ({ ...p, adapters }))
              }
              onNotify={notify}
            />
          )}

          {section === 'dns' && (
            <DnsView
              profile={activeProfile}
              onUpdateDns={(dns) => updateActiveProfile((p) => ({ ...p, dns }))}
              onNotify={notify}
            />
          )}

          {section === 'proxy' && (
            <ProxyView
              profile={activeProfile}
              onUpdateProxy={(proxy) => updateActiveProfile((p) => ({ ...p, proxy }))}
              onNotify={notify}
            />
          )}

          {section === 'firewall' && (
            <FirewallView
              rules={activeProfile.firewallRules}
              onUpdateRules={(firewallRules) =>
                updateActiveProfile((p) => ({ ...p, firewallRules }))
              }
              onNotify={notify}
            />
          )}

          {section === 'hosts' && (
            <HostsView
              entries={activeProfile.hostEntries}
              onUpdateEntries={(hostEntries) =>
                updateActiveProfile((p) => ({ ...p, hostEntries }))
              }
              onNotify={notify}
            />
          )}

          {section === 'diagnostics' && (
            <DiagnosticsView
              probeTargetId={probeTargetId}
              onChangeProbeTarget={setProbeTargetId}
              samples={latencySamples}
              isProbing={isProbing}
              onToggleProbe={() => setIsProbing((v) => !v)}
              onSingleProbe={() => void runSingleProbe()}
              onClearSamples={() => setLatencySamples([])}
              repair={activeProfile.repair}
              onUpdateRepair={(repair) => updateActiveProfile((p) => ({ ...p, repair }))}
              onNotify={notify}
            />
          )}

          {section === 'native-suite' && (
            <NativeSuiteView
              bridgeConfig={store.serviceBridge}
              serviceStatus={serviceStatus}
              backend={store.selectedRoutingBackend}
              onUpdateBridgeConfig={(serviceBridge) =>
                setStore((prev) => ({ ...prev, serviceBridge }))
              }
              onProbeService={() => void handleProbeNativeService()}
              onDispatchPolicy={() => void handleDispatchPolicy()}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {backupModalOpen && (
        <ProfilesBackupModal
          store={store}
          activeProfile={activeProfile}
          onClose={() => setBackupModalOpen(false)}
          onSelectProfile={handleSelectProfile}
          onDuplicateProfile={handleDuplicateProfile}
          onDeleteProfile={handleDeleteProfile}
          onCreateSnapshot={handleCreateSnapshot}
          onRestoreSnapshot={handleRestoreSnapshot}
          onImportState={(next) => setStore(next)}
          onResetDefaults={handleResetDefaults}
          onNotify={notify}
        />
      )}

      {exportModalOpen && (
        <ExportScriptModal
          profile={activeProfile}
          backend={store.selectedRoutingBackend}
          onClose={() => setExportModalOpen(false)}
          onNotify={notify}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-md border border-[#38BDF8]/40 bg-[#141B26] px-4 py-2.5 text-xs font-medium text-[#F1F5F9] shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
