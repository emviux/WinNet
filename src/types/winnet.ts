export type AdapterType = 'Ethernet' | 'Wi-Fi' | 'USB Tethering' | 'VPN' | 'Virtual';
export type AdapterStatus = 'Up' | 'Down' | 'Degraded';
export type Ipv4Mode = 'DHCP' | 'Static';
export type Ipv6Mode = 'Auto' | 'Static' | 'Disabled';
export type RoutingMode = 'Strict' | 'Preferred' | 'Failover' | 'MultiConnection';
export type AppDnsBehavior = 'AdapterDNS' | 'SystemDefault' | 'Custom';
export type RoutingBackendType = 'WfpKernelCallout' | 'UserModeBindProxy';
export type DistributionAlgorithm =
  | 'Weighted'
  | 'RoundRobin'
  | 'LowestLatency'
  | 'LowestPacketLoss'
  | 'AvailableCapacity';
export type BondingProtocol = 'MultipathQUIC' | 'WintunUDP' | 'MPTCPProxy';
export type FirewallDirection = 'Inbound' | 'Outbound';
export type FirewallAction = 'Allow' | 'Block';
export type FirewallProtocol = 'TCP' | 'UDP' | 'Any';
export type FirewallProfileScope = 'Domain' | 'Private' | 'Public';
export type HostGroup = 'Development' | 'Blocklist' | 'Custom';

// --- VPN & Two-Layer Routing Types (Schema v3) ---

export type VpnVendor = 'Windscribe' | 'WireGuard' | 'OpenVPN' | 'WindowsBuiltIn' | 'Custom';

export type VpnIntegrationStatus =
  | 'Detected'
  | 'ConnectedAndUsable'
  | 'PartiallySupported'
  | 'Unsupported'
  | 'RequiresManualConfiguration';

export type VpnConnectionState =
  | 'Connected'
  | 'Disconnected'
  | 'Connecting'
  | 'Degraded'
  | 'Unknown';

export type VpnTransportMode =
  | 'StrictPhysical'
  | 'PreferredPhysical'
  | 'FailoverChain'
  | 'MultiInterfaceDistribution'
  | 'MultipathBonding';

export type AppVpnPolicyMode =
  | 'VpnRequired'
  | 'VpnPreferred'
  | 'VpnBypass'
  | 'PhysicalAdapterOnly'
  | 'Automatic';

export type VpnFallbackBehavior =
  | 'BlockFailClosed'
  | 'FallbackPhysical'
  | 'FallbackOSDefault';

export type AppIpv6Policy = 'FollowAdapter' | 'BlockIpv6ToPreventLeak';

export type ExistingConnectionPolicy = 'NewConnectionsOnly' | 'PromptReconnect';

export type ProcessEnforcementStatus =
  | 'NotApplied'
  | 'ConfigSavedPendingNative'
  | 'EnforcedNewConnectionsOnly'
  | 'EnforcedAllConnections'
  | 'RequiresReconnect'
  | 'FailedRolledBack';

export interface NetworkAdapter {
  id: string;
  stableGuid?: string;
  interfaceAlias: string;
  friendlyName: string;
  description: string;
  type: AdapterType;
  status: AdapterStatus;
  macAddress: string;
  ipv4Mode: Ipv4Mode;
  ipv4Address: string;
  subnetMask: string;
  ipv4Gateway: string;
  ipv6Mode: Ipv6Mode;
  ipv6Address: string;
  ipv6PrefixLength: number;
  dnsServers: string[];
  mtu: number;
  metered: boolean;
  metric: number;
  linkSpeedMbps: number;
  isVpnVirtualAdapter?: boolean;
  vpnProviderId?: string;
}

export interface VpnProviderProfile {
  id: string;
  name: string;
  vendor: VpnVendor;
  integrationStatus: VpnIntegrationStatus;
  connectionState: VpnConnectionState;
  virtualAdapterId: string | null;
  clientExecutablePath: string;
  serviceNames: string[];
  helperExecutablePaths: string[];
  tunnelProtocol: 'WireGuard' | 'OpenVPN-UDP' | 'OpenVPN-TCP' | 'IKEv2' | 'MultipathQUIC';
  supportsMultiInterfaceTransport: boolean;
  discoverySource: 'NativeWindowsInventory' | 'ManualConfiguration' | 'ProviderTemplate';
  notes: string;
}

export interface VpnTransportRule {
  id: string;
  vpnProviderId: string;
  mode: VpnTransportMode;
  primaryPhysicalAdapterId: string;
  failoverPhysicalAdapterIds: string[];
  distributionAdapterIds: string[];
  strictFailClosed: boolean;
  includeServiceAndHelperProcesses: boolean;
  preventTunnelSelfLoop: boolean;
  enabled: boolean;
  notes: string;
}

