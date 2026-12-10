import type {
  AppRouteRule,
  ConfigurationProfile,
  ProfileSnapshot,
  WinNetStoreState,
} from '../types/winnet';
import {
  createDefaultVpnProviders,
  createDefaultVpnTransportRules,
  createInitialStoreState,
} from './defaults';

const STORAGE_KEY_V3 = 'winnet-control:store:v3';
const STORAGE_KEY_V2 = 'winnet-control:store:v2';

/**
 * Migrates any Schema v2 profile forward to Schema v3 without losing user data.
 * Never persists ephemeral PIDs or plaintext secrets.
 */
export function migrateProfileToV3(rawProfile: Record<string, unknown>): ConfigurationProfile {
  const base = rawProfile as unknown as Partial<ConfigurationProfile>;
  const adapters = Array.isArray(base.adapters) ? base.adapters : [];
  const vpnProviders =
    Array.isArray(base.vpnProviders) && base.vpnProviders.length > 0
      ? base.vpnProviders
      : createDefaultVpnProviders();
  const vpnTransportRules =
    Array.isArray(base.vpnTransportRules) && base.vpnTransportRules.length > 0
      ? base.vpnTransportRules
      : createDefaultVpnTransportRules();

  const migratedRoutes: AppRouteRule[] = (Array.isArray(base.appRoutes) ? base.appRoutes : []).map(
    (r) => {
      const adapter = adapters.find((a) => a.id === r.assignedAdapterId);
      const inferredVpnPolicy =
        r.vpnPolicy ??
        (adapter?.type === 'VPN'
          ? r.routingMode === 'Strict'
            ? 'VpnRequired'
            : 'VpnPreferred'
          : r.routingMode === 'Strict'
            ? 'PhysicalAdapterOnly'
            : 'Automatic');

      return {
        ...r,
        vpnPolicy: inferredVpnPolicy,
        targetVpnProviderId:
          r.targetVpnProviderId ??
          (adapter?.type === 'VPN' ? adapter.vpnProviderId ?? vpnProviders[0]?.id : undefined),
        physicalAdapterId:
          r.physicalAdapterId ??
          (adapter?.type !== 'VPN' ? r.assignedAdapterId : adapters.find((a) => a.type !== 'VPN')?.id),
        strictPhysicalBinding:
          typeof r.strictPhysicalBinding === 'boolean'
            ? r.strictPhysicalBinding
            : r.routingMode === 'Strict' && adapter?.type !== 'VPN',
        vpnFallbackBehavior: r.vpnFallbackBehavior ?? 'BlockFailClosed',
        killSwitchEnabled:
          typeof r.killSwitchEnabled === 'boolean'
            ? r.killSwitchEnabled
            : r.routingMode === 'Strict',
        ipv6Policy: r.ipv6Policy ?? (inferredVpnPolicy === 'VpnRequired' ? 'BlockIpv6ToPreventLeak' : 'FollowAdapter'),
        existingConnectionPolicy: r.existingConnectionPolicy ?? 'NewConnectionsOnly',
      };
    }
  );

  return {
    id: String(base.id ?? `profile-${Date.now()}`),
    name: String(base.name ?? 'Migrated Profile'),
    description: String(base.description ?? ''),
    updatedAt: String(base.updatedAt ?? new Date().toISOString()),
    adapters,
    vpnProviders,
    vpnTransportRules,
    appRoutes: migratedRoutes,
    multipath: base.multipath!,
    dns: base.dns!,
    proxy: base.proxy!,
    firewallRules: Array.isArray(base.firewallRules) ? base.firewallRules : [],
    hostEntries: Array.isArray(base.hostEntries) ? base.hostEntries : [],
    repair: base.repair ?? {
      flushDns: true,
      releaseRenew: false,
      resetWinsock: false,
      resetTcpIp: false,
      clearArp: true,
      restartWlan: false,
    },
    auditLog: Array.isArray(base.auditLog) ? base.auditLog.slice(0, 100) : [],
    diagnosticsHistory: Array.isArray(base.diagnosticsHistory)
      ? base.diagnosticsHistory.slice(0, 20)
      : [],
  };
}

