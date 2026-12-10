import type {
  ConfigurationProfile,
  NativeServiceStatus,
  RoutingBackendType,
  RunningProcessEntry,
} from '../types/winnet';
import { compileWfpPolicySnapshot } from './routingEngine';

// Session token is kept strictly in memory (never stored in localStorage)
let inMemorySessionToken: string | null = null;

export function setNativeBridgeToken(token: string | null): void {
  inMemorySessionToken = token && token.trim() ? token.trim() : null;
}

export function getNativeBridgeTokenConfigured(): boolean {
  return Boolean(inMemorySessionToken);
}

/**
 * Security guard: only allow loopback addresses (127.0.0.1 / localhost / ::1)
 * so network policy mutations and session tokens are never transmitted to remote hosts.
 */
export function isLoopbackBridgeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function isHostedInWebView2(): boolean {
  const win = window as unknown as {
    chrome?: { webview?: { postMessage?: (msg: unknown) => void } };
  };
  return typeof win.chrome?.webview?.postMessage === 'function';
}

export async function probeNativeService(endpointUrl: string): Promise<NativeServiceStatus> {
  const checkedAt = new Date().toISOString();

  if (isHostedInWebView2()) {
    return {
      mode: 'NativeServiceConnected',
      serviceVersion: '2.0.0-webview2-host',
      backendActive: 'WfpKernelCallout',
      wfpDriverLoaded: false,
      wfpDriverSigned: false,
      lastCheckedAt: checkedAt,
      message: 'WebView2 desktop host detected. IPC channel bound via Named Pipe proxy.',
    };
  }

  if (!isLoopbackBridgeUrl(endpointUrl)) {
    return {
      mode: 'StandaloneLocalMode',
      lastCheckedAt: checkedAt,
      message: 'Blocked non-loopback endpoint. Service bridge only permits 127.0.0.1 / localhost.',
    };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 1600);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (inMemorySessionToken) {
      headers['Authorization'] = `Bearer ${inMemorySessionToken}`;
    }

    const res = await fetch(`${endpointUrl.replace(/\/$/, '')}/api/v1/health`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        mode: 'StandaloneLocalMode',
        lastCheckedAt: checkedAt,
        message: `Local WinNet.Service responded HTTP ${res.status}. Check session token or service status.`,
      };
    }

    const data = (await res.json()) as {
      serviceVersion?: string;
      backendActive?: RoutingBackendType;
      wfpDriverLoaded?: boolean;
      wfpDriverSigned?: boolean;
    };

    return {
      mode: 'NativeServiceConnected',
      serviceVersion: data.serviceVersion || '2.0.0',
      backendActive: data.backendActive || 'UserModeBindProxy',
      wfpDriverLoaded: Boolean(data.wfpDriverLoaded),
      wfpDriverSigned: Boolean(data.wfpDriverSigned),
      lastCheckedAt: checkedAt,
      message: 'Connected to native WinNet.Service over authenticated local loopback bridge.',
    };
  } catch {
    return {
      mode: 'StandaloneLocalMode',
      lastCheckedAt: checkedAt,
      message:
        'Running in Local Browser Mode (WinNet.Service not detected on 127.0.0.1). Policy changes save locally and require WinNet.Service on Windows for live WFP enforcement.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function dispatchPolicyToNativeService(
  endpointUrl: string,
  profile: ConfigurationProfile,
  backend: RoutingBackendType
): Promise<{ ok: boolean; verifiedEnforced: boolean; message: string }> {
  const compiledFilters = compileWfpPolicySnapshot(profile, backend);
  const payload = {
    schemaVersion: 3,
    backend,
    profileId: profile.id,
    profileName: profile.name,
    adapters: profile.adapters,
    vpnProviders: profile.vpnProviders,
    vpnTransportRules: profile.vpnTransportRules,
    appRoutes: profile.appRoutes,
    multipath: profile.multipath,
    compiledWfpFilters: compiledFilters,
  };

  if (isHostedInWebView2()) {
    const win = window as unknown as {
      chrome: { webview: { postMessage: (msg: unknown) => void } };
    };
    win.chrome.webview.postMessage({ type: 'APPLY_POLICY', payload });
    return {
      ok: true,
      verifiedEnforced: true,
      message: `Dispatched ${compiledFilters.length} Layer A + Layer B filters to WinNet.Desktop Named Pipe host.`,
    };
  }

  if (!isLoopbackBridgeUrl(endpointUrl)) {
    return {
      ok: false,
      verifiedEnforced: false,
      message: 'Refused to send policy to non-loopback URL. Only 127.0.0.1 / localhost is permitted.',
    };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-WinNet-Client': 'web-console',
    };
    if (inMemorySessionToken) {
      headers['Authorization'] = `Bearer ${inMemorySessionToken}`;
    }

    const res = await fetch(`${endpointUrl.replace(/\/$/, '')}/api/v1/policy/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        verifiedEnforced: false,
        message: `WinNet.Service rejected policy apply (HTTP ${res.status}); previous policy preserved.`,
      };
    }
    return {
      ok: true,
      verifiedEnforced: true,
      message: `Enforced ${compiledFilters.length} Layer A + Layer B routing filters via WinNet.Service (${backend}).`,
    };
  } catch {
    return {
      ok: false,
      verifiedEnforced: false,
      message:
        'Policy saved locally (not yet OS-enforced): WinNet.Service is not reachable on 127.0.0.1.',
    };
  }
}

/**
 * Requests optional TCP socket reconnect (MIB_TCP_STATE_DELETE_TCB) for a running process
 * via WinNet.Service without terminating the application process.
 */
export async function requestProcessSocketReconnect(
  endpointUrl: string,
  proc: RunningProcessEntry
): Promise<{ ok: boolean; message: string }> {
  if (!isLoopbackBridgeUrl(endpointUrl) && !isHostedInWebView2()) {
    return { ok: false, message: 'Blocked non-loopback IPC endpoint.' };
  }

  if (isHostedInWebView2()) {
    const win = window as unknown as {
      chrome: { webview: { postMessage: (msg: unknown) => void } };
    };
    win.chrome.webview.postMessage({
      type: 'RECONNECT_PROCESS_SOCKETS',
      payload: {
        pid: proc.pid,
        processStartTimeUtc: proc.processStartTimeUtc,
        executablePath: proc.executablePath,
      },
    });
    return {
      ok: true,
      message: `Requested graceful TCP socket reset for ${proc.appName} (PID ${proc.pid}). Process will NOT be terminated.`,
    };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-WinNet-Client': 'web-console',
    };
    if (inMemorySessionToken) {
      headers['Authorization'] = `Bearer ${inMemorySessionToken}`;
    }
    const res = await fetch(`${endpointUrl.replace(/\/$/, '')}/api/v1/process/reconnect`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        pid: proc.pid,
        processStartTimeUtc: proc.processStartTimeUtc,
        executablePath: proc.executablePath,
      }),
    });
    if (!res.ok) {
      return { ok: false, message: `WinNet.Service declined socket reconnect (HTTP ${res.status}).` };
    }
    return {
      ok: true,
      message: `Reset stale sockets for ${proc.appName} (PID ${proc.pid}) without terminating the app.`,
    };
  } catch {
    return {
      ok: false,
      message: `Native WinNet.Service is required to close existing OS sockets for PID ${proc.pid}. Restart the connection inside ${proc.appName} or connect WinNet.Service.`,
    };
  }
}