export interface AppRouteRule {
  id: string;
  appName: string;
  executablePath: string;
  category: 'Browser' | 'Download' | 'Gaming' | 'Development' | 'Media' | 'System';
  assignedAdapterId: string;
  routingMode: RoutingMode;
  failoverChainIds: string[];
  dnsBehavior: AppDnsBehavior;
  customDnsServer: string;
  includeChildProcesses: boolean;
  enabled: boolean;
  notes: string;
  // Schema v3 Layer B VPN-aware extensions
  vpnPolicy: AppVpnPolicyMode;
  targetVpnProviderId?: string;
  physicalAdapterId?: string;
  strictPhysicalBinding: boolean;
  vpnFallbackBehavior: VpnFallbackBehavior;
  killSwitchEnabled: boolean;
  ipv6Policy: AppIpv6Policy;
  existingConnectionPolicy: ExistingConnectionPolicy;
}

export interface MultipathParticipant {
  adapterId: string;
  weight: number;
  enabled: boolean;
}

export interface MultipathConfig {
  connectionDistributionEnabled: boolean;
  distributionAlgorithm: DistributionAlgorithm;
  participantAdapters: MultipathParticipant[];
  failoverCheckIntervalSec: number;
  failoverLatencyThresholdMs: number;
  packetLossThresholdPct?: number;
  autoFailback: boolean;
  bondingEnabled: boolean;
  bondingProtocol: BondingProtocol;
  relayEndpoint: string;
  relayPort: number;
  relayAuthMode: 'Ed25519Key' | 'TLSClientCert' | 'PreSharedKey';
  jitterBufferMs: number;
  virtualAdapterName: string;
}

export interface DnsPreset {
  id: string;
  name: string;
  provider: string;
  ipv4Primary: string;
  ipv4Secondary: string;
  ipv6Primary: string;
  ipv6Secondary: string;
  dohTemplate: string;
  category: 'Performance' | 'Privacy' | 'Security' | 'Ad-Blocking' | 'Automatic' | 'Custom';
  description: string;
}

export interface DnsConfig {
  activePresetId: string;
  ipv4Primary: string;
  ipv4Secondary: string;
  ipv6Primary: string;
  ipv6Secondary: string;
  dohEnabled: boolean;
  dohTemplate: string;
  enforceStrictDnsLeakProtection: boolean;
  customPresets: DnsPreset[];
}

export interface PerAppProxyOverride {
  id: string;
  appName: string;
  executablePath: string;
  protocol: 'HTTP' | 'SOCKS5';
  host: string;
  port: number;
  enabled: boolean;
}

export interface ProxyConfig {
  systemProxyEnabled: boolean;
  protocol: 'HTTP' | 'SOCKS5';
  server: string;
  port: number;
  bypassList: string;
  pacEnabled: boolean;
  pacUrl: string;
  perAppOverrides: PerAppProxyOverride[];
}

export interface FirewallRule {
  id: string;
  name: string;
  appPath: string;
  direction: FirewallDirection;
  action: FirewallAction;
  protocol: FirewallProtocol;
  ports: string;
  profiles: FirewallProfileScope[];
  enabled: boolean;
  notes: string;
}

export interface HostEntry {
  id: string;
  ip: string;
  hostname: string;
  group: HostGroup;
  enabled: boolean;
  comment: string;
}

export interface RepairSelection {
  flushDns: boolean;
  releaseRenew: boolean;
  resetWinsock: boolean;
  resetTcpIp: boolean;
  clearArp: boolean;
  restartWlan: boolean;
}

export interface VpnAuditEntry {
  id: string;
  timestamp: string;
  layer: 'LayerA-VpnTransport' | 'LayerB-AppPolicy' | 'LiveProcess' | 'Multipath' | 'Rollback';
  summary: string;
  outcome: 'Committed' | 'BlockedLoop' | 'RolledBack' | 'PendingNativeEnforcement';
}

export interface VpnDiagnosticCheck {
  id: string;
  name: string;
  category: 'VPN' | 'Leak' | 'StrictRouting' | 'LoopPrevention' | 'Multipath' | 'PublicIP';
  status: 'Pass' | 'Warn' | 'Fail' | 'UnavailableInBrowser';
  configuredSummary: string;
  verifiedSummary: string;
  measuredMs?: number;
}

export interface VpnDiagnosticReport {
  id: string;
  executedAt: string;
  runtimeMode: 'NativeServiceConnected' | 'StandaloneLocalMode';
  checks: VpnDiagnosticCheck[];
}

/**
 * Ephemeral runtime process entry — NEVER persisted into saved profile JSON.
 * Uses (pid + processStartTimeUtc + executablePath) to prevent PID-reuse misrouting.
 */
