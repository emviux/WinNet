import type {
  ConfigurationProfile,
  FirewallRule,
  HostEntry,
  NetworkAdapter,
  RepairSelection,
} from '../types/winnet';
import { isValidHostname, isValidIpv4, isValidIpv6, isValidMtu, isValidPortSpec } from './routingEngine';

/**
 * Escapes arbitrary strings for safe interpolation inside PowerShell single-quoted literals.
 */
export function escapePsSingleQuoted(value: string): string {
  return value.replace(/[\r\n\0]/g, ' ').replace(/'/g, "''");
}

function subnetMaskToPrefixLength(mask: string): number {
  if (!isValidIpv4(mask)) return 24;
  return mask
    .split('.')
    .map((octet) => Number(octet).toString(2))
    .join('')
    .split('')
    .filter((bit) => bit === '1').length;
}

export function generateAdapterScript(adapters: NetworkAdapter[]): string {
  const lines: string[] = [
    '# WinNet Control — Adapter IPv4 / IPv6 / MTU Configuration',
    '# NOTE: Interface metrics and PowerShell cmdlets configure OS adapter properties only.',
    '# True per-application routing is enforced by WinNet.Service via WFP ALE Redirection.',
    '',
  ];

  for (const adapter of adapters) {
    const alias = escapePsSingleQuoted(adapter.interfaceAlias);
    const safeFriendly = adapter.friendlyName.replace(/[\r\n\0]/g, ' ');
    lines.push(`# Adapter: ${safeFriendly} (${adapter.type})`);

    if (adapter.ipv4Mode === 'DHCP') {
      lines.push(
        `Set-NetIPInterface -InterfaceAlias '${alias}' -AddressFamily IPv4 -Dhcp Enabled -ErrorAction SilentlyContinue`
      );
    } else if (isValidIpv4(adapter.ipv4Address) && isValidIpv4(adapter.ipv4Gateway)) {
      const prefix = subnetMaskToPrefixLength(adapter.subnetMask);
      lines.push(
        `Remove-NetIPAddress -InterfaceAlias '${alias}' -AddressFamily IPv4 -Confirm:$false -ErrorAction SilentlyContinue`
      );
      lines.push(
        `New-NetIPAddress -InterfaceAlias '${alias}' -IPAddress '${adapter.ipv4Address}' -PrefixLength ${prefix} -DefaultGateway '${adapter.ipv4Gateway}' -ErrorAction Stop`
      );
    }

    if (adapter.ipv6Mode === 'Disabled') {
      lines.push(
        `Disable-NetAdapterBinding -Name '${alias}' -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue`
      );
    } else {
      lines.push(
        `Enable-NetAdapterBinding -Name '${alias}' -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue`
      );
      if (adapter.ipv6Mode === 'Static' && isValidIpv6(adapter.ipv6Address)) {
        const prefix6 = Math.min(128, Math.max(1, Math.floor(adapter.ipv6PrefixLength || 64)));
        lines.push(
          `New-NetIPAddress -InterfaceAlias '${alias}' -AddressFamily IPv6 -IPAddress '${adapter.ipv6Address}' -PrefixLength ${prefix6} -ErrorAction SilentlyContinue`
        );
      }
    }

    if (isValidMtu(adapter.mtu)) {
      lines.push(
        `Set-NetIPInterface -InterfaceAlias '${alias}' -NlMtuBytes ${adapter.mtu} -InterfaceMetric ${Math.max(1, Math.min(9999, Math.floor(adapter.metric)))} -ErrorAction SilentlyContinue`
      );
    }

    lines.push('');
  }

  return lines.join('\n');
}

export function generateDnsScript(profile: ConfigurationProfile): string {
  const lines: string[] = [
    '# WinNet Control — DNS & Windows 11 DoH Configuration',
    '',
  ];

  const primaryV4 = profile.dns.ipv4Primary.trim();
  const secondaryV4 = profile.dns.ipv4Secondary.trim();
  const primaryV6 = profile.dns.ipv6Primary.trim();
  const secondaryV6 = profile.dns.ipv6Secondary.trim();
  const dnsServers = [primaryV4, secondaryV4, primaryV6, secondaryV6].filter(
    (ip) => ip && (isValidIpv4(ip) || isValidIpv6(ip))
  );

  for (const adapter of profile.adapters) {
    if (adapter.type === 'Virtual') continue;
    const alias = escapePsSingleQuoted(adapter.interfaceAlias);
    if (dnsServers.length === 0) {
      lines.push(
        `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ResetServerAddresses`
      );
    } else {
      const serverArgs = dnsServers.map((s) => `'${escapePsSingleQuoted(s)}'`).join(', ');
      lines.push(
        `Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses @(${serverArgs})`
      );
    }
  }

  if (profile.dns.dohEnabled && profile.dns.dohTemplate.startsWith('https://') && isValidIpv4(primaryV4)) {
    const dohUrl = escapePsSingleQuoted(profile.dns.dohTemplate);
    lines.push('');
    lines.push('# Register Windows 11 DNS-over-HTTPS (DoH) Template');
    lines.push(
      `Add-DnsClientDohServerAddress -ServerAddress '${primaryV4}' -DohTemplate '${dohUrl}' -AllowFallbackToUdp:$false -AutoUpgrade:$true -ErrorAction SilentlyContinue`
    );
  }

  lines.push('Clear-DnsClientCache');
  return lines.join('\n');
}

export function generateProxyScript(profile: ConfigurationProfile): string {
  const regPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  const lines: string[] = ['# WinNet Control — Windows User Proxy Settings', ''];

  if (profile.proxy.systemProxyEnabled && profile.proxy.server.trim()) {
    const host = escapePsSingleQuoted(profile.proxy.server.trim());
    const port = Math.max(1, Math.min(65535, Math.floor(profile.proxy.port || 8080)));
    const proxyValue =
      profile.proxy.protocol === 'SOCKS5' ? `socks=${host}:${port}` : `${host}:${port}`;
    const bypass = escapePsSingleQuoted(profile.proxy.bypassList.trim() || 'localhost;127.0.0.1');

    lines.push(`Set-ItemProperty -Path '${regPath}' -Name ProxyEnable -Value 1`);
    lines.push(`Set-ItemProperty -Path '${regPath}' -Name ProxyServer -Value '${proxyValue}'`);
    lines.push(`Set-ItemProperty -Path '${regPath}' -Name ProxyOverride -Value '${bypass}'`);
  } else {
    lines.push(`Set-ItemProperty -Path '${regPath}' -Name ProxyEnable -Value 0`);
  }

  if (profile.proxy.pacEnabled && profile.proxy.pacUrl.startsWith('http')) {
    lines.push(
      `Set-ItemProperty -Path '${regPath}' -Name AutoConfigURL -Value '${escapePsSingleQuoted(profile.proxy.pacUrl)}'`
    );
  }

  return lines.join('\n');
}

export function generateFirewallScript(rules: FirewallRule[]): string {
  const lines: string[] = [
    '# WinNet Control — Windows Defender Firewall Rules',
    '',
  ];

  const enabledRules = rules.filter((r) => r.enabled);
  if (enabledRules.length === 0) {
    lines.push('# No enabled firewall rules in this profile.');
    return lines.join('\n');
  }

  for (const rule of enabledRules) {
    const safeName = escapePsSingleQuoted(rule.name);
    const safeProgram = escapePsSingleQuoted(rule.appPath);
    const safeProfiles = rule.profiles.join(',');
    const portPart =
      rule.protocol !== 'Any' && rule.ports.trim() && rule.ports.trim().toLowerCase() !== 'any' && isValidPortSpec(rule.ports)
        ? rule.direction === 'Inbound'
          ? ` -LocalPort '${escapePsSingleQuoted(rule.ports.trim())}'`
          : ` -RemotePort '${escapePsSingleQuoted(rule.ports.trim())}'`
        : '';

    lines.push(`Remove-NetFirewallRule -DisplayName '${safeName}' -ErrorAction SilentlyContinue`);
    lines.push(
      `New-NetFirewallRule -DisplayName '${safeName}' -Direction ${rule.direction} -Action ${rule.action} -Protocol ${rule.protocol}${portPart} -Program '${safeProgram}' -Profile ${safeProfiles} -Enabled True`
    );
  }

  return lines.join('\n');
}

export function generateHostsFileContent(entries: HostEntry[]): string {
  const lines: string[] = [
    '# WinNet Control — Managed Windows Hosts File',
    '# Destination: C:\\Windows\\System32\\drivers\\etc\\hosts',
    `# Generated: ${new Date().toISOString()}`,
    '',
    '127.0.0.1 localhost',
    '::1 localhost',
    '',
  ];

  const active = entries.filter(
    (e) => e.enabled && (isValidIpv4(e.ip) || isValidIpv6(e.ip)) && isValidHostname(e.hostname)
  );

  for (const entry of active) {
    const comment = entry.comment.trim() ? ` # ${entry.comment.replace(/[\r\n]/g, ' ')}` : '';
    lines.push(`${entry.ip.trim().padEnd(16, ' ')} ${entry.hostname.trim()}${comment}`);
  }

  return lines.join('\n');
}

export function generateRepairScript(
  repair: RepairSelection,
  format: 'ps1' | 'bat'
): string {
  const commands: Array<{ label: string; ps: string; bat: string }> = [];

  if (repair.flushDns) {
    commands.push({
      label: 'Flush DNS Resolver Cache',
      ps: 'Clear-DnsClientCache; ipconfig /flushdns',
      bat: 'ipconfig /flushdns',
    });
  }
  if (repair.clearArp) {
    commands.push({
      label: 'Clear ARP Neighbor Table',
      ps: 'netsh interface ip delete arpcache',
      bat: 'netsh interface ip delete arpcache',
    });
  }
  if (repair.releaseRenew) {
    commands.push({
      label: 'Release and Renew DHCP Leases',
      ps: 'ipconfig /release; Start-Sleep -Seconds 2; ipconfig /renew',
      bat: 'ipconfig /release\r\ntimeout /t 2 /nobreak >nul\r\nipconfig /renew',
    });
  }
  if (repair.resetWinsock) {
    commands.push({
      label: 'Reset Windows Winsock Catalog (reboot recommended)',
      ps: 'netsh winsock reset',
      bat: 'netsh winsock reset',
    });
  }
  if (repair.resetTcpIp) {
    commands.push({
      label: 'Reset TCP/IP Stack (reboot recommended)',
      ps: 'netsh int ip reset',
      bat: 'netsh int ip reset',
    });
  }
  if (repair.restartWlan) {
    commands.push({
      label: 'Restart WLAN AutoConfig Service',
      ps: 'Restart-Service -Name WlanSvc -Force',
      bat: 'net stop WlanSvc && net start WlanSvc',
    });
  }

  if (format === 'bat') {
    const batLines = [
      '@echo off',
      ':: WinNet Control — Windows Network Repair Script',
      ':: Run as Administrator',
      '',
    ];
    if (commands.length === 0) {
      batLines.push('echo No repair tasks selected.');
    } else {
      for (const cmd of commands) {
        batLines.push(`echo Running: ${cmd.label}`);
        batLines.push(cmd.bat);
        batLines.push('');
      }
      batLines.push('echo Completed selected Windows network repair operations.');
    }
    return batLines.join('\r\n');
  }

  const psLines = [
    '#Requires -RunAsAdministrator',
    '# WinNet Control — Windows Network Repair Script',
    '',
  ];
  if (commands.length === 0) {
    psLines.push("Write-Host 'No repair tasks selected.'");
  } else {
    for (const cmd of commands) {
      psLines.push(`Write-Host 'Running: ${escapePsSingleQuoted(cmd.label)}' -ForegroundColor Cyan`);
      psLines.push(cmd.ps);
      psLines.push('');
    }
    psLines.push("Write-Host 'Completed selected repair operations.' -ForegroundColor Green");
  }
  return psLines.join('\n');
}

export function generateMasterPowerShellBundle(profile: ConfigurationProfile): string {
  const sections = [
    '#Requires -RunAsAdministrator',
    `# ==============================================================================`,
    `# WinNet Control — Windows Network Configuration Script`,
    `# Profile: ${profile.name.replace(/[\r\n\0]/g, ' ')}`,
    `# Generated: ${new Date().toISOString()}`,
    `#`,
    `# IMPORTANT ARCHITECTURAL NOTE:`,
    `# This PowerShell script configures Windows adapters, DNS, Proxy, Firewall,`,
    `# and Repair actions natively via Windows cmdlets.`,
    `# Per-application interface routing (e.g., Chrome -> Ethernet, Steam -> VPN)`,
    `# is NOT performed by PowerShell metrics — apply your exported JSON profile`,
    `# via WinNet.Service (WFP ALE Redirection or User-Mode Bind Proxy).`,
    `# ==============================================================================`,
    '',
    '$ErrorActionPreference = "Continue"',
    '',
    generateAdapterScript(profile.adapters),
    generateDnsScript(profile),
    '',
    generateProxyScript(profile),
    '',
    generateFirewallScript(profile.firewallRules),
    '',
    "Write-Host 'WinNet Control OS network configuration applied.' -ForegroundColor Green",
  ];

  return sections.join('\n');
}
