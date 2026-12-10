import type { DohAnswerRecord, DohLookupResult, LiveLatencySample } from '../types/winnet';
import { isValidHostname } from './routingEngine';

export interface BrowserNetworkSnapshot {
  online: boolean;
  effectiveType: string | null;
  downlinkMbps: number | null;
  rttMs: number | null;
  saveData: boolean | null;
  apiSupported: boolean;
}

export function getBrowserNetworkSnapshot(): BrowserNetworkSnapshot {
  const nav = navigator as Navigator & {
    connection?: {
      effectiveType?: string;
      downlink?: number;
      rtt?: number;
      saveData?: boolean;
    };
  };

  const conn = nav.connection;
  return {
    online: typeof navigator.onLine === 'boolean' ? navigator.onLine : true,
    effectiveType: conn?.effectiveType ?? null,
    downlinkMbps: typeof conn?.downlink === 'number' ? conn.downlink : null,
    rttMs: typeof conn?.rtt === 'number' ? conn.rtt : null,
    saveData: typeof conn?.saveData === 'boolean' ? conn.saveData : null,
    apiSupported: Boolean(conn),
  };
}

export const PROBE_TARGETS = [
  { id: 'cloudflare', label: 'Cloudflare Anycast (1.1.1.1)', url: 'https://1.1.1.1/cdn-cgi/trace' },
  { id: 'google-dns', label: 'Google DNS Endpoint (8.8.8.8)', url: 'https://dns.google/resolve?name=example.com&type=A' },
  { id: 'local-origin', label: 'Local App Origin (Loopback / Host)', url: '/' },
] as const;

export async function measureHttpLatency(
  targetUrl: string,
  targetLabel: string,
  timeoutMs = 4500
): Promise<LiveLatencySample> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();
  const id = `probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const timestamp = new Date().toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  try {
    const isSameOrigin = targetUrl.startsWith('/');
    const sep = targetUrl.includes('?') ? '&' : '?';
    await fetch(`${targetUrl}${sep}_cb=${Date.now()}`, {
      method: 'GET',
      mode: isSameOrigin ? 'same-origin' : 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    const rttMs = Math.max(1, Math.round((performance.now() - start) * 10) / 10);
    return { id, timestamp, target: targetLabel, rttMs, ok: true };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? `Timed out after ${timeoutMs}ms`
        : 'Probe unreachable from browser sandbox';
    return { id, timestamp, target: targetLabel, rttMs: null, ok: false, error: message };
  } finally {
    window.clearTimeout(timer);
  }
}

export function computeLatencyStats(samples: LiveLatencySample[]): {
  min: number | null;
  avg: number | null;
  max: number | null;
  jitter: number | null;
  lossPct: number;
} {
  if (samples.length === 0) {
    return { min: null, avg: null, max: null, jitter: null, lossPct: 0 };
  }
  const okValues = samples
    .map((s) => s.rttMs)
    .filter((v): v is number => typeof v === 'number');
  const lossPct = Math.round(((samples.length - okValues.length) / samples.length) * 1000) / 10;

  if (okValues.length === 0) {
    return { min: null, avg: null, max: null, jitter: null, lossPct };
  }

  const min = Math.min(...okValues);
  const max = Math.max(...okValues);
  const avg = Math.round((okValues.reduce((a, b) => a + b, 0) / okValues.length) * 10) / 10;

  let jitter: number | null = 0;
  if (okValues.length > 1) {
    let diffSum = 0;
    for (let i = 1; i < okValues.length; i++) {
      diffSum += Math.abs(okValues[i] - okValues[i - 1]);
    }
    jitter = Math.round((diffSum / (okValues.length - 1)) * 10) / 10;
  }

  return { min, avg, max, jitter, lossPct };
}

export async function runLiveDohLookup(
  domain: string,
  recordType: 'A' | 'AAAA' | 'MX' | 'TXT' | 'CNAME' | 'NS',
  resolver: 'cloudflare' | 'google'
): Promise<DohLookupResult> {
  const cleanDomain = domain.trim().replace(/^https?:\/\//i, '').split('/')[0];
  if (!isValidHostname(cleanDomain)) {
    return {
      domain: cleanDomain,
      recordType,
      resolver,
      status: -1,
      durationMs: 0,
      answers: [],
      error: 'Enter a valid domain name (e.g., cloudflare.com or github.com).',
    };
  }

  const endpoint =
    resolver === 'cloudflare'
      ? `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(cleanDomain)}&type=${encodeURIComponent(recordType)}`
      : `https://dns.google/resolve?name=${encodeURIComponent(cleanDomain)}&type=${encodeURIComponent(recordType)}`;

  const start = performance.now();
  try {
    const res = await fetch(endpoint, {
      headers: { Accept: 'application/dns-json' },
      cache: 'no-store',
    });
    const durationMs = Math.round((performance.now() - start) * 10) / 10;
    if (!res.ok) {
      return {
        domain: cleanDomain,
        recordType,
        resolver: resolver === 'cloudflare' ? 'Cloudflare DoH (1.1.1.1)' : 'Google DoH (8.8.8.8)',
        status: res.status,
        durationMs,
        answers: [],
        error: `Resolver returned HTTP ${res.status}`,
      };
    }
    const json = (await res.json()) as {
      Status?: number;
      Answer?: DohAnswerRecord[];
    };
    return {
      domain: cleanDomain,
      recordType,
      resolver: resolver === 'cloudflare' ? 'Cloudflare DoH (1.1.1.1)' : 'Google DoH (8.8.8.8)',
      status: typeof json.Status === 'number' ? json.Status : 0,
      durationMs,
      answers: Array.isArray(json.Answer) ? json.Answer : [],
    };
  } catch {
    return {
      domain: cleanDomain,
      recordType,
      resolver: resolver === 'cloudflare' ? 'Cloudflare DoH (1.1.1.1)' : 'Google DoH (8.8.8.8)',
      status: -1,
      durationMs: Math.round((performance.now() - start) * 10) / 10,
      answers: [],
      error: 'Live DoH query failed (offline or blocked by network policy).',
    };
  }
}