export interface RunningProcessEntry {
  pid: number;
  processStartTimeUtc: string;
  parentPid: number | null;
  appName: string;
  executablePath: string;
  category: AppRouteRule['category'] | 'VPNClient';
  isVpnClientProcess: boolean;
  vpnProviderId?: string;
  isChildProcess: boolean;
  activeSocketCount: number;
  existingConnectionsOnOldPath: number;
  measuredAdapterId: string | null;
  enforcementStatus: ProcessEnforcementStatus;
  source: 'NativeIpHelperApi' | 'StandalonePreviewSession';
  networkActivityLabel: string;
  lastPolicyAppliedAt?: string;
}

export interface ConfigurationProfile {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  adapters: NetworkAdapter[];
  vpnProviders: VpnProviderProfile[];
  vpnTransportRules: VpnTransportRule[];
  appRoutes: AppRouteRule[];
  multipath: MultipathConfig;
  dns: DnsConfig;
  proxy: ProxyConfig;
  firewallRules: FirewallRule[];
  hostEntries: HostEntry[];
  repair: RepairSelection;
  auditLog: VpnAuditEntry[];
  diagnosticsHistory: VpnDiagnosticReport[];
}

export interface ProfileSnapshot {
  id: string;
  profileId: string;
  profileName: string;
  createdAt: string;
  reason: string;
  data: ConfigurationProfile;
}

export interface ServiceBridgeConfig {
  endpointUrl: string;
  autoConnect: boolean;
}

export interface WinNetStoreState {
  schemaVersion: number;
  activeProfileId: string;
  selectedRoutingBackend: RoutingBackendType;
  serviceBridge: ServiceBridgeConfig;
  profiles: ConfigurationProfile[];
  snapshots: ProfileSnapshot[];
  lastSavedAt: string;
}

export interface LayerATransportDecision {
  ruleId: string;
  vpnProviderId: string;
  vpnName: string;
  state:
    | 'BoundToPhysical'
    | 'FailoverPhysicalActive'
    | 'TransportKillSwitchBlocked'
    | 'MultiInterfaceDistributed'
    | 'BondingArmed'
    | 'UnsupportedStandardClient'
    | 'LoopPrevented'
    | 'Disabled';
  effectivePhysicalAdapterIds: string[];
  effectivePhysicalAdapterNames: string[];
  sourceIpv4: string | null;
  boundProcesses: string[];
  boundServices: string[];
  loopPreventionActive: boolean;
  reason: string;
  wfpLayers: string[];
}

export interface EffectiveRouteDecision {
  ruleId: string;
  appName: string;
  executablePath: string;
  enforcementState:
    | 'Bound'
    | 'VpnTunnelBound'
    | 'VpnBypassedPhysical'
    | 'FailoverActive'
    | 'KillSwitchBlocked'
    | 'Distributed'
    | 'DefaultOS'
    | 'LoopPreventedExcluded'
    | 'Disabled';
  effectiveAdapterIds: string[];
  effectiveAdapterNames: string[];
  sourceIpv4: string | null;
  effectiveDns: string;
  dnsLeakWarning: boolean;
  ipv6LeakWarning: boolean;
  usesVpnTunnel: boolean;
  vpnProviderName?: string;
  reason: string;
  wfpLayers: string[];
  backendCapabilityNote: string;
}

export interface WfpFilterSpec {
  filterKey: string;
  layerScope: 'LayerA-VpnTransport' | 'LayerB-AppPolicy' | 'LoopPrevention';
  appPath: string;
  layer: string;
  action: 'REDIRECT' | 'BLOCK' | 'PERMIT';
  targetSourceIp?: string;
  targetDnsIp?: string;
  weight: number;
  description: string;
}

export interface MultipathShare {
  adapterId: string;
  adapterName: string;
  type: AdapterType;
  status: AdapterStatus;
  weight: number;
  sharePercent: number;
  linkSpeedMbps: number;
}

export interface LiveLatencySample {
  id: string;
  timestamp: string;
  target: string;
  rttMs: number | null;
  ok: boolean;
  error?: string;
}

export interface DohAnswerRecord {
  name: string;
  type: number;
  TTL: number;
  data: string;
}

export interface DohLookupResult {
  domain: string;
  recordType: string;
  resolver: string;
  status: number;
  durationMs: number;
  answers: DohAnswerRecord[];
  error?: string;
}

export interface NativeServiceStatus {
  mode: 'NativeServiceConnected' | 'StandaloneLocalMode';
  serviceVersion?: string;
  backendActive?: RoutingBackendType;
  wfpDriverLoaded?: boolean;
  wfpDriverSigned?: boolean;
  lastCheckedAt: string;
  message: string;
}

export type WorkspaceSection =
  | 'overview'
  | 'vpn-connections'
  | 'vpn-transport'
  | 'vpn-app-policies'
  | 'running-apps'
  | 'app-routing'
  | 'multipath'
  | 'vpn-diagnostics'
  | 'adapters'
  | 'dns'
  | 'proxy'
  | 'firewall'
  | 'hosts'
  | 'diagnostics'
  | 'native-suite';