export function loadStoreState(): WinNetStoreState {
  try {
    const rawV3 = window.localStorage.getItem(STORAGE_KEY_V3);
    const rawLegacy = !rawV3 ? window.localStorage.getItem(STORAGE_KEY_V2) : null;
    const raw = rawV3 ?? rawLegacy;
    if (!raw) {
      const initial = createInitialStoreState();
      saveStoreState(initial);
      return initial;
    }
    const parsed = JSON.parse(raw) as unknown;
    const validated = validateImportedState(parsed);
    if (validated.ok && validated.state) {
      if (rawLegacy) {
        saveStoreState(validated.state);
      }
      return validated.state;
    }
  } catch {
    // Fall through cleanly to initial defaults
  }
  const fallback = createInitialStoreState();
  saveStoreState(fallback);
  return fallback;
}

export function saveStoreState(state: WinNetStoreState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_V3, JSON.stringify(state));
  } catch {
    // Storage quota or restricted mode; keep in-memory state responsive
  }
}

export function validateImportedState(
  input: unknown
): { ok: boolean; state?: WinNetStoreState; migratedFromVersion?: number; error?: string } {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Backup file must contain a valid JSON object.' };
  }
  const obj = input as Partial<WinNetStoreState> & { schemaVersion?: number };
  if (!Array.isArray(obj.profiles) || obj.profiles.length === 0) {
    return { ok: false, error: 'Backup file must contain at least one network profile.' };
  }

  const migratedProfiles: ConfigurationProfile[] = [];
  for (const profile of obj.profiles) {
    if (
      !profile ||
      typeof profile !== 'object' ||
      typeof profile.id !== 'string' ||
      typeof profile.name !== 'string' ||
      !Array.isArray(profile.adapters) ||
      !Array.isArray(profile.appRoutes) ||
      !Array.isArray(profile.firewallRules) ||
      !Array.isArray(profile.hostEntries) ||
      !profile.dns ||
      !profile.proxy ||
      !profile.multipath
    ) {
      return {
        ok: false,
        error: 'One or more profiles in the backup are missing required configuration sections.',
      };
    }
    migratedProfiles.push(migrateProfileToV3(profile as unknown as Record<string, unknown>));
  }

  const activeExists = migratedProfiles.some((p) => p.id === obj.activeProfileId);
  const sourceVersion = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 2;
  const normalized: WinNetStoreState = {
    schemaVersion: 3,
    activeProfileId:
      activeExists && obj.activeProfileId ? obj.activeProfileId : migratedProfiles[0].id,
    selectedRoutingBackend:
      obj.selectedRoutingBackend === 'UserModeBindProxy' ? 'UserModeBindProxy' : 'WfpKernelCallout',
    serviceBridge: {
      endpointUrl:
        obj.serviceBridge && typeof obj.serviceBridge.endpointUrl === 'string'
          ? obj.serviceBridge.endpointUrl
          : 'http://127.0.0.1:47892',
      autoConnect: Boolean(obj.serviceBridge?.autoConnect),
    },
    profiles: migratedProfiles,
    snapshots: Array.isArray(obj.snapshots)
      ? (obj.snapshots as ProfileSnapshot[]).slice(0, 20).map((s) => ({
          ...s,
          data: migrateProfileToV3(s.data as unknown as Record<string, unknown>),
        }))
      : [],
    lastSavedAt: new Date().toISOString(),
  };

  return {
    ok: true,
    state: normalized,
    migratedFromVersion: sourceVersion < 3 ? sourceVersion : undefined,
  };
}

export function createSnapshotFromProfile(
  profile: ConfigurationProfile,
  reason: string
): ProfileSnapshot {
  return {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    profileId: profile.id,
    profileName: profile.name,
    createdAt: new Date().toISOString(),
    reason,
    data: JSON.parse(JSON.stringify(profile)) as ConfigurationProfile,
  };
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function saveBackupToLocalDisk(
  state: WinNetStoreState
): Promise<{ savedVia: 'FileSystemAPI' | 'Download'; filename: string }> {
  const filename = `winnet-control-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const payload = JSON.stringify(state, null, 2);

  const win = window as unknown as {
    showSaveFilePicker?: (options: unknown) => Promise<{
      createWritable: () => Promise<{
        write: (data: string) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  };

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: filename,
        types: [
          {
            description: 'WinNet Control Backup (JSON)',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(payload);
      await writable.close();
      return { savedVia: 'FileSystemAPI', filename };
    } catch {
      // Fallback cleanly to standard download
    }
  }

  downloadTextFile(filename, payload, 'application/json;charset=utf-8');
  return { savedVia: 'Download', filename };
}
